import { createFileRoute } from '@tanstack/react-router';
import { employeeSignIn } from '@/server/hr/employee-auth';

export const Route = createFileRoute('/api/hr/mobile/sign-in')({
  server: { handlers: { POST: ({ request }) => employeeSignIn(request) } },
});
