import { Search, X, ArrowLeft } from 'lucide-react';
import type { Video } from '@/types';
import { useVideoSearch } from './search/useVideoSearch';
import { SearchResultItem } from './search/SearchResultItem';

interface SearchScreenProps {
  onBack: () => void;
  onPlayVideo: (video: Video, playlist?: Video[]) => void;
}

export function SearchScreen({ onBack, onPlayVideo }: SearchScreenProps) {
  const {
    query,
    setQuery,
    results,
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

        <div className="mb-4 flex items-center rounded-lg bg-surface-raised px-3 ring-1 ring-white/10 focus-within:ring-accent">
          <Search className="h-4 w-4 text-white/40" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
            className="w-full bg-transparent px-3 py-3 text-white placeholder-white/30 outline-none"
            placeholder="Search videos..."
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

        {loading && (
          <div className="flex items-center justify-center py-12">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />
          </div>
        )}

        {!loading && searched && results.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-sm text-white/50">{searchError ? 'Search is temporarily unavailable. Try again.' : `No videos found for "${query}"`}</p>
          </div>
        )}

        {!loading && results.length > 0 && (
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

        {!loading && !searched && (
          <div className="py-12 text-center">
            <Search className="mx-auto mb-3 h-10 w-10 text-white/15" />
            <p className="text-sm text-white/30">Search titles, descriptions, and tags</p>
          </div>
        )}
      </div>
    </div>
  );
}
