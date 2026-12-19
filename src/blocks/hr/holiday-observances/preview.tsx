import { useEffect, useState } from 'react';

import type {
  HolidayImpactPage,
  HolidayObservancePreview,
} from '@/config/hr/holiday-observances';
import { ApiError } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { ht, Issues, Notice, Pager, QueryBody, Select } from './common';
import { PersonalDay } from './day-explanation';
import { ImpactSource, ScheduleSource } from './source-record';
import { useHolidayQuery, type HolidayContext } from './use-holidays';
import { impactParams } from './validation';

function ImpactPages({
  ctx,
  preview,
  onStale,
}: {
  ctx: HolidayContext;
  preview: HolidayObservancePreview;
  onStale: () => void;
}) {
  const [page, setPage] = useState(1),
    [type, setType] = useState('');
  const q = useHolidayQuery<HolidayImpactPage>(
    ctx,
    'impacts',
    impactParams(preview.impactContext, preview.sourceFingerprint, page, type)
  );
  useEffect(() => {
    if (
      (q.error instanceof ApiError && q.error.httpStatus === 409) ||
      (q.data && q.data.sourceFingerprint !== preview.sourceFingerprint)
    )
      onStale();
  }, [q.error, q.data, preview.sourceFingerprint, onStale]);
  return (
    <section className="space-y-4">
      <Select
        label="impactType"
        value={type}
        onChange={(v) => {
          setType(v);
          setPage(1);
        }}
      >
        <option value="">{ht('all')}</option>
        {[
          'leave',
          'timesheet',
          'quantity_statement',
          'entitlement_lot',
          'payroll',
        ].map((k) => (
          <option key={k} value={k}>
            {ht('recordType.' + k)}
          </option>
        ))}
      </Select>
      <Notice>{ht('impactHelp')}</Notice>
      <QueryBody query={q}>
        {(d) => (
          <>
            {d.sourceFingerprint !== preview.sourceFingerprint ? (
              <Notice>{ht('previewChanged')}</Notice>
            ) : (
              <>
                {!d.items.length && <p>{ht('noImpacts')}</p>}
                {d.items.map((r, i) => (
                  <article
                    key={r.recordType + ':' + (r.id || i)}
                    className="space-y-3 rounded border p-3"
                  >
                    <h4>{ht('recordType.' + r.recordType)}</h4>
                    <Issues codes={[r.code]} />
                    <ImpactSource ctx={ctx} row={r} />
                  </article>
                ))}
                <Pager
                  page={d.page}
                  pageSize={d.pageSize}
                  total={d.total}
                  busy={q.isFetching}
                  onPage={setPage}
                />
              </>
            )}
          </>
        )}
      </QueryBody>
    </section>
  );
}
export function ObservancePreview({
  ctx,
  value,
  onStale,
}: {
  ctx: HolidayContext;
  value: HolidayObservancePreview;
  onStale: () => void;
}) {
  const [showImpacts, setShowImpacts] = useState(false);
  const dates = Array.from(
    new Set([...value.before, ...value.after].map((d) => d.date))
  ).sort();
  return (
    <section className="space-y-4 rounded-xl border p-4">
      <h3 className="font-semibold">{ht('previewTitle')}</h3>
      <Notice>{ht('classificationOnly')}</Notice>
      <p>
        {ht('targetSchedule')}: {ht('schedule.' + value.targetSchedule.status)}
      </p>
      <Issues codes={value.targetSchedule.reasonCodes} />
      {value.targetSchedule.source && (
        <ScheduleSource ctx={ctx} source={value.targetSchedule.source} />
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr>
              <th className="p-2">{ht('date')}</th>
              <th className="p-2">{ht('before')}</th>
              <th className="p-2">{ht('after')}</th>
            </tr>
          </thead>
          <tbody>
            {dates.map((date) => (
              <tr key={date} className="border-t">
                <th className="p-2 align-top">{date}</th>
                {[value.before, value.after].map((rows, i) => {
                  const day = rows.find((d) => d.date === date);
                  return (
                    <td className="p-2 align-top" key={i}>
                      {day ? (
                        <PersonalDay
                          day={day}
                          companyId={ctx.companyId}
                          compact
                        />
                      ) : (
                        ht('unknown')
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!!value.blockerCodes.length && (
        <div role="alert" className="text-destructive">
          <h4>{ht('blocked')}</h4>
          <Issues codes={value.blockerCodes} />
        </div>
      )}
      {!!value.warningCodes.length && (
        <div>
          <h4>{ht('warnings')}</h4>
          <Issues codes={value.warningCodes} />
        </div>
      )}
      {value.impacts.map((i) => (
        <p key={i.recordType}>
          {ht('recordType.' + i.recordType)}: {i.count}
        </p>
      ))}
      <Button
        type="button"
        variant="outline"
        onClick={() => setShowImpacts(!showImpacts)}
      >
        {ht(showImpacts ? 'hideImpacts' : 'showImpacts')}
      </Button>
      {showImpacts && (
        <ImpactPages
          key={value.sourceFingerprint}
          ctx={ctx}
          preview={value}
          onStale={onStale}
        />
      )}
    </section>
  );
}
