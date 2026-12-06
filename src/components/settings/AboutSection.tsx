import { Info } from 'lucide-react';
import { APP_IDENTITY } from '@/config/appIdentity';

interface AboutSectionProps {
  onOpenTerms?: () => void;
  onOpenPrivacy?: () => void;
  onOpenSupport?: () => void;
}

/** Information about the application and links to Terms, Privacy Policy, and Support. */
export function AboutSection({ onOpenTerms, onOpenPrivacy, onOpenSupport }: AboutSectionProps) {
  return (
    <>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-white/40">About</h2>
      <div className="mb-6 rounded-card bg-surface-raised px-4 py-4">
        <div className="mb-3 flex items-center gap-3">
          <Info className="h-5 w-5 text-white/60" />
          <div>
            <p className="text-sm font-medium text-white">{APP_IDENTITY.name}</p>
            <p className="text-xs text-white/40">{APP_IDENTITY.tagline}</p>
          </div>
        </div>
        <div className="space-y-1 border-t border-white/5 pt-3">
          <a
            href="/terms"
            onClick={(e) => {
              if (onOpenTerms) {
                e.preventDefault();
                onOpenTerms();
              }
            }}
            className="block py-1.5 text-sm text-white/70 transition-colors active:text-white"
          >
            Terms of Service
          </a>
          <a
            href="/privacy"
            onClick={(e) => {
              if (onOpenPrivacy) {
                e.preventDefault();
                onOpenPrivacy();
              }
            }}
            className="block py-1.5 text-sm text-white/70 transition-colors active:text-white"
          >
            Privacy Policy
          </a>
          {onOpenSupport && (
            <a
              href="/?screen=support"
              onClick={(e) => {
                e.preventDefault();
                onOpenSupport();
              }}
              className="block py-1.5 text-sm text-white/70 transition-colors active:text-white"
            >
              Help &amp; Feedback
            </a>
          )}
          <a
            href={`mailto:${APP_IDENTITY.supportEmail}`}
            className="block py-1.5 text-sm text-white/70 transition-colors active:text-white"
          >
            Contact Support
          </a>
        </div>
      </div>
    </>
  );
}
