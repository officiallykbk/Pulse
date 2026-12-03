/** An explicit action to continue after this sign-in succeeds. Kept in memory only. */
export interface AuthRequest {
  reason: 'sign-in' | 'upgrade' | 'upload' | 'like' | 'follow' | 'save' | 'comment' | 'settings';
  resume?: () => void | Promise<void>;
}

export type RequireAuth = (request?: AuthRequest) => void;

export const authReasons: Record<AuthRequest['reason'], string> = {
  'sign-in': 'Sign in to your Pulse account.',
  upgrade: 'Sign in to continue to Pro plans.',
  upload: 'Sign in to continue uploading your video.',
  like: 'Sign in to add this video to your likes.',
  follow: 'Sign in to follow this creator.',
  save: 'Sign in to save this video to your account.',
  comment: 'Sign in to continue your comment. You can review it before posting.',
  settings: 'Sign in to manage your account settings.',
};
