import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\/|--.*$/gm, '');
}

function readMigration(filename: string): string {
  return stripSqlComments(
    readFileSync(resolve(process.cwd(), 'supabase/migrations', filename), 'utf-8'),
  );
}

describe('Server-Side Feed SQL Migrations (Phases 1–5)', () => {
  const phase1 = readMigration('20261202000001_phase1_feed_weights_and_get_feed_seam.sql');
  const phase2 = readMigration('20261202000002_phase2_feed_served_and_signal_stats.sql');
  const phase3 = readMigration('20261202000003_phase3_scored_candidate_ranking.sql');
  const phase4 = readMigration('20261202000004_phase4_diversity_exploration_and_locality_rerank.sql');
  const phase5 = readMigration('20261202000005_phase5_feed_diagnostics_and_version_tracking.sql');

  it('Phase 1: enforces single active feed_weights row, logs missing weights, locks anon, and closes review-gate bypass', () => {
    expect(phase1).toContain('CREATE TABLE IF NOT EXISTS public.feed_weights');
    expect(phase1).toContain('CREATE UNIQUE INDEX IF NOT EXISTS idx_feed_weights_single_active');
    expect(phase1).toContain('WHERE is_active = true');
    expect(phase1).toContain('MISSING_ACTIVE_FEED_WEIGHTS');
    expect(phase1).toContain("status = 'published'");
    expect(phase1).toContain('reviewed_at IS NOT NULL');
    expect(phase1).not.toMatch(/status\s+IN\s*\(\s*'published'\s*,\s*'ready'\s*\)/i);
    expect(phase1).toContain('REVOKE ALL ON FUNCTION public.get_feed(integer, text, uuid, boolean, uuid[]) FROM PUBLIC, anon, authenticated');
  });

  it('Phase 2: creates feed_served with ~10% position_randomised, video_stats, tag_stats, and monotonic record_feed_outcome', () => {
    expect(phase2).toContain('CREATE TYPE public.feed_outcome AS ENUM');
    expect(phase2).toContain('CREATE TABLE IF NOT EXISTS public.feed_served');
    expect(phase2).toContain('position_randomised integer NOT NULL');
    expect(phase2).toContain('first_frame_ms integer');
    expect(phase2).toContain('CREATE OR REPLACE VIEW public.video_stats');
    expect(phase2).toContain('CREATE OR REPLACE VIEW public.tag_stats');
    expect(phase2).toContain('random() < 0.10');
    expect(phase2).toContain('CREATE OR REPLACE FUNCTION public.record_feed_outcome');
  });

  it('Phase 3: scores 90d pool with length-bucket medians, separate >=10 exposure skip penalty, 3-window MAX tag interest, and EXP(-h/72) freshness without tuning weights', () => {
    // Must NOT mutate or re-seed feed_weights values in Phase 3 logic migration
    expect(phase3).not.toMatch(/INSERT\s+INTO\s+public\.feed_weights/i);
    expect(phase3).not.toMatch(/UPDATE\s+public\.feed_weights/i);

    // 90-day candidate pool + cold-catalog fallback
    expect(phase3).toContain("interval '90 days'");
    expect(phase3).toContain('LIMIT 300');

    // Length-bucket median normalisation
    expect(phase3).toContain('percentile_cont(0.5) WITHIN GROUP (ORDER BY crm.raw_p_complete)');
    expect(phase3).toContain('crm.raw_p_complete / bm.median_p_complete');

    // Separate subtracted disinterest gated at >= 10 exposures
    expect(phase3).toContain('HAVING count(*) >= 10');
    expect(phase3).toContain('WHERE ts.exposures >= 10');
    expect(phase3).toContain('- (v_weights.w_skip_penalty * sc.disinterest_skip_rate)');

    // 3 decayed counters (30m, 7d, lifetime) + MAX best-matching tag (never AVG on tag affinity)
    expect(phase3).toContain('/ 30.0)');
    expect(phase3).toContain('/ 7.0)');
    expect(phase3).toContain('ln(1.0 + sum(vte.pos_weight))');
    expect(phase3).toContain('SELECT max(cti.tag_affinity)');
    expect(phase3).not.toMatch(/avg\s*\(\s*cti\.tag_affinity\s*\)/i);

    // 72-hour exponential freshness & >=200 randomised-position sample gate
    expect(phase3).toContain('/ 72.0)');
    expect(phase3).toContain('IF v_rand_resolved_count >= 200 THEN');
  });

  it('Phase 4: enforces 5-item hard diversity on creator/tag/audio, 1-in-10 <20-view creator slot, top-decile hidden audience, and GH locality', () => {
    expect(phase4).not.toMatch(/INSERT\s+INTO\s+public\.feed_weights/i);
    expect(phase4).not.toMatch(/UPDATE\s+public\.feed_weights/i);

    // Additive non-destructive metadata columns
    expect(phase4).toContain('ADD COLUMN IF NOT EXISTS country_code text');
    expect(phase4).toContain('ADD COLUMN IF NOT EXISTS audio_track_id text');

    // Top-decile (P90) primary-tag Hidden Audience
    expect(phase4).toContain('percentile_cont(0.90) WITHIN GROUP (ORDER BY crm.raw_p_complete)');
    expect(phase4).toContain("'hidden_audience'");

    // <20 total views creator exploration + 1-in-10 slot deadline
    expect(phase4).toContain('creator_total_views, 0) < 20');
    expect(phase4).toContain('v_pos_in_10 = 10');

    // Tunable Ghana locality bonus
    expect(phase4).toContain("= 'GH'");
    expect(phase4).toContain('v_weights.w_local');

    // Trailing 5-item hard diversity window
    expect(phase4).toContain('greatest(1, v_hist_len - 4)');
  });

  it('Phase 5: records weights_version on feed_served and provides read-only STABLE feed_diagnostics with per-tag rates and term ablations', () => {
    expect(phase5).toContain('ADD COLUMN IF NOT EXISTS weights_version integer NOT NULL DEFAULT 1');
    expect(phase5).toContain('CREATE OR REPLACE FUNCTION public.feed_diagnostics');
    expect(phase5).toContain('STABLE');
    expect(phase5).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    expect(phase5).toContain("'tag_rates'");
    expect(phase5).toContain("'term_effects'");
    expect(phase5).toContain('top10_churn_when_zeroed');
    expect(phase5).toContain('REVOKE ALL ON FUNCTION public.feed_diagnostics(text, uuid) FROM PUBLIC, anon');
  });

  it('Phase 6: documents the deferred register in docs/feed-evolution.md with explicit NOTHING IN THIS FILE IS BUILT banner', () => {
    const doc = readFileSync(resolve(process.cwd(), 'docs/feed-evolution.md'), 'utf-8');
    expect(doc).toContain('NOTHING IN THIS FILE IS BUILT.');
    expect(doc).toContain('pgvector');
    expect(doc).toContain('Multi-Vector User Interest');
    expect(doc).toContain('Learned Per-Action Rankers');
    expect(doc).toContain('GNN Co-Engagement');
    expect(doc).toContain('Explore This Direction');
    expect(doc).toContain('Semantic-ID Recommendation');
    expect(doc).toContain('Windows-of-Timescale Memory');
    expect(doc).toContain('Causal Correction');
    expect(doc).toContain('Monetisation Coupling');
  });
});
