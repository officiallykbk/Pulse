import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CommentsSheet } from '@/components/CommentsSheet';
import type { CommentWithAuthor } from '@/hooks/useComments';
import { useState } from 'react';
import { AuthScreen } from '@/components/AuthScreen';
import type { AuthRequest } from '@/lib/authIntent';

const state = vi.hoisted(() => ({
  comments: [] as CommentWithAuthor[],
  loading: false,
  loadError: null as string | null,
  posting: false,
  isBanned: false,
  user: { id: 'user-1' } as { id: string } | null,
  reports: [] as Array<Record<string, unknown>>,
  postComment: vi.fn(async () => ({ error: null as string | null })),
  deleteComment: vi.fn(async () => ({ error: null as string | null })),
  toggleHelpful: vi.fn(async () => ({ error: null as string | null })),
  refetch: vi.fn(async () => undefined),
}));

vi.mock('@/hooks/useComments', () => ({
  useComments: vi.fn(() => ({
    comments: state.comments,
    loading: state.loading,
    posting: state.posting,
    error: state.loadError,
    postComment: state.postComment,
    deleteComment: state.deleteComment,
    toggleHelpful: state.toggleHelpful,
    refetch: state.refetch,
  })),
}));

vi.mock('@/services/supabase', () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: state.user }, error: null })),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({ data: { is_banned: state.isBanned, ban_reason: state.isBanned ? 'Repeated abuse' : null } }),
        }),
      }),
      insert: vi.fn(async (payload: Record<string, unknown>) => {
        state.reports.push(payload);
        return { error: null };
      }),
    })),
  },
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const ownComment: CommentWithAuthor = {
  id: 'comment-1',
  video_id: 'video-1',
  user_id: 'user-1',
  text: 'This made my day!',
  created_at: new Date().toISOString(),
  helpfulCount: 0,
  viewerFoundHelpful: false,
  author: { display_name: 'Ama Bright', avatar_url: null },
};

