import { CheckCircle2, Flag, Loader2, RefreshCw, Sparkles, XCircle } from 'lucide-react';
import { SAFETY_CATEGORY_OPTIONS } from '@/types/safety';
import type { SafetyReportRecord } from '@/services/adminModeration';

interface AdminReportsTabProps {
  reports: SafetyReportRecord[];
  loading: boolean;
  processingId: string | null;
  runningTriage?: boolean;
  onRunAutoTriage?: () => void;
  onRefresh: () => void;
  onResolve: (report: SafetyReportRecord) => void;
  onDismiss: (report: SafetyReportRecord) => void;
}

const PRIORITY_STYLE: Record<string, string> = {
  P0: 'bg-error/20 text-error',
  P1: 'bg-warning/20 text-warning',
  P2: 'bg-accent/15 text-accent',
  P3: 'bg-white/10 text-white/60',
};

export function AdminReportsTab({
  reports,
  loading,
  processingId,
  runningTriage = false,
  onRunAutoTriage,
  onRefresh,
  onResolve,
  onDismiss,
}: AdminReportsTabProps) {
  return (
    <div className="mt-6 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-white">Safety Reports</h2>
          <p className="mt-0.5 text-[11px] text-white/40">Urgent and oldest reports appear first.</p>
        </div>
        <div className="flex items-center gap-2">
          {onRunAutoTriage && (
            <button
              type="button"
              onClick={onRunAutoTriage}
              disabled={runningTriage}
              className="flex items-center gap-1.5 rounded-lg bg-accent/15 px-3 py-2 text-xs font-semibold text-accent hover:bg-accent/25 disabled:opacity-50"
            >
              {runningTriage ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Run Auto-Triage
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg bg-surface-raised px-3 py-2 text-xs text-white/70 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex h-32 items-center justify-center rounded-2xl bg-surface-raised">
          <Loader2 className="h-5 w-5 animate-spin text-white/40" />
        </div>
      ) : reports.length === 0 ? (
        <div className="rounded-2xl border border-white/5 bg-surface-raised p-8 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-success/60" />
          <p className="mt-2 text-sm font-semibold text-white">No reports waiting</p>
        </div>
      ) : reports.map((report) => {
        const category = SAFETY_CATEGORY_OPTIONS.find((option) => option.value === report.category_code);
        const busy = processingId === report.id;
        return (
          <article key={report.id} className="rounded-xl border border-white/[0.07] bg-surface-raised p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${PRIORITY_STYLE[report.priority || 'P3']}`}>
                    {report.priority || 'P3'}
                  </span>
                  <span className="rounded bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-white/50">
                    {report.target_type || 'legacy'}
                  </span>
                  <span className="text-[10px] text-white/35">{report.is_anonymous ? 'Guest' : 'Signed in'}</span>
                </div>
                <h3 className="mt-2 text-sm font-bold text-white">{category?.label || report.reason}</h3>
                <p className="mt-1 break-all text-[11px] text-white/40">
                  {report.public_reference || report.id} · Target {report.target_id || 'unavailable'}
                </p>
              </div>
              <Flag className="h-4 w-4 shrink-0 text-white/35" />
            </div>

            {report.details && (
              <p className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-black/30 px-3 py-2 text-xs leading-5 text-white/65">
                {report.details}
              </p>
            )}

            <div className="mt-3 flex items-center justify-between gap-3">
              <time className="text-[10px] text-white/35" dateTime={report.created_at}>
                {new Date(report.created_at).toLocaleString()}
              </time>
              {report.status === 'open' ? (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => onDismiss(report)}
                    disabled={busy}
                    className="flex items-center gap-1 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-semibold text-white/55 disabled:opacity-40"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Dismiss
                  </button>
                  <button
                    type="button"
                    onClick={() => onResolve(report)}
                    disabled={busy}
                    className="flex items-center gap-1 rounded-lg bg-success/15 px-2.5 py-1.5 text-[11px] font-semibold text-success disabled:opacity-40"
                  >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    Mark reviewed
                  </button>
                </div>
              ) : (
                <span className="rounded bg-white/[0.06] px-2 py-1 text-[10px] font-semibold uppercase text-white/45">
                  {report.status}
                </span>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
