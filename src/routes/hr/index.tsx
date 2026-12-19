import { createFileRoute } from '@tanstack/react-router';

import { HrWorkspace } from '@/blocks/hr/workspace';

export const Route = createFileRoute('/hr/')({
  head: () => ({ meta: [{ title: 'WorkPass Hub' }] }),
  component: HrWorkspace,
});
