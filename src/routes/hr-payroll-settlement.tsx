import { createFileRoute } from '@tanstack/react-router';

import { PayrollSettlementWorkspace } from '@/blocks/hr/payroll-settlement-workspace';

export const Route = createFileRoute('/hr-payroll-settlement')({
  component: PayrollSettlementWorkspace,
});
