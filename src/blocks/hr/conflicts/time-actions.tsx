import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { ApiError, apiPost } from '@/lib/api-client';
import { presentWorkLimitIntent } from '@/lib/hr-work-limit-intent';
import { RecordForm, type FormSpec } from '@/components/hr/record-form';
import { Button } from '@/components/ui/button';

import { ErrorNotice } from '../leave-workspace/common';
import { WorkLimitButton, WorkLimitLink } from '../work-limits/gateway';
import { useWorkLimitExecuted } from '../work-limits/use-work-limits';
import { choiceLabels, newField, t } from '../workspace/helpers';
import { ct, refreshConflictRecords, type TimeDetail } from './common';

export function TimeConflictActions({
  companyId,
  row,
}: {
  companyId: string;
  row: TimeDetail;
}) {
  const qc = useQueryClient();
  const keys = useRef(new Map<string, string>());
  const [form, setForm] = useState<FormSpec | null>(null);
  useWorkLimitExecuted(companyId, ({ operation }) => {
    if (operation.action === 'time.save' && operation.data.id === row.id)
      setForm(null);
  });
  const write = useMutation({
    mutationFn: ({
      action,
      data,
    }: {
      action: string;
      data: Record<string, unknown>;
    }) => {
      const fingerprint = JSON.stringify({ companyId, action, data });
      let idempotencyKey = keys.current.get(fingerprint);
      if (!idempotencyKey) {
        idempotencyKey = crypto.randomUUID();
        keys.current.set(fingerprint, idempotencyKey);
      }
      return apiPost('/api/hr/command', {
        companyId,
        action,
        data: { ...data, idempotencyKey },
      });
    },
    onSuccess: async () => {
      toast.success(t('saved'));
      await refreshConflictRecords(qc);
    },
    onError: async (error: Error) => {
      toast.error(error.message);
      if (
        error instanceof ApiError &&
        [401, 403, 404].includes(error.httpStatus ?? 0)
      ) {
        await refreshConflictRecords(qc);
      }
    },
  });
  const run = async (action: string, data: Record<string, unknown> = {}) => {
    await write.mutateAsync({
      action,
      data: { id: row.id, version: row.version, ...data },
    });
  };
  const reasonForm = (action: 'time.void' | 'time.reject') =>
    setForm({
      title: t(action === 'time.void' ? 'voidTime' : 'rejectTime'),
      description: action === 'time.void' ? ct('voidHelp') : undefined,
      fields: [newField('reason', 'reason', 'textarea', '', true)],
      onSubmit: (values) => run(action, values),
    });
  const editForm = () =>
    setForm({
      title: t('editTime'),
      description: t('timeHelp'),
      inspectLabel: t('workLimits.checkLimits'),
      onInspect: ({ normalHours, otHours, ...values }) => {
        presentWorkLimitIntent(
          {
            action: 'time.save',
            data: {
              ...values,
              id: row.id,
              version: row.version,
              personId: row.personId,
              siteId: row.siteId,
              date: row.date,
              breakMinutes: Number(values.breakMinutes || 0),
              normalMinutes: Math.round(Number(normalHours) * 60),
              otMinutes: Math.round(Number(otHours) * 60),
            },
          },
          companyId
        );
      },
      fields: [
        {
          ...newField('startTime', 'startTime', 'time', row.startTime || ''),
          help: t('timeSlotStartHelp'),
          clearValueLabel: t('timeClear'),
        },
        {
          ...newField('endTime', 'endTime', 'time', row.endTime || ''),
          help: t('timeSlotEndHelp'),
          clearValueLabel: t('timeClear'),
          quickValues: [{ value: '24:00', label: t('timeEndOfDay') }],
          endOfDaySelectedLabel: t('timeEndOfDaySelected'),
        },
        {
          ...newField(
            'breakMinutes',
            'breakMinutes',
            'number',
            String(row.breakMinutes)
          ),
          min: '0',
          max: '1440',
          step: '1',
        },
        {
          ...newField(
            'normalHours',
            'normalHours',
            'number',
            String(row.normalMinutes / 60),
            true
          ),
          min: '0',
          max: '24',
          step: 'any',
          help: t('timeHoursPrecisionHelp'),
        },
        {
          ...newField(
            'otHours',
            'otHours',
            'number',
            String(row.otMinutes / 60),
            true
          ),
          min: '0',
          max: '24',
          step: 'any',
        },
        newField('remark', 'remark', 'textarea', row.remark || ''),
        newField('changeReason', 'changeReason', 'textarea'),
      ],
      onSubmit: ({ normalHours, otHours, ...values }) =>
        run('time.save', {
          ...values,
          personId: row.personId,
          siteId: row.siteId,
          date: row.date,
          breakMinutes: Number(values.breakMinutes || 0),
          normalMinutes: Math.round(Number(normalHours) * 60),
          otMinutes: Math.round(Number(otHours) * 60),
        }),
    });
  return (
    <div className="space-y-3">
      <ErrorNotice error={write.error} />
      <div className="flex flex-wrap gap-2">
        <WorkLimitLink companyId={companyId} timesheetId={row.id} />
        {(row.canSubmit || row.canApprove) && (
          <WorkLimitButton
            companyId={companyId}
            operation={{
              action: row.canSubmit ? 'time.submit' : 'time.approve',
              data: { id: row.id, version: row.version },
            }}
          />
        )}
        {row.canEdit && (
          <Button
            variant="outline"
            disabled={write.isPending}
            onClick={editForm}
          >
            {t('edit')}
          </Button>
        )}
        {row.canSubmit && (
          <Button
            disabled={write.isPending}
            onClick={() => void run('time.submit').catch(() => {})}
          >
            {t('submit')}
          </Button>
        )}
        {row.canApprove && (
          <Button
            disabled={write.isPending}
            onClick={() => void run('time.approve').catch(() => {})}
          >
            {t('approve')}
          </Button>
        )}
        {row.canReject && (
          <Button
            variant="outline"
            disabled={write.isPending}
            onClick={() => reasonForm('time.reject')}
          >
            {t('reject')}
          </Button>
        )}
        {row.canVoid && (
          <Button
            variant="outline"
            disabled={write.isPending}
            onClick={() => reasonForm('time.void')}
          >
            {t('void')}
          </Button>
        )}
      </div>
      {!row.canEdit &&
        !row.canSubmit &&
        !row.canApprove &&
        !row.canReject &&
        !row.canVoid && (
          <p className="text-muted-foreground text-sm">{ct('readOnly')}</p>
        )}
      {form && (
        <RecordForm
          spec={form}
          onClose={() => setForm(null)}
          saveLabel={t('save')}
          cancelLabel={t('cancel')}
          requiredLabel={t('required')}
          choiceLabels={choiceLabels()}
        />
      )}
    </div>
  );
}
