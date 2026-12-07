// verifypayment: Unified Multi-Gateway Payment Engine (Moolre, Stripe, Paystack).
// Confirms the payment directly with the provider using server-side secrets,
// then writes the subscription row via the service role (bypassing RLS),
// so the browser can never grant itself Pro.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

interface VerifyRequest {
  reference?: string;
  provider?: "moolre" | "stripe" | "paystack";
  action?: "verify" | "initiate";
  purpose?: "pro" | "tip";
  creatorId?: string;
  videoId?: string | null;
  tipMessage?: string | null;
  phoneNumber?: string;
  network?: string;
  amount?: number;
  currency?: string;
  email?: string;
}

const PLATFORM_TIP_FEE_RATE = 0.10; // 10% platform fee, 90% creator share

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    if (req.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method not allowed" }), {
        status: 405,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Missing authorization" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body: VerifyRequest = await req.json().catch(() => ({}));
    const reference = body.reference?.trim();
    if (!reference) {
      return new Response(JSON.stringify({ error: "Missing payment reference" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const provider = body.provider || "paystack";
    const action = body.action || "verify";
    const purpose = body.purpose === "tip" ? "tip" : "pro";
    const requiresClientCreatorId =
      purpose === "tip" && !(action === "verify" && provider === "stripe");

    if (requiresClientCreatorId && (!body.creatorId || !body.creatorId.trim())) {
      return new Response(JSON.stringify({ error: "Missing creatorId for tip" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      {
        global: { headers: { Authorization: authHeader } },
        auth: { persistSession: false, autoRefreshToken: false },
      }
    );

    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: "Not signed in" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (purpose === "tip" && body.creatorId?.trim() === user.id) {
      return new Response(JSON.stringify({ error: "You cannot tip yourself" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ==========================================
    // ACTION: INITIATE PAYMENT
    // ==========================================
    if (action === "initiate") {
      if (purpose === "tip") {
        const { data: creatorProfile } = await supabase
          .from("profiles")
          .select("id, tips_enabled")
          .eq("id", body.creatorId!.trim())
          .maybeSingle();

        if (!creatorProfile) {
          return new Response(JSON.stringify({ error: "Creator not found" }), {
            status: 404,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        if (!creatorProfile.tips_enabled) {
          return new Response(JSON.stringify({ error: "This creator is not accepting Dashes right now" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
      }

      if (provider === "stripe") {
        const stripeSecret = Deno.env.get("STRIPE_SECRET_KEY");
        if (!stripeSecret) {
          return new Response(JSON.stringify({ error: "Stripe is not configured yet" }), {
            status: 503,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const origin = req.headers.get("origin") || "https://pulse.video";
        const unitAmount = body.amount && body.amount > 0 ? Math.round(body.amount) : (purpose === "tip" ? 100 : 99);
        if (purpose === "tip" && unitAmount < 100) {
          return new Response(JSON.stringify({ error: "Minimum card Dash is $1.00" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        const successUrl = purpose === "tip"
          ? `${origin}?payment=success&provider=stripe&purpose=tip&session_id={CHECKOUT_SESSION_ID}`
          : `${origin}?payment=success&provider=stripe&session_id={CHECKOUT_SESSION_ID}`;
        const params = new URLSearchParams();
        params.append("mode", "payment");
        params.append("client_reference_id", user.id);
        params.append("customer_email", body.email || user.email || "");
        params.append("success_url", successUrl);
        params.append("cancel_url", `${origin}?payment=cancelled`);
        params.append("line_items[0][price_data][currency]", (body.currency || "usd").toLowerCase());
        params.append("line_items[0][price_data][unit_amount]", String(unitAmount));
        params.append(
          "line_items[0][price_data][product_data][name]",
          purpose === "tip" ? "Creator Dash Tip on Pulse" : "Pulse Pro Subscription (1 Month)"
        );
        params.append("line_items[0][quantity]", "1");
        params.append("metadata[userId]", user.id);
        params.append("metadata[reference]", reference);
        params.append("metadata[purpose]", purpose);
        if (body.creatorId) params.append("metadata[creatorId]", body.creatorId);
        if (body.videoId) params.append("metadata[videoId]", body.videoId);
        if (body.tipMessage) params.append("metadata[tipMessage]", body.tipMessage.slice(0, 120));

        const stripeRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${stripeSecret}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: params.toString(),
        });

        if (!stripeRes.ok) {
          const errData = await stripeRes.json().catch(() => ({}));
          return new Response(JSON.stringify({ error: errData.error?.message || "Failed to create Stripe checkout session" }), {
            status: 502,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const stripeSession = await stripeRes.json();
        return new Response(JSON.stringify({
          success: true,
          url: stripeSession.url,
          sessionId: stripeSession.id,
        }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      } else if (provider === "moolre") {
        const moolreApiKey = Deno.env.get("MOOLRE_API_KEY");
        if (!moolreApiKey) {
          return new Response(JSON.stringify({ error: "Moolre is not configured yet" }), {
            status: 503,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const moolreRes = await fetch("https://api.moolre.com/v1/charges", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${moolreApiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            reference,
            phone_number: body.phoneNumber,
            network: body.network,
            amount: body.amount || 10.0,
            currency: "GHS",
            email: body.email || user.email,
            metadata: { userId: user.id },
          }),
        });

        if (!moolreRes.ok) {
          const errData = await moolreRes.json().catch(() => ({}));
          return new Response(JSON.stringify({ error: errData.message || "Failed to initiate Moolre prompt" }), {
            status: 502,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        return new Response(JSON.stringify({
          success: true,
          reference,
          status: "pending",
          message: "Please check your phone and enter your Mobile Money PIN",
        }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({ error: `Provider ${provider} does not support server initiation` }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ==========================================
    // ACTION: VERIFY PAYMENT
    // ==========================================
    if (purpose === "tip" && body.creatorId?.trim() === user.id) {
      return new Response(JSON.stringify({ error: "You cannot tip yourself" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let verifiedGrossPesewas = 0;
    let verifiedCurrency = "GHS";
    let resolvedPurpose: "pro" | "tip" = purpose;
    let resolvedCreatorId = body.creatorId?.trim() || "";
    let resolvedVideoId = body.videoId || null;
    let resolvedTipMessage = body.tipMessage?.trim()?.slice(0, 120) || null;

    if (provider === "moolre") {
      const moolreApiKey = Deno.env.get("MOOLRE_API_KEY");
      if (!moolreApiKey) {
        return new Response(JSON.stringify({ error: "Moolre is not configured yet" }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const moolreRes = await fetch(
        `https://api.moolre.com/v1/transactions/verify/${encodeURIComponent(reference)}`,
        { headers: { Authorization: `Bearer ${moolreApiKey}`, Accept: "application/json" } }
      );

      if (!moolreRes.ok) {
        return new Response(JSON.stringify({ error: "Moolre verification failed" }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const payload = await moolreRes.json();
      const status = payload?.status || payload?.data?.status;
      const isPaid = status === "success" || status === "completed";
      const currency = payload?.currency || payload?.data?.currency;
      const amount = Number(payload?.amount || payload?.data?.amount || 0);
      const minAmount = purpose === "tip" ? 2 : 10;

      if (!isPaid || currency !== "GHS" || amount < minAmount) {
        return new Response(JSON.stringify({ error: "Payment not completed or invalid" }), {
          status: 402,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      verifiedGrossPesewas = Math.round(amount * 100);
      verifiedCurrency = "GHS";
    } else if (provider === "stripe") {
      const stripeSecret = Deno.env.get("STRIPE_SECRET_KEY");
      if (!stripeSecret) {
        return new Response(JSON.stringify({ error: "Stripe is not configured yet" }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const stripeRes = await fetch(
        `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(reference)}`,
        { headers: { Authorization: `Bearer ${stripeSecret}` } }
      );

      if (!stripeRes.ok) {
        return new Response(JSON.stringify({ error: "Stripe verification failed" }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const payload = await stripeRes.json();
      const isPaid = payload?.payment_status === "paid";
      const currency = (payload?.currency || "").toLowerCase();
      const amountTotal = Number(payload?.amount_total ?? 0);
      const ownerMatches =
        !payload?.client_reference_id ||
        payload?.client_reference_id === user.id ||
        payload?.metadata?.userId === user.id;

      if (!isPaid || (currency && currency !== "usd") || amountTotal < 99 || !ownerMatches) {
        return new Response(JSON.stringify({ error: "Payment not completed, invalid amount, or unauthorized" }), {
          status: 402,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      verifiedGrossPesewas = amountTotal;
      verifiedCurrency = "USD";

      const stripeMeta = payload?.metadata ?? {};
      if (stripeMeta.purpose === "tip" || stripeMeta.purpose === "pro") {
        resolvedPurpose = stripeMeta.purpose;
      }
      if (resolvedPurpose === "tip") {
        if (amountTotal < 100) {
          return new Response(JSON.stringify({ error: "Minimum card Dash is $1.00" }), {
            status: 402,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        resolvedCreatorId =
          typeof stripeMeta.creatorId === "string" && stripeMeta.creatorId.trim()
            ? stripeMeta.creatorId.trim()
            : "";
      }
      if (typeof stripeMeta.videoId === "string" && stripeMeta.videoId.trim()) {
        resolvedVideoId = stripeMeta.videoId.trim();
      }
      if (typeof stripeMeta.tipMessage === "string" && stripeMeta.tipMessage.trim()) {
        resolvedTipMessage = stripeMeta.tipMessage.trim().slice(0, 120);
      }
    } else {
      // Default / Paystack provider
      const paystackSecret = Deno.env.get("PAYSTACK_SECRET_KEY");
      if (!paystackSecret) {
        return new Response(JSON.stringify({ error: "Paystack is not configured yet" }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const paystackRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        { headers: { Authorization: `Bearer ${paystackSecret}` } }
      );

      if (!paystackRes.ok) {
        return new Response(JSON.stringify({ error: "Payment verification failed" }), {
          status: 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const payload = await paystackRes.json();
      const tx = payload?.data;
      const paid = payload?.status === true && tx?.status === "success";
      const expectedAmount = purpose === "tip" ? 200 : 1000; // GHS 2.00 min for tip, GHS 10.00 for Pro

      if (!paid || tx.currency !== "GHS" || tx.amount < expectedAmount) {
        return new Response(JSON.stringify({ error: "Payment not completed or invalid" }), {
          status: 402,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      verifiedGrossPesewas = Number(tx.amount);
      verifiedCurrency = "GHS";
    }

    // Record verified Creator Tip ("Dash") with 10% platform fee / 90% creator net
    if (resolvedPurpose === "tip") {
      if (!resolvedCreatorId) {
        return new Response(JSON.stringify({ error: "Missing creatorId for tip" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (resolvedCreatorId === user.id) {
        return new Response(JSON.stringify({ error: "You cannot tip yourself" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const { data: existingTip } = await supabase
        .from("creator_tips")
        .select("id")
        .eq("payment_reference", reference)
        .maybeSingle();

      if (existingTip) {
        return new Response(JSON.stringify({ success: true, alreadyVerified: true, purpose: "tip" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const platformFeePesewas = Math.round(verifiedGrossPesewas * PLATFORM_TIP_FEE_RATE);
      const netAmountPesewas = Math.max(0, verifiedGrossPesewas - platformFeePesewas);

      const { error: tipInsertError } = await supabase.from("creator_tips").insert({
        tipper_id: user.id,
        creator_id: resolvedCreatorId,
        video_id: resolvedVideoId,
        currency: verifiedCurrency,
        gross_amount_pesewas: verifiedGrossPesewas,
        platform_fee_pesewas: platformFeePesewas,
        net_amount_pesewas: netAmountPesewas,
        payment_provider: provider,
        payment_reference: reference,
        message: resolvedTipMessage,
      });

      if (tipInsertError) {
        const missingFk = (tipInsertError as { code?: string }).code === "23503";
        return new Response(JSON.stringify({ error: missingFk ? "Creator not found" : "Could not record creator tip" }), {
          status: missingFk ? 400 : 500,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      return new Response(JSON.stringify({
        success: true,
        purpose: "tip",
        grossAmountPesewas: verifiedGrossPesewas,
        platformFeePesewas,
        netAmountPesewas,
      }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // One subscription per verified payment reference (idempotent)
    const { data: existing } = await supabase
      .from("subscriptions")
      .select("id")
      .eq("paystack_reference", reference)
      .maybeSingle();

    if (existing) {
      return new Response(JSON.stringify({ success: true, alreadyVerified: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const { error: insertError } = await supabase.from("subscriptions").insert({
      user_id: user.id,
      tier: "pro",
      status: "active",
      payment_provider: provider,
      payment_reference: reference,
      paystack_reference: reference, // preserved for backwards compatibility with existing schema/queries
      started_at: new Date().toISOString(),
      expires_at: expiresAt,
    });

    if (insertError) {
      return new Response(JSON.stringify({ error: "Could not save subscription" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ success: true, expiresAt }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : "Unexpected error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
