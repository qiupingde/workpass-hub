import { createFileRoute } from '@tanstack/react-router';

import { SchedulingWorkspace } from '@/blocks/hr/scheduling-workspace';

export const Route = createFileRoute('/hr-scheduling')({
  component: SchedulingWorkspace,
});
