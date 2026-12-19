import { createHash } from 'node:crypto';

import {
  hrTenantRolePolicy,
  hrTenantTemplateApplication,
  hrTenantTemplateRequest,
} from '@/config/db/hr-tenant-templates-schema';
import type { TenantTemplate } from '@/config/hr/tenant-templates';
import { getUuid } from '@/lib/hash';

export const templatePayloadHash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Used by the existing company creation lifecycle so company, administrator,
 * role copies and provenance commit as one batch, never as follow-up writes. */
export function initialTemplateSteps(
  q: any,
  input: {
    companyId: string;
    userId: string;
    template: TenantTemplate;
    requestKey: string;
    payloadHash: string;
    timestamp: number;
  }
) {
  const { companyId, userId, template, requestKey, payloadHash, timestamp } =
    input;
  const applicationId = getUuid();
  return [
    ...template.roles.map((r) =>
      q.insert(hrTenantRolePolicy).values({
        id: getUuid(),
        companyId,
        role: r.role,
        permissionsJson: JSON.stringify(r.permissions),
        version: 1,
        templateId: template.id,
        templateVersion: template.version,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
    ),
    q.insert(hrTenantTemplateApplication).values({
      id: applicationId,
      companyId,
      templateId: template.id,
      templateVersion: template.version,
      requestKey,
      payloadHash,
      createdRolesJson: JSON.stringify(template.roles.map((r) => r.role)),
      actorUserId: userId,
      createdAt: timestamp,
    }),
    q.insert(hrTenantTemplateRequest).values({
      id: getUuid(),
      companyId,
      requestKey,
      payloadHash,
      applicationId,
      createdAt: timestamp,
    }),
  ];
}
