import { z } from 'zod';

const id = z.string().min(1).max(100);
const channel = z.enum(['email', 'whatsapp']);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const notificationPreferencePatch = z
  .object({
    important: z.boolean().optional(),
    digest: z.boolean().optional(),
    email: z.boolean().optional(),
    whatsapp: z.boolean().optional(),
    fallbackEmail: z.boolean().optional(),
    language: z.enum(['zh', 'en']).optional(),
    quietStart: clock.optional(),
    quietEnd: clock.optional(),
  })
  .strict()
  .refine((x) => Object.keys(x).length > 0, 'Choose settings to change');
export const NOTIFICATION_AGENT_ACTIONS = {
  'notification.preferences': {
    permissions: [] as string[],
    schema: z.object({ changes: notificationPreferencePatch }).strict(),
    description:
      'Change only explicitly requested personal notification preferences. Group multiple requested preference changes into a single confirmation card. Enabling a channel/fallback requires verified ownership and consent. Server supplies current version. Quiet hours use Singapore time.',
  },
  'notification.rule': {
    permissions: ['member.write'],
    schema: z
      .object({
        kind: z.enum(['expiry', 'time', 'payroll', 'task']),
        changes: z
          .object({
            enabled: z.boolean().optional(),
            importantDays: z.number().int().min(0).max(30).optional(),
            digestHour: z.number().int().min(0).max(23).optional(),
            recipients: z.array(id).max(50).optional(),
          })
          .strict()
          .refine((x) => Object.keys(x).length > 0),
      })
      .strict(),
    description:
      'Company admin only: change one company notification rule. Explicit recipients must be active company members; an empty list stops external delivery. Server supplies version. Never modify platform credentials.',
  },
  'notification.endpoint.save': {
    permissions: [] as string[],
    schema: z
      .object({
        channel,
        address: z.string().min(1).max(254),
        consent: z.literal(true),
      })
      .strict(),
    description:
      "Save the signed-in user's own receiving address with explicit consent. Direct the user to the in-chat Notification receiver form for address and consent; do not request contact details in chat. Never copy a worker-file phone number or infer consent. This does not verify ownership or send a message.",
  },
  'notification.endpoint.pause': {
    permissions: [] as string[],
    schema: z.object({ channel }).strict(),
    description:
      "Pause the current user's receiving channel, revoke consent and cancel pending deliveries. Confirmation required.",
  },
  'notification.binding.start': {
    permissions: [] as string[],
    schema: z.object({ channel }).strict(),
    description:
      'After explicit user confirmation, send one email verification link or generate a WhatsApp binding link for the current user. Channel must be configured, consented and test-allowlisted where applicable. WhatsApp link/message is shown only to the human, never tool results. Opening WhatsApp alone does not verify ownership.',
  },
  'notification.binding.confirm': {
    permissions: [] as string[],
    schema: z.object({ id }).strict(),
    description:
      'Confirm a received WhatsApp binding in the current signed-in account, after user confirmation. Requires that the expected number already sent its BIND message. Email confirmation is only via the emailed link in the website; never ask for an email token in chat.',
  },
  'notification.test': {
    permissions: [] as string[],
    schema: z.object({ channel }).strict(),
    description:
      "Send one channel test to the current user's already verified and consented receiver, only after user confirmation. No arbitrary recipient, custom message, or business-data attachment is supported. Acceptance is not delivery or reading.",
  },
  'notification.read': {
    permissions: [] as string[],
    schema: z.object({ id }).strict(),
    description:
      'Mark an current authorized reminder as read only after user confirmation. Queries never mark read.',
  },
  'notification.acknowledge': {
    permissions: [] as string[],
    schema: z.object({ id }).strict(),
    description:
      'Acknowledge one current authorized reminder after confirmation. This does not approve time, pay wages or finish the underlying task.',
  },
};
export const isNotificationAction = (action: string) =>
  Object.hasOwn(NOTIFICATION_AGENT_ACTIONS, action);
