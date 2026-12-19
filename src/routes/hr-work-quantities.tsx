import { createFileRoute } from '@tanstack/react-router';

import { WorkQuantitiesWorkspace } from '@/blocks/hr/work-quantities-workspace';

export const Route = createFileRoute('/hr-work-quantities')({
  component: WorkQuantitiesWorkspace,
});
