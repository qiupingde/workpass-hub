import { createFileRoute } from '@tanstack/react-router';
import { employeeChangePassword } from '@/server/hr/employee-auth';

export const Route = createFileRoute('/api/hr/mobile/change-password')({
  server: {
    handlers: { POST: ({ request }) => employeeChangePassword(request) },
  },
});
