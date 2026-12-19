import type { WorkLimitPreview, WorkLimitUsage } from '@/config/hr/work-limits';

import {
  dateTime,
  Label,
  Minutes,
  Notice,
  Section,
  Status,
  Summary,
  wt,
} from './common';
import { PolicySummary } from './policies';

export function Assessment({ value }: { value: WorkLimitPreview }) {
  return (
    <Section title={wt('assessment')}>
      <div className="flex flex-wrap gap-3">
        <Status value={value.status} />
        <span>
          {value.timezone} · {dateTime(value.evaluatedAt, value.timezone)}
        </span>
      </div>
      <Notice>
        {wt(
          value.status === 'not_configured'
            ? 'notConfiguredHelp'
            : 'previewHelp'
        )}
      </Notice>
      {value.policy && (
        <details>
          <summary>{wt('appliedPolicy')}</summary>
          <div className="mt-3">
            <PolicySummary policy={value.policy} saved />
          </div>
        </details>
      )}
      <p>
        {wt('countedStatuses')}:{' '}
        {value.countedStatuses.length
          ? value.countedStatuses.map((v) => wt('timeStatus.' + v)).join(' / ')
          : '—'}
      </p>
      <Notice>{wt('aggregateOnly')}</Notice>
      <div className="space-y-3">
        {value.assessments.map((r, i) => (
          <article
            className="space-y-3 rounded-lg border p-4"
            key={r.personId + r.window + r.metric + r.startDate + i}
          >
            <div className="flex flex-wrap gap-2">
              <strong>{r.personName}</strong>
              <Label group="window" value={r.window} />
              <Label group="metric" value={r.metric} />
              <Status value={r.outcome} />
            </div>
            <p>
              {r.startDate} — {r.endDate} ·{' '}
              <Label group="mode" value={r.mode} />
            </p>
            <Summary
              rows={[
                [wt('previousMinutes'), <Minutes value={r.previousMinutes} />],
                [wt('deltaMinutes'), <Minutes value={r.deltaMinutes} />],
                [wt('proposedMinutes'), <Minutes value={r.proposedMinutes} />],
                [wt('maxMinutes'), <Minutes value={r.maxMinutes} />],
                [wt('overByMinutes'), <Minutes value={r.overByMinutes} />],
              ]}
            />
            {!r.worsening && r.overByMinutes > 0 && (
              <Notice>{wt('nonIncreasing')}</Notice>
            )}
          </article>
        ))}
      </div>
      {!value.assessments.length && (
        <Notice>{wt('noIncreasingWindows')}</Notice>
      )}
      <h3 className="font-semibold">
        {wt('originalOperation')} ·{' '}
        <Label group="action" value={value.operation.action} />
      </h3>
      <div className="grid gap-3 md:grid-cols-2">
        {value.targets.map((r, i) => (
          <article
            key={r.timesheetId ?? i}
            className="space-y-2 rounded-lg border p-3"
          >
            <p className="font-semibold">
              {r.personName} · {r.date}
            </p>
            <Summary
              rows={[
                [wt('timesheetId'), r.timesheetId ?? wt('newTimesheet')],
                [
                  wt('before'),
                  r.before ? (
                    <>
                      <Minutes
                        value={r.before.normalMinutes + r.before.otMinutes}
                      />
                      <span> · {wt('timeStatus.' + r.before.status)}</span>
                    </>
                  ) : (
                    '—'
                  ),
                ],
                [
                  wt('after'),
                  r.after ? (
                    <>
                      <Minutes
                        value={r.after.normalMinutes + r.after.otMinutes}
                      />
                      <span> · {wt('timeStatus.' + r.after.status)}</span>
                    </>
                  ) : (
                    '—'
                  ),
                ],
                [
                  wt('overtime'),
                  r.after ? <Minutes value={r.after.otMinutes} /> : '—',
                ],
              ]}
            />
          </article>
        ))}
      </div>
    </Section>
  );
}
export function UsageSummary({ value }: { value: WorkLimitUsage }) {
  return (
    <Section title={wt('usage')}>
      <Status value={value.status} />
      <p>{value.timezone}</p>
      <Notice>
        {wt(
          value.status === 'not_configured'
            ? 'notConfiguredHelp'
            : 'aggregateOnly'
        )}
      </Notice>
      {value.policy && <PolicySummary policy={value.policy} />}
      <p>
        {wt('countedStatuses')}:{' '}
        {value.countedStatuses.map((v) => wt('timeStatus.' + v)).join(' / ') ||
          '—'}
      </p>
      {value.windows.map((r, i) => (
        <article key={i} className="space-y-3 rounded-lg border p-4">
          <p>
            <Label group="window" value={r.window} /> ·{' '}
            <Label group="metric" value={r.metric} /> · {r.startDate} —{' '}
            {r.endDate}
          </p>
          <Summary
            rows={[
              [wt('previousMinutes'), <Minutes value={r.currentMinutes} />],
              [wt('maxMinutes'), <Minutes value={r.maxMinutes} />],
              [wt('overByMinutes'), <Minutes value={r.overByMinutes} />],
              [wt('mode'), <Label group="mode" value={r.mode} />],
            ]}
          />
        </article>
      ))}
    </Section>
  );
}
