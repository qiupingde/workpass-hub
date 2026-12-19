import { createFileRoute } from '@tanstack/react-router';

import { LeaveWorkspace } from '@/blocks/hr/leave-workspace';

export const Route = createFileRoute('/hr-leave')({
  component: LeaveWorkspace,
});
