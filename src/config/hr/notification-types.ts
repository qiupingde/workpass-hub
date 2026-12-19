export const NOTIFICATION_KINDS = [
  'expiry',
  'time',
  'payroll',
  'task',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export type NotificationChannel = 'email' | 'whatsapp';
export type NotificationPreference = {
  important: boolean;
  digest: boolean;
  email: boolean;
  whatsapp: boolean;
  fallbackEmail: boolean;
  language: 'zh' | 'en';
  quietStart: string;
  quietEnd: string;
  setup: { email: number; whatsapp: number };
};
export type NotificationRuleData = {
  enabled: boolean;
  importantDays: number;
  /** Absent on older clients and rules; expiry notifications default to 30 days. */
  expiryWindowDays?: number;
  digestHour: number;
  recipients: string[];
};
export type NotificationSource = { type: string; id: string };
export type NotificationItem = {
  id: string;
  kind: NotificationKind | 'leave' | 'profile';
  severity: 'important' | 'normal';
  sourceType: string;
  sourceId: string;
  readAt: number | null;
  acknowledgedAt: number | null;
  createdAt: number;
  active: boolean;
  data: {
    name?: string;
    date?: string;
    status?: string;
    calculationMode?: 'roster';
  };
  version: number;
};
export type NotificationChannelStatus = {
  ready: boolean;
  reason: string;
  checks: { key: string; ready: boolean }[];
};
export type NotificationView = {
  reassignmentReviewerTruncated?: boolean;
  reassignmentOwnerTruncated?: boolean;
  items: NotificationItem[];
  total: number;
  unread: number;
  page: number;
  pages: number;
  preference: NotificationPreference;
  preferenceVersion: number;
  endpoints: {
    id: string;
    channel: NotificationChannel;
    masked: string;
    status: string;
    verifiedAt: number | null;
    consentAt: number | null;
    version: number;
  }[];
  bindings: {
    id: string;
    channel: NotificationChannel;
    status: string;
    masked: string | null;
    expiresAt: number;
  }[];
  rules: {
    kind: NotificationKind;
    version: number;
    data: NotificationRuleData;
  }[];
  deliveries: {
    id: string;
    channel: string;
    kind: string;
    status: string;
    reason: string;
    createdAt: number;
    attempts: number;
  }[];
  mode: 'disabled' | 'test' | 'live';
  channels: Record<NotificationChannel, NotificationChannelStatus>;
  canManage: boolean;
};
