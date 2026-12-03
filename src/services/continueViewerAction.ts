import { supabase } from '@/services/supabase';

/** Continue an explicit pre-sign-in choice without toggling an existing choice off. */
export async function continueViewerAction(action: 'like' | 'follow' | 'save', targetId: string) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Sign in to continue.');
  if (action === 'follow' && user.id === targetId) throw new Error('You cannot follow your own account.');
  const table = action === 'like' ? 'likes' : action === 'follow' ? 'follows' : 'saved_videos';
  const row = action === 'follow'
    ? { follower_id: user.id, following_id: targetId }
    : { user_id: user.id, video_id: targetId };
  const { data, error } = await supabase.from(table).upsert(row, {
    onConflict: action === 'follow' ? 'follower_id,following_id' : 'user_id,video_id',
    ignoreDuplicates: true,
  }).select('*');
  if (error) throw new Error(error.message);
  return { added: Boolean(data?.length) };
}
