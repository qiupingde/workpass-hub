import { type AppLocale } from '@/config/locale';
import type { readProjectTimeQuantities } from '@/modules/hr/project-cost/time-allocation';
import { configuredText } from '@/lib/hr-config-text';

import { projectTimeSubtotals } from './project-time-subtotals';

type Report = Awaited<ReturnType<typeof readProjectTimeQuantities>>;
export type ExportLabels = {
  scope: string;
  received: string;
  filters: string;
  sourceCount: string;
  columns: [string, string, string, string, string, string, string, string];
  detail: string;
  stale: string;
  unallocated: string;
  levels: [string, string, string];
};

// A leading apostrophe forces untrusted names, codes and filters to be text in
// common spreadsheet importers, including whitespace/control-prefixed formulas.
function csvCell(value: string | number) {
  let text = String(value);
  if (
    typeof value === 'string' &&
    (/^[\s\u0000-\u001f]*[=+\-@]/u.test(text) || /^[ \t]*[\t\r\n]/u.test(text))
  )
    text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

/** Only exports a bounded report already obtained and authorized by the server. */
export function projectTimeCsv(input: {
  report: Report;
  locale: AppLocale;
  receivedAt: number;
  employeeSearch: string;
  siteSearch: string;
  labels: ExportLabels;
}) {
  const { report, locale, labels } = input;
  const rows: (string | number)[][] = [
    [labels.scope],
    [labels.received, new Date(input.receivedAt).toISOString()],
    [
      labels.filters,
      report.startOn,
      report.endOn,
      input.employeeSearch,
      input.siteSearch,
    ],
    [labels.sourceCount, report.sourceCount],
    [...labels.columns],
    [
      labels.unallocated,
      '',
      '',
      '',
      '',
      report.unallocated.normalMinutes,
      report.unallocated.overtimeMinutes,
      '',
    ],
  ];
  const text = (name: {
    name: string;
    nameTranslations: Record<string, string>;
  }) => configuredText(name.name, name.nameTranslations, locale);
  for (const subtotal of projectTimeSubtotals(report.groups)) {
    const label = subtotal.labels
      .map((v) =>
        (subtotal.level === 'project'
          ? [v.project]
          : subtotal.level === 'group'
            ? [v.project, v.group]
            : [v.project, v.group, v.job]
        )
          .map(text)
          .join(' / ')
      )
      .join(' | ');
    rows.push([
      labels.levels[
        subtotal.level === 'project' ? 0 : subtotal.level === 'group' ? 1 : 2
      ],
      label,
      '',
      '',
      '',
      subtotal.normalMinutes,
      subtotal.overtimeMinutes,
      JSON.stringify(subtotal.ids),
    ]);
  }
  for (const group of report.groups) {
    rows.push([
      labels.detail,
      group.labels
        .map((v) => [v.project, v.group, v.job].map(text).join(' / '))
        .join(' | '),
      group.personName,
      group.personnelCode,
      group.date,
      group.normalMinutes,
      group.overtimeMinutes,
      JSON.stringify([
        group.projectId,
        group.groupId,
        group.jobId,
        group.personId,
      ]),
    ]);
  }
  for (const source of report.staleSources) {
    rows.push([
      labels.stale,
      '',
      source.personName,
      source.personnelCode,
      source.date,
      '',
      '',
      source.id,
    ]);
  }
  return (
    '\ufeff' +
    rows.map((row) => row.map(csvCell).join(',')).join('\r\n') +
    '\r\n'
  );
}
