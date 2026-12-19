import { createFileRoute } from '@tanstack/react-router';

import { HolidayObservancesWorkspace } from '@/blocks/hr/holiday-observances-workspace';

export const Route = createFileRoute('/hr-holiday-observances')({
  component: HolidayObservancesWorkspace,
});
