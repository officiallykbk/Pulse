// keepalive: Lightweight health-ping Edge Function invoked on a schedule by
// GitHub Actions (.github/workflows/supabase-keepalive.yml) to keep the
// Supabase Postgres project warm and prevent free-tier inactivity auto-pausing.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const jsonHeaders = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "GET" && req.method !== "POST") {
    return new Response(JSON.stringify({ ok: false, error: "Method not allowed" }), {
      status: 405,
      headers: jsonHeaders,
    });
  }

  // Optional shared-secret guard: if KEEPALIVE_SECRET is configured in Supabase
  // Edge Function secrets, require matching x-keepalive-token header.
  const expectedSecret = Deno.env.get("KEEPALIVE_SECRET")?.trim() ?? "";
  if (expectedSecret.length > 0) {
    const provided = req.headers.get("x-keepalive-token")?.trim() ?? "";
    if (!provided || !constantTimeEqual(provided, expectedSecret)) {
      return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
        status: 401,
        headers: jsonHeaders,
      });
    }
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const key = serviceRoleKey || anonKey;

  if (!supabaseUrl || !key) {
    return new Response(JSON.stringify({ ok: false, error: "Supabase env not configured" }), {
      status: 503,
      headers: jsonHeaders,
    });
  }

  try {
    const supabase = createClient(supabaseUrl, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Execute a tiny, indexed read query against Postgres to register database activity.
    const { data, error } = await supabase
      .from("feed_weights")
      .select("version")
      .eq("is_active", true)
      .limit(1)
      .maybeSingle();

    if (error) {
      return new Response(JSON.stringify({ ok: false, error: "Database ping failed" }), {
        status: 503,
        headers: jsonHeaders,
      });
    }

    return new Response(
      JSON.stringify({
        ok: true,
        status: "alive",
        active_weights_version: data?.version ?? null,
        checked_at: new Date().toISOString(),
      }),
      { status: 200, headers: jsonHeaders },
    );
  } catch {
    return new Response(JSON.stringify({ ok: false, error: "Database ping error" }), {
      status: 503,
      headers: jsonHeaders,
    });
  }
});
