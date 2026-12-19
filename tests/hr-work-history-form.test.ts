import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCommonForms } from '../src/blocks/hr/workspace/CommonForms';
import { createPersonnelForms } from '../src/blocks/hr/workspace/PersonnelForms';

test('new employee form forwards country, region and payslip language to person.save', async () => {
  let form: any;
  let submitted: any;
  const context: any = {
    w: { capabilities: { payslipLocale: true, homeRegion: true } },
    setForm: (value: any) => {
      form = value;
    },
    run: async (action: string, data: unknown) => {
      submitted = { action, data };
    },
  };
  const common = createCommonForms(context);
  createPersonnelForms({ ...context, ...common }).personForm();
  const values = Object.fromEntries(
    form.fields.map((field: any) => [field.name, field.value ?? ''])
  );
  Object.assign(values, {
    fullName: 'Synthetic worker',
    nationality: 'இந்தியா',
    homeRegion: 'தமிழ்நாடு',
    payslipLocale: 'auto',
  });
  await form.onSubmit(values);
  assert.equal(submitted.action, 'person.save');
  assert.equal(submitted.data.nationality, 'இந்தியா');
  assert.equal(submitted.data.homeRegion, 'தமிழ்நாடு');
  assert.equal(submitted.data.payslipLocale, 'auto');
});

test('employee payslip language is offered only when the service supports it', () => {
  let form: any[] = [];
  const context: any = {
    openForm: (...args: any[]) => {
      form = args;
    },
  };
  createPersonnelForms(context).personForm();
  assert.equal(
    form[1].some((field: any) => field.name === 'payslipLocale'),
    false
  );
  assert.equal(
    form[1].some((field: any) => field.name === 'homeRegion'),
    false
  );
  context.w = { capabilities: { payslipLocale: true } };
  createPersonnelForms(context).personForm();
  assert.equal(
    form[1].some((field: any) => field.name === 'homeRegion'),
    false
  );
  context.w = { capabilities: { payslipLocale: true, homeRegion: true } };
  const forms = createPersonnelForms(context);
  forms.personForm();
  const preference = form[1].find(
    (field: any) => field.name === 'payslipLocale'
  );
  assert.equal(
    form[1].find((field: any) => field.name === 'homeRegion').value,
    ''
  );
  assert.equal(preference.value, 'auto');
  assert.ok(preference.options.some((option: any) => option.value === 'ta'));
  forms.personForm(undefined, {
    nationality: 'India',
    homeRegion: 'Tamil Nadu',
  });
  assert.equal(
    form[1].find((field: any) => field.name === 'nationality').value,
    'India'
  );
  assert.equal(
    form[1].find((field: any) => field.name === 'homeRegion').value,
    'Tamil Nadu'
  );
  forms.personForm({
    id: 'person',
    version: 2,
    payslipLocale: 'bn',
    homeRegion: 'Tamil Nadu',
  } as any);
  assert.equal(
    form[1].find((field: any) => field.name === 'homeRegion').value,
    'Tamil Nadu'
  );
  assert.equal(
    form[1].find((field: any) => field.name === 'payslipLocale').value,
    'bn'
  );
});

test('work history form asks for relevant information and preserves saved metadata', () => {
  let form: any[] = [];
  const context = {
    personId: 'person',
    pf: () => ({ name: 'personId', value: 'person', required: true }),
    openForm: (...args: any[]) => {
      form = args;
    },
  };
  const forms = createPersonnelForms(context as any);
  forms.workHistoryForm();
  assert.equal(form[0], 'newWorkHistory');
  assert.deepEqual(
    form[1].map((field: any) => field.name),
    ['personId', 'title', 'issuer', 'startOn', 'endOn', 'detail']
  );
  assert.equal(
    form[1].find((field: any) => field.name === 'issuer').required,
    true
  );
  assert.deepEqual(form[3], { kind: 'work_history' });
  const newPayload = form[4]({
    personId: 'person',
    title: 'Technician',
    issuer: 'Former employer',
    startOn: '',
    endOn: '',
    detail: 'Note',
  });
  assert.equal(newPayload.detailsJson.notes, 'Note');
  assert.equal(newPayload.issuer, 'Former employer');
  forms.recordForm({
    id: 'record',
    version: 3,
    personId: 'person',
    kind: 'work_history',
    title: 'Technician',
    issuer: 'Former employer',
    startOn: null,
    endOn: null,
    detailsJson: '{"notes":"old","source":"legacy"}',
  } as any);
  assert.equal(form[0], 'editWorkHistory');
  assert.deepEqual(form[3], { id: 'record', version: 3, personId: 'person' });
  assert.equal(
    form[1].find((field: any) => field.name === 'issuer').required,
    true
  );
  const edited = form[4]({
    title: 'Technician',
    issuer: 'Former employer',
    startOn: '',
    endOn: '',
    detail: 'Updated',
  });
  assert.deepEqual(edited.detailsJson, { notes: 'Updated', source: 'legacy' });
  forms.recordForm({
    id: 'legacy',
    version: 4,
    personId: 'person',
    kind: 'work_history',
    title: 'Technician',
    issuer: '',
    startOn: null,
    endOn: null,
    detailsJson: '{"notes":"old","source":"legacy"}',
  } as any);
  assert.equal(
    form[1].find((field: any) => field.name === 'issuer').required,
    false
  );
  assert.deepEqual(form[3], { id: 'legacy', version: 4, personId: 'person' });
  const legacyEdit = form[4]({
    title: 'Technician',
    issuer: '',
    startOn: '',
    endOn: '',
    detail: 'Updated',
  });
  assert.equal(legacyEdit.issuer, '');
  assert.deepEqual(legacyEdit.detailsJson, {
    notes: 'Updated',
    source: 'legacy',
  });
});
