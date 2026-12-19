import { createFileRoute } from '@tanstack/react-router';

import { WorkLimitsWorkspace } from '@/blocks/hr/work-limits-workspace';

export const Route = createFileRoute('/hr-work-limits')({
  component: WorkLimitsWorkspace,
});