describe('CommentsSheet', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    state.comments = [];
    state.loading = false;
    state.loadError = null;
    state.posting = false;
    state.isBanned = false;
    state.user = { id: 'user-1' };
    state.reports = [];
    state.postComment.mockReset().mockResolvedValue({ error: null });
    state.deleteComment.mockReset().mockResolvedValue({ error: null });
    state.toggleHelpful.mockReset().mockResolvedValue({ error: null });
    state.refetch.mockReset().mockResolvedValue(undefined);
  });

  it('shows the conversation-first empty state', async () => {
    render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);
    await act(async () => undefined);
    expect(screen.getByText('Your take belongs here.')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Share your take…')).toBeInTheDocument();
  });

  it('preserves a guest draft through canceled and successful sign-in, requiring an explicit Post afterward', async () => {
    state.user = null;
    function CommentJourney() {
      const [open, setOpen] = useState(true);
      const [authOpen, setAuthOpen] = useState(false);
      const [request, setRequest] = useState<AuthRequest>();
      const signIn = async () => { state.user = { id: 'user-1' }; return { error: null }; };
      return <>
        <CommentsSheet videoId="video-1" open={open} onClose={() => setOpen(false)} onRequireAuth={(next) => {
          setRequest(next); setAuthOpen(true);
        }} />
        <AuthScreen open={authOpen} onClose={() => setAuthOpen(false)} onSignIn={signIn} onSignUp={signIn} onAuthenticated={() => { void request?.resume?.(); }} />
      </>;
    }
    const user = userEvent.setup();
    render(<CommentJourney />);
    await user.type(screen.getByLabelText('Write a comment'), 'Keep this draft');
    await user.click(screen.getByRole('button', { name: 'Post comment' }));
    expect(screen.getByRole('dialog', { name: 'Create Account' })).toBeVisible();
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create Account' })).not.toBeInTheDocument());
    expect(screen.getByLabelText('Write a comment')).toHaveValue('Keep this draft');
    expect(state.postComment).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Post comment' }));
    await user.type(screen.getByPlaceholderText('you@example.com'), 'viewer@example.test');
    await user.type(screen.getByPlaceholderText('Min 6 characters'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Create Account' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Create Account' })).not.toBeInTheDocument());
    expect(screen.getByLabelText('Write a comment')).toHaveValue('Keep this draft');
    expect(state.postComment).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Post comment' }));
    await waitFor(() => expect(state.postComment).toHaveBeenCalledWith('Keep this draft'));
  });

  it('portals the global sheet to document.body above app navigation', async () => {
    render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);
    await act(async () => undefined);
    const dialog = screen.getByRole('dialog', { name: 'Comments' });
    expect(dialog.closest('.comments-overlay')?.parentElement).toBe(document.body);
    expect(document.body).toHaveClass('pulse-comments-open');
  });

  it('posts a comment and updates the visible count', async () => {
    const user = userEvent.setup();
    const onCommentCountChange = vi.fn();
    render(
      <CommentsSheet
        videoId="video-1"
        open
        onClose={vi.fn()}
        onCommentCountChange={onCommentCountChange}
      />,
    );

    await user.type(screen.getByLabelText('Write a comment'), 'Love this energy');
    await user.click(screen.getByRole('button', { name: 'Post comment' }));

    await waitFor(() => expect(state.postComment).toHaveBeenCalledWith('Love this energy'));
    expect(onCommentCountChange).toHaveBeenCalledWith(1);
  });

  it('asks before deleting an owned comment', async () => {
    state.comments = [ownComment];
    const user = userEvent.setup();
    render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('Ama Bright')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Delete comment' }));
    expect(screen.getByText('Remove this?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(state.deleteComment).toHaveBeenCalledWith('comment-1');
  });

  it('starts an inline reply with an author mention and allows canceling it', async () => {
    state.comments = [ownComment];
    const user = userEvent.setup();
    render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Reply' }));
    expect(screen.getByText('Replying to')).toBeInTheDocument();
    expect(screen.getAllByText('Ama Bright').length).toBeGreaterThan(0);
    expect(screen.getByLabelText('Write a comment')).toHaveValue('@Ama Bright ');

    await user.click(screen.getByRole('button', { name: 'Cancel reply' }));
    expect(screen.queryByText('Replying to')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Write a comment')).toHaveValue('');
  });

  it('lets signed-in viewers mark a comment helpful', async () => {
    state.comments = [{ ...ownComment, user_id: 'another-user', author: { display_name: 'Kojo', avatar_url: null } }];
    const user = userEvent.setup();
    render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Mark comment helpful' }));
    expect(state.toggleHelpful).toHaveBeenCalledWith('comment-1');
  });

  it('submits a typed report with comment, video, and reported-user references', async () => {
    state.comments = [{ ...ownComment, user_id: 'another-user', author: { display_name: 'Kojo', avatar_url: null } }];
    let submitted: Record<string, unknown> | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (String(url).includes('/api/reports/submit')) {
        submitted = JSON.parse(String(init?.body)) as Record<string, unknown>;
      }
      return new Response(JSON.stringify({
        success: true,
        reportId: 'report-comment-1',
        reference: 'PS-COMMENT01',
      }), { status: 201 });
    });
    const user = userEvent.setup();
    render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Comment options' }));
    await user.click(screen.getByRole('button', { name: 'Report comment' }));
    await user.click(screen.getByText('Harassment or threats'));
    await user.click(screen.getByRole('button', { name: 'Submit report' }));
    await screen.findByText('Report received');
    expect(submitted).toMatchObject({
      target: {
        type: 'comment',
        id: 'comment-1',
        ownerId: 'another-user',
        parentId: 'video-1',
      },
      category: 'harassment_threats',
      source: 'comment_menu',
    });
  });

  it('hides an author locally and can restore the hidden comments', async () => {
    state.comments = [{ ...ownComment, user_id: 'another-user', author: { display_name: 'Kojo', avatar_url: null } }];
    const user = userEvent.setup();
    render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);

    await user.click(await screen.findByRole('button', { name: 'Comment options' }));
    await user.click(screen.getByRole('button', { name: 'Hide this person’s comments' }));
    expect(screen.getByText('You’ve hidden these comments')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show comments again' }));
    expect(screen.getByText('Kojo')).toBeInTheDocument();
  });

  it('disables the composer for a suspended account', async () => {
    state.isBanned = true;
    render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);

    expect(await screen.findByText(/Account suspended: Repeated abuse/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Write a comment')).not.toBeInTheDocument();
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    render(<CommentsSheet videoId="video-1" open onClose={onClose} />);
    await act(async () => undefined);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('locks background scrolling and restores the previously focused element on close', async () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();
    const { unmount } = render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);

    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Close comments' })[1]));
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.body.style.overflow).toBe('');
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    trigger.remove();
  });

  it('shows a clear success toast after posting', async () => {
    const user = userEvent.setup();
    const { toast } = await import('sonner');
    render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);

    await user.type(screen.getByLabelText('Write a comment'), 'Love this energy');
    await user.click(screen.getByRole('button', { name: 'Post comment' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Your comment is live.'));
  });

  it('offers a retry when loading fails', async () => {
    state.loadError = 'Comments took a little detour.';
    const user = userEvent.setup();
    render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(state.refetch).toHaveBeenCalledOnce();
  });

  it('nests replies directly under the comment they are replying to and passes parent_id when posting a reply', async () => {
    const parentComment: CommentWithAuthor = {
      id: 'parent-1',
      video_id: 'video-1',
      user_id: 'user-2',
      text: 'First top-level comment',
      created_at: new Date(Date.now() - 120_000).toISOString(),
      helpfulCount: 2,
      viewerFoundHelpful: false,
      author: { display_name: 'Kwame', avatar_url: null },
    };
    const otherTopComment: CommentWithAuthor = {
      id: 'parent-2',
      video_id: 'video-1',
      user_id: 'user-3',
      text: 'Another independent comment',
      created_at: new Date(Date.now() - 60_000).toISOString(),
      helpfulCount: 0,
      viewerFoundHelpful: false,
      author: { display_name: 'Esi', avatar_url: null },
    };
    const replyComment: CommentWithAuthor = {
      id: 'reply-1',
      video_id: 'video-1',
      user_id: 'user-1',
      parent_id: 'parent-1',
      text: '@Kwame Totally agree with you!',
      created_at: new Date(Date.now() - 30_000).toISOString(),
      helpfulCount: 0,
      viewerFoundHelpful: false,
      author: { display_name: 'Ama Bright', avatar_url: null },
    };

    state.comments = [replyComment, otherTopComment, parentComment];
    const user = userEvent.setup();
    render(<CommentsSheet videoId="video-1" open onClose={vi.fn()} />);

    const repliesContainer = await screen.findByTestId('replies-for-parent-1');
    expect(repliesContainer).toBeInTheDocument();
    expect(repliesContainer).toHaveTextContent('@Kwame Totally agree with you!');

    // Clicking Reply on Kwame's comment and submitting passes parent-1 as parentId
    const parentRoot = screen.getByTestId('comment-root-parent-1');
    const replyButtons = parentRoot.querySelectorAll('button');
    const kwameReplyBtn = Array.from(replyButtons).find((btn) => btn.textContent === 'Reply')!;
    await user.click(kwameReplyBtn);

    await user.type(screen.getByLabelText('Write a comment'), 'Second reply here');
    await user.click(screen.getByRole('button', { name: 'Post comment' }));

    await waitFor(() =>
      expect(state.postComment).toHaveBeenCalledWith('@Kwame Second reply here', 'parent-1')
    );
  });
});
