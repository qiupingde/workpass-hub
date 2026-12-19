import { useState } from 'react';
import { Trash2 } from 'lucide-react';

import type { LeaveManagementConfiguration } from '@/config/hr/leave-management';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { CalendarComponentField } from '../holiday-observances/calendar-component';
import {
  calendarComponentFields,
  validHolidayDate,
} from '../holiday-observances/validation';
import {
  Empty,
  ErrorNotice,
  Field,
  lt,
  panelClass,
  selectClass,
} from './common';
import { useManagementWrite } from './use-leave-management';

export function WorkCalendarEditor({
  companyId,
  configuration,
}: {
  companyId: string;
  configuration: LeaveManagementConfiguration;
}) {
  const initial = configuration.calendar;
  const timezone = initial.timezone;
  const [holidays, setHolidays] = useState(initial.holidays);
  const [componentKey, setComponentKey] = useState(
    initial.observanceComponentKey
  );
  const [workingDates, setWorkingDates] = useState(initial.workingDates);
  const [date, setDate] = useState('');
  const [working, setWorking] = useState('off');
  const [error, setError] = useState('');
  const write = useManagementWrite(companyId);
  const all = [
    ...holidays.map((day) => ({ day, working: false })),
    ...workingDates.map((day) => ({ day, working: true })),
  ].sort((a, b) => a.day.localeCompare(b.day));
  function add() {
    setError('');
    if (!validHolidayDate(date)) {
      setError(lt('required'));
      return;
    }
    setHolidays((values) =>
      [
        ...values.filter((value) => value !== date),
        ...(working === 'off' ? [date] : []),
      ].sort()
    );
    setWorkingDates((values) =>
      [
        ...values.filter((value) => value !== date),
        ...(working === 'on' ? [date] : []),
      ].sort()
    );
    setDate('');
  }
  async function save() {
    setError('');
    try {
      await write.mutateAsync({
        action: 'calendar.save',
        data: {
          version: initial.version,
          definition: {
            timezone,
            holidays,
            workingDates,
            ...calendarComponentFields(componentKey),
          },
        },
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : lt('required'));
    }
  }
  return (
    <section className={panelClass}>
      <h2 className="text-xl font-semibold">{lt('workCalendar')}</h2>
      <p className="text-muted-foreground text-sm leading-6">
        {lt('calendarHelp')}
      </p>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <fieldset
          disabled={write.isPending}
          className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <Field label={lt('timezone')} hint={lt('timezoneHelp')}>
            <Input value={timezone} readOnly />
          </Field>
          <Field label={lt('calendarDate')}>
            <Input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              required
            />
          </Field>
          <Field label={lt('calendarDayType')}>
            <select
              className={selectClass}
              value={working}
              onChange={(event) => setWorking(event.target.value)}
            >
              <option value="off">{lt('calendarOff')}</option>
              <option value="on">{lt('calendarOn')}</option>
            </select>
          </Field>
          <Button type="submit">{lt('addCalendarDate')}</Button>
        </fieldset>
      </form>
      {!all.length ? (
        <Empty>{lt('noCalendarDates')}</Empty>
      ) : (
        <ul className="grid max-h-96 gap-2 overflow-y-auto md:grid-cols-2">
          {all.map(({ day, working }) => (
            <li
              key={day}
              className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm"
            >
              <span>
                {day} · {lt(working ? 'calendarOn' : 'calendarOff')}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={lt('remove') + ' ' + day}
                disabled={write.isPending}
                onClick={() => {
                  setHolidays(holidays.filter((value) => value !== day));
                  setWorkingDates(
                    workingDates.filter((value) => value !== day)
                  );
                }}
              >
                <Trash2 className="size-4" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <CalendarComponentField
        companyId={companyId}
        value={componentKey}
        onChange={setComponentKey}
        disabled={write.isPending}
      />
      <ErrorNotice error={error || write.error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          disabled={write.isPending || !timezone.trim()}
          onClick={() => void save()}
        >
          {lt('saveCalendar')}
        </Button>
        <span className="text-muted-foreground text-xs">
          {lt('calendarSaveHelp')}
        </span>
      </div>
    </section>
  );
}
