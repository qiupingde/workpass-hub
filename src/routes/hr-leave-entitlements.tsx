import { createFileRoute } from '@tanstack/react-router';

import { LeaveEntitlementsWorkspace } from '@/blocks/hr/leave-entitlements-workspace';

export const Route = createFileRoute('/hr-leave-entitlements')({
  component: LeaveEntitlementsWorkspace,
});
