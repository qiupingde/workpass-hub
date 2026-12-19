import { createFileRoute } from '@tanstack/react-router';

import { TimeBatchesWorkspace } from '@/blocks/hr/time-batches-workspace';

export const Route = createFileRoute('/hr-time-batches')({
  component: TimeBatchesWorkspace,
});
