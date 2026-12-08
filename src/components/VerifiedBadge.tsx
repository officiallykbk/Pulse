import { BadgeCheck } from 'lucide-react';
import { isVerifiedBadgesEnabled } from '@/config/features';

interface VerifiedBadgeProps {
  className?: string;
}

/** Subtle verified creator checkmark rendered inline beside creator handles. */
export function VerifiedBadge({ className = 'h-3.5 w-3.5' }: VerifiedBadgeProps) {
  if (!isVerifiedBadgesEnabled()) return null;
  return (
    <BadgeCheck
      aria-label="Verified creator"
      className={`inline-block shrink-0 fill-sky-400/20 text-sky-400 ${className}`}
    />
  );
}
