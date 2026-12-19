import { presentWorkLimitIntent } from '@/lib/hr-work-limit-intent';
import { type FormField } from '@/components/hr/record-form';

import type { Context } from './form-context';
import { newField, t } from './helpers';

export function isImmutableTaskApplication(
  action: string,
  editing: boolean,
  field: string
): boolean {
  return editing && action === 'task.save' && field === 'applicationId';
}

export function createCommonForms(ctx: Context) {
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
  } = ctx;
  const openForm = (
    title: string,
    fields: FormField[],
    action: string,
    base: Record<string, unknown> = {},
    transform?: (v: Record<string, string>) => Record<string, unknown>,
    description?: string
  ) =>
    setForm({
      title: t(title),
      description,
      ...(action === 'time.save' && w?.company
        ? {
            inspectLabel: t('workLimits.checkLimits'),
            onInspect: (v: Record<string, string>) => {
              presentWorkLimitIntent(
                {
                  action: 'time.save',
                  data: { ...base, ...(transform ? transform(v) : v) },
                },
                w?.company?.id || ''
              );
            },
          }
        : {}),
      fields:
        base.id &&
        [
          'person.save',
          'application.save',
          'task.save',
          'site.save',
          'assignment.save',
          'employment.save',
          'record.save',
          'member.save',
          'tag.save',
          'time.save',
        ].includes(action)
          ? [
              ...fields.map((f) => ({
                ...f,
                disabled:
                  isImmutableTaskApplication(action, true, f.name) ||
                  (
                    {
                      'record.save': ['kind', 'applicationId'],
                      'assignment.save': ['siteId', 'foremanUserId', 'startOn'],
                      'employment.save': ['applicationId'],
                      'member.save': ['email'],
                      'time.save': ['siteId', 'date'],
                    } as Record<string, string[]>
                  )[action]?.includes(f.name),
              })),
              newField('changeReason', 'changeReason', 'textarea'),
            ]
          : fields,
      onSubmit: async (v) => {
        await run(action, { ...base, ...(transform ? transform(v) : v) });
      },
    });
  const companyForm = () =>
    setForm({
      title: t('createCompany'),
      description: `${t('companyHelp')} ${t('faceDefaultCompanyHelp')}`,
      fields: [
        newField('name', 'companyName', 'text', '', true),
        newField('uen'),
        newField('cpfNumber'),
      ],
      onSubmit: async (v) => {
        const result = await run('company.create', v);
        const id = String(
          result.id ?? (result.company as { id?: string })?.id ?? ''
        );
        if (id) setCompanyId(id);
      },
    });
  const companyEditForm = () => {
    const c = w?.company;
    if (!c) return;
    setForm({
      title: t('editCompany'),
      description: t('editCompanyHelp'),
      fields: [
        newField('name', 'companyName', 'text', c.name, true),
        newField('uen', 'uen', 'text', c.uen),
        newField('cpfNumber', 'cpfNumber', 'text', c.cpfNumber),
        newField('changeReason', 'changeReason', 'textarea'),
      ],
      onSubmit: async (v) => {
        await run('company.save', { ...v, version: c.version });
      },
    });
  };
  return { openForm, companyForm, companyEditForm };
}
export type CommonFormsModel = ReturnType<typeof createCommonForms>;
