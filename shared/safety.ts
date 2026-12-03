export const SAFETY_CATEGORY_CODES = [
  'non_consensual_content',
  'child_safety',
  'harassment_threats',
  'hate_abuse',
  'privacy_doxxing',
  'self_harm',
  'graphic_violence',
  'impersonation_scam',
  'spam_misleading',
  'copyright',
  'other',
] as const;

export type SafetyCategory = (typeof SAFETY_CATEGORY_CODES)[number];

export type SafetyTargetType = 'video' | 'comment' | 'profile' | 'ad';

export type SafetyReportSource =
  | 'video_options'
  | 'comment_menu'
  | 'profile_menu'
  | 'ad_menu'
  | 'support'
  | 'external_form';

export interface SafetyReportTarget {
  type: SafetyTargetType;
  id: string;
  ownerId?: string | null;
  parentId?: string | null;
}

export interface SafetyFlags {
  involvesReporter?: boolean;
  childMayBeInvolved?: boolean;
  immediateRisk?: boolean;
  privateInformationExposed?: boolean;
}

export interface SafetyReportInput {
  target: SafetyReportTarget;
  category: SafetyCategory;
  source: SafetyReportSource;
  details?: string | null;
  playbackStartSeconds?: number | null;
  playbackEndSeconds?: number | null;
  flags?: SafetyFlags;
  requestId?: string;
}

export interface SafetyReportReceipt {
  success: boolean;
  reportId?: string;
  reference?: string;
  message?: string;
  error?: string;
}

export interface SafetyCategoryOption {
  value: SafetyCategory;
  label: string;
  description: string;
}

export const SAFETY_CATEGORY_OPTIONS: SafetyCategoryOption[] = [
  {
    value: 'non_consensual_content',
    label: 'Non-consensual content',
    description: 'Recorded, created, altered, or shared without consent.',
  },
  {
    value: 'child_safety',
    label: 'Child safety',
    description: 'A child may be exploited, groomed, or endangered.',
  },
  {
    value: 'harassment_threats',
    label: 'Harassment or threats',
    description: 'Targeted abuse, stalking, intimidation, or threats.',
  },
  {
    value: 'hate_abuse',
    label: 'Hate or abusive content',
    description: 'Attacks based on identity or vulnerable characteristics.',
  },
  {
    value: 'privacy_doxxing',
    label: 'Privacy or personal information',
    description: 'Private or identifying information is exposed.',
  },
  {
    value: 'self_harm',
    label: 'Self-harm or suicide concern',
    description: 'Someone may be at risk of harming themselves.',
  },
  {
    value: 'graphic_violence',
    label: 'Graphic or violent content',
    description: 'Severe injury, violence, or credible incitement.',
  },
  {
    value: 'impersonation_scam',
    label: 'Impersonation or scam',
    description: 'Fraud, deceptive identity, phishing, or manipulation.',
  },
  {
    value: 'spam_misleading',
    label: 'Spam or misleading content',
    description: 'Repetitive promotion or misleading information.',
  },
  {
    value: 'copyright',
    label: 'Copyright',
    description: 'Content may use protected work without permission.',
  },
  {
    value: 'other',
    label: 'Something else',
    description: 'Another safety or policy concern.',
  },
];

const LEGACY_CATEGORY_MAP: Record<string, SafetyCategory> = {
  inappropriate: 'other',
  harassment: 'harassment_threats',
  comment_harassment: 'harassment_threats',
  hate: 'hate_abuse',
  comment_hate: 'hate_abuse',
  spam: 'spam_misleading',
  comment_spam: 'spam_misleading',
  copyright: 'copyright',
  other: 'other',
  comment_other: 'other',
};

export function normalizeSafetyCategory(value: string): SafetyCategory {
  const normalized = value.trim().toLowerCase();
  if ((SAFETY_CATEGORY_CODES as readonly string[]).includes(normalized)) {
    return normalized as SafetyCategory;
  }
  return LEGACY_CATEGORY_MAP[normalized] ?? 'other';
}

export function safetyPriority(category: SafetyCategory, flags: SafetyFlags = {}): 'P0' | 'P1' | 'P2' | 'P3' {
  if (flags.childMayBeInvolved || (category === 'child_safety' && flags.immediateRisk)) return 'P0';
  if (flags.immediateRisk) return 'P1';
  if (['non_consensual_content', 'child_safety', 'privacy_doxxing', 'self_harm'].includes(category)) return 'P1';
  if (['harassment_threats', 'hate_abuse', 'graphic_violence', 'impersonation_scam'].includes(category)) return 'P2';
  return 'P3';
}
