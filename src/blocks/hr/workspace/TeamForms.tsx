import { HR_ROLES } from '@/config/hr/permissions';
import {
  type HrAssignment,
  type HrMembership,
  type HrSite,
} from '@/config/hr/types';
import { decodeLocation, encodeLocation } from '@/components/hr/record-form';

import type { CommonFormsModel } from './CommonForms';
import type { Context } from './form-context';
import { mapLabels, newField, opts, t, today } from './helpers';
import { PersonTag } from './types';

export function createTeamForms(ctx: Context & CommonFormsModel) {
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
  const siteForm = (s?: HrSite) =>
    openForm(
      s ? 'editSite' : 'newSite',
      [
        newField('name', 'siteName', 'text', s?.name ?? '', true),
        {
          name: 'location',
          label: t('field.address'),
          type: 'location',
          wide: true,
          value: encodeLocation({
            address: s?.address ?? '',
            latitude: s?.latitude == null ? '' : String(s.latitude),
            longitude: s?.longitude == null ? '' : String(s.longitude),
          }),
          locationLabels: mapLabels(),
        },
        memberField(s?.foremanUserId, 'foremanUserId'),
        {
          ...newField('status', 'status', 'text', s?.status ?? 'active'),
          options: opts(['active', 'inactive']),
          required: true,
        },
      ],
      'site.save',
      s ? { id: s.id, version: s.version } : {},
      ({ location, ...v }) => ({ ...v, ...decodeLocation(location) })
    );
  const assignmentForm = (r?: HrAssignment) =>
    openForm(
      r ? 'editAssignment' : 'newAssignment',
      [
        ...(!r ? [pf()] : []),
        {
          name: 'siteId',
          label: t('field.siteId'),
          value: r?.siteId ?? '',
          options: siteOptions,
          required: true,
        },
        memberField(r?.foremanUserId, 'foremanUserId'),
        newField('startOn', 'startOn', 'date', r?.startOn ?? today(), true),
        newField('endOn', 'endOn', 'date', r?.endOn ?? ''),
        newField('notes', 'notes', 'textarea', r?.notes ?? ''),
      ],
      'assignment.save',
      r ? { id: r.id, version: r.version, personId: r.personId } : {},
      undefined,
      t('assignmentHelp')
    );
  const memberForm = (r?: HrMembership) =>
    openForm(
      r ? 'editMember' : 'newMember',
      [
        newField('email', 'memberEmail', 'email', r?.email ?? '', true),
        {
          ...newField('role', 'role', 'text', r?.role ?? 'hr'),
          options: HR_ROLES.map((value) => ({
            value,
            label: t('role.' + value),
          })),
          required: true,
        },
        {
          name: 'personId',
          label: t('field.linkedEmployee'),
          value: r?.personId ?? '',
          options: [
            { value: '', label: t('unlinkedEmployee') },
            ...(w?.people ?? []).map((p) => ({
              value: p.id,
              label: `${p.fullName} · ${p.personnelCode}`,
            })),
          ],
        },
        {
          ...newField(
            'active',
            'active',
            'text',
            r?.active === false ? 'false' : 'true'
          ),
          options: [
            { value: 'true', label: t('status.active') },
            { value: 'false', label: t('status.inactive') },
          ],
          required: true,
        },
      ],
      'member.save',
      r ? { id: r.id, version: r.version } : {},
      (v) => ({
        ...v,
        active: v.active === 'true',
        personId: v.personId || null,
      }),
      t('memberHelp')
    );
  const tagForm = (tag?: PersonTag) =>
    openForm(
      tag ? 'editTag' : 'newTag',
      [
        newField('name', 'tagName', 'text', tag?.name ?? '', true),
        newField('color', 'tagColor', 'color', tag?.color ?? '#117769'),
        newField(
          'description',
          'tagDescription',
          'text',
          tag?.description ?? ''
        ),
        {
          ...newField(
            'archived',
            'status',
            'text',
            tag?.archived ? 'true' : 'false'
          ),
          options: [
            { value: 'false', label: t('status.active') },
            { value: 'true', label: t('tagArchived') },
          ],
          required: true,
        },
      ],
      'tag.save',
      tag ? { id: tag.id, version: tag.version } : {},
      (v) => ({ ...v, archived: v.archived === 'true' }),
      t('tagHelp')
    );
  return { siteForm, assignmentForm, memberForm, tagForm };
}
export type TeamFormsModel = ReturnType<typeof createTeamForms>;
