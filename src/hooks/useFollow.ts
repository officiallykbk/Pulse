import { useState, useEffect, useCallback, useRef, type SetStateAction } from 'react';
import { supabase } from '@/services/supabase';

export function useFollow(targetId: string | null | undefined, authKey?: string) {
  const [following, setFollowingState] = useState(false);
  const mutationVersion = useRef(0);
  const setFollowing = useCallback((value: SetStateAction<boolean>) => {
    mutationVersion.current += 1;
    setFollowingState(value);
  }, []);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!targetId) {
      setFollowingState(false);
      return;
    }
    let cancelled = false;
    const version = mutationVersion.current;
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) { if (version === mutationVersion.current) setFollowingState(false); return; }
      const { data } = await supabase
        .from('follows')
        .select('id')
        .eq('follower_id', user.id)
        .eq('following_id', targetId)
        .maybeSingle();
      if (!cancelled && version === mutationVersion.current) setFollowingState(!!data);
    })();
    return () => { cancelled = true; };
  }, [targetId, authKey]);

  const toggleFollow = useCallback(async (): Promise<{ error: string | null }> => {
    if (!targetId) return { error: 'No creator to follow' };
    setBusy(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setBusy(false);
      return { error: 'Sign in to follow creators' };
    }
    if (following) {
      const { error } = await supabase
        .from('follows')
        .delete()
        .eq('follower_id', user.id)
        .eq('following_id', targetId);
      if (!error) setFollowing(false);
      setBusy(false);
      return { error: error?.message ?? null };
    }
    const { error } = await supabase
      .from('follows')
      .insert({ follower_id: user.id, following_id: targetId });
    if (!error) setFollowing(true);
    setBusy(false);
    return { error: error?.message ?? null };
  }, [targetId, following, setFollowing]);

  return { following, busy, toggleFollow, setFollowing };
}
