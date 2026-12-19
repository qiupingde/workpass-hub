import { createFileRoute } from '@tanstack/react-router';

import { RosterPlanningWorkspace } from '@/blocks/hr/roster-planning-workspace';

export const Route = createFileRoute('/hr-roster-planning')({
  component: RosterPlanningWorkspace,
});
