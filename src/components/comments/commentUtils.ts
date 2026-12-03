import type { CommentWithAuthor } from '@/hooks/useComments';

/** Formats an ISO timestamp into a compact relative time string. */
export function timeAgo(iso: string): string {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-GH', { month: 'short', day: 'numeric' });
}

/** Groups flat comments into top-level threads and chronologically sorted replies. */
export function buildCommentThreads(comments: CommentWithAuthor[]) {
  const byId = new Map<string, CommentWithAuthor>();
  for (const c of comments) {
    byId.set(c.id, c);
  }

  // Chronological order (oldest first) helps match legacy @mention replies to earlier comments
  const chronological = [...comments].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );

  const immediateParentId = new Map<string, string>();
  for (let i = 0; i < chronological.length; i++) {
    const c = chronological[i];
    if (c.parent_id && byId.has(c.parent_id) && c.parent_id !== c.id) {
      immediateParentId.set(c.id, c.parent_id);
      continue;
    }
    if (c.text.startsWith('@')) {
      for (let j = i - 1; j >= 0; j--) {
        const candidate = chronological[j];
        const prefix = `@${candidate.author.display_name} `;
        if (c.text.startsWith(prefix)) {
          immediateParentId.set(c.id, candidate.id);
          break;
        }
      }
    }
  }

  const resolveRootId = (id: string): string => {
    const visited = new Set<string>([id]);
    let curr = id;
    while (immediateParentId.has(curr)) {
      const next = immediateParentId.get(curr)!;
      if (visited.has(next) || !byId.has(next)) break;
      visited.add(next);
      curr = next;
    }
    return curr;
  };

  const topLevel: CommentWithAuthor[] = [];
  const repliesByRoot = new Map<string, CommentWithAuthor[]>();

  for (const c of comments) {
    const rootId = resolveRootId(c.id);
    if (rootId === c.id) {
      topLevel.push(c);
    } else {
      const list = repliesByRoot.get(rootId) ?? [];
      list.push(c);
      repliesByRoot.set(rootId, list);
    }
  }

  for (const [rootId, list] of repliesByRoot.entries()) {
    list.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    repliesByRoot.set(rootId, list);
  }

  return { topLevel, repliesByRoot };
}
