import { useEffect, useRef, useState } from 'react';

import { Link } from '@/core/i18n/navigation';
import { ApiError, apiPostBinary } from '@/lib/api-client';
import { hrCalendarMonth, hrCalendarRange } from '@/lib/hr-date-display';
import { Button } from '@/components/ui/button';

import { Field, panelClass, pt, selectClass } from './common';
import { importText as t, type ImportTextKey } from './import-copy';
import { usePayrollReadGuard, type PayrollContext } from './use-payroll';

type FieldName = 'employeeCode' | 'period' | 'gross' | 'deductions';
const fields: FieldName[] = ['employeeCode', 'period', 'gross', 'deductions'];
type Sheet = {
  id: string;
  name: string;
  state: string;
  rows: {
    row: number;
    hidden: boolean;
    cells: { column: number; value: string; hidden: boolean; kind: string }[];
  }[];
};
type ImportRow = {
  row: number;
  employeeCode: string;
  period: string;
  grossCents: number | null;
  deductionsCents: number | null;
  issues: string[];
  cellIssues: { field: FieldName; code: string }[];
};
type Result = {
  rows: ImportRow[];
  matches: {
    row: number;
    outcome: string;
    reviewStatus: boolean;
    existingPostingMonthCount?: number | null;
    existingPayrolls?: {
      id: string;
      status: string;
      startOn: string | null;
      endOn: string | null;
    }[];
    coverageConflictCount?: number | null;
    coverageConflicts?: {
      id: string;
      status: string;
      startOn: string;
      endOn: string;
    }[];
    coverageUnknownCount?: number | null;
    coverageUnknownRecords?: { id: string; status: string; period: string }[];
  }[];
};
const issueText: Record<string, ImportTextKey> = {
  hidden: 'hidden',
  formula: 'formula',
  unsupported: 'unsupported',
  employee_code_not_text: 'codeText',
  period_not_text: 'periodText',
  numeric_style_unverified: 'style',
  deductions_exceed_gross: 'excess',
  duplicate_employee_period: 'duplicate',
};
const issueField: Record<string, FieldName> = {
  employee_code: 'employeeCode',
  period: 'period',
  gross: 'gross',
  deductions: 'deductions',
};
const money = (v: number | null) => (v == null ? '—' : (v / 100).toFixed(2));

