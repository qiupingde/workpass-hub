import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, create } from 'react-test-renderer';

import { ProjectSummaryPeriodGate } from '../src/blocks/hr/workspace/project-summary-period-gate';
import { supportedLocales } from '../src/config/locale';
import { hrDictionary } from '../src/server/hr/localized-text';

test('editing a loaded month hides its monetary result until the selection matches again', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  let renderer: ReturnType<typeof create>;
  const view = (period: string, submitted: string) => (
    <ProjectSummaryPeriodGate period={period} submitted={submitted}>
      <output>SGD 3,020.00</output>
    </ProjectSummaryPeriodGate>
  );
  await act(() => {
    renderer = create(view('2030-03', '2030-03'));
  });
  assert.equal(renderer!.root.findAllByType('output').length, 1);
  await act(() => {
    renderer!.update(view('2030-04', '2030-03'));
  });
  assert.equal(renderer!.root.findAllByType('output').length, 0);
  assert.equal(renderer!.root.findAllByProps({ role: 'status' }).length, 1);
  assert.notEqual(
    renderer!.root.findByProps({ role: 'status' }).children.join(''),
    'hr.projectSalary.summaryMonthChanged'
  );
  await act(() => {
    renderer!.update(view('', '2030-03'));
  });
  assert.equal(renderer!.root.findAllByType('output').length, 0);
  await act(() => {
    renderer!.update(view('2030-04', '2030-04'));
  });
  assert.equal(renderer!.root.findAllByType('output').length, 1);
  await act(() => renderer!.unmount());
});

test('the changed-month prompt exists for all supported languages', () => {
  for (const locale of supportedLocales)
    assert.ok(
      hrDictionary(locale)['hr.projectSalary.summaryMonthChanged']?.trim(),
      locale
    );
});
