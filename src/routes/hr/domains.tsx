import { createFileRoute } from '@tanstack/react-router';

import { TenantDomainsWorkspace } from '@/blocks/hr/tenant-domains';
import { domainMessage } from '@/blocks/hr/tenant-domains/messages';

export const Route = createFileRoute('/hr/domains')({
  loader: () => ({ title: domainMessage('title') }),
  head: ({ loaderData }) => ({
    meta: loaderData ? [{ title: loaderData.title }] : [],
  }),
  component: TenantDomainsWorkspace,
});
