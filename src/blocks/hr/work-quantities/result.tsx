import type {
  WorkQuantityBuckets,
  WorkQuantityPreview,
  WorkQuantityStatement,
} from '@/config/hr/work-quantities';

import { Id, Label, Minutes, Notice, qt, Summary } from './common';
import { quantityBuckets } from './editor-model';
import { IssueList } from './policy-test';

type Result = WorkQuantityPreview | WorkQuantityStatement['preview'];
export function BucketSummary({ value }: { value: WorkQuantityBuckets }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-3">
      {quantityBuckets.map((b) => (
        <div key={b}>
          <dt className="text-muted-foreground text-sm">{qt('bucket.' + b)}</dt>
          <dd>
            <Minutes value={value[b]} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
export function QuantityResult({
  value,
  saved = false,
}: {
  value: Result;
  saved?: boolean;
}) {
  return (
    <div className="space-y-5">
      <Notice>{qt(saved ? 'savedResult' : 'previewResult')}</Notice>
      {saved && (
        <Notice>
          {qt(value.sourceCurrent ? 'sourceCurrent' : 'sourceChanged')}
        </Notice>
      )}
      <Summary
        rows={[
          [qt('person'), value.personName],
          [qt('period'), `${value.period.startOn} – ${value.period.endOn}`],
          [
            qt('mode'),
            qt(
              value.mode === 'allowance_only' ? 'modeAllowanceOnly' : 'modeAll'
            ),
          ],
          [qt('timezone'), value.timezone],
          [
            qt('status'),
            <Label
              group={saved ? 'savedStatus' : 'status'}
              value={value.status}
            />,
          ],
        ]}
      />
      <Notice>{qt('canonicalUnchanged')}</Notice>
      <IssueList issues={value.blockers} />
      <IssueList issues={value.warnings} />
      <h3 className="text-lg font-semibold">{qt('canonicalSources')}</h3>
      {!value.sources.days.length && <p>{qt('noSources')}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr>
              <th className="p-2">{qt('date')}</th>
              <th>{qt('normalMinutes')}</th>
              <th>{qt('overtimeMinutes')}</th>
              <th>{qt('sourceCount')}</th>
            </tr>
          </thead>
          <tbody>
            {value.sources.days.map((d) => (
              <tr className="border-t" key={d.date}>
                <td className="p-2">{d.date}</td>
                <td>{d.normalMinutes}</td>
                <td>{d.overtimeMinutes}</td>
                <td>{d.timesheetIds.length}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="space-y-3 rounded-lg border p-4">
        <summary className="cursor-pointer font-medium">
          {qt('richSources')}
        </summary>
        {value.sources.richDays.map((r, i) => (
          <article
            key={r.calculationId + i}
            className="space-y-3 border-t py-3"
          >
            <p>
              {qt('businessDate')}: {r.businessDate} · {qt('actualDates')}:{' '}
              {r.actualDates.join(', ')}
            </p>
            <Label group="richStatus" value={r.status} />
            <IssueList
              issues={r.reasonCodes.map((code) => ({
                code,
                date: r.businessDate,
                policyId: null,
              }))}
            />
            {r.raw && (
              <>
                <h4>{qt('basis.raw')}</h4>
                <BucketSummary value={r.raw.buckets} />
                <p>
                  {qt('metric.late_arrival')}: {r.raw.lateArrivalMinutes} ·{' '}
                  {qt('metric.early_departure')}: {r.raw.earlyDepartureMinutes}
                </p>
              </>
            )}
            {r.counted && (
              <>
                <h4>{qt('basis.counted')}</h4>
                <BucketSummary value={r.counted.buckets} />
                <p>
                  {qt('metric.late_arrival')}: {r.counted.lateArrivalMinutes} ·{' '}
                  {qt('metric.early_departure')}:{' '}
                  {r.counted.earlyDepartureMinutes}
                </p>
              </>
            )}
          </article>
        ))}
      </details>
      <h3 className="text-lg font-semibold">{qt('adjustments')}</h3>
      {!value.adjustments.length && <p>{qt('noAdjustments')}</p>}
      {value.adjustments.map((r, i) => (
        <article
          className="space-y-4 rounded-xl border p-4"
          key={r.policyId + r.businessDate + i}
        >
          <h4 className="font-semibold">
            {r.businessDate} ·{' '}
            {value.policyReferences?.find((p) => p.id === r.policyId)?.name ??
              qt('savedPolicy')}
          </h4>
          <h5>{qt('before')}</h5>
          <BucketSummary value={r.before} />
          <h5>{qt('remaining')}</h5>
          <BucketSummary value={r.remaining} />
          <Summary
            rows={[
              [qt('deductedMinutes'), <Minutes value={r.deductedMinutes} />],
              [qt('unappliedMinutes'), <Minutes value={r.unappliedMinutes} />],
            ]}
          />
          <details>
            <summary className="cursor-pointer">{qt('trace')}</summary>
            <ol className="space-y-2 pt-3">
              {r.trace.map((x, j) => (
                <li className="space-y-1 rounded-md border p-3 text-sm" key={j}>
                  <Label group="trace" value={x.code} />
                  {x.bucket && (
                    <span>
                      {' '}
                      · <Label group="bucket" value={x.bucket} />
                    </span>
                  )}
                  <div className="flex flex-wrap gap-4">
                    {(
                      [
                        'inputMinutes',
                        'segmentCount',
                        'requestedMinutes',
                        'appliedMinutes',
                        'unappliedMinutes',
                      ] as const
                    ).map(
                      (k) =>
                        x[k] !== undefined && (
                          <span key={k}>
                            {qt(k)}: {x[k]}
                          </span>
                        )
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </details>
        </article>
      ))}
      <h3 className="text-lg font-semibold">{qt('allowances')}</h3>
      <Notice>{qt('moneyNotCalculated')}</Notice>
      {!value.allowances.length && <p>{qt('noAllowances')}</p>}
      {value.allowances.map((r, i) => (
        <article
          key={r.policyId + r.occurrenceKey + i}
          className="space-y-3 rounded-xl border p-4"
        >
          <h4 className="font-semibold">
            {r.name} · {r.date}
          </h4>
          <Summary
            rows={[
              [
                qt('quantity'),
                `${r.quantity.numerator}/${r.quantity.denominator}`,
              ],
              [qt('unit'), <Label group="unit" value={r.unit} />],
              [
                qt('rateSnapshot'),
                r.rateVisibility === 'provided' && r.rate ? (
                  `${r.rate.currency} ${r.rate.minorUnits} ${qt('minorUnits')} / (${r.rate.per.numerator}/${r.rate.per.denominator})`
                ) : (
                  <Label group="rateVisibility" value={r.rateVisibility} />
                ),
              ],
              [qt('amount'), qt('notCalculated')],
            ]}
          />
          <p className="text-sm">
            {qt('occurrenceKey')}: <Id>{r.occurrenceKey}</Id>
          </p>
        </article>
      ))}
      <details className="space-y-4 rounded-xl border p-4">
        <summary className="cursor-pointer font-semibold">
          {qt('savedPolicies')}
        </summary>
        {value.policyReferences?.map((p) => (
          <article className="space-y-3 border-t py-3" key={p.kind + p.id}>
            <p className="font-semibold">
              {p.name} · {p.code} · {qt('revision')} {p.revision}
            </p>
            <p>
              {p.effectiveFrom} – {p.effectiveUntil ?? qt('openEnded')}
            </p>
            <Id>{p.id}</Id>
            {p.basis && (
              <p>
                {qt('basis')}: <Label group="basis" value={p.basis} />
              </p>
            )}
            {p.allowance && (
              <Summary
                rows={[
                  [
                    qt('measurement'),
                    <Label
                      group="measurement"
                      value={p.allowance.measurement}
                    />,
                  ],
                  [qt('unit'), <Label group="unit" value={p.allowance.unit} />],
                  [qt('minimumMinutes'), p.allowance.minimumMinutes],
                  [qt('perSite'), qt(p.allowance.perSite ? 'yes' : 'no')],
                  [
                    qt('occurrence'),
                    <Label group="occurrence" value={p.allowance.occurrence} />,
                  ],
                  [
                    qt('dayMode'),
                    <Label group="dayMode" value={p.allowance.dayMode} />,
                  ],
                  [qt('dailyMinutes'), p.allowance.dailyMinutes],
                  [
                    qt('proration'),
                    <Label group="proration" value={p.allowance.proration} />,
                  ],
                  [
                    qt('maximumQuantity'),
                    p.allowance.maximumQuantity
                      ? `${p.allowance.maximumQuantity.numerator}/${p.allowance.maximumQuantity.denominator}`
                      : qt('unlimited'),
                  ],
                  [qt('stackingGroup'), p.allowance.stackingGroup],
                  [
                    qt('allowStacking'),
                    qt(p.allowance.allowStacking ? 'yes' : 'no'),
                  ],
                ]}
              />
            )}
            {p.steps?.map((s, i) => (
              <div className="space-y-2 rounded border p-3 text-sm" key={s.id}>
                <p>
                  {qt('step')} {i + 1} ·{' '}
                  <Label group="stepKind" value={s.kind} /> ·{' '}
                  <Label group="metric" value={s.sourceMetric} />
                </p>
                <p>
                  {qt('thresholdMinutes')}: {s.thresholdMinutes} ·{' '}
                  {qt('excludeThreshold')}:{' '}
                  {qt(s.excludeThreshold ? 'yes' : 'no')}
                </p>
                <p>
                  {qt('segmentMinutes')}: {s.segmentMinutes} ·{' '}
                  <Label group="segmentMode" value={s.segmentMode} /> ·{' '}
                  {qt('deductMinutesPerSegment')}: {s.deductMinutesPerSegment}
                </p>
                <p>
                  {qt('maximumDeduction')}:{' '}
                  {s.maximumDeductionMinutes ?? qt('unlimited')}
                </p>
                <p>
                  {qt('targetOrder')}:{' '}
                  {s.targetOrder.map((b) => qt('bucket.' + b)).join(' → ')}
                </p>
              </div>
            ))}
          </article>
        ))}
      </details>
    </div>
  );
}
