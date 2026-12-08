import { supabase } from '@/services/supabase';
import type { CreatorPayoutRequest, CreatorTipRecord } from '@/types';
import type { MobileNetwork } from '@/services/moolre';

export interface CreatorStudioSummary {
  days: number;
  video_count: number;
  followers: number;
  impressions: number;
  views: number;
  completes: number;
  avg_completion_rate: number;
  likes: number;
  saves: number;
  shares: number;
  comments: number;
  tips_net_pesewas: number;
  tips_net_usd_cents?: number;
  tips_count: number;
  small_creator_boost_active: boolean;
}

export interface CreatorStudioVideoRow {
  id: string;
  title: string;
  thumbnail_url: string | null;
  status: string;
  visibility: string;
  is_active: boolean;
  comments_enabled: boolean;
  created_at: string;
  impressions: number;
  views: number;
  completes: number;
  completion_rate: number;
  likes: number;
  saves: number;
  shares: number;
  comments: number;
  median_first_frame_ms: number | null;
  hidden_audience_eligible: boolean;
}

export interface CreatorStudioOverview {
  summary: CreatorStudioSummary;
  videos: CreatorStudioVideoRow[];
}

export interface CreatorVideoInsights {
  video_id: string;
  impressions: number;
  views: number;
  completes: number;
  skips: number;
  completion_rate: number;
  likes: number;
  saves: number;
  shares: number;
  comments: number;
  median_first_frame_ms: number | null;
  small_creator_boost_active: boolean;
  hidden_audience_eligible: boolean;
}

export interface CreatorPayoutProfile {
  user_id?: string;
  momo_network: MobileNetwork;
  momo_number: string;
  account_name: string;
  updated_at?: string;
}

export interface CreatorPayoutSummary {
  lifetime_net_pesewas: number;
  usd_net_cents?: number;
  pending_payout_pesewas: number;
  paid_payout_pesewas: number;
  available_balance_pesewas: number;
  has_active_request: boolean;
  min_payout_pesewas: number;
}

export async function getCreatorStudioOverview(days = 30): Promise<CreatorStudioOverview> {
  const { data, error } = await supabase.rpc('get_creator_studio_overview', { p_days: days });
  if (error) {
    throw new Error(error.message || 'Failed to load Creator Studio overview');
  }

  const payload = (data ?? {}) as Partial<CreatorStudioOverview>;
  return {
    summary: {
      days,
      video_count: Number(payload.summary?.video_count ?? 0),
      followers: Number(payload.summary?.followers ?? 0),
      impressions: Number(payload.summary?.impressions ?? 0),
      views: Number(payload.summary?.views ?? 0),
      completes: Number(payload.summary?.completes ?? 0),
      avg_completion_rate: Number(payload.summary?.avg_completion_rate ?? 0),
      likes: Number(payload.summary?.likes ?? 0),
      saves: Number(payload.summary?.saves ?? 0),
      shares: Number(payload.summary?.shares ?? 0),
      comments: Number(payload.summary?.comments ?? 0),
      tips_net_pesewas: Number(payload.summary?.tips_net_pesewas ?? 0),
      tips_net_usd_cents: Number(payload.summary?.tips_net_usd_cents ?? 0),
      tips_count: Number(payload.summary?.tips_count ?? 0),
      small_creator_boost_active: Boolean(payload.summary?.small_creator_boost_active),
    },
    videos: Array.isArray(payload.videos) ? payload.videos : [],
  };
}

export async function getCreatorVideoInsights(videoId: string): Promise<CreatorVideoInsights> {
  const { data, error } = await supabase.rpc('get_creator_video_insights', { p_video_id: videoId });
  if (error || !data) {
    throw new Error(error?.message || 'Failed to load video insights');
  }
  const row = data as Partial<CreatorVideoInsights>;
  return {
    video_id: row.video_id || videoId,
    impressions: Number(row.impressions ?? 0),
    views: Number(row.views ?? 0),
    completes: Number(row.completes ?? 0),
    skips: Number(row.skips ?? 0),
    completion_rate: Number(row.completion_rate ?? 0),
    likes: Number(row.likes ?? 0),
    saves: Number(row.saves ?? 0),
    shares: Number(row.shares ?? 0),
    comments: Number(row.comments ?? 0),
    median_first_frame_ms: row.median_first_frame_ms ?? null,
    small_creator_boost_active: Boolean(row.small_creator_boost_active),
    hidden_audience_eligible: Boolean(row.hidden_audience_eligible),
  };
}

