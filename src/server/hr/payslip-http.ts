import {
  readEmployeePrintablePayslip,
  renderEmployeePrintablePayslip,
} from '@/server/hr/employee-payslip';
import { authenticatedUser, errorResponse } from '@/server/hr/http';
import { trustedNoticeSession } from '@/server/hr/notice-session';
import { renderPayrollStatement } from '@/server/hr/payslip';
import { readPayrollStatementInput } from '@/server/hr/payslip-read';

import { payslipLanguage } from '@/config/hr/payslip-language';
import { getContext } from '@/modules/hr/core';

export async function handlePayslipGet(
  request: Request,
  scriptFontCss: string
) {
  try {
    const u = await authenticatedUser(request);
    const sessionId = await trustedNoticeSession(request, u.id);
    const p = new URL(request.url).searchParams;
    const ctx = await getContext(u.id, p.get('companyId') || '');
    const employee = p.get('scope') === 'mine';
    const publishedManagement = p.get('scope') === 'published-management';
    const printable =
      employee || publishedManagement
        ? await readEmployeePrintablePayslip(
            ctx,
            p.get('id') || '',
            publishedManagement ? 'management' : 'mine',
            sessionId
          )
        : null;
    const management =
      employee || publishedManagement
        ? null
        : await readPayrollStatementInput(ctx, p.get('id') || '', sessionId);
    const language =
      printable?.payslipLocale ??
      (management
        ? payslipLanguage(
            management.person.payslipLocale,
            management.person.nationality,
            management.person.homeRegion
          )
        : null);
    if (!language) throw new Error('Invalid payslip language.');
    const html = printable
      ? renderEmployeePrintablePayslip(printable, language, scriptFontCss)
      : renderPayrollStatement(management!, language, scriptFontCss);
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Language': language === 'en' ? 'en' : `en, ${language}`,
        'Cache-Control': 'private, no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy':
          "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; script-src 'unsafe-inline'; frame-ancestors 'self'",
      },
    });
  } catch (e) {
    return errorResponse(e, request);
  }
}
