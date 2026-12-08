import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SettingsScreen } from '@/components/SettingsScreen';
import { SupportScreen } from '@/components/SupportScreen';
import { ProUpgradeModal } from '@/components/ProUpgradeModal';
import { VideoOptionsSheet } from '@/components/VideoOptionsSheet';
import { TopBar } from '@/components/TopBar';
import { CreatorChannelScreen } from '@/components/CreatorChannelScreen';
import { TermsScreen } from '@/components/TermsScreen';
import { PrivacyScreen } from '@/components/PrivacyScreen';
import { SafetyCenterScreen } from '@/components/SafetyCenterScreen';
import { makeVideo } from '@/test/helpers';
import { APP_IDENTITY } from '@/config/appIdentity';

const state = vi.hoisted(() => ({
  feedbackInserts: [] as Array<Record<string, unknown>>,
  reportInserts: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/services/supabase', () => {
  const from = (table: string) => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      in: () => builder,
      order: () => builder,
      limit: () => builder,
      insert: (payload: Record<string, unknown>) => {
        if (table === 'feedback') state.feedbackInserts.push(payload);
        if (table === 'reports') state.reportInserts.push(payload);
        return {
          then: (resolve: (v: unknown) => void) => resolve({ data: null, error: null }),
        };
      },
      delete: () => builder,
      maybeSingle: async () => ({ data: null, error: null }),
      single: () => builder,
      then: (resolve: (v: unknown) => void) => resolve({ data: null, count: 0, error: null }),
    };
    return builder;
  };

  return {
    supabase: {
      auth: {
        getUser: vi.fn(async () => ({ data: { user: { id: 'user-1', email: 'a@b.c' } }, error: null })),
        getSession: vi.fn(async () => ({ data: { session: { access_token: 't' } }, error: null })),
        onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
        signOut: vi.fn(async () => ({ error: null })),
      },
      from,
      rpc: vi.fn(async () => ({ data: null, error: null })),
      storage: {
        from: () => ({
          upload: vi.fn(async () => ({ data: { path: 'p' }, error: null })),
          getPublicUrl: (path: string) => ({ data: { publicUrl: `https://s/${path}` } }),
        }),
      },
    },
    publicSupabase: {
      from,
    },
  };
});

// ---------- SettingsScreen ----------

describe('SettingsScreen', () => {
  const baseProps = {
    tier: 'free' as const,
    onBack: vi.fn(),
    onRequireAuth: vi.fn(),
    onSignOut: vi.fn(),
    onDeleted: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders playback toggles with correct defaults', () => {
    render(<SettingsScreen {...baseProps} />);
    expect(screen.getByText('Data Saver Mode')).toBeInTheDocument();
    expect(screen.getByText('Auto-play Videos')).toBeInTheDocument();
    const [dataSaver, autoplay] = screen.getAllByRole('checkbox');
    expect(dataSaver).not.toBeChecked();
    expect(autoplay).toBeChecked();
  });

  it('persists a toggle change to localStorage', async () => {
    const user = userEvent.setup();
    render(<SettingsScreen {...baseProps} />);
    const [dataSaver] = screen.getAllByRole('checkbox');
    await user.click(dataSaver);
    expect(dataSaver).toBeChecked();
    expect(JSON.parse(localStorage.getItem(APP_IDENTITY.storageKeys.settings)!)).toMatchObject({
      dataSaver: true,
    });
  });

  it('shows Delete Account confirmation and can cancel it', async () => {
    const user = userEvent.setup();
    render(<SettingsScreen {...baseProps} />);
    await user.click(screen.getByText('Delete Account'));
    expect(screen.getByText('Delete account?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Delete account?')).not.toBeInTheDocument();
  });

  it('includes Terms, Privacy, and Contact links (no dead ends)', () => {
    render(<SettingsScreen {...baseProps} />);
    expect(screen.getByText('Terms of Service').closest('a')).toHaveAttribute('href', '/terms');
    expect(screen.getByText('Privacy Policy').closest('a')).toHaveAttribute('href', '/privacy');
    expect(screen.getByText('Contact Support').closest('a')).toHaveAttribute('href', `mailto:${APP_IDENTITY.supportEmail}`);
  });

  it('navigates back', async () => {
    const user = userEvent.setup();
    render(<SettingsScreen {...baseProps} />);
    await user.click(screen.getByRole('button', { name: 'Go back' }));
    expect(baseProps.onBack).toHaveBeenCalled();
  });
});

