import type { VideoVisibility } from '@/types';

export interface UploadDraft {
  id: string;
  ownerId?: string | null;
  title: string;
  description: string;
  visibility: VideoVisibility;
  commentsEnabled: boolean;
  mode: 'file' | 'carousel' | 'url';
  videoUrl: string;
  thumbnailUrl: string;
  duration: string;
  coverTimestamp: number;
  scheduledAt: string;
  updatedAt: string;
}

const DB_NAME = 'pulse_creator_drafts_db';
const STORE_NAME = 'drafts';
const FALLBACK_KEY = 'pulse_upload_drafts_v1';
const MAX_DRAFTS = 15;

function canUseIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function openDraftsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
  });
}

function readFallbackDrafts(): UploadDraft[] {
  try {
    const raw = localStorage.getItem(FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as UploadDraft[]) : [];
  } catch {
    return [];
  }
}

function writeFallbackDrafts(drafts: UploadDraft[]): void {
  try {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(drafts));
  } catch {
    // Ignore storage quota errors
  }
}

function matchesOwner(draft: UploadDraft, userId?: string | null): boolean {
  const normalizedOwner = draft.ownerId ?? null;
  if (!userId) return normalizedOwner === null;
  return normalizedOwner === userId;
}

function sortNewestFirst(rows: UploadDraft[]): UploadDraft[] {
  return [...rows].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

function pruneDraftsForOwner(allDrafts: UploadDraft[], ownerId: string | null): {
  kept: UploadDraft[];
  removedIds: string[];
} {
  const ownerDrafts = sortNewestFirst(
    allDrafts.filter((d) => (d.ownerId ?? null) === ownerId)
  );
  const removedIds = ownerDrafts.slice(MAX_DRAFTS).map((d) => d.id);
  const removedSet = new Set(removedIds);
  return {
    kept: allDrafts.filter((d) => !removedSet.has(d.id)),
    removedIds,
  };
}

export async function listUploadDrafts(userId?: string | null): Promise<UploadDraft[]> {
  if (canUseIndexedDb()) {
    try {
      const db = await openDraftsDb();
      const rows = await new Promise<UploadDraft[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result ?? []) as UploadDraft[]);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return sortNewestFirst(rows.filter((d) => matchesOwner(d, userId)));
    } catch {
      // Fall back to localStorage below
    }
  }
  return sortNewestFirst(readFallbackDrafts().filter((d) => matchesOwner(d, userId)));
}

export async function saveUploadDraft(
  draft: Omit<UploadDraft, 'id' | 'updatedAt'> & { id?: string },
  userId?: string | null
): Promise<UploadDraft> {
  const normalizedOwner = userId ?? draft.ownerId ?? null;
  const record: UploadDraft = {
    ...draft,
    ownerId: normalizedOwner,
    id: draft.id || crypto.randomUUID(),
    updatedAt: new Date().toISOString(),
  };

  if (canUseIndexedDb()) {
    try {
      const db = await openDraftsDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(record);
        const getAllReq = store.getAll();
        getAllReq.onsuccess = () => {
          const allRows = (getAllReq.result ?? []) as UploadDraft[];
          const { removedIds } = pruneDraftsForOwner(allRows, normalizedOwner);
          for (const oldId of removedIds) {
            store.delete(oldId);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return record;
    } catch {
      // Fall back to localStorage below
    }
  }

  const existing = readFallbackDrafts().filter((item) => item.id !== record.id);
  const { kept } = pruneDraftsForOwner([record, ...existing], normalizedOwner);
  writeFallbackDrafts(sortNewestFirst(kept));
  return record;
}

export async function deleteUploadDraft(draftId: string, userId?: string | null): Promise<void> {
  if (canUseIndexedDb()) {
    try {
      const db = await openDraftsDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(draftId);
        getReq.onsuccess = () => {
          const existing = getReq.result as UploadDraft | undefined;
          if (!existing || matchesOwner(existing, userId)) {
            store.delete(draftId);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return;
    } catch {
      // Fall back to localStorage below
    }
  }

  const remaining = readFallbackDrafts().filter(
    (item) => item.id !== draftId || !matchesOwner(item, userId)
  );
  writeFallbackDrafts(remaining);
}
