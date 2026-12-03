import { beforeEach, describe, expect, it, vi } from 'vitest';
import { continueViewerAction } from './continueViewerAction';

const state = vi.hoisted(() => ({
  user: { id: 'viewer' } as { id: string } | null,
  upsert: vi.fn(),
  select: vi.fn(async () => ({ data: [{}], error: null as { message: string } | null })),
  from: vi.fn(),
}));
vi.mock('@/services/supabase', () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: state.user } }) },
  from: state.from,
} }));

describe('continuing a viewer choice after authentication', () => {
  beforeEach(() => {
    state.user = { id: 'viewer' };
    state.upsert.mockReset().mockReturnValue({ select: state.select });
    state.select.mockReset().mockResolvedValue({ data: [{}], error: null });
    state.from.mockReset().mockReturnValue({ upsert: state.upsert });
  });

  it.each(['like', 'save', 'follow'] as const)('continues %s with a duplicate-safe insert, never an inverse toggle', async (action) => {
    await continueViewerAction(action, 'target');
    expect(state.from).toHaveBeenCalledWith(action === 'follow' ? 'follows' : action === 'like' ? 'likes' : 'saved_videos');
    expect(state.upsert).toHaveBeenCalledWith(
      action === 'follow' ? { follower_id: 'viewer', following_id: 'target' } : { user_id: 'viewer', video_id: 'target' },
      expect.objectContaining({ ignoreDuplicates: true }),
    );
  });

  it('requires an authenticated user and prevents following your own account', async () => {
    await expect(continueViewerAction('follow', 'viewer')).rejects.toThrow('own account');
    state.user = null;
    await expect(continueViewerAction('save', 'target')).rejects.toThrow('Sign in');
    expect(state.upsert).not.toHaveBeenCalled();
  });

  it('reports a failed continuation to its caller', async () => {
    state.select.mockResolvedValueOnce({ data: [], error: { message: 'Try again' } });
    await expect(continueViewerAction('like', 'target')).rejects.toThrow('Try again');
  });

  it('distinguishes an existing choice so the caller does not inflate its counter', async () => {
    state.select.mockResolvedValueOnce({ data: [], error: null });
    await expect(continueViewerAction('like', 'target')).resolves.toEqual({ added: false });
  });
});
