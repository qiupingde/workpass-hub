import { createFileRoute } from '@tanstack/react-router';
import { mobileRead } from '@/server/hr/mobile-http';

export const Route = createFileRoute('/api/hr/mobile')({
  server: { handlers: { GET: mobileRead('bootstrap') } },
});
