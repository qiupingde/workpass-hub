import { createFileRoute } from '@tanstack/react-router';

import { RosterWorkspace } from '@/blocks/hr/roster-workspace';

export const Route = createFileRoute('/hr-roster')({
  component: RosterWorkspace,
});
