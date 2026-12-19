import { createFileRoute } from '@tanstack/react-router';
import { loginCompanies } from '@/server/hr/employee-auth';

export const Route = createFileRoute('/api/hr/mobile/companies')({
  server: { handlers: { GET: ({ request }) => loginCompanies(request) } },
});
