import { createFileRoute } from '@tanstack/react-router';
import { handlePayrollImportPreview } from '@/server/hr/payroll-import-http';

export const Route = createFileRoute('/api/hr/payroll-import-preview')({
  server: {
    handlers: {
      POST: ({ request }: { request: Request }) =>
        handlePayrollImportPreview(request),
    },
  },
});
