import { createFileRoute } from '@tanstack/react-router';
import { handlePayslipGet } from '@/server/hr/payslip-http';
import payslipFontCss from '@/styles/payslip-fonts.css?inline';
import scriptFontCss from '@/styles/script-fonts.css?inline';

export const Route = createFileRoute('/api/hr/payslip')({
  server: {
    handlers: {
      GET: ({ request }: { request: Request }) =>
        handlePayslipGet(request, scriptFontCss + payslipFontCss),
    },
  },
});
