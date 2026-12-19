import { createHash, randomUUID } from 'node:crypto';
import { and, eq, inArray, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { db } from '@/core/db';
import { atomic, guard } from '@/core/db/atomic';
import { hrAuditLog, hrMembership } from '@/config/db/hr-core-schema';
import {
  hrNotificationBinding as binding,
  hrNotificationDelivery as delivery,
  hrNotificationEndpoint as endpoint,
  hrNotification as notice,
  hrNotificationPreference as pref,
  hrNotificationRule as rule,
} from '@/config/db/hr-notification-schema';
import {
  NOTIFICATION_KINDS,
  type NotificationChannel,
  type NotificationPreference,
  type NotificationRuleData,
} from '@/config/hr/notification-types';
import type { HrContext } from '@/config/hr/types';
import {
  auditLogValues,
  permissionGuard as corePermissionGuard,
  getContext,
} from '@/modules/hr/core';
import { encryptSecret } from '@/lib/crypto';

export class NotificationError extends Error {
  constructor(
    public key: string,
    public status = 400
  ) {
    super(key);
    this.name = 'NotificationError';
  }
}

export const hash = (s: string) => createHash('sha256').update(s).digest('hex');

export const permissionKey = (ctx: HrContext) =>
  hash(
    JSON.stringify([
      ctx.membershipId,
      (ctx as HrContext & { notificationMembershipVersion?: number })
        .notificationMembershipVersion,
      ctx.role,
      [...ctx.permissions].sort(),
    ])
  );

export { permissionKey as notificationPermissionKey };

export const owner = (
  table:
    | typeof notice
    | typeof pref
    | typeof endpoint
    | typeof binding
    | typeof delivery,
  ctx: HrContext
) => and(eq(table.companyId, ctx.companyId), eq(table.userId, ctx.userId));

export const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

export const preferenceSchema = z
  .object({
    important: z.boolean(),
    digest: z.boolean(),
    email: z.boolean(),
    whatsapp: z.boolean(),
    fallbackEmail: z.boolean(),
    language: z.enum(['zh', 'en']),
    quietStart: clock,
    quietEnd: clock,
    setup: z
      .object({
        email: z.number().int().min(0).max(5),
        whatsapp: z.number().int().min(0).max(6),
      })
      .strict(),
  })
  .strict();

export const ruleSchema = z
  .object({
    enabled: z.boolean(),
    importantDays: z.number().int().min(0).max(30),
    expiryWindowDays: z.number().int().min(0).max(365).optional(),
    digestHour: z.number().int().min(0).max(23),
    recipients: z.array(z.string().min(1).max(100)).max(50),
  })
  .strict();

// Older servers ignore unrecognized rule kinds but strictly parse the four
// public rule JSON objects. Keep this setting in its own tenant-scoped row.
export const EXPIRY_WINDOW_RULE_KIND = '_expiry_window_v1';
export const expiryWindowSchema = z
  .object({ days: z.number().int().min(0).max(365) })
  .strict();

export const defaultPreference = (): NotificationPreference => ({
  important: true,
  digest: true,
  email: false,
  whatsapp: false,
  fallbackEmail: false,
  language: 'zh',
  quietStart: '20:00',
  quietEnd: '08:00',
  setup: { email: 0, whatsapp: 0 },
});

export const defaultRule = (): NotificationRuleData => ({
  enabled: true,
  importantDays: 7,
  digestHour: 9,
  recipients: [],
});

export async function owned<
  T extends
    | typeof pref
    | typeof endpoint
    | typeof binding
    | typeof delivery
    | typeof notice,
>(table: T, ctx: HrContext, id?: string) {
  return db()
    .select()
    .from(table)
    .where(and(owner(table, ctx), id ? eq(table.id, id) : undefined));
}

export type ApprovedNotificationContext = HrContext & {
  notificationExpectedGuard?: SQL;
};

export function permissionGuard(ctx: HrContext) {
  const condition = (ctx as ApprovedNotificationContext)
    .notificationExpectedGuard;
  return condition
    ? guard({
        table: hrMembership,
        column: 'role',
        where: eq(hrMembership.id, ctx.membershipId),
        require: and(
          eq(hrMembership.active, true),
          eq(hrMembership.role, ctx.role),
          condition
        )!,
        message: 'Record changed. Refresh and try again.',
      })
    : corePermissionGuard(ctx);
}

export async function current(ctx: HrContext) {
  const fresh = await getContext(ctx.userId, ctx.companyId);
  const [member] = await db()
    .select({ version: hrMembership.version })
    .from(hrMembership)
    .where(
      and(
        eq(hrMembership.id, fresh.membershipId),
        eq(hrMembership.active, true)
      )
    );
  if (!member) throw new NotificationError('forbidden', 403);
  return {
    ...fresh,
    notificationMembershipVersion: member.version,
    notificationExpectedGuard: (ctx as ApprovedNotificationContext)
      .notificationExpectedGuard,
  };
}

export function requireEncryption() {
  if (!process.env.CONFIG_ENCRYPTION_KEY)
    throw new NotificationError('securityNotReady', 503);
}

export const mask = (channel: NotificationChannel, address: string) =>
  channel === 'email'
    ? address.replace(/^(.).*(@.*)$/, '$1•••$2')
    : '+' +
      address.replace(/^\+/, '').slice(0, 2) +
      ' •••• ' +
      address.slice(-4);

export async function endpoints(ctx: HrContext) {
  return owned(endpoint, ctx);
}

export async function preferences(ctx: HrContext) {
  const [row] = await owned(pref, ctx);
  return {
    row,
    data: row
      ? preferenceSchema.parse(JSON.parse(row.dataJson))
      : defaultPreference(),
  };
}

export async function rules(ctx: HrContext) {
  const rows = await db()
    .select()
    .from(rule)
    .where(eq(rule.companyId, ctx.companyId));
  const windowRow = rows.find(
    (x: typeof rule.$inferSelect) => x.kind === EXPIRY_WINDOW_RULE_KIND
  );
  const windowDays = windowRow
    ? expiryWindowSchema.parse(JSON.parse(windowRow.dataJson)).days
    : undefined;
  return NOTIFICATION_KINDS.map((kind) => {
    const r = rows.find((x: typeof rule.$inferSelect) => x.kind === kind);
    const data = r ? ruleSchema.parse(JSON.parse(r.dataJson)) : defaultRule();
    return {
      kind,
      version: r?.version || 0,
      data:
        kind === 'expiry' && windowDays !== undefined
          ? { ...data, expiryWindowDays: windowDays }
          : data,
    };
  });
}

export async function saveEndpoint(
  ctx: HrContext,
  channel: NotificationChannel,
  address: string,
  consent: boolean
) {
  requireEncryption();
  if (!consent) throw new NotificationError('consentRequired');
  const old = (await endpoints(ctx)).find(
    (x: typeof endpoint.$inferSelect) => x.channel === channel
  );
  const normalized =
    channel === 'email'
      ? z.email().max(254).parse(address.trim()).toLowerCase()
      : address.replace(/[\s()-]/g, '').replace(/^\+/, '');
  if (channel === 'whatsapp' && !/^[1-9]\d{6,14}$/.test(normalized))
    throw new NotificationError('invalidAddress');
  if (old?.addressHash === hash(normalized) && old.status === 'verified')
    return old;
  const now = Date.now();
  const row = {
    id: old?.id || randomUUID(),
    companyId: ctx.companyId,
    userId: ctx.userId,
    channel,
    address: await encryptSecret(normalized),
    addressHash: hash(normalized),
    masked: mask(channel, normalized),
    status: 'draft',
    verifiedAt: null,
    consentAt: now,
    version: (old?.version || 0) + 1,
    createdAt: old?.createdAt || now,
    updatedAt: now,
  };
  await atomic((q) => [
    permissionGuard(ctx),
    old &&
      guard({
        table: endpoint,
        column: 'status',
        where: eq(endpoint.id, old.id),
        require: eq(endpoint.version, old.version),
        message: 'Record changed. Refresh and try again.',
      }),
    old
      ? q.update(endpoint).set(row).where(eq(endpoint.id, old.id))
      : q.insert(endpoint).values(row),
    q
      .update(binding)
      .set({ status: 'cancelled', updatedAt: now })
      .where(
        and(
          owner(binding, ctx),
          eq(binding.channel, channel),
          inArray(binding.status, ['pending', 'received'])
        )
      ),
    q
      .update(delivery)
      .set({ status: 'cancelled', reason: 'endpointChanged', updatedAt: now })
      .where(
        and(
          owner(delivery, ctx),
          eq(delivery.channel, channel),
          eq(delivery.status, 'queued')
        )
      ),
    q.insert(hrAuditLog).values(
      auditLogValues(ctx, {
        entityType: 'notification',
        entityId: row.id,
        action: 'notification.endpoint_saved',
        sensitivity: 'person',
        after: { channel, masked: row.masked },
        reason: 'Recipient consent recorded',
      })
    ),
  ]);
  return row;
}
