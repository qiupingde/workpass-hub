import { createFileRoute } from '@tanstack/react-router';

import { PayrollAdjustmentsWorkspace } from '@/blocks/hr/payroll-adjustments-workspace';

export const Route = createFileRoute('/hr-payroll-adjustments')({
  component: PayrollAdjustmentsWorkspace,
});
