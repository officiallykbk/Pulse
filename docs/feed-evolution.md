# Pulse Feed Evolution — Deferred Research Register

> **NOTHING IN THIS FILE IS BUILT.**
>
> Everything below is intentionally **deferred**. Today Pulse runs a deterministic, single-query PostgreSQL feed family (`get_feed`, `feed_weights`, `feed_served`, `feed_diagnostics`) behind `/api/feed`. Do not build, add dependencies for, or prototype any item in this file until its concrete unlock threshold is met in `feed_diagnostics` and production `feed_served` logs.

---

## 1. Item and Tag Embeddings with `pgvector` Candidate Retrieval

- **What it is:** Representing every video's caption, transcript, and tags as a dense vector in PostgreSQL (`pgvector`) so candidate generation retrieves semantically related clips even when creators use zero overlapping hashtags.
- **What has to be true first:**
  1. Published active catalog exceeds what bounded SQL index scans (`<= 300` rows across trending + exploration + tag GIN) can cover without stranding untagged clips.
  2. Creator tag hygiene is measurably failing (a large share of approved uploads have zero or generic `#fyp`/`#viral` tags) AND an asynchronous ingestion worker (our existing FFmpeg ARM worker) can compute embeddings once at transcode/approval time — never at request time.
- **The failure it would fix:** A funny Twi street-interview uploaded with title *"Wait for the ending"* and zero hashtags never matches a viewer who loves `#kumasi` comedy skits because exact array overlap (`v.tags && viewer_tags`) misses untagged synonyms.
- **Signal that says "now" & Unlock Threshold:** Unlock when Pulse has **>= 15,000 approved active videos**, **>= 30% of newly approved uploads carry <= 1 topical tag**, and `feed_diagnostics` shows untagged uploads have `< 0.4x` the 7-day impression median of tagged uploads of equal completion rate.

---

## 2. Multi-Vector User Interest Representations (Best-Matching Subspace)

