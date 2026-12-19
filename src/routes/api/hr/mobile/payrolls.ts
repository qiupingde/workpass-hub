import { createFileRoute } from '@tanstack/react-router';
import { mobileRead } from '@/server/hr/mobile-http';

export const Route = createFileRoute('/api/hr/mobile/payrolls')({
  server: { handlers: { GET: mobileRead('payrolls') } },
});
