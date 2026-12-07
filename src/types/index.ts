export type UserTier = 'anonymous' | 'free' | 'pro';
export type UserRole = 'user' | 'admin' | 'moderator';

export type VideoStatus =
  | 'uploading'
  | 'uploaded'
  | 'processing'
  | 'pending_review'
  | 'published'
  | 'ready'
  | 'failed'
  | 'rejected';

export type VideoVisibility = 'public' | 'private' | 'age_restricted';
export type MediaType = 'video' | 'carousel';

export interface CarouselSlide {
  url: string;
  width?: number;
  height?: number;
  alt?: string;
}

export interface Video {
  id: string;
  title: string;
  description: string | null;
  video_url: string;
  thumbnail_url: string | null;
  duration_seconds: number;
  uploader_id: string | null;
  uploader?: {
    id?: string;
    display_name?: string | null;
    avatar_url?: string | null;
    tips_enabled?: boolean;
    is_verified?: boolean;
  } | null;
  is_active: boolean;
  status?: VideoStatus;
  visibility?: VideoVisibility;
  media_type?: MediaType;
  carousel_images?: CarouselSlide[] | null;
  publish_at?: string | null;
  rejection_reason?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  hls_master_url?: string | null;
  share_mp4_url?: string | null;
  captions_url?: string | null;
  category?: string | null;
  tags?: string[];
  comments_enabled?: boolean;
  pinned_comment_id?: string | null;
  audio_track_id?: string | null;
  audio_title?: string | null;
  view_count: number;
  like_count: number;
  comment_count: number;
  share_count: number;
  created_at: string;
  quality_score?: number;
  trending_score?: number;
  feed_bucket?: string;
  weights_version?: number;
  served_id?: string | null;
  position?: number;
  position_randomised?: number;
}

export interface Like {
  id: string;
  video_id: string;
  user_id: string;
  created_at: string;
}

export interface Comment {
  id: string;
  video_id: string;
  user_id: string;
  parent_id?: string | null;
  text: string;
  created_at: string;
}

export interface FeedItem {
  type: 'video' | 'ad';
  id: string;
  video?: Video;
}

export interface Profile {
  id: string;
  tier: UserTier;
  role?: UserRole;
  is_banned?: boolean;
  banned_at?: string | null;
  ban_reason?: string | null;
  display_name: string | null;
  bio: string | null;
  external_url?: string | null;
  tips_enabled?: boolean;
  is_verified?: boolean;
  avatar_url: string | null;
  created_at: string;
}

export type NotificationType = 'like' | 'comment' | 'reply' | 'follow' | 'tip' | 'moderation';

export interface NotificationItem {
  id: string;
  recipient_id: string;
  actor_id: string | null;
  type: NotificationType;
  video_id: string | null;
  comment_id: string | null;
  preview_text: string | null;
  is_read: boolean;
  created_at: string;
  actor?: {
    id: string;
    display_name: string | null;
    avatar_url: string | null;
  } | null;
}

export interface CreatorTipRecord {
  id: string;
  tipper_id: string | null;
  creator_id: string;
  video_id: string | null;
  currency: string;
  gross_amount_pesewas: number;
  platform_fee_pesewas: number;
  net_amount_pesewas: number;
  payment_provider: 'moolre' | 'paystack' | 'stripe';
  payment_reference: string;
  message: string | null;
  created_at: string;
}

export type CreatorPayoutStatus = 'pending' | 'processing' | 'paid' | 'rejected';

export interface CreatorPayoutRequest {
  id: string;
  creator_id: string;
  amount_pesewas: number;
  momo_network: 'MTN' | 'VODAFONE' | 'AIRTELTIGO';
  momo_number: string;
  account_name: string;
  status: CreatorPayoutStatus;
  admin_note: string | null;
  paid_reference: string | null;
  processed_by: string | null;
  created_at: string;
  processed_at: string | null;
  creator?: {
    id: string;
    display_name: string | null;
    avatar_url: string | null;
  } | null;
}

export interface Subscription {
  id: string;
  user_id: string;
  tier: string;
  status: string;
  paystack_reference: string | null;
  started_at: string;
  expires_at: string | null;
  created_at: string;
}

export interface AdConfig {
  frequency: number;
  skipDelay: number;
}

export interface AuthState {
  user: { id: string; email: string } | null;
  tier: UserTier;
  loading: boolean;
}
