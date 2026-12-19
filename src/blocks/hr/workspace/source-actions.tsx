import { Upload } from 'lucide-react';

import { Link } from '@/core/i18n/navigation';
import {
  type HrApplication,
  type HrDocument,
  type HrEmployment,
  type HrRecord,
  type HrTask,
} from '@/config/hr/types';
import { isRenewableRecord } from '@/lib/hr-deadlines';
import {
  workspacePayrollHref,
  workspacePayrollUsesSettlement,
} from '@/lib/hr-payroll-workspace';
import { Button, buttonVariants } from '@/components/ui/button';

import { CASE_TRANSITIONS, newField, t, today } from './helpers';
import type { WorkspaceModel } from './model';
import { serverListKey } from './server-list';
import { Row } from './types';

export function createSourceActions(
  ctx: Pick<
    WorkspaceModel,
    | 'people'
    | 'applications'
    | 'w'
    | 'qc'
    | 'listAccessScope'
    | 'source'
    | 'showPerson'
    | 'can'
    | 'applicationForm'
    | 'transitionForm'
    | 'openForm'
    | 'taskForm'
    | 'recordForm'
    | 'employmentForm'
    | 'setVoucher'
    | 'setUpload'
    | 'setDocumentVersion'
    | 'documentUrl'
  >
) {
  const {
    people,
    applications,
    w,
    qc,
    listAccessScope,
    source,
    showPerson,
    can,
    applicationForm,
    transitionForm,
    openForm,
    taskForm,
    recordForm,
    employmentForm,
    setVoucher,
    setUpload,
    setDocumentVersion,
    documentUrl,
  } = ctx;
  // Rows opened from a server-paged list may be older than the workspace bundle holds.
  const listed = (list: 'people' | 'timesheets') =>
    listAccessScope && w?.company
      ? qc
          .getQueriesData<{ items: unknown[] }>({
            queryKey: serverListKey(list, w.company.id, listAccessScope),
            predicate: ({ state }) =>
              state.status === 'success' && !state.isInvalidated,
          })
          .flatMap(([, page]) => page?.items ?? [])
      : [];
  const timesheets =
    !listAccessScope || !can('time.read')
      ? []
      : source && ['timesheet', 'time'].includes(source.type)
        ? [...(w?.timesheets ?? []), ...listed('timesheets')]
        : (w?.timesheets ?? []);
  const sources: Record<string, unknown[]> = {
    person:
      !listAccessScope || !can('person.read')
        ? []
        : source?.type === 'person'
          ? [...people, ...listed('people')]
          : people,
    application: applications,
    task: w?.tasks ?? [],
    site: w?.sites ?? [],
    assignment: w?.assignments ?? [],
    employment: w?.employments ?? [],
    record: w?.records ?? [],
    document: w?.documents ?? [],
    timesheet: timesheets,
    time: timesheets,
    advance: w?.advances ?? [],
    payroll: w?.payrolls ?? [],
    allocation: w?.allocations ?? [],
    payment: w?.payments ?? [],
  };
  const sourceRow = source
    ? ((sources[source.type] ?? []).find(
        (r) => (r as { id: string }).id === source.id
      ) as Row | undefined)
    : undefined;
  const sourceActions = () => {
    if (!source || !sourceRow) return null;
    const r = sourceRow;
    return (
      <div className="flex flex-wrap gap-2">
        {source.type === 'person' && (
          <Button onClick={() => showPerson(r.id)}>{t('openDossier')}</Button>
        )}
        {source.type === 'application' && can('application.write') && (
          <>
            <Button
              variant="outline"
              onClick={() => applicationForm(r as unknown as HrApplication)}
            >
              {t('edit')}
            </Button>
            <Button
              disabled={!CASE_TRANSITIONS[String(r.status)]?.length}
              onClick={() => transitionForm(r as unknown as HrApplication)}
            >
              {t('updateStage')}
            </Button>
            {['ipa_approved', 'preparing'].includes(String(r.status)) && (
              <Button
                variant="outline"
                onClick={() =>
                  openForm(
                    'extendIpa',
                    [
                      newField('ipaExpiry', 'newIpaExpiry', 'date', '', true),
                      newField(
                        'reference',
                        'extensionReference',
                        'text',
                        '',
                        true
                      ),
                      newField(
                        'occurredOn',
                        'occurredOn',
                        'date',
                        today(),
                        true
                      ),
                      newField('reason', 'reason', 'textarea', '', true),
                    ],
                    'application.extendIpa',
                    { id: r.id, version: r.version },
                    undefined,
                    t('extensionHelp')
                  )
                }
              >
                {t('extendIpa')}
              </Button>
            )}
          </>
        )}
        {source.type === 'task' && can('task.write') && (
          <Button
            onClick={() => taskForm(r as unknown as HrTask, String(r.personId))}
          >
            {t('edit')}
          </Button>
        )}
        {source.type === 'record' && can('record.write') && (
          <>
            <Button onClick={() => recordForm(r as unknown as HrRecord)}>
              {t('edit')}
            </Button>
            {isRenewableRecord(r as unknown as HrRecord, w?.records ?? []) && (
              <Button
                variant="outline"
                onClick={() => recordForm(undefined, r as unknown as HrRecord)}
              >
                {t('renewRecord')}
              </Button>
            )}
          </>
        )}
        {source.type === 'employment' && can('employment.write') && (
          <Button onClick={() => employmentForm(r as unknown as HrEmployment)}>
            {t('edit')}
          </Button>
        )}
        {['advance', 'payroll', 'payment'].includes(source.type) &&
          can('payment.write') && (
            <Button
              variant="outline"
              onClick={() => {
                setVoucher({
                  type: source.type,
                  id: r.id,
                  personId: String(r.personId),
                });
                setUpload('document');
              }}
            >
              <Upload />
              {t('uploadVoucher')}
            </Button>
          )}
        {source.type === 'payroll' &&
          can('finance.read') &&
          (workspacePayrollUsesSettlement({
            windowId: r.windowId,
            mode: r.mode,
            adjustmentCaseId: r.adjustmentCaseId,
          }) ? (
            <Link
              className={buttonVariants({ variant: 'outline' })}
              href={workspacePayrollHref(w!.company!.id, r.id)}
            >
              {t('payrollAdjustments.openSettlement')}
            </Link>
          ) : (
            <a
              className={buttonVariants({ variant: 'outline' })}
              href={
                '/api/hr/payslip?companyId=' +
                encodeURIComponent(w!.company!.id) +
                '&id=' +
                encodeURIComponent(r.id)
              }
              target="_blank"
              rel="noreferrer"
            >
              {t('payslip')}
            </a>
          ))}
        {source.type === 'document' &&
          !(w?.documents ?? []).some(
            (document) => document.supersedesId === r.id
          ) &&
          (can('documents.write') ||
            (String(r.kind) === 'payment_receipt' && can('payment.write'))) && (
            <Button
              variant="outline"
              onClick={() => {
                setDocumentVersion(r as unknown as HrDocument);
                setUpload('document');
              }}
            >
              <Upload />
              {t('uploadVersion')}
            </Button>
          )}
        {source.type === 'document' && (
          <a
            className={buttonVariants()}
            target="_blank"
            rel="noreferrer"
            href={documentUrl(r as unknown as HrDocument)}
          >
            {t('openFile')}
          </a>
        )}
      </div>
    );
  };
  return { sources, sourceRow, sourceActions };
}