- **What it is:** Storing 3–5 distinct interest cluster centroids per viewer (for example via online k-means or medoid clustering over positively engaged video vectors) and scoring candidates against the **nearest single cluster** rather than collapsing a viewer into one averaged vector.
- **What has to be true first:**
  1. Item embeddings (#1) are already in production and stable.
  2. Viewers routinely return across multiple sessions with genuinely multi-modal tastes (e.g., church gospel in the morning, Premier League tactics at night, Accra street food on weekends) where our current `MAX(tag_affinity)` over discrete hashtags hits vocabulary ceilings.
- **The failure it would fix:** Averaging a user's engaged item embeddings into one centroid lands in dead space halfway between gospel choir clips and football highlights, recommending neither well; discrete `MAX(tag)` avoids this today for hashtags, and multi-vector clusters preserve that same "best-matching niche" property in vector space.
- **Signal that says "now" & Unlock Threshold:** Unlock only after Item Embeddings (#1) are live, **>= 5,000 weekly active viewers have >= 40 positive engagements (`complete`/`like`/`save`/`send`) across >= 4 distinct primary tags**, and offline replay shows multi-centroid retrieval beats single-vector + `MAX(tag)` on held-out `send`/`save` recall by **>= 8%**.

---

## 3. Learned Per-Action Rankers Replacing the Weighted-Linear Score

- **What it is:** Training separate lightweight gradient-boosted trees or logistic models to predict `P(complete)`, `P(like)`, `P(save)`, `P(send)`, and `P(skip)` from viewer-video cross-features, replacing hand-tuned linear weights over raw smoothed rates.
- **What has to be true first:**
  1. `feed_served` has accumulated clean, position-randomised outcomes across multiple `weights_version` eras with accurate `first_frame_ms` separation of 3G stalls.
  2. Feature interactions (such as *viewer on slow 3G connection + 90-second video* or *creator-viewer tag co-occurrence*) demonstrably limit ranking quality in `feed_diagnostics`, and model inference can run as compact exported decision trees or linear weights inside Edge/Postgres under 15 ms without standing up a Python microservice.
- **The failure it would fix:** A linear weighted sum cannot capture non-linear feature interactions — for instance, that a 60-second comedy monologue converts well for a viewer on Wi-Fi (`first_frame_ms < 200 ms`) but triggers an 80% skip rate for the exact same viewer when `first_frame_ms > 1,800 ms` on congested mobile data.
- **Signal that says "now" & Unlock Threshold:** Unlock when `feed_served` holds **>= 500,000 resolved impressions (including >= 50,000 `was_randomised = true` impressions)** and **>= 15,000 explicit `like`/`save`/`send` events**, and at least 3 manual `feed_weights` tunes in a row fail to move completion-minus-skip rate by **>= 2%**.

---

## 4. Graph or GNN Co-Engagement Recommendations

- **What it is:** Propagating similarity across the viewer–video bipartite interaction graph so videos completed or shared by the same tight cohort of viewers recommend each other regardless of tags or text.
- **What has to be true first:**
  1. High interaction density: enough distinct viewers positively engage with overlapping pairs of videos within a short window that co-engagement counts reflect taste rather than coincidence.
  2. **Honest verdict on GNNs vs. 1-hop SQL co-visitation:** Full Graph Neural Networks (multi-hop message-passing embeddings trained in PyTorch Geometric / DGL) are **almost certainly never worth the operational complexity** for Pulse; a scheduled 20-line SQL materialised table of 1-hop Jaccard/cosine co-completed video pairs captures ~90% of the value at zero infrastructure cost.
- **The failure it would fix:** Regional cultural memes, local slang jokes, or viral audio challenges where creators use wildly inconsistent captions and tags, making content-based matching blind even though the exact same audience cohort replays both clips.
- **Signal that says "now" & Unlock Threshold:**
  - **1-hop SQL co-engagement table:** Unlock when `feed_served` records **>= 2,500 distinct video pairs sharing >= 15 co-completing/co-liking viewers within a rolling 14-day window**.
  - **Learned GNN:** Defer indefinitely unless Pulse exceeds **>= 250,000 daily active users** and 1-hop SQL co-engagement + item embeddings (#1) plateau on cold-niche recall.

---

## 5. LLM-Generated "Explore This Direction" Briefs on a Daily Cadence

- **What it is:** Running an asynchronous daily batch job (never in the swipe path) where an LLM inspects emerging high-completion creator clusters and viewer taste ruts to propose candidate tag bridges or exploration themes cached in Postgres for the next 24 hours.
- **What has to be true first:**
  1. Never run per swipe or per request — a 5-second swipe cadence on 3G Android cannot wait 400–2,000 ms on an LLM call or pay per-impression token costs.
  2. The deterministic 1-in-10 `<20`-view creator slot and top-decile Hidden Audience boost are already saturated, yet long-tenure viewers get stuck in narrow 2–3 tag filter bubbles (`feed_diagnostics` shows low tag entropy per returning session).
- **The failure it would fix:** Pure explotación + random `<20`-view creator slots can feel jarring when the random exploration clip is completely alien to the viewer; curated adjacent-taste bridges (e.g., linking `#ghanafood` viewers to `#kumasi` market-humor creators) make serendipity feel intentional rather than random.
- **Signal that says "now" & Unlock Threshold:** Unlock when Pulse has **>= 10,000 returning weekly viewers**, `feed_diagnostics` shows the random exploration slot (`explore_under20`) suffers a **skip rate >= 1.8x** the main ranked feed, and daily batch inference cost for active bridge clusters stays under **USD 5/day**.

---

## 6. Generative / Semantic-ID Recommendation

- **What it is:** Tokenising every video into hierarchical discrete "semantic IDs" (via RQ-VAE) and training an autoregressive transformer to generate the next video's ID sequence directly from the viewer's interaction history.
- **What has to be true first:**
  1. Millions of dense sequential session trajectories, dedicated GPU training/serving pipelines, and automated RQ-VAE codebook retraining whenever new cultural topics appear (otherwise new creators collapse into stale codebook collisions).
  2. **Honest assessment — probably never worth building for Pulse:** Generative semantic-ID recommenders only outperform well-tuned two-stage retrieval + tree rankers at massive hyperscale (tens of millions of active items and hundreds of millions of daily swipes), while introducing severe cold-start codebook staleness and GPU serving latency incompatible with Pulse's lean Cloudflare + Postgres footprint.
- **The failure it would fix:** Subtle sequential order effects across long swipe chains (e.g., watching clip A *then* B implies C, whereas B *then* A implies D) that bag-of-history counters ignore.
- **Signal that says "now" & Unlock Threshold:** Do not attempt below **>= 5,000,000 active videos** and **>= 2,000,000 daily active users** with dedicated ML infrastructure already staffed and profitable. Practically: **likely never worth it**.

---

## 7. Windows-of-Timescale Memory Beyond Three Counters

- **What it is:** Expanding per-tag viewer affinity beyond our current three timescales (30-minute session, 7-day week, log-lifetime) into a fine-grained bank of 6–10 exponential decay filters or recurrent state vectors (e.g., 5 min, 30 min, 3 hr, 24 hr, 7 d, 30 d, seasonal).
- **What has to be true first:**
  1. Returning users generate multi-month histories with clear time-of-day or monthly cycles that 30m + 7d + lifetime materially mis-rank.
  2. **Honest assessment — low ROI until late stage:** Three well-spaced timescales spanning four orders of magnitude (`0.5 hr`, `168 hr`, `infinity`) already approximate multi-scale power-law memory closely; adding 5+ extra decay buckets mostly multiplies multicollinear weights that overfit during tuning.
- **The failure it would fix:** Distinguishing a 2-day weekend binge (which fades too slowly in a 7-day counter and too fast in a 30-minute counter) or recurring monthly pay-day/tournament spikes from permanent lifetime interests.
- **Signal that says "now" & Unlock Threshold:** Unlock only if **>= 25,000 users have >= 90 days of continuous swipe history** AND offline ablation on `feed_served` proves a 5+ window bank improves next-session completion-minus-skip rate by **>= 3%** over the 3-counter baseline.

---

## 8. Causal Correction Beyond the Randomised-Position Term

- **What it is:** Upgrading from simple empirical slot-propensity debiasing to doubly-robust / counterfactual inverse-propensity scoring (IPS) that jointly models position bias, video duration exposure bias, creator popularity confounding, and 3G network-speed censorship (`first_frame_ms`).
- **What has to be true first:**
  1. Phase 3's basic randomised-position correction (`>= 200` resolved `was_randomised` rows) is active and verified, and `feed_served` logs exact propensity probabilities if exploration rates vary by slot.
  2. Network heterogeneity creates systematic bias: e.g., high-motion videos with slightly heavier HLS segments fail to render fast on rural 3G (`first_frame_ms > 2,500 ms`), depressing their global `p_complete` even though viewers on decent signal love them.
- **The failure it would fix:** Without conditioning counterfactual completion propensity on `first_frame_ms` and logged slot selection probability, high-variance IPS weights either explode or quietly penalise visually rich videos watched disproportionately during peak evening 3G congestion in Accra and Kumasi.
- **Signal that says "now" & Unlock Threshold:** Unlock when `feed_served` contains **>= 100,000 resolved `was_randomised = true` rows** AND `feed_diagnostics` reveals a **>= 15 percentage-point gap in completion rate** between `first_frame_ms < 400 ms` and `first_frame_ms > 2,000 ms` on the exact same videos.

---

## 9. Monetisation Coupling & Session-Quality Guardrails

- **What it is:** Explicitly monitoring and bounding the feedback loop between completion-optimised feed ranking and interstitial ad frequency (`useAdFrequency`), so optimising short-clip completion never degenerates into farming rapid swipes solely to trigger more ad slots per minute.
- **What has to be true first:**
  1. Free-tier ad mediation (`AdController` / VAST waterfall) is serving paid impressions at meaningful fill rates alongside Pro subscriptions.
  2. Because `useAdFrequency` inserts an ad card every `N` video cards swiped (not every `M` minutes watched), any bug or weight drift that favours ultra-short 6-second clips (`xs_0_15`) inflates *cards per minute* — temporarily spiking ad impressions per session while burning out viewer retention!
- **The failure it would fix:** Revenue-blind tuning where a weight change appears to boost short-term ad impressions per session by packing rapid-fire 6–8 second clips, while quietly tanking next-day viewer return rate and creator watch depth.
- **The Guard Against It (Must Ship Before Monetisation-Aware Tuning):**
  - Keep length-bucket median normalisation (`norm_p_complete`) mandatory so short clips never win merely by finishing faster.
  - Gate ad pacing on **both** minimum cards swiped **and** minimum cumulative media playback seconds (never showing two ads within `< 90s` of real video playback on 3G), and enforce a hard guardrail metric: **reject any `feed_weights` version that increases ad-impressions-per-minute while reducing 7-day returning-session rate or median `watched_ms` per session by >= 3%**.
- **Signal that says "now" & Unlock Threshold:** Activate formal monetisation-coupling diagnostics and time-plus-card ad guardrails as soon as Pulse serves **>= 10,000 filled VAST ad impressions per week** across **>= 1,000 weekly active free-tier viewers**.
