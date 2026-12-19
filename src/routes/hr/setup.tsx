import { createFileRoute } from '@tanstack/react-router';

import { tDynamic } from '@/core/i18n/dynamic';
import { TenantTemplatesWorkspace } from '@/blocks/hr/tenant-templates';

export const Route = createFileRoute('/hr/setup')({
  validateSearch: (search: Record<string, unknown>) => ({
    companyId:
      typeof search.companyId === 'string' && search.companyId.length <= 100
        ? search.companyId
        : undefined,
  }),
  loader: () => ({ title: tDynamic('hr.tenant_templates.title') }),
  head: ({ loaderData }) => ({
    meta: loaderData ? [{ title: loaderData.title }] : [],
  }),
  component: SetupPage,
});

function SetupPage() {
  const { companyId } = Route.useSearch();
  return <TenantTemplatesWorkspace companyId={companyId} />;
}
