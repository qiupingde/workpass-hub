import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/companies')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('companies_list', context),
      POST: (context) => runAdminRoute('companies_create', context),
    },
  },
});
