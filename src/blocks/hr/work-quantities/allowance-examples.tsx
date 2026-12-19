import type {
  WorkQuantityAllowanceExample,
  WorkQuantitySourceDay,
  WorkQuantitySources,
} from '@/config/hr/work-quantities';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import {
  Choice,
  Field,
  Notice,
  NumberField,
  qt,
  selectClass,
  Toggle,
} from './common';
import { FractionFields, MetricFields } from './editor-fields';
import {
  exampleDateTaken,
  nextExampleDate,
  sumExampleDay,
  zeroMetrics,
} from './editor-model';

function SourcesEditor({
  value,
  onChange,
}: {
  value: WorkQuantitySources;
  onChange: (v: WorkQuantitySources) => void;
}) {
  const updateDay = (index: number, next: WorkQuantitySourceDay) => {
    const old = value.days[index];
    // Linking is by date, so never let two days share one.
    if (
      next.date !== old.date &&
      exampleDateTaken(value.days, index, next.date)
    )
      return;
    const day = sumExampleDay(next);
    onChange({
      ...value,
      days: value.days.map((x, i) => (i === index ? day : x)),
      richDays: value.richDays.map((r) =>
        r.businessDate === old.date
          ? {
              ...r,
              businessDate: day.date,
              actualDates: r.actualDates.map((d) =>
                d === old.date ? day.date : d
              ),
              timesheetIds: day.timesheetIds,
            }
          : r
      ),
      sessions: value.sessions.map((s) =>
        s.businessDate === old.date
          ? {
              ...s,
              businessDate: day.date,
              actualDates: s.actualDates.map((d) =>
                d === old.date ? day.date : d
              ),
              timesheetIds:
                day.sites.find((x) => x.siteId === s.siteId)?.timesheetIds ??
                [],
            }
          : s
      ),
    });
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        {(['startOn', 'endOn'] as const).map((k) => (
          <Field label={qt(k)} key={k}>
            <Input
              required
              type="date"
              min="2000-01-01"
              max="2199-12-31"
              value={value.period[k]}
              onChange={(e) =>
                onChange({
                  ...value,
                  period: { ...value.period, [k]: e.target.value },
                })
              }
            />
          </Field>
        ))}
      </div>
      <Notice>{qt('exampleSourceHelp')}</Notice>
      {value.days.map((day, i) => {
        const rich = value.richDays.find((r) => r.businessDate === day.date);
        return (
          <fieldset className="space-y-4 rounded-lg border p-3" key={i}>
            <legend>
              {qt('sourceDay')} {i + 1}
            </legend>
            <Field label={qt('date')}>
              <Input
                required
                type="date"
                min={value.period.startOn}
                max={value.period.endOn}
                value={day.date}
                onChange={(e) => updateDay(i, { ...day, date: e.target.value })}
              />
            </Field>
            {day.sites.map((site, j) => (
              <div
                className="grid items-end gap-3 sm:grid-cols-3"
                key={site.siteId}
              >
                <NumberField
                  label={
                    qt('exampleSite') +
                    ' ' +
                    (j + 1) +
                    ' · ' +
                    qt('normalMinutes')
                  }
                  value={site.normalMinutes}
                  onChange={(normalMinutes) =>
                    updateDay(i, {
                      ...day,
                      sites: day.sites.map((s, n) =>
                        n === j ? { ...s, normalMinutes } : s
                      ),
                    })
                  }
                />
                <NumberField
                  label={qt('overtimeMinutes')}
                  value={site.overtimeMinutes}
                  onChange={(overtimeMinutes) =>
                    updateDay(i, {
                      ...day,
                      sites: day.sites.map((s, n) =>
                        n === j ? { ...s, overtimeMinutes } : s
                      ),
                    })
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() =>
                    updateDay(i, {
                      ...day,
                      sites: day.sites.filter((_, n) => n !== j),
                    })
                  }
                >
                  {qt('removeSite')}
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="outline"
              disabled={day.sites.length >= 10}
              onClick={() =>
                updateDay(i, {
                  ...day,
                  sites: [
                    ...day.sites,
                    {
                      siteId: crypto.randomUUID(),
                      normalMinutes: 0,
                      overtimeMinutes: 0,
                      timesheetIds: [crypto.randomUUID()],
                    },
                  ],
                })
              }
            >
              {qt('addSite')}
            </Button>
            <Toggle
              label={qt('includeRich')}
              checked={!!rich}
              onChange={(checked) =>
                onChange({
                  ...value,
                  richDays: checked
                    ? [
                        ...value.richDays,
                        {
                          businessDate: day.date,
                          calculationId: crypto.randomUUID(),
                          actualDates: [day.date],
                          timesheetIds: day.timesheetIds,
                          status: 'verified',
                          reasonCodes: [],
                          raw: zeroMetrics(),
                          counted: zeroMetrics(),
                        },
                      ]
                    : value.richDays.filter((r) => r !== rich),
                })
              }
            />
            {rich && (
              <div className="space-y-4">
                <Choice
                  label={qt('richStatus')}
                  group="richStatus"
                  value={rich.status}
                  options={['verified', 'unavailable']}
                  onChange={(status) =>
                    onChange({
                      ...value,
                      richDays: value.richDays.map((r) =>
                        r === rich
                          ? {
                              ...r,
                              status,
                              raw: status === 'verified' ? zeroMetrics() : null,
                              counted:
                                status === 'verified' ? zeroMetrics() : null,
                              reasonCodes:
                                status === 'verified'
                                  ? []
                                  : ['quantity_rich_unavailable'],
                            }
                          : r
                      ),
                    })
                  }
                />
                {rich.raw && (
                  <MetricFields
                    label={qt('basis.raw')}
                    value={rich.raw}
                    onChange={(raw) =>
                      onChange({
                        ...value,
                        richDays: value.richDays.map((r) =>
                          r === rich ? { ...r, raw } : r
                        ),
                      })
                    }
                  />
                )}
                {rich.counted && (
                  <MetricFields
                    label={qt('basis.counted')}
                    value={rich.counted}
                    onChange={(counted) =>
                      onChange({
                        ...value,
                        richDays: value.richDays.map((r) =>
                          r === rich ? { ...r, counted } : r
                        ),
                      })
                    }
                  />
                )}
              </div>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                onChange({
                  ...value,
                  days: value.days.filter((_, n) => n !== i),
                  richDays: value.richDays.filter(
                    (r) => r.businessDate !== day.date
                  ),
                  sessions: value.sessions.filter(
                    (s) => s.businessDate !== day.date
                  ),
                })
              }
            >
              {qt('removeDay')}
            </Button>
          </fieldset>
        );
      })}
      <Button
        type="button"
        variant="outline"
        disabled={
          value.days.length >= 31 ||
          nextExampleDate(value.period, value.days) === null
        }
        onClick={() => {
          const date = nextExampleDate(value.period, value.days);
          if (date === null) return;
          onChange({
            ...value,
            days: [
              ...value.days,
              {
                date,
                normalMinutes: 0,
                overtimeMinutes: 0,
                timesheetIds: [],
                sites: [],
              },
            ],
          });
        }}
      >
        {qt('addDay')}
      </Button>
      <h4 className="font-semibold">{qt('exampleSessions')}</h4>
      <Notice>{qt('exampleSessionsHelp')}</Notice>
      {value.sessions.map((s, i) => (
        <fieldset
          className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2"
          key={s.key}
        >
          <Field label={qt('sourceDay')}>
            <select
              required
              className={selectClass}
              value={s.businessDate + '|' + s.siteId}
              onChange={(e) => {
                const [date, siteId] = e.target.value.split('|');
                const day = value.days.find((d) => d.date === date);
                onChange({
                  ...value,
                  sessions: value.sessions.map((v, n) =>
                    n === i
                      ? {
                          ...v,
                          businessDate: date,
                          siteId,
                          actualDates: [date],
                          timesheetIds:
                            day?.sites.find((x) => x.siteId === siteId)
                              ?.timesheetIds ?? [],
                        }
                      : v
                  ),
                });
              }}
            >
              <option value="">{qt('choose')}</option>
              {value.days.flatMap((d) =>
                d.sites.map((site, j) => (
                  <option
                    key={d.date + site.siteId}
                    value={d.date + '|' + site.siteId}
                  >
                    {d.date} · {qt('exampleSite')} {j + 1}
                  </option>
                ))
              )}
            </select>
          </Field>
          <NumberField
            label={qt('approvedMinutes')}
            value={s.approvedMinutes}
            onChange={(approvedMinutes) =>
              onChange({
                ...value,
                sessions: value.sessions.map((v, n) =>
                  n === i ? { ...v, approvedMinutes } : v
                ),
              })
            }
          />
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              onChange({
                ...value,
                sessions: value.sessions.filter((_, n) => n !== i),
              })
            }
          >
            {qt('remove')}
          </Button>
        </fieldset>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={value.sessions.length >= 64}
        onClick={() =>
          onChange({
            ...value,
            sessions: [
              ...value.sessions,
              {
                key: crypto.randomUUID(),
                businessDate: '',
                siteId: '',
                actualDates: [],
                timesheetIds: [],
                approvedMinutes: 0,
              },
            ],
          })
        }
      >
        {qt('addSession')}
      </Button>
    </div>
  );
}
export function AllowanceExamples({
  value,
  onChange,
  maxExamples,
  date,
}: {
  value: WorkQuantityAllowanceExample[];
  onChange: (v: WorkQuantityAllowanceExample[]) => void;
  maxExamples: number;
  date: string;
}) {
  return (
    <section className="space-y-4">
      <h3 className="text-lg font-semibold">{qt('examples')}</h3>
      <Notice>{qt('examplesHelp')}</Notice>
      <Notice>{qt('allowanceExampleHelp')}</Notice>
      {value.map((e, i) => (
        <fieldset className="space-y-4 rounded-xl border p-4" key={i}>
          <legend>
            {qt('example')} {i + 1}
          </legend>
          <Field label={qt('name')}>
            <Input
              required
              value={e.name}
              maxLength={100}
              onChange={(event) =>
                onChange(
                  value.map((v, n) =>
                    n === i ? { ...v, name: event.target.value } : v
                  )
                )
              }
            />
          </Field>
          <SourcesEditor
            value={e.sources}
            onChange={(sources) =>
              onChange(value.map((v, n) => (n === i ? { ...v, sources } : v)))
            }
          />
          <FractionFields
            label={qt('expectedQuantity')}
            value={e.expectedQuantity}
            onChange={(expectedQuantity) =>
              onChange(
                value.map((v, n) => (n === i ? { ...v, expectedQuantity } : v))
              )
            }
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => onChange(value.filter((_, n) => n !== i))}
          >
            {qt('remove')}
          </Button>
        </fieldset>
      ))}
      <Button
        type="button"
        variant="outline"
        disabled={value.length >= maxExamples}
        onClick={() =>
          onChange([
            ...value,
            {
              name: '',
              sources: {
                period: { startOn: date, endOn: date },
                days: [],
                richDays: [],
                sessions: [],
                reasonCodes: [],
              },
              expectedQuantity: { numerator: 0, denominator: 1 },
            },
          ])
        }
      >
        {qt('addExample')}
      </Button>
    </section>
  );
}
