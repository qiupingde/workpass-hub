import { isRenewableRecord } from '@/lib/hr-deadlines';
import { hrSystemText } from '@/lib/hr-display';
import { RecordGrid } from '@/components/hr/record-grid';

import type { FormsModel } from './forms';
import { t } from './helpers';
import { Badge, Panel } from './primitives';
import type { WorkspaceState } from './state';
import type { ViewHelpersModel } from './view-helpers';

type Context = Pick<
  WorkspaceState,
  'can' | 'w' | 'applications' | 'personId' | 'setSource'
> &
  Pick<ViewHelpersModel, 'Add'> &
  Pick<FormsModel, 'recordForm' | 'workHistoryForm' | 'employmentForm'>;
export function createRecords(ctx: Context) {
  const {
    can,
    Add,
    recordForm,
    workHistoryForm,
    w,
    applications,
    personId,
    setSource,
    employmentForm,
  } = ctx;
  const renderRecords = () => (
    <div className="space-y-5">
      <Panel
        title={t('records')}
        description={t('recordHelp')}
        action={
          can('record.write') && (
            <div className="flex flex-wrap gap-2">
              <Add label="newWorkHistory" onClick={() => workHistoryForm()} />
              <Add label="newRecord" onClick={() => recordForm()} />
            </div>
          )
        }
      >
        <RecordGrid
          rows={(w?.records ?? []).filter((r) => r.personId === personId)}
          emptyText={t('emptyRecords')}
          columns={[
            {
              header: t('field.recordKind'),
              cell: (r) => t('record.' + r.kind),
            },
            {
              header: t('field.title'),
              cell: (r) => (
                <div className="space-y-1">
                  <button
                    className="hr-action"
                    onClick={() => setSource({ type: 'record', id: r.id })}
                  >
                    {r.kind === 'work_history'
                      ? r.title
                      : hrSystemText(r.title)}
                  </button>
                  {r.kind === 'work_history' && r.issuer && (
                    <p className="text-muted-foreground text-xs break-words">
                      {t('field.employerName')}: {r.issuer}
                    </p>
                  )}
                </div>
              ),
            },
            { header: t('field.reference'), cell: (r) => r.reference || '—' },
            { header: t('field.startOn'), cell: (r) => r.startOn || '—' },
            { header: t('field.endOn'), cell: (r) => r.endOn || '—' },
            {
              header: t('actions'),
              cell: (r) =>
                can('record.write') && (
                  <span className="flex gap-3">
                    <button className="hr-action" onClick={() => recordForm(r)}>
                      {t('edit')}
                    </button>
                    {isRenewableRecord(r, w?.records ?? []) && (
                      <button
                        className="hr-action"
                        onClick={() => recordForm(undefined, r)}
                      >
                        {t('renewRecord')}
                      </button>
                    )}
                  </span>
                ),
            },
          ]}
        />
      </Panel>
      {can('employment.read') && (
        <Panel
          title={t('employments')}
          action={
            can('employment.write') && (
              <Add label="newEmployment" onClick={() => employmentForm()} />
            )
          }
        >
          <RecordGrid
            rows={(w?.employments ?? []).filter((r) => r.personId === personId)}
            emptyText={t('emptyEmployment')}
            columns={[
              {
                header: t('field.employerName'),
                cell: (r) => (
                  <button
                    className="hr-action"
                    onClick={() => setSource({ type: 'employment', id: r.id })}
                  >
                    {r.employerName}
                  </button>
                ),
              },
              { header: t('field.occupation'), cell: (r) => r.jobTitle || '—' },
              { header: t('field.employmentStart'), cell: (r) => r.startOn },
              {
                header: t('field.employmentConfirmation'),
                cell: (r) => r.confirmationOn || '—',
              },
              { header: t('field.employmentEnd'), cell: (r) => r.endOn || '—' },
              {
                header: t('field.status'),
                cell: (r) => <Badge value={r.status} />,
              },
              {
                header: t('actions'),
                cell: (r) =>
                  can('employment.write') && (
                    <button
                      className="hr-action"
                      onClick={() => employmentForm(r)}
                    >
                      {t('edit')}
                    </button>
                  ),
              },
            ]}
          />
        </Panel>
      )}
    </div>
  );
  return { renderRecords };
}
export type RecordsModel = ReturnType<typeof createRecords>;
