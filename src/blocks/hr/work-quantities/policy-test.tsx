import type {
  WorkQuantityExampleEvaluation,
  WorkQuantityIssue,
  WorkQuantityPolicyTestResult,
} from '@/config/hr/work-quantities';

import { Notice, qt } from './common';
import { quantityBuckets } from './editor-model';

export function IssueList({ issues }: { issues: WorkQuantityIssue[] }) {
  return (
    <div className="space-y-2">
      {issues.map((issue, i) => {
        const key = issue.code.startsWith('quantity_example_mismatch_')
          ? 'quantity_example_mismatch'
          : issue.code;
        const label = qt('issue.' + key);
        return (
          <p className="rounded-md border p-3 text-sm" role="status" key={i}>
            {issue.date && <strong>{issue.date} · </strong>}
            {label.startsWith('hr.workQuantities.')
              ? qt('unknownIssue')
              : label}
            {issue.code.startsWith('quantity_example_mismatch_') &&
              ' ' + issue.code.split('_').at(-1)}
          </p>
        );
      })}
    </div>
  );
}
function Comparison({ value }: { value: WorkQuantityExampleEvaluation }) {
  const rows: Array<[string, string | number, string | number]> = [];
  for (const b of quantityBuckets)
    if (value.expected.remaining || value.actual.remaining)
      rows.push([
        qt('bucket.' + b),
        value.expected.remaining?.[b] ?? '—',
        value.actual.remaining?.[b] ?? '—',
      ]);
  for (const k of ['deductedMinutes', 'unappliedMinutes'] as const)
    if (value.expected[k] !== undefined || value.actual[k] !== undefined)
      rows.push([qt(k), value.expected[k] ?? '—', value.actual[k] ?? '—']);
  if (value.expected.quantity || value.actual.quantity)
    rows.push([
      qt('quantity'),
      value.expected.quantity
        ? `${value.expected.quantity.numerator}/${value.expected.quantity.denominator}`
        : '—',
      value.actual.quantity
        ? `${value.actual.quantity.numerator}/${value.actual.quantity.denominator}`
        : '—',
    ]);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className="p-2 text-left">{qt('item')}</th>
            <th>{qt('expected')}</th>
            <th>{qt('actual')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, expected, actual]) => (
            <tr key={label} className="border-t">
              <td className="p-2">{label}</td>
              <td className="text-center">{expected}</td>
              <td
                className={
                  'text-center ' +
                  (expected !== actual ? 'text-destructive' : '')
                }
              >
                {actual}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function PolicyTestResult({
  result,
}: {
  result: WorkQuantityPolicyTestResult;
}) {
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <h3 className="font-semibold">
        {qt(result.valid ? 'examplesPassed' : 'examplesFailed')}
      </h3>
      <Notice>{qt('examplePassHelp')}</Notice>
      <IssueList issues={result.issues} />
      {result.examples.map((e, i) => (
        <article key={i} className="space-y-2 rounded-md border p-3">
          <h4>
            {e.name} · {qt(e.passed ? 'passed' : 'failed')}
          </h4>
          <Comparison value={e} />
          <IssueList issues={e.issues} />
        </article>
      ))}
    </section>
  );
}
