import { useCallback, useEffect, useRef, useState } from 'react';
import type { CreatorPreview } from '@/components/CreatorChannelScreen';
import type { Video } from '@/types';
import { modalNavigation } from '@/lib/modalNavigation';

export type MainView = 'home' | 'upload' | 'inbox' | 'profile';
export type View =
  | MainView
  | 'search'
  | 'channel'
  | 'watch'
  | 'sound'
  | 'tag'
  | 'studio'
  | 'settings'
  | 'safety'
  | 'support'
  | 'editProfile'
  | 'admin'
  | 'terms'
  | 'privacy';
type Destination =
  | { view: 'channel'; creator: CreatorPreview }
  | { view: 'watch'; videoId: string; playlist?: Video[] }
  | { view: 'sound'; audioTrackId: string; audioTitle?: string | null }
  | { view: 'tag'; tag: string }
  | { view: Exclude<View, 'channel' | 'watch' | 'sound' | 'tag'> };

export type NavigationEntry = Destination & { key: string; mainView: MainView; videoId?: string };
const HISTORY_KEY = 'pulseNavigation';
const VIEWS: View[] = [
  'home',
  'upload',
  'inbox',
  'profile',
  'search',
  'channel',
  'watch',
  'sound',
  'tag',
  'studio',
  'settings',
  'safety',
  'support',
  'editProfile',
  'admin',
  'terms',
  'privacy',
];

function entry(destination: Destination, mainView: MainView = 'home'): NavigationEntry {
  return { ...destination, mainView, key: crypto.randomUUID() };
}

function readHistory(): NavigationEntry[] | null {
  const saved: unknown = window.history.state?.[HISTORY_KEY];
  if (!Array.isArray(saved) || !saved.length) return null;
  if (!saved.every((item) => item && typeof item.key === 'string' && VIEWS.includes(item.view)
    && ['home', 'upload', 'inbox', 'profile'].includes(item.mainView)
    && (item.videoId === undefined || typeof item.videoId === 'string')
    && (item.view !== 'watch' || typeof item.videoId === 'string')
    && (item.view !== 'channel' || typeof item.creator?.id === 'string')
    && (item.view !== 'sound' || typeof item.audioTrackId === 'string')
    && (item.view !== 'tag' || typeof item.tag === 'string'))) return null;
  return saved as NavigationEntry[];
}

