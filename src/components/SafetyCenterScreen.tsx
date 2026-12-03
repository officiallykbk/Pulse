import { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock3, Flag, Loader2, ShieldCheck } from 'lucide-react';
import { supabase } from '@/services/supabase';
import { getLocalSafetyReceipts, type LocalSafetyReceipt } from '@/services/reportService';
import { SAFETY_CATEGORY_OPTIONS, normalizeSafetyCategory, type SafetyCategory, type SafetyTargetType } from '@/types/safety';

interface SafetyCenterScreenProps {
  onBack: () => void;
}

interface UserSafetyReport {
  id: string;
  public_reference: string | null;
  target_type: SafetyTargetType | null;
  category_code: SafetyCategory | null;
  reason: string;
  status: string;
  created_at: string;
}

function statusCopy(status: string): { label: string; detail: string } {
  if (status === 'reviewed') return {
    label: 'Reviewed',
    detail: 'The safety team completed its review and took action where Pulse rules were violated.',
  };
  if (status === 'dismissed') return {
    label: 'Review complete',
    detail: 'The available information did not establish a violation. You can still block or hide the account or content.',
  };
  return {
    label: 'Received',
    detail: 'The report is in the safety review queue. The reported account is not told who submitted it.',
  };
}

function categoryLabel(category: string): string {
  const normalized = normalizeSafetyCategory(category);
  return SAFETY_CATEGORY_OPTIONS.find((option) => option.value === normalized)?.label || 'Safety concern';
}

/** Reporter-facing receipt and status history. Guest receipts remain local to this device. */
export function SafetyCenterScreen({ onBack }: SafetyCenterScreenProps) {
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [reports, setReports] = useState<UserSafetyReport[]>([]);
  const [localReceipts, setLocalReceipts] = useState<LocalSafetyReceipt[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLocalReceipts(getLocalSafetyReceipts());
    void supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!active) return;
      setSignedIn(Boolean(user));
      if (!user) {
        setLoading(false);
        return;
      }
      const { data, error: loadError } = await supabase
        .from('reports')
        .select('id, public_reference, target_type, category_code, reason, status, created_at')
        .eq('reporter_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50);
      if (!active) return;
      if (loadError) setError('Report status is temporarily unavailable. Your saved references are still shown below.');
      else setReports((data ?? []) as UserSafetyReport[]);
      setLoading(false);
    }).catch(() => {
      if (!active) return;
      setError('Report status is temporarily unavailable.');
      setLoading(false);
    });
    return () => { active = false; };
  }, []);

  const serverReferences = new Set(reports.map((report) => report.public_reference).filter(Boolean));
  const deviceOnlyReceipts = localReceipts.filter((receipt) => !serverReferences.has(receipt.reference));
  const empty = !loading && reports.length === 0 && deviceOnlyReceipts.length === 0;

  return (
    <div
      className="h-full overflow-y-auto overscroll-y-contain bg-black px-4 pb-24 text-white"
      style={{ paddingTop: 'max(1.5rem, env(safe-area-inset-top))' }}
    >
      <div className="mx-auto max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-surface-raised"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h1 className="text-xl font-bold">Safety and Reports</h1>
            <p className="text-xs text-white/40">Receipts and review status</p>
          </div>
        </div>

        <div className="mb-5 rounded-2xl border border-accent/15 bg-accent/[0.06] p-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
            <div>
              <p className="text-sm font-semibold">Your report is private</p>
              <p className="mt-1 text-xs leading-5 text-white/55">
                The reported account is not told who submitted a report. Pulse may limit the details it shares about another account's outcome.
              </p>
            </div>
          </div>
        </div>

        {error && <p className="mb-4 rounded-xl bg-warning/10 px-3 py-2 text-xs text-warning">{error}</p>}

        {loading ? (
          <div className="flex h-32 items-center justify-center rounded-2xl bg-surface-raised">
            <Loader2 className="h-5 w-5 animate-spin text-white/40" />
          </div>
        ) : empty ? (
          <div className="rounded-2xl bg-surface-raised px-6 py-10 text-center">
            <Flag className="mx-auto h-8 w-8 text-white/30" />
            <p className="mt-3 text-sm font-semibold">No reports on this device</p>
            <p className="mt-1 text-xs leading-5 text-white/40">When you submit a safety report, its reference appears here.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {reports.map((report) => (
              <ReportStatusCard
                key={report.id}
                reference={report.public_reference || report.id}
                category={report.category_code || report.reason}
                targetType={report.target_type || 'video'}
                status={report.status}
                submittedAt={report.created_at}
              />
            ))}
            {deviceOnlyReceipts.map((receipt) => (
              <ReportStatusCard
                key={receipt.reference}
                reference={receipt.reference}
                category={receipt.category}
                targetType={receipt.targetType}
                status="open"
                submittedAt={receipt.submittedAt}
                deviceOnly={!signedIn}
              />
            ))}
          </div>
        )}

        {!signedIn && (
          <p className="mt-4 text-center text-[11px] leading-5 text-white/35">
            Guest receipts are stored only on this device. Signing in before a future report allows live status updates across devices.
          </p>
        )}
      </div>
    </div>
  );
}

function ReportStatusCard({
  reference,
  category,
  targetType,
  status,
  submittedAt,
  deviceOnly = false,
}: {
  reference: string;
  category: string;
  targetType: SafetyTargetType;
  status: string;
  submittedAt: string;
  deviceOnly?: boolean;
}) {
  const copy = statusCopy(status);
  const completed = status === 'reviewed' || status === 'dismissed';
  return (
    <article className="rounded-2xl border border-white/[0.06] bg-surface-raised p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-white">{categoryLabel(category)}</p>
          <p className="mt-1 font-mono text-[11px] text-white/45">{reference}</p>
        </div>
        <span className={`flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[10px] font-semibold ${completed ? 'bg-success/15 text-success' : 'bg-accent/15 text-accent'}`}>
          {completed ? <CheckCircle2 className="h-3 w-3" /> : <Clock3 className="h-3 w-3" />}
          {copy.label}
        </span>
      </div>
      <p className="mt-3 text-xs leading-5 text-white/55">{copy.detail}</p>
      <div className="mt-3 flex items-center justify-between text-[10px] text-white/30">
        <span className="capitalize">{targetType}{deviceOnly ? ' · this device' : ''}</span>
        <time dateTime={submittedAt}>{new Date(submittedAt).toLocaleDateString()}</time>
      </div>
    </article>
  );
}
