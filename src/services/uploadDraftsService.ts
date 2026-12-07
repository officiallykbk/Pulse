import type { VideoVisibility } from '@/types';

export interface UploadDraft {
  id: string;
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
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(drafts.slice(0, MAX_DRAFTS)));
  } catch {
    // Ignore storage quota errors
  }
}

export async function listUploadDrafts(): Promise<UploadDraft[]> {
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
      return rows.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    } catch {
      // Fall back to localStorage below
    }
  }
  return readFallbackDrafts().sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export async function saveUploadDraft(
  draft: Omit<UploadDraft, 'id' | 'updatedAt'> & { id?: string }
): Promise<UploadDraft> {
  const record: UploadDraft = {
    ...draft,
    id: draft.id || crypto.randomUUID(),
    updatedAt: new Date().toISOString(),
  };

  if (canUseIndexedDb()) {
    try {
      const db = await openDraftsDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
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
  writeFallbackDrafts([record, ...existing]);
  return record;
}

export async function deleteUploadDraft(draftId: string): Promise<void> {
  if (canUseIndexedDb()) {
    try {
      const db = await openDraftsDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(draftId);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return;
    } catch {
      // Fall back to localStorage below
    }
  }

  const remaining = readFallbackDrafts().filter((item) => item.id !== draftId);
  writeFallbackDrafts(remaining);
}