function initialEntries(): NavigationEntry[] {
  const saved = readHistory();
  if (saved) return saved;
  const url = new URL(window.location.href);
  const home = entry({ view: 'home' });
  const videoId = url.searchParams.get('v') || url.pathname.match(/^\/watch\/([\w-]+)\/?$/)?.[1];
  const creatorId = url.searchParams.get('channel');
  const soundId = url.searchParams.get('sound');
  const tagParam = url.searchParams.get('tag')?.replace(/^#/, '').trim().toLowerCase();
  if (videoId) return [home, entry({ view: 'watch', videoId })];
  if (creatorId) return [home, entry({ view: 'channel', creator: { id: creatorId } })];
  if (soundId) return [home, entry({ view: 'sound', audioTrackId: soundId })];
  if (tagParam) return [home, entry({ view: 'tag', tag: tagParam })];
  const view = url.searchParams.get('screen') || url.pathname.slice(1);
  if (view === 'profile' || view === 'upload' || view === 'inbox') return [entry({ view }, view)];
  if (VIEWS.includes(view as View) && !['home', 'watch', 'channel', 'sound', 'tag'].includes(view)) {
    const parent = ['studio', 'settings', 'safety', 'support', 'editProfile', 'admin', 'terms', 'privacy'].includes(view) ? 'profile' : 'home';
    return [entry({ view: parent }, parent), entry({ view: view as Exclude<View, 'watch' | 'channel' | 'sound' | 'tag'> }, parent)];
  }
  return [home];
}

function routeUrl(current: NavigationEntry): string {
  if (current.view === 'watch') return `/?v=${encodeURIComponent(current.videoId)}`;
  if (current.view === 'channel') return `/?channel=${encodeURIComponent(current.creator.id)}`;
  if (current.view === 'sound') return `/?sound=${encodeURIComponent(current.audioTrackId)}`;
  if (current.view === 'tag') return `/?tag=${encodeURIComponent(current.tag)}`;
  if (current.view === 'home') return '/';
  return `/?screen=${current.view}`;
}

function saveHistory(entries: NavigationEntry[], mode: 'push' | 'replace') {
  // Keep only route identities in browser history. Media lists remain in memory.
  const routes = entries.map((item) => item.view === 'watch' ? { ...item, playlist: undefined } : item);
  const state = { ...modalNavigation.withoutModals(window.history.state), [HISTORY_KEY]: routes };
  window.history[mode === 'push' ? 'pushState' : 'replaceState'](state, '', routeUrl(entries[entries.length - 1]));
}

/** Each screen visit owns its parent and playback position; screens never guess where Back goes. */
export function useNavigation() {
  const [entries, setEntries] = useState(initialEntries);
  const entriesRef = useRef(entries);
  const cache = useRef(new Map(entries.map((item) => [item.key, item])));
  const tabEntries = useRef(new Map<MainView, NavigationEntry>());
  const currentKey = entries[entries.length - 1].key;

  const commit = useCallback((next: NavigationEntry[], mode: 'push' | 'replace') => {
    entriesRef.current = next;
    next.forEach((item) => {
      cache.current.set(item.key, item);
      if (item.view === item.mainView) tabEntries.current.set(item.mainView, item);
    });
    saveHistory(next, mode);
    setEntries(next);
  }, []);

  useEffect(() => {
    // Bootstrap a real parent entry for direct video/channel links.
    const initial = entriesRef.current;
    initial.forEach((item) => {
      if (item.view === item.mainView) tabEntries.current.set(item.mainView, item);
    });
    if (!readHistory() && initial.length > 1) {
      saveHistory(initial.slice(0, -1), 'replace');
      saveHistory(initial, 'push');
    } else saveHistory(initial, 'replace');

    const onPopState = () => {
      const next = (readHistory() ?? initialEntries()).map((item) => cache.current.get(item.key) ?? item);
      if (next.length === entriesRef.current.length && next.every((item, index) => item.key === entriesRef.current[index].key)) return;
      entriesRef.current = next;
      setEntries(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const push = useCallback((destination: Destination) => {
    modalNavigation.afterClosing(() => {
      const current = entriesRef.current;
      commit([...current, entry(destination, current[current.length - 1].mainView)], 'push');
    });
  }, [commit]);

  const back = useCallback(() => {
    if (modalNavigation.isOpen()) { void modalNavigation.closeTop(); return; }
    if (entriesRef.current.length > 1) window.history.back();
    else commit([entry({ view: 'home' })], 'replace');
  }, [commit]);

  const selectTab = useCallback((view: MainView) => {
    modalNavigation.afterClosing(() => {
      const current = entriesRef.current;
      if (current.length === 1 && current[0].view === view) return;
      const target = tabEntries.current.get(view) ?? entry({ view }, view);
      commit([target], 'push');
    });
  }, [commit]);

  const rememberVideo = useCallback((videoId: string) => {
    const current = entriesRef.current;
    const last = current[current.length - 1];
    if (last.key !== currentKey || last.videoId === videoId) return;
    const updated = { ...last, videoId };
    const next = [...current.slice(0, -1), updated];
    entriesRef.current = next;
    cache.current.set(updated.key, updated);
    if (updated.view === 'home') tabEntries.current.set('home', updated);
    const modalIds = window.history.state?.pulseModals;
    saveHistory(next, 'replace');
    if (modalIds?.length) window.history.replaceState({ ...window.history.state, pulseModals: modalIds }, '');
  }, [currentKey]);

  const filterWatchPlaylist = useCallback((predicate: (video: Video) => boolean) => {
    const current = entriesRef.current;
    const last = current[current.length - 1];
    if (last?.view !== 'watch') return;

    const currentPlaylist = last.playlist ?? [];
    if (currentPlaylist.length === 0) {
      back();
      return;
    }

    const filtered = currentPlaylist.filter(predicate);
    if (filtered.length === 0) {
      back();
      return;
    }

    const nextVideoId = filtered.some((v) => v.id === last.videoId) ? last.videoId : filtered[0].id;
    const updated: NavigationEntry = { ...last, videoId: nextVideoId, playlist: filtered };
    const next = [...current.slice(0, -1), updated];
    entriesRef.current = next;
    cache.current.set(updated.key, updated);
    setEntries(next);
  }, [back]);

  return { entries, current: entries[entries.length - 1], parent: entries[entries.length - 2], push, back, selectTab, rememberVideo, filterWatchPlaylist };
}

export function backLabel(parent?: NavigationEntry): string {
  if (parent?.view === 'channel') return `Back to ${parent.creator.display_name ? `@${parent.creator.display_name}'s ` : ''}channel`;
  if (parent?.view === 'search') return 'Back to search';
  if (parent?.view === 'sound') return 'Back to sound';
  if (parent?.view === 'tag') return `Back to #${parent.tag}`;
  if (parent?.view === 'inbox') return 'Back to inbox';
  if (parent?.view === 'profile') return 'Back to profile';
  if (parent?.view === 'watch') return 'Back to video';
  return 'Back to For You';
}
