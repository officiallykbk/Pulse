import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, ChevronLeft, Flag, Loader2, X } from 'lucide-react';
import { useModalNavigation } from '@/hooks/useModalNavigation';
import { submitReport } from '@/services/reportService';
import {
  SAFETY_CATEGORY_OPTIONS,
  type SafetyCategory,
  type SafetyFlags,
  type SafetyReportSource,
  type SafetyReportTarget,
} from '@/types/safety';

interface SafetyReportDialogProps {
  open: boolean;
  target: SafetyReportTarget;
  source: SafetyReportSource;
  title: string;
  onClose: () => void;
  onSubmitted?: (reference?: string) => void;
}

/** Shared low-bandwidth report flow used by every reportable surface. */
export function SafetyReportDialog({
  open,
  target,
  source,
  title,
  onClose: onDismiss,
  onSubmitted,
}: SafetyReportDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = useModalNavigation(open, onDismiss, dialogRef);
  const [category, setCategory] = useState<SafetyCategory | null>(null);
  const [details, setDetails] = useState('');
  const [flags, setFlags] = useState<SafetyFlags>({});
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reference, setReference] = useState<string | undefined>();

  useEffect(() => {
    if (open) return;
    setCategory(null);
    setDetails('');
    setFlags({});
    setSending(false);
    setError(null);
    setReference(undefined);
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const setFlag = (key: keyof SafetyFlags, checked: boolean) => {
    setFlags((current) => ({ ...current, [key]: checked }));
  };

  const handleSubmit = async () => {
    if (!category || sending) return;
    setSending(true);
    setError(null);
    const result = await submitReport({
      target,
      category,
      source,
      details: details.trim() || null,
      flags: {
        ...flags,
        childMayBeInvolved: category === 'child_safety' || flags.childMayBeInvolved,
      },
    });
    setSending(false);
    if (!result.success) {
      setError(result.error || 'Could not send that report. Please try again.');
      return;
    }
    setReference(result.reference || result.reportId);
    onSubmitted?.(result.reference || result.reportId);
  };

  return createPortal(
    <div className="fixed inset-0 z-[220] flex items-end justify-center sm:items-center" role="presentation">
      <button
        type="button"
        aria-label="Close report dialog"
        onClick={() => void close()}
        className="absolute inset-0 bg-black/80 backdrop-blur-sm"
      />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="safety-report-title"
        className="relative max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-white/10 bg-[#151515] p-4 shadow-2xl sm:rounded-2xl"
        style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom, 0px))' }}
      >
        <button
          type="button"
          onClick={() => void close()}
          aria-label="Close report dialog"
          className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-white/[0.07] text-white/70"
        >
          <X className="h-4 w-4" />
        </button>

        {reference ? (
          <div className="px-2 py-8 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-success" />
            <h2 id="safety-report-title" className="mt-4 text-xl font-bold text-white">Report received</h2>
            <p className="mt-2 text-sm leading-6 text-white/65">
              We will review this against our safety rules. The reported account will not be told who submitted it.
            </p>
            <div className="mx-auto mt-4 max-w-xs rounded-xl bg-white/[0.06] px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-white/40">Reference</p>
              <p className="mt-1 font-mono text-sm font-bold text-white">{reference}</p>
            </div>
            <button
              type="button"
              onClick={() => void close()}
              className="mt-6 w-full rounded-full bg-accent py-3 text-sm font-semibold text-white"
            >
              Done
            </button>
          </div>
        ) : !category ? (
          <>
            <div className="mb-4 pr-12">
              <div className="flex items-center gap-2 text-accent">
                <Flag className="h-4 w-4" />
                <span className="text-xs font-semibold uppercase tracking-wide">Safety report</span>
              </div>
              <h2 id="safety-report-title" className="mt-2 text-lg font-bold text-white">Report {title}</h2>
              <p className="mt-1 text-xs leading-5 text-white/50">Choose the reason that best describes the concern.</p>
            </div>

            <div className="space-y-1">
              {SAFETY_CATEGORY_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setCategory(option.value)}
                  className="w-full rounded-xl px-3 py-3 text-left transition hover:bg-white/[0.06] active:bg-white/10"
                >
                  <span className="block text-sm font-semibold text-white">{option.label}</span>
                  <span className="mt-0.5 block text-[11px] leading-4 text-white/45">{option.description}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                setCategory(null);
                setError(null);
              }}
              className="mb-4 flex items-center gap-1.5 text-xs font-semibold text-white/55 hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
              Change reason
            </button>

            <div className="pr-10">
              <h2 id="safety-report-title" className="text-lg font-bold text-white">
                {SAFETY_CATEGORY_OPTIONS.find((option) => option.value === category)?.label}
              </h2>
              <p className="mt-1 text-xs leading-5 text-white/50">Optional context can help the safety team review this accurately.</p>
            </div>

            {category === 'non_consensual_content' && (
              <div className="mt-4 space-y-2 rounded-xl border border-error/20 bg-error/[0.06] p-3">
                <FlagCheckbox
                  checked={flags.involvesReporter === true}
                  label="This content involves me"
                  onChange={(checked) => setFlag('involvesReporter', checked)}
                />
                <FlagCheckbox
                  checked={flags.privateInformationExposed === true}
                  label="Private or identifying information is exposed"
                  onChange={(checked) => setFlag('privateInformationExposed', checked)}
                />
                <FlagCheckbox
                  checked={flags.childMayBeInvolved === true}
                  label="A child may be involved"
                  onChange={(checked) => setFlag('childMayBeInvolved', checked)}
                />
                <FlagCheckbox
                  checked={flags.immediateRisk === true}
                  label="There is an immediate threat or risk of further harm"
                  onChange={(checked) => setFlag('immediateRisk', checked)}
                />
              </div>
            )}

            {(category === 'child_safety' || category === 'self_harm' || category === 'harassment_threats') && (
              <div className="mt-4 rounded-xl border border-warning/20 bg-warning/[0.06] p-3">
                <FlagCheckbox
                  checked={flags.immediateRisk === true}
                  label="Someone may be in immediate danger"
                  onChange={(checked) => setFlag('immediateRisk', checked)}
                />
              </div>
            )}

            {flags.immediateRisk && (
              <div className="mt-3 flex gap-2 rounded-xl bg-warning/10 p-3 text-xs leading-5 text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p>Pulse cannot provide emergency assistance. If someone is in immediate danger, contact the appropriate local emergency service or a trusted person who can help now.</p>
              </div>
            )}

            <label className="mt-4 block text-xs font-semibold text-white/70" htmlFor="safety-report-details">
              Additional details <span className="font-normal text-white/35">(optional)</span>
            </label>
            <textarea
              id="safety-report-details"
              value={details}
              onChange={(event) => setDetails(event.target.value)}
              rows={4}
              maxLength={4000}
              placeholder="Tell us what happened. Do not include sensitive information unless it is necessary for the review."
              className="mt-2 w-full rounded-xl bg-black/40 px-3 py-3 text-sm text-white outline-none ring-1 ring-white/10 placeholder:text-white/30 focus:ring-accent"
            />

            <p className="mt-3 text-[11px] leading-4 text-white/40">
              Your identity is not shared with the reported account. Submitting does not guarantee removal; the safety team reviews the content against Pulse rules.
            </p>

            {error && <p className="mt-3 rounded-lg bg-error/10 px-3 py-2 text-xs text-error">{error}</p>}

            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={sending}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-full bg-accent py-3 text-sm font-semibold text-white disabled:opacity-50"
            >
              {sending && <Loader2 className="h-4 w-4 animate-spin" />}
              {sending ? 'Sending report…' : 'Submit report'}
            </button>
          </>
        )}
      </div>
    </div>,
    document.body
  );
}

function FlagCheckbox({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-xs leading-5 text-white/75">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 accent-accent"
      />
      <span>{label}</span>
    </label>
  );
}
