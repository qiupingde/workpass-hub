import { createFileRoute } from '@tanstack/react-router';
import { assertCanCreateCompany } from '@/server/hr/company-provisioning';
import {
  authenticatedUser,
  errorResponse,
  HttpError,
  limitedBody,
} from '@/server/hr/http';
import { z } from 'zod';

import {
  createCompany,
  getContext,
  HrError,
  scopedCompany,
} from '@/modules/hr/core';
import {
  getOrganizationManagement,
  getOrganizationOptions,
  organizationCommand,
} from '@/modules/hr/organization';
import {
  applyTenantTemplate,
  getRolePolicies,
  getTemplateApplications,
  previewTenantTemplate,
  saveTenantRole,
  templateCatalog,
} from '@/modules/hr/tenant-templates/service';
import { respData } from '@/lib/resp';

const headers = { 'Cache-Control': 'private, no-store' };
export async function GET({ request }: { request: Request }) {
  try {
    const account = await authenticatedUser(request);
    const companyId = new URL(request.url).searchParams.get('companyId');
    if (!companyId)
      return respData({ catalog: templateCatalog() }, { headers });
    const ctx = await getContext(account.id, companyId);
    if (
      ![
        'tenant.templates.manage',
        'tenant.roles.manage',
        'organization.manage',
      ].some((p) => ctx.permissions.includes(p))
    )
      throw new HrError('Permission denied: company configuration', 403);
    const [company, rolePolicies, applications, organization, management] =
      await Promise.all([
        scopedCompany(ctx),
        ctx.permissions.includes('tenant.roles.manage')
          ? getRolePolicies(ctx)
          : [],
        ctx.permissions.includes('tenant.templates.manage')
          ? getTemplateApplications(ctx)
          : [],
        ctx.permissions.includes('organization.manage')
          ? getOrganizationOptions(ctx)
          : { departments: [], positions: [], groups: [], customRoles: [] },
        ctx.permissions.includes('organization.manage')
          ? getOrganizationManagement(ctx)
          : { organizationUnits: [], profiles: [], people: [] },
      ]);
    return respData(
      {
        catalog: templateCatalog(),
        company,
        role: ctx.role,
        permissions: ctx.permissions,
        organizationNameTranslations: true,
        rolePolicies,
        applications,
        organization,
        ...management,
      },
      { headers }
    );
  } catch (error) {
    return errorResponse(error, request);
  }
}

export async function POST({ request }: { request: Request }) {
  try {
    const account = await authenticatedUser(request, true);
    if (!request.headers.get('content-type')?.startsWith('application/json'))
      throw new HttpError('JSON is required.');
    const p = z
      .object({
        companyId: z.string().max(100).optional(),
        action: z.string().min(1).max(80),
        data: z.record(z.string(), z.unknown()),
      })
      .parse(
        JSON.parse(
          new TextDecoder().decode(await limitedBody(request, 64 * 1024))
        )
      );
    if (p.action === 'company.create') {
      await assertCanCreateCompany(account.id);
      z.object({
        templateId: z.string().min(1),
        templateVersion: z.number().int().positive(),
        idempotencyKey: z.string().min(8),
      }).parse(p.data);
      return respData(await createCompany(account.id, p.data), { headers });
    }
    const ctx = await getContext(account.id, p.companyId ?? '');
    const result =
      p.action === 'template.preview'
        ? await previewTenantTemplate(ctx, p.data)
        : p.action === 'template.apply'
          ? await applyTenantTemplate(ctx, p.data)
          : p.action === 'role.save'
            ? await saveTenantRole(ctx, p.data)
            : p.action === 'organization.unit.save'
              ? await organizationCommand(ctx, 'unit.save', p.data)
              : p.action === 'organization.person.save'
                ? await organizationCommand(ctx, 'person.save', p.data)
                : undefined;
    if (result === undefined)
      throw new HrError('Unknown company configuration action.');
    return respData(result, { headers });
  } catch (error) {
    return errorResponse(error, request);
  }
}
export const Route = createFileRoute('/api/hr/tenant-templates')({
  server: { handlers: { GET, POST } },
});
