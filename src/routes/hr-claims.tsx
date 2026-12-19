import { createFileRoute } from '@tanstack/react-router';

import { ClaimsWorkspace } from '@/blocks/hr/claims-workspace';

export const Route = createFileRoute('/hr-claims')({
  component: ClaimsWorkspace,
});