export function PayrollImportPreview({ ctx }: { ctx: PayrollContext }) {
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [sheetId, setSheetId] = useState('');
  const [header, setHeader] = useState('');
  const [coverageStart, setCoverageStart] = useState('');
  const [coverageEnd, setCoverageEnd] = useState('');
  const [mapping, setMapping] = useState<Record<FieldName, string>>({
    employeeCode: '',
    period: '',
    gross: '',
    deductions: '',
  });
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ImportTextKey | null>(null);
  const controller = useRef<AbortController | null>(null);
  const readGuard = usePayrollReadGuard(ctx, 'import-preview');
  useEffect(() => () => controller.current?.abort(), []);
  const sheet = sheets.find((s) => s.id === sheetId);
  const headerRow = sheet?.rows.find((r) => String(r.row) === header);
  const validHeader = /^[1-9]\d*$/.test(header) && Number(header) <= 1_048_576;
  const mappingValues = fields.map((f) => mapping[f]);
  const coverageSpan =
    Date.parse(`${coverageEnd}T00:00:00Z`) -
    Date.parse(`${coverageStart}T00:00:00Z`);
  const coverageValid =
    (!coverageStart && !coverageEnd) ||
    (!!coverageStart &&
      !!coverageEnd &&
      Number.isFinite(coverageSpan) &&
      coverageSpan >= 0 &&
      coverageSpan <= 30 * 86400000 &&
      coverageStart >= '2000-01-01' &&
      coverageEnd <= '2199-12-31');
  const canCheck =
    !!file &&
    !!sheetId &&
    validHeader &&
    coverageValid &&
    mappingValues.every(Boolean) &&
    new Set(mappingValues).size === fields.length;
  async function run(mode: 'inspect' | 'preview') {
    if (
      !file ||
      file.size > 2_000_000 ||
      !file.name.toLowerCase().endsWith('.xlsx')
    ) {
      setError('fileError');
      return;
    }
    const abort = new AbortController();
    controller.current?.abort();
    controller.current = abort;
    setBusy(true);
    setError(null);
    setResult(null);
    const params = new URLSearchParams({ companyId: ctx.companyId, mode });
    if (mode === 'preview') {
      params.set('sheetId', sheetId);
      params.set('headerRow', header);
      for (const field of fields) params.set(field, mapping[field]);
      if (coverageStart && coverageEnd) {
        params.set('coverageStart', coverageStart);
        params.set('coverageEnd', coverageEnd);
      }
    }
    try {
      const data = await apiPostBinary<{ sheets: Sheet[] } | Result>(
        '/api/hr/payroll-import-preview?' + params,
        file,
        abort.signal,
        { 'X-WorkPass-Import-Coverage': 'v2' }
      );
      if (abort.signal.aborted) return;
      readGuard(null);
      if (mode === 'inspect' && 'sheets' in data) {
        setSheets(data.sheets);
        setSheetId('');
        setHeader('');
        setMapping({ employeeCode: '', period: '', gross: '', deductions: '' });
      } else if (mode === 'preview' && 'matches' in data) setResult(data);
    } catch (e) {
      if (abort.signal.aborted) return;
      readGuard(e);
      if (
        e instanceof ApiError &&
        [401, 403, 404].includes(e.httpStatus ?? 0)
      ) {
        setFile(null);
        setSheets([]);
        setSheetId('');
        setHeader('');
      }
      setError(
        e instanceof ApiError && e.httpStatus === 409
          ? e.reasonCode === 'payroll_import_source_changed'
            ? 'sourceChanged'
            : e.reasonCode === 'payroll_import_capacity'
              ? 'capacity'
              : 'failed'
          : 'failed'
      );
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  return (
    <section className={panelClass} aria-label={t('title')}>
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">{t('title')}</h2>
        <p className="text-muted-foreground text-sm">{t('help')}</p>
      </div>
      <Field label={t('file')}>
        <input
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          disabled={busy}
          onChange={(e) => {
            setFile(e.currentTarget.files?.[0] ?? null);
            setSheets([]);
            setSheetId('');
            setHeader('');
            setCoverageStart('');
            setCoverageEnd('');
            setResult(null);
            setError(null);
          }}
        />
      </Field>
      <Button
        type="button"
        variant="outline"
        disabled={!file || busy}
        onClick={() => void run('inspect')}
      >
        {busy ? t('loading') : t('inspect')}
      </Button>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {t(error)}
        </p>
      )}
      {!!sheets.length && (
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t('sheet')}>
            <select
              className={selectClass}
              disabled={busy}
              value={sheetId}
              onChange={(e) => {
                setSheetId(e.target.value);
                setHeader('');
                setMapping({
                  employeeCode: '',
                  period: '',
                  gross: '',
                  deductions: '',
                });
                setResult(null);
              }}
            >
              <option value="">{t('choose')}</option>
              {sheets
                .filter((s) => s.state === 'visible')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </Field>
          {sheet && (
            <Field label={t('header')}>
              <input
                className={selectClass}
                disabled={busy}
                type="number"
                min="1"
                max="1048576"
                list="payroll-import-header-samples"
                placeholder={t('choose')}
                value={header}
                onChange={(e) => {
                  setHeader(e.target.value);
                  setMapping({
                    employeeCode: '',
                    period: '',
                    gross: '',
                    deductions: '',
                  });
                  setResult(null);
                }}
              />
              <datalist id="payroll-import-header-samples">
                {sheet.rows
                  .filter((r) => !r.hidden)
                  .map((r) => (
                    <option
                      key={r.row}
                      value={r.row}
                      label={r.cells
                        .filter((c) => !c.hidden && c.kind === 'text')
                        .slice(0, 4)
                        .map((c) => c.value)
                        .join(' · ')}
                    />
                  ))}
              </datalist>
            </Field>
          )}
          {validHeader &&
            fields.map((field) => (
              <Field key={field} label={t(field)}>
                <select
                  className={selectClass}
                  disabled={busy}
                  value={mapping[field]}
                  onChange={(e) => {
                    setMapping({ ...mapping, [field]: e.target.value });
                    setResult(null);
                  }}
                >
                  <option value="">{t('choose')}</option>
                  {Array.from({ length: 50 }, (_, index) => {
                    const cell = headerRow?.cells.find(
                      (c) => c.column === index + 1
                    );
                    return (
                      <option
                        key={index}
                        value={String(index)}
                        disabled={cell?.hidden}
                      >
                        {index + 1}
                        {cell &&
                        !cell.hidden &&
                        cell.kind === 'text' &&
                        cell.value
                          ? ` · ${cell.value}`
                          : ''}
                      </option>
                    );
                  })}
                </select>
              </Field>
            ))}
          {validHeader && (
            <>
              <Field label={t('coverageStart')} hint={t('coverageHelp')}>
                <input
                  className={selectClass}
                  type="date"
                  min="2000-01-01"
                  max="2199-12-31"
                  value={coverageStart}
                  disabled={busy}
                  onChange={(e) => {
                    setCoverageStart(e.target.value);
                    setResult(null);
                  }}
                />
              </Field>
              <Field label={t('coverageEnd')}>
                <input
                  className={selectClass}
                  type="date"
                  min="2000-01-01"
                  max="2199-12-31"
                  value={coverageEnd}
                  disabled={busy}
                  onChange={(e) => {
                    setCoverageEnd(e.target.value);
                    setResult(null);
                  }}
                />
              </Field>
            </>
          )}
        </div>
      )}
      {validHeader && (
        <Button
          type="button"
          disabled={!canCheck || busy}
          onClick={() => void run('preview')}
        >
          {busy ? t('loading') : t('run')}
        </Button>
      )}
      {result && (
        <div className="space-y-3">
          <h3 className="font-semibold">{t('result')}</h3>
          <p className="text-muted-foreground text-sm">{t('note')}</p>
          <p className="text-muted-foreground text-sm">{t('postingScope')}</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[42rem] text-left text-sm">
              <thead>
                <tr>
                  {(['row', ...fields, 'result'] as const).map((name) => (
                    <th key={name} className="border-b px-2 py-2">
                      {t(name)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row) => {
                  const match = result.matches.find((m) => m.row === row.row);
                  const status: ImportTextKey =
                    match?.outcome === 'matched'
                      ? 'matched'
                      : match?.outcome === 'ambiguous'
                        ? 'ambiguous'
                        : match?.outcome === 'not_found'
                          ? 'missing'
                          : 'invalid';
                  return (
                    <tr key={row.row} className="align-top">
                      <td className="border-b p-2">{row.row}</td>
                      <td className="border-b p-2">
                        {row.employeeCode || '—'}
                      </td>
                      <td className="border-b p-2">{row.period || '—'}</td>
                      <td className="border-b p-2">{money(row.grossCents)}</td>
                      <td className="border-b p-2">
                        {money(row.deductionsCents)}
                      </td>
                      <td className="border-b p-2">
                        <ul className="space-y-1">
                          <li>{t(status)}</li>
                          {match?.reviewStatus && <li>{t('inactive')}</li>}
                          {match?.outcome === 'matched' &&
                            (match.coverageConflictCount == null ||
                            match.coverageUnknownCount == null ? (
                              <li>{t('coverageNotChecked')}</li>
                            ) : match.coverageConflictCount === 0 &&
                              match.coverageUnknownCount === 0 ? (
                              <li>{t('coverageNone')}</li>
                            ) : match.coverageConflictCount > 0 ? (
                              <li>
                                {t('coverageFound')}:{' '}
                                {match.coverageConflictCount}
                              </li>
                            ) : null)}
                          {match?.coverageConflicts?.map((record) => (
                            <li key={'coverage-' + record.id}>
                              {['draft', 'approved', 'void'].includes(
                                record.status
                              )
                                ? pt(record.status)
                                : t('invalid')}{' '}
                              · {hrCalendarRange(record.startOn, record.endOn)}{' '}
                              ·{' '}
                              <Link
                                className="text-primary underline"
                                target="_blank"
                                rel="noopener noreferrer"
                                href={
                                  '/hr-payroll-settlement?' +
                                  new URLSearchParams({
                                    companyId: ctx.companyId,
                                    scope: 'management',
                                    id: record.id,
                                  })
                                }
                              >
                                {pt('open')}
                              </Link>
                            </li>
                          ))}
                          {(match?.coverageConflictCount ?? 0) >
                            (match?.coverageConflicts?.length ?? 0) && (
                            <li>{t('additionalRecords')}</li>
                          )}
                          {!!match?.coverageUnknownCount && (
                            <li>
                              {t('coverageUnknown')}:{' '}
                              {match.coverageUnknownCount}
                            </li>
                          )}
                          {match?.coverageUnknownRecords?.map((record) => (
                            <li key={'unknown-' + record.id}>
                              {['draft', 'approved', 'void'].includes(
                                record.status
                              )
                                ? pt(record.status)
                                : t('invalid')}{' '}
                              · {t('period')}: {hrCalendarMonth(record.period)}{' '}
                              ·{' '}
                              <Link
                                className="text-primary underline"
                                target="_blank"
                                rel="noopener noreferrer"
                                href={
                                  '/hr-payroll-settlement?' +
                                  new URLSearchParams({
                                    companyId: ctx.companyId,
                                    scope: 'management',
                                    id: record.id,
                                  })
                                }
                              >
                                {pt('open')}
                              </Link>
                            </li>
                          ))}
                          {(match?.coverageUnknownCount ?? 0) >
                            (match?.coverageUnknownRecords?.length ?? 0) && (
                            <li>{t('additionalRecords')}</li>
                          )}
                          {!!match?.existingPostingMonthCount && (
                            <li>
                              {t('existingPostingMonth')}:{' '}
                              {match.existingPostingMonthCount}
                            </li>
                          )}
                          {match?.existingPayrolls?.map((record) => (
                            <li key={record.id}>
                              {['draft', 'approved', 'void'].includes(
                                record.status
                              )
                                ? pt(record.status)
                                : t('invalid')}
                              {record.startOn && record.endOn
                                ? ` · ${hrCalendarRange(record.startOn, record.endOn)}`
                                : ''}
                              {' · '}
                              <Link
                                className="text-primary underline"
                                target="_blank"
                                rel="noopener noreferrer"
                                href={
                                  '/hr-payroll-settlement?' +
                                  new URLSearchParams({
                                    companyId: ctx.companyId,
                                    scope: 'management',
                                    id: record.id,
                                  })
                                }
                              >
                                {pt('open')}
                              </Link>
                            </li>
                          ))}
                          {(match?.existingPostingMonthCount ?? 0) >
                            (match?.existingPayrolls?.length ?? 0) && (
                            <li>{t('additionalRecords')}</li>
                          )}
                          {row.issues.map((issue, i) => (
                            <li key={issue + i}>
                              {issueField[issue]
                                ? t(issueField[issue]) + ': '
                                : ''}
                              {t(issueText[issue] ?? 'invalid')}
                            </li>
                          ))}
                          {row.cellIssues.map((issue, i) => (
                            <li key={issue.field + issue.code + i}>
                              {t(issue.field)}:{' '}
                              {t(issueText[issue.code] ?? 'invalid')}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
