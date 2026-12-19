import { createFileRoute } from '@tanstack/react-router';
import { staffChangePassword } from '@/server/hr/staff-auth';

export const Route = createFileRoute('/api/hr/staff-password')({
  server: {
    handlers: { POST: ({ request }) => staffChangePassword(request) },
  },
});