// ---------- SupportScreen ----------

describe('SupportScreen', () => {
  beforeEach(() => {
    state.feedbackInserts = [];
    vi.clearAllMocks();
  });

  it('renders the feedback form and FAQ', () => {
    render(<SupportScreen onBack={vi.fn()} />);
    expect(screen.getByPlaceholderText(/tell us what's on your mind/i)).toBeInTheDocument();
    expect(screen.getByText('Frequently Asked')).toBeInTheDocument();
  });

  it('submits feedback to the database with a category', async () => {
    const user = userEvent.setup();
    render(<SupportScreen onBack={vi.fn()} />);
    await user.click(screen.getByText('Bug report'));
    await user.type(screen.getByPlaceholderText(/tell us what's on your mind/i), 'Video will not play');
    await user.click(screen.getByRole('button', { name: 'Send Message' }));
    await waitFor(() => expect(state.feedbackInserts).toHaveLength(1));
    expect(state.feedbackInserts[0]).toMatchObject({
      category: 'bug',
      message: 'Video will not play',
      user_id: 'user-1',
    });
  });

  it('expands and collapses FAQ answers', async () => {
    const user = userEvent.setup();
    render(<SupportScreen onBack={vi.fn()} />);
    await user.click(screen.getByText('Why do I see ads?'));
    expect(screen.getByText(new RegExp(`Ads keep ${APP_IDENTITY.name} free`))).toBeInTheDocument();
    await user.click(screen.getByText('Why do I see ads?'));
    expect(screen.queryByText(new RegExp(`Ads keep ${APP_IDENTITY.name} free`))).not.toBeInTheDocument();
  });

  it('disables send until a message is entered', () => {
    render(<SupportScreen onBack={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Send Message' })).toBeDisabled();
  });
});

// ---------- SafetyCenterScreen ----------

describe('SafetyCenterScreen', () => {
  it('shows locally saved report references and privacy assurance', async () => {
    localStorage.setItem(APP_IDENTITY.storageKeys.safetyReceipts, JSON.stringify([
      {
        reference: 'PS-LOCAL0001',
        targetType: 'video',
        category: 'non_consensual_content',
        submittedAt: '2026-11-21T08:00:00Z',
      },
    ]));

    render(<SafetyCenterScreen onBack={vi.fn()} />);

    expect(await screen.findByText('PS-LOCAL0001')).toBeInTheDocument();
    expect(screen.getByText('Non-consensual content')).toBeInTheDocument();
    expect(screen.getByText('Your report is private')).toBeInTheDocument();
  });
});

// ---------- ProUpgradeModal ----------

describe('ProUpgradeModal', () => {
  const baseProps = {
    open: true,
    email: 'a@b.c',
    tier: 'free' as const,
    onClose: vi.fn(),
    onSuccess: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the GHS 10 monthly price and benefits', () => {
    render(<ProUpgradeModal {...baseProps} />);
    expect(screen.getByText('GHS 10.00 / month')).toBeInTheDocument();
    expect(screen.getByText('Ad-free viewing experience')).toBeInTheDocument();
  });

  it('renders nothing when closed', () => {
    render(<ProUpgradeModal {...baseProps} open={false} />);
    expect(screen.queryByText('Go Pro')).not.toBeInTheDocument();
  });

  it('closes via the close button', async () => {
    const user = userEvent.setup();
    render(<ProUpgradeModal {...baseProps} />);
    // The close button is the only button rendered before the subscribe CTA
    const buttons = screen.getAllByRole('button');
    await user.click(buttons[0]);
    expect(baseProps.onClose).toHaveBeenCalled();
  });
});

// ---------- VideoOptionsSheet (report flow) ----------

describe('VideoOptionsSheet report flow', () => {
  const baseProps = {
    video: makeVideo(),
    open: true,
    saved: false,
    saving: false,
    shareCount: 12,
    shareUrl: 'https://pulse.example/watch/video-1',
    onClose: vi.fn(),
    onSave: vi.fn(),
    onShare: vi.fn(),
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    state.reportInserts = [];
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({
        success: true,
        reportId: 'report-video-1',
        reference: 'PS-VIDEO0001',
      }), { status: 201 })
    );
  });

  it('lists report reasons after opening the report menu', async () => {
    const user = userEvent.setup();
    render(<VideoOptionsSheet {...baseProps} />);
    await user.click(screen.getByText('Report video'));
    expect(screen.getByText('Report this video')).toBeInTheDocument();
    expect(screen.getByText('Non-consensual content')).toBeInTheDocument();
    expect(screen.getByText('Copyright')).toBeInTheDocument();
  });

  it('keeps save and share actions inside the options sheet', async () => {
    const user = userEvent.setup();
    render(<VideoOptionsSheet {...baseProps} />);

    await user.click(screen.getByRole('button', { name: 'Save video' }));
    expect(baseProps.onSave).toHaveBeenCalledOnce();
    expect(baseProps.onClose).toHaveBeenCalledOnce();
  });

  it('copies the public watch URL instead of the raw media URL', async () => {
    const user = userEvent.setup();
    render(<VideoOptionsSheet {...baseProps} />);

    await user.click(screen.getByRole('button', { name: 'Copy video link' }));
    expect(await navigator.clipboard.readText()).toBe(baseProps.shareUrl);
  });

  it('submits the chosen reason through the shared safety intake', async () => {
    const user = userEvent.setup();
    render(<VideoOptionsSheet {...baseProps} />);
    await user.click(screen.getByText('Report video'));
    await user.click(screen.getByText('Spam or misleading content'));
    await user.click(screen.getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByText('Report received')).toBeInTheDocument();
    const request = vi.mocked(globalThis.fetch).mock.calls[0]?.[1];
    expect(JSON.parse(String(request?.body))).toMatchObject({
      target: { type: 'video', id: baseProps.video.id },
      category: 'spam_misleading',
      source: 'video_options',
    });
  });

  it('can change the selected reason without submitting', async () => {
    const user = userEvent.setup();
    render(<VideoOptionsSheet {...baseProps} />);
    await user.click(screen.getByText('Report video'));
    await user.click(screen.getByText('Copyright'));
    await user.click(screen.getByText('Change reason'));
    expect(screen.getByText('Non-consensual content')).toBeInTheDocument();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('captures risk flags for non-consensual content', async () => {
    const user = userEvent.setup();
    render(<VideoOptionsSheet {...baseProps} />);
    await user.click(screen.getByText('Report video'));
    await user.click(screen.getByText('Non-consensual content'));
    await user.click(screen.getByLabelText('This content involves me'));
    await user.click(screen.getByLabelText('A child may be involved'));
    await user.click(screen.getByRole('button', { name: 'Submit report' }));

    const request = vi.mocked(globalThis.fetch).mock.calls[0]?.[1];
    expect(JSON.parse(String(request?.body))).toMatchObject({
      category: 'non_consensual_content',
      flags: { involvesReporter: true, childMayBeInvolved: true },
    });
  });

  it('renders nothing when closed', () => {
    render(<VideoOptionsSheet {...baseProps} open={false} />);
    expect(screen.queryByText('Report video')).not.toBeInTheDocument();
  });
});

// ---------- TopBar ----------

describe('TopBar', () => {
  it('renders an explicit "Go Pro" CTA pill for free and anonymous users', async () => {
    vi.stubEnv('VITE_MONETIZATION_ENABLED', 'true');
    const user = userEvent.setup();
    const onUpgrade = vi.fn();
    render(<TopBar tier="free" onUpgrade={onUpgrade} onSearch={vi.fn()} />);

    const cta = screen.getByRole('button', { name: 'Go Pro' });
    expect(cta).toBeInTheDocument();
    expect(screen.queryByLabelText('Pro Member')).not.toBeInTheDocument();

    await user.click(cta);
    expect(onUpgrade).toHaveBeenCalledOnce();
  });

  it('replaces the upgrade CTA with a PRO status badge next to the logo when tier is pro', () => {
    render(<TopBar tier="pro" onUpgrade={vi.fn()} onSearch={vi.fn()} />);

    expect(screen.getByLabelText('Pro Member')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Go Pro' })).not.toBeInTheDocument();
  });

  it('hides the duplicate upgrade CTA when viewing an ad card (hideUpgrade)', () => {
    render(<TopBar tier="free" onUpgrade={vi.fn()} onSearch={vi.fn()} hideUpgrade />);

    expect(screen.queryByRole('button', { name: 'Go Pro' })).not.toBeInTheDocument();
  });
});

// ---------- CreatorChannelScreen ----------

describe('CreatorChannelScreen', () => {
  it('renders public channel info, videos grid, and plays a selected video', async () => {
    const user = userEvent.setup();
    const onPlayVideo = vi.fn();
    const onBack = vi.fn();
    const video = makeVideo({
      id: 'v-chan-1',
      title: 'Accra Night Vibes',
      uploader_id: 'creator-42',
      like_count: 120,
      view_count: 3400,
    });

    render(
      <CreatorChannelScreen
        creator={{ id: 'creator-42', display_name: 'Nana Yaw', avatar_url: null }}
        currentUserId="viewer-1"
        tier="free"
        feedVideos={[video]}
        onBack={onBack}
        onPlayVideo={onPlayVideo}
        onRequireAuth={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: '@Nana Yaw' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Follow @Nana Yaw' })).toBeInTheDocument();

    const videoTile = await screen.findByRole('listitem', { name: 'Play Accra Night Vibes' });
    await user.click(videoTile);
    expect(onPlayVideo).toHaveBeenCalledWith(expect.objectContaining({ id: 'v-chan-1' }), [expect.objectContaining({ id: 'v-chan-1' })]);

    await user.click(screen.getByRole('button', { name: 'Go back' }));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('allows a viewer to report a creator profile through the shared flow', async () => {
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true, reference: 'PS-PROFILE01' }), { status: 201 })
    );
    const user = userEvent.setup();
    render(
      <CreatorChannelScreen
        creator={{ id: 'creator-42', display_name: 'Nana Yaw', avatar_url: null }}
        currentUserId="viewer-1"
        tier="free"
        feedVideos={[]}
        onBack={vi.fn()}
        onPlayVideo={vi.fn()}
        onRequireAuth={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: 'Report @Nana Yaw' }));
    await user.click(screen.getByText('Impersonation or scam'));
    await user.click(screen.getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByText('PS-PROFILE01')).toBeInTheDocument();

    const request = vi.mocked(globalThis.fetch).mock.calls[0]?.[1];
    expect(JSON.parse(String(request?.body))).toMatchObject({
      target: { type: 'profile', id: 'creator-42' },
      category: 'impersonation_scam',
      source: 'profile_menu',
    });
  });

  it('ensures full-page screens have scrollable root containers inside the fixed device shell', () => {
    const { container: settingsContainer } = render(
      <SettingsScreen
        tier="free"
        onBack={vi.fn()}
        onRequireAuth={vi.fn()}
        onSignOut={vi.fn()}
        onDeleted={vi.fn()}
      />
    );
    expect(settingsContainer.firstElementChild).toHaveClass('h-full', 'overflow-y-auto');

    const { container: supportContainer } = render(<SupportScreen onBack={vi.fn()} />);
    expect(supportContainer.firstElementChild).toHaveClass('h-full', 'overflow-y-auto');

    const { container: termsContainer } = render(<TermsScreen onBack={vi.fn()} />);
    expect(termsContainer.firstElementChild).toHaveClass('h-full', 'overflow-y-auto');

    const { container: privacyContainer } = render(<PrivacyScreen onBack={vi.fn()} />);
    expect(privacyContainer.firstElementChild).toHaveClass('h-full', 'overflow-y-auto');
  });
});
