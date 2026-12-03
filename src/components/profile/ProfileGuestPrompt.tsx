import { useState } from 'react';
import { LogIn, Settings, User as UserIcon } from 'lucide-react';
import type { Video } from '@/types';
import type { WatchHistoryItem } from '@/hooks/useWatchHistory';
import { VideoListItem } from './VideoListItem';

interface ProfileGuestPromptProps {
  onSignIn: () => void;
  onOpenSettings: () => void;
  savedVideos: Video[];
  history: WatchHistoryItem[];
  loading: boolean;
  onPlayVideo: (video: Video, playlist?: Video[]) => void;
}

/** Guest profile prompt encouraging sign-in or registration. */
export function ProfileGuestPrompt({ onSignIn, onOpenSettings, savedVideos, history, loading, onPlayVideo }: ProfileGuestPromptProps) {
  const [tab, setTab] = useState<'saved' | 'history'>('saved');
  return (
    <div
      className="h-full overflow-y-auto overscroll-y-contain bg-black px-4 pb-24"
      style={{ paddingTop: 'max(2rem, env(safe-area-inset-top))' }}
    >
      <div className="mx-auto max-w-sm">
        <div className="mb-6 flex items-center justify-between">
          <h1 className="text-2xl font-bold text-white">Profile</h1>
          <button type="button" onClick={onOpenSettings} aria-label="Settings" className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-raised">
            <Settings className="h-5 w-5" />
          </button>
        </div>
        <div className="flex flex-col items-center rounded-card bg-surface-raised p-8">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-surface-elevated">
            <UserIcon className="h-8 w-8 text-white/40" />
          </div>
          <h2 className="mb-2 text-lg font-semibold text-white">Not signed in</h2>
          <p className="mb-6 text-center text-sm text-white/50">
            Sign in to upload videos, like content, and get fewer ads
          </p>
          <button
            onClick={onSignIn}
            className="flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3.5 font-semibold text-white transition-colors active:bg-accent-hover"
          >
            <LogIn className="h-5 w-5" />
            Sign In or Register
          </button>
        </div>
        <h2 className="mt-6 text-lg font-semibold">Your videos</h2>
        <p className="mt-1 text-xs leading-relaxed text-white/50">Guest saves and watch history stay on this device for 24 hours. You can save up to 5 videos.</p>
        <div className="my-4 flex gap-2" role="tablist" aria-label="Your videos">
          {(['saved', 'history'] as const).map((item) => (
            <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => setTab(item)}
              className={`min-h-11 rounded-lg px-4 text-sm font-medium ${tab === item ? 'bg-surface-raised text-white' : 'text-white/50'}`}>
              {item === 'saved' ? `Saved (${savedVideos.length})` : `History (${history.length})`}
            </button>
          ))}
        </div>
        {loading ? <p role="status" className="py-6 text-sm text-white/50">Loading your videos…</p> : (
          <div className="space-y-2">
            {tab === 'saved' && savedVideos.map((video) => <VideoListItem key={video.id} video={video} onPlay={() => onPlayVideo(video, savedVideos)} />)}
            {tab === 'history' && history.map((item) => <VideoListItem key={item.video.id} video={item.video} resumeAt={item.completed ? 0 : item.positionSeconds}
              onPlay={() => onPlayVideo(item.video, history.map((entry) => entry.video))} />)}
            {(tab === 'saved' ? !savedVideos.length : !history.length) && <p className="py-6 text-center text-sm text-white/40">
              {tab === 'saved' ? 'Videos you save will appear here.' : 'Videos you watch will appear here.'}
            </p>}
          </div>
        )}
      </div>
    </div>
  );
}
