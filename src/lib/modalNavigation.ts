const HISTORY_KEY = 'pulseModals';

interface ModalVisit {
  id: string;
  dismiss: () => void;
  element: () => HTMLElement | null;
  trigger: HTMLElement | null;
  done?: Promise<void>;
  resolve?: () => void;
}

const visits: ModalVisit[] = [];
const listeners = new Set<() => void>();
let listening = false;
let pausedMedia: HTMLMediaElement[] = [];

function idsInHistory(): string[] {
  const ids: unknown = window.history.state?.[HISTORY_KEY];
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

function publish() { listeners.forEach((listener) => listener()); }

function finish(visit: ModalVisit) {
  if (!visits.includes(visit)) return;
  visits.splice(visits.indexOf(visit), 1);
  if (!visit.done) visit.dismiss();
  publish();
  window.setTimeout(() => {
    if (visit.trigger?.isConnected && !visit.trigger.closest('[hidden]')) visit.trigger.focus();
    if (!visits.length) {
      const mediaToResume = pausedMedia;
      pausedMedia = [];
      mediaToResume.forEach((media) => {
        if (media.isConnected && media.closest('[data-active="true"]')) void media.play()?.catch(() => {});
      });
    }
  }, 0);
  visit.resolve?.();
}

function onPopState() {
  const ids = idsInHistory();
  for (const visit of [...visits].reverse()) {
    if (!ids.includes(visit.id)) finish(visit);
  }
  // Forward/reload never reopens a dismissed form or payment prompt.
  if (ids.some((id) => !visits.some((visit) => visit.id === id))) {
    window.history.replaceState({ ...window.history.state, [HISTORY_KEY]: visits.map((visit) => visit.id) }, '');
  }
}

function onKeyDown(event: KeyboardEvent) {
  const top = visits[visits.length - 1];
  if (!top) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopImmediatePropagation();
    void close(top);
  } else if (event.key === 'Tab') {
    const element = top.element();
    const focusable = Array.from(element?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]',
    ) ?? []).filter((node) => !node.closest('[hidden]'));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (first && (!element?.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last))) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }
}

function close(visit: ModalVisit): Promise<void> {
  if (!visits.includes(visit)) return Promise.resolve();
  if (visit.done) return visit.done;
  if (visits[visits.length - 1] !== visit) {
    return close(visits[visits.length - 1]).then(() => close(visit));
  }
  visit.done = new Promise((resolve) => { visit.resolve = resolve; });
  visit.dismiss();
  if (idsInHistory().includes(visit.id)) window.history.back();
  else finish(visit);
  return visit.done;
}

/** Modal history contains opaque IDs only; drafts, credentials and payment data never enter it. */
export const modalNavigation = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  isOpen: () => visits.length > 0,
  register(dismiss: () => void, element: () => HTMLElement | null) {
    if (!listening) {
      window.addEventListener('popstate', onPopState);
      window.addEventListener('keydown', onKeyDown, true);
      document.addEventListener('play', (event) => {
        if (visits.length && event.target instanceof HTMLMediaElement) event.target.pause();
      }, true);
      listening = true;
    }
    const visit: ModalVisit = {
      id: crypto.randomUUID(), dismiss, element,
      trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    };
    if (!visits.length) {
      // A closing dialog can hand off to another before its resume timer fires.
      // Retain the original playback intent across that transition.
      pausedMedia = [...new Set([...pausedMedia, ...Array.from(document.querySelectorAll('video')).filter((video) => !video.paused)])];
      pausedMedia.forEach((media) => media.pause());
    }
    visits.push(visit);
    window.history.pushState({ ...window.history.state, [HISTORY_KEY]: visits.map((item) => item.id) }, '');
    publish();
    const focusTimer = window.setTimeout(() => element()?.querySelector<HTMLElement>('button, input, textarea')?.focus(), 0);
    return {
      close: () => close(visit),
      dispose: () => {
        window.clearTimeout(focusTimer);
        if (!visits.includes(visit) || visit.done) return;
        // The owner has already closed or unmounted; do not invoke its state setter again.
        visit.dismiss = () => {};
        void close(visit);
      },
    };
  },
  closeTop() {
    const top = visits[visits.length - 1];
    return top ? close(top) : Promise.resolve();
  },
  afterClosing(action: () => void) {
    if (!visits.length) { action(); return; }
    void (async () => {
      while (visits.length) await close(visits[visits.length - 1]);
      action();
    })();
  },
  withoutModals(state: Record<string, unknown> | null) {
    return { ...state, [HISTORY_KEY]: [] };
  },
};