export async function getCreatorPayoutProfile(userId: string): Promise<CreatorPayoutProfile | null> {
  const { data, error } = await supabase
    .from('creator_payout_profiles')
    .select('user_id, momo_network, momo_number, account_name, updated_at')
    .eq('user_id', userId)
    .maybeSingle();

  if (error || !data) return null;
  return data as CreatorPayoutProfile;
}

export async function saveCreatorPayoutProfile(
  userId: string,
  profile: Omit<CreatorPayoutProfile, 'user_id' | 'updated_at'>,
  tipsEnabled: boolean
): Promise<void> {
  const cleanNumber = profile.momo_number.trim();
  const normalizedPhone = cleanNumber.replace(/[\s-]/g, '');
  const cleanName = profile.account_name.trim();

  if (tipsEnabled || cleanNumber || cleanName) {
    if (!cleanNumber || !cleanName) {
      throw new Error('Mobile Money number and account name are required.');
    }
    if (!/^(?:\+?233|0)\d{9}$/.test(normalizedPhone)) {
      throw new Error('Enter a valid Ghana Mobile Money number (e.g. 024 123 4567)');
    }

    const { error: payoutError } = await supabase
      .from('creator_payout_profiles')
      .upsert(
        {
          user_id: userId,
          momo_network: profile.momo_network,
          momo_number: normalizedPhone,
          account_name: cleanName,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' }
      );

    if (payoutError) {
      throw new Error(payoutError.message || 'Could not save payout details');
    }
  }

  const { error: profileError } = await supabase
    .from('profiles')
    .update({ tips_enabled: tipsEnabled })
    .eq('id', userId);

  if (profileError) {
    throw new Error(profileError.message || 'Could not update tipping preference');
  }
}

export async function getReceivedCreatorTips(creatorId: string): Promise<CreatorTipRecord[]> {
  const { data, error } = await supabase
    .from('creator_tips')
    .select('*')
    .eq('creator_id', creatorId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error || !data) return [];
  return data as CreatorTipRecord[];
}

export const MIN_PAYOUT_PESEWAS = 2000; // GHS 20.00

export async function getCreatorPayoutSummary(): Promise<CreatorPayoutSummary> {
  const { data, error } = await supabase.rpc('get_creator_payout_summary');
  if (error || !data) {
    return {
      lifetime_net_pesewas: 0,
      pending_payout_pesewas: 0,
      paid_payout_pesewas: 0,
      available_balance_pesewas: 0,
      has_active_request: false,
      min_payout_pesewas: MIN_PAYOUT_PESEWAS,
    };
  }
  const row = data as Partial<CreatorPayoutSummary>;
  return {
    lifetime_net_pesewas: Number(row.lifetime_net_pesewas ?? 0),
    usd_net_cents: Number(row.usd_net_cents ?? 0),
    pending_payout_pesewas: Number(row.pending_payout_pesewas ?? 0),
    paid_payout_pesewas: Number(row.paid_payout_pesewas ?? 0),
    available_balance_pesewas: Number(row.available_balance_pesewas ?? 0),
    has_active_request: Boolean(row.has_active_request),
    min_payout_pesewas: Number(row.min_payout_pesewas ?? MIN_PAYOUT_PESEWAS),
  };
}

export async function getCreatorPayoutRequests(creatorId: string): Promise<CreatorPayoutRequest[]> {
  const { data, error } = await supabase
    .from('creator_payout_requests')
    .select('*')
    .eq('creator_id', creatorId)
    .order('created_at', { ascending: false })
    .limit(25);

  if (error || !data) return [];
  return data as CreatorPayoutRequest[];
}

export async function requestCreatorPayout(
  amountPesewas: number
): Promise<{ request: CreatorPayoutRequest; available_balance_pesewas: number }> {
  const rounded = Math.round(amountPesewas);
  if (!Number.isFinite(rounded) || rounded < MIN_PAYOUT_PESEWAS) {
    throw new Error('Minimum payout withdrawal is GHS 20.00');
  }

  const { data, error } = await supabase.rpc('request_creator_payout', {
    p_amount_pesewas: rounded,
  });

  if (error || !data) {
    throw new Error(error?.message || 'Could not submit payout request');
  }

  const payload = data as {
    request: CreatorPayoutRequest;
    available_balance_pesewas: number;
  };
  return payload;
}
