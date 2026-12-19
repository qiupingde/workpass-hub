import type { HrTimesheet } from '@/config/db/hr-operations-schema';

import type { CommonFormsModel } from './CommonForms';
import type { Context } from './form-context';
import { hours, newField, t, today } from './helpers';
import { Row } from './types';

export function createTimeForms(ctx: Context & CommonFormsModel) {
  const {
    setForm,
    applications,
    run,
    setCompanyId,
    w,
    personId,
    pf,
    memberField,
    appField,
    siteOptions,
    setPayrollEdit,
    openForm,
    companyForm,
    companyEditForm,
  } = ctx;
  const timeForm = (
    r?: HrTimesheet,
    preset: { personId?: string; siteId?: string; date?: string } = {}
  ) =>
    openForm(
      r ? 'editTime' : 'newTime',
      [
        ...(!r ? [pf(preset.personId ?? personId)] : []),
        {
          name: 'siteId',
          label: t('field.siteId'),
          value: r?.siteId ?? preset.siteId ?? '',
          options: siteOptions,
          required: true,
        },
        newField(
          'date',
          'date',
          'date',
          r?.date ?? preset.date ?? today(),
          true
        ),
        {
          ...newField(
            'startTime',
            'startTime',
            'time',
            String((r as unknown as Row)?.startTime ?? '')
          ),
          help: t('timeSlotStartHelp'),
          clearValueLabel: t('timeClear'),
        },
        {
          ...newField(
            'endTime',
            'endTime',
            'time',
            String((r as unknown as Row)?.endTime ?? '')
          ),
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
            String((r as unknown as Row)?.breakMinutes ?? 0)
          ),
          step: '1',
          max: '1440',
          inputMode: 'numeric',
          quickValues: [0, 30, 60].map((value) => ({
            value: String(value),
            label: value + ' ' + t('minuteUnit'),
          })),
        },
        {
          ...newField(
            'normalHours',
            'normalHours',
            'number',
            r ? hours(r.normalMinutes) : '8',
            true
          ),
          max: '24',
          // Minute precision: the service requires normal + OT to equal the
          // interval exactly, so quarter-hour steps would block e.g. 08:00–12:10.
          step: '0.01',
          inputMode: 'decimal',
          help: t('timeHoursPrecisionHelp'),
          quickValues: [4, 8, 10].map((value) => ({
            value: String(value),
            label: value + ' ' + t('hourUnit'),
          })),
        },
        {
          ...newField(
            'otHours',
            'otHours',
            'number',
            r ? hours(r.otMinutes) : '0',
            true
          ),
          max: '24',
          step: '0.01',
          inputMode: 'decimal',
          quickValues: [0, 1, 2, 4].map((value) => ({
            value: String(value),
            label: value + ' ' + t('hourUnit'),
          })),
        },
        newField('remark', 'remark', 'textarea', r?.remark ?? ''),
      ],
      'time.save',
      r ? { id: r.id, version: r.version, personId: r.personId } : {},
      (v) => {
        const { normalHours, otHours, ...rest } = v;
        return {
          ...rest,
          breakMinutes: Number(v.breakMinutes || 0),
          normalMinutes: Math.round(Number(normalHours) * 60),
          otMinutes: Math.round(Number(otHours) * 60),
        };
      },
      t('timeHelp')
    );
  const rejectTime = (r: HrTimesheet) =>
    openForm(
      'rejectTime',
      [newField('reason', 'reason', 'textarea', '', true)],
      'time.reject',
      { id: r.id, version: r.version }
    );
  return { timeForm, rejectTime };
}
export type TimeFormsModel = ReturnType<typeof createTimeForms>;
