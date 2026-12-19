import { createFileRoute } from '@tanstack/react-router';

import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';
import { BankExportWorkspace } from '@/blocks/hr/bank-export-workspace';

export const Route = createFileRoute('/hr/bank-exports')({
  loader: () => ({
    title: m['hr.bankExport.title']({}, { locale: getLocale() }),
  }),
  head: ({ loaderData }) => ({
    meta: loaderData ? [{ title: loaderData.title }] : [],
  }),
  component: BankExportWorkspace,
});
