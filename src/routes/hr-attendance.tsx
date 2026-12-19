import { createFileRoute } from '@tanstack/react-router';

import { AttendanceWorkspace } from '@/blocks/hr/attendance-workspace';

export const Route = createFileRoute('/hr-attendance')({
  component: AttendanceWorkspace,
});
