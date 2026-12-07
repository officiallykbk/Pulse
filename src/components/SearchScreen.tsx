import { useState } from 'react';
import { ArrowLeft, Film, Hash, Search, Users, X } from 'lucide-react';
import type { CreatorPreview } from '@/components/CreatorChannelScreen';
import { GeneratedAvatar } from '@/components/GeneratedAvatar';
import { VerifiedBadge } from '@/components/VerifiedBadge';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import type { Video } from '@/types';
import { useVideoSearch } from './search/useVideoSearch';
import { SearchResultItem } from './search/SearchResultItem';

interface SearchScreenProps {
  onBack: () => void;
  onPlayVideo: (video: Video, playlist?: Video[]) => void;
  onOpenChannel?: (creator: CreatorPreview) => void;
  onOpenTag?: (tag: string) => void;
}

type SearchTab = 'videos' | 'creators';

export function SearchScreen({ onBack, onPlayVideo, onOpenChannel, onOpenTag }: SearchScreenProps) {
  const [tab, setTab] = useState<SearchTab>('videos');
  const {
    query,
    setQuery,
    results,
    creatorResults = [],
    trendingTags = [],
    trendingVideos = [],
    loading,
    searched,
    searchError,
    clearSearch,
  } = useVideoSearch();

  return (
    <div className="h-full overflow-y-auto overscroll-y-contain bg-black px-4 pt-6 pb-24">
      <div className="mx-auto max-w-md">
        <div className="mb-4 flex items-center gap-3">
          <button
            onClick={onBack}
            aria-label="Go back"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-raised transition-colors active:bg-surface-elevated"
          >
            <ArrowLeft className="h-5 w-5 text-white" />
          </button>
          <h1 className="text-xl font-bold text-white">Search</h1>
        </div>

        <div className="mb-3 flex items-center rounded-lg bg-surface-raised px-3 ring-1 ring-white/10 focus-within:ring-accent">
          <Search className="h-4 w-4 text-white/40" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
            className="w-full bg-transparent px-3 py-3 text-white placeholder-white/30 outline-none"
            placeholder={tab === 'creators' ? 'Search creators...' : 'Search videos...'}
          />
          {query && (
            <button
              onClick={clearSearch}
              aria-label="Clear search"
              className="flex h-6 w-6 items-center justify-center rounded-full bg-white/10"
            >
              <X className="h-3.5 w-3.5 text-white/60" />
            </button>
          )}
        </div>

        {searched && (
          <div className="mb-4 grid grid-cols-2 rounded-xl bg-surface-raised p-1">
            <button
              type="button"
              onClick={() => setTab('videos')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                tab === 'videos' ? 'bg-accent text-white' : 'text-white/60 hover:text-white'
              }`}
            >
              <Film className="h-3.5 w-3.5" />
              Videos
            </button>
            <button
              type="button"
              onClick={() => setTab('creators')}
              className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-colors ${
                tab === 'creators' ? 'bg-accent text-white' : 'text-white/60 hover:text-white'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              Creators
            </button>
          </div>
        )}

        {loading && (
          <div className="flex items-center justify-center py-12">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />
          </div>
        )}

        {!loading && searched && tab === 'videos' && results.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-sm text-white/50">
              {searchError ? 'Search is temporarily unavailable. Try again.' : `No videos found for "${query}"`}
            </p>
          </div>
        )}

        {!loading && searched && tab === 'videos' && results.length > 0 && (
          <div className="space-y-2">
            <p className="mb-2 text-xs text-white/40">{results.length} result{results.length !== 1 ? 's' : ''}</p>
            {results.map((video) => (
              <SearchResultItem
                key={video.id}
                video={video}
                onClick={(video) => onPlayVideo(video, results)}
              />
            ))}
          </div>
        )}

        {!loading && searched && tab === 'creators' && creatorResults.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-sm text-white/50">No creators found for "{query}"</p>
          </div>
        )}

        {!loading && searched && tab === 'creators' && creatorResults.length > 0 && (
          <div className="space-y-2">
            <p className="mb-2 text-xs text-white/40">
              {creatorResults.length} creator{creatorResults.length !== 1 ? 's' : ''}
            </p>
            {creatorResults.map((creator) => {
              const name = creator.display_name?.trim() || 'Pulse creator';
              return (
                <button
                  key={creator.id}
                  type="button"
                  onClick={() =>
                    onOpenChannel?.({
                      id: creator.id,
                      display_name: creator.display_name,
                      avatar_url: creator.avatar_url,
                    })
                  }
                  className="flex w-full items-center gap-3 rounded-xl bg-surface-raised p-3 text-left transition-colors hover:bg-surface-elevated"
                >
                  {creator.avatar_url ? (
                    <img
                      src={resolveMediaUrl(creator.avatar_url)}
                      alt={name}
                      className="h-11 w-11 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <GeneratedAvatar name={name} className="h-11 w-11 shrink-0 text-sm" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="inline-flex max-w-full items-center gap-1 text-sm font-semibold text-white">
                      <span className="truncate">@{name}</span>
                      {creator.is_verified && <VerifiedBadge />}
                    </p>
                    {creator.bio && (
                      <p className="mt-0.5 truncate text-xs text-white/50">{creator.bio}</p>
                    )}
                    <p className="mt-0.5 text-[11px] text-white/35">
                      {creator.follower_count ?? 0} followers · {creator.video_count ?? 0} reels
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {!loading && !searched && (
          <div className="space-y-6 pt-2">
            {trendingTags.length > 0 && (
              <div>
                <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-white/45">
                  Trending Tags
                </h2>
                <div className="flex flex-wrap gap-2">
                  {trendingTags.map((item) => (
                    <button
                      key={item.tag}
                      type="button"
                      onClick={() => (onOpenTag ? onOpenTag(item.tag) : setQuery(item.tag))}
                      className="inline-flex items-center gap-1 rounded-full bg-surface-raised px-3 py-1.5 text-xs font-medium text-white/80 transition-colors hover:bg-surface-elevated hover:text-white"
                    >
                      <Hash className="h-3 w-3 text-white/45" />
                      {item.tag}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {trendingVideos.length > 0 ? (
              <div>
                <h2 className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-white/45">
                  Trending Reels
                </h2>
                <div className="grid grid-cols-3 gap-1.5">
                  {trendingVideos.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => onPlayVideo(v, trendingVideos)}
                      className="group relative aspect-[9/16] overflow-hidden rounded-lg bg-surface-raised"
                    >
                      {v.thumbnail_url ? (
                        <img
                          src={resolveMediaUrl(v.thumbnail_url)}
                          alt={v.title}
                          className="h-full w-full object-cover transition-transform group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <Film className="h-6 w-6 text-white/20" />
                        </div>
                      )}
                      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-1.5 text-left">
                        <p className="truncate text-[10px] font-medium text-white">{v.title}</p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="py-10 text-center">
                <Search className="mx-auto mb-3 h-10 w-10 text-white/15" />
                <p className="text-sm text-white/30">Search titles, descriptions, creators, and tags</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
