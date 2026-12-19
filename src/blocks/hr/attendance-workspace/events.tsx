import { useState } from 'react';

import type {
  AttendanceEventDetail,
  AttendanceEventSummary,
  AttendancePage,
} from '@/config/hr/attendance';
import { DataTable } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { AttachmentList } from './attachments';
import {
  at,
  Codes,
  Field,
  panelClass,
  QueryBody,
  selectClass,
  timestamp,
} from './common';
import { EventEvidence } from './event-evidence';
import { SitePicker } from './site-picker';
import { useAttendanceQuery, type AttendanceContext } from './use-attendance';

export function EventDetail({
  ctx,
  id,
  timezone,
  onClose,
  onDay,
}: {
  ctx: AttendanceContext;
  id: string;
  timezone: string;
  onClose: () => void;
  onDay: (date: string, personId: string) => void;
}) {
  const query = useAttendanceQuery<AttendanceEventDetail>(ctx, 'event', { id });
  return (
    <section className={panelClass}>
      <div className="flex flex-wrap justify-between gap-3">
        <h2 className="text-xl font-semibold">{at('eventDetail')}</h2>
        <Button variant="outline" onClick={onClose}>
          {at('close')}
        </Button>
      </div>
      <QueryBody query={query}>
        {(event) => (
          <>
            <EventEvidence
              event={event}
              timezone={timezone}
              attachments={
                <AttachmentList ctx={ctx} items={event.attachments} />
              }
            />
            {event.canRequestCorrection && (
              <Button onClick={() => onDay(event.businessDate, event.personId)}>
                {at('requestCorrection')}
              </Button>
            )}
          </>
        )}
      </QueryBody>
    </section>
  );
}
export function Events({
  ctx,
  personId,
  month,
  businessDate,
  timezone,
  onEvent,
}: {
  ctx: AttendanceContext;
  personId: string;
  month: string;
  businessDate?: string;
  timezone: string;
  onEvent: (id: string) => void;
}) {
  const [page, setPage] = useState(1);
  const [disposition, setDisposition] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [siteId, setSiteId] = useState('');
  const selectedDate = businessDate || dateFilter;
  const query = useAttendanceQuery<AttendancePage<AttendanceEventSummary>>(
    ctx,
    'events',
    {
      personId,
      month,
      ...(selectedDate ? { businessDate: selectedDate } : {}),
      ...(siteId ? { siteId } : {}),
      ...(disposition ? { disposition } : {}),
      page: String(page),
      pageSize: '20',
    }
  );
  return (
    <section className={panelClass}>
      <h2 className="text-xl font-semibold">{at('events')}</h2>
      {!businessDate && (
        <Field label={at('specificDate')}>
          <Input
            type="date"
            value={dateFilter}
            min={month + '-01'}
            max={new Date(
              Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)
            )
              .toISOString()
              .slice(0, 10)}
            onChange={(e) => {
              setDateFilter(e.target.value);
              setSiteId('');
              setPage(1);
            }}
          />
        </Field>
      )}
      {selectedDate && (
        <div className="space-y-2">
          <SitePicker
            key={selectedDate}
            ctx={ctx}
            date={selectedDate}
            personId={personId}
            value={siteId}
            onChange={(site) => {
              setSiteId(site.id);
              setPage(1);
            }}
          />
          {siteId && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSiteId('');
                setPage(1);
              }}
            >
              {at('allSites')}
            </Button>
          )}
        </div>
      )}
      <div className="max-w-xs">
        <Field label={at('disposition')}>
          <select
            className={selectClass}
            value={disposition}
            onChange={(e) => {
              setDisposition(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{at('all')}</option>
            {['accepted', 'review_required', 'rejected'].map((x) => (
              <option key={x} value={x}>
                {at('disposition.' + x)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <QueryBody query={query}>
        {(data) => (
          <>
            <DataTable
              data={data.items}
              total={data.total}
              page={page}
              pageSize={20}
              onPageChange={setPage}
              rowKey={(x) => x.id}
              emptyText={at('noEvents')}
              onRefresh={() => query.refetch()}
              columns={[
                {
                  header: at('eventKind'),
                  cell: (e) => (
                    <div>
                      {at('kind.' + e.kind)}
                      <p className="text-muted-foreground text-xs">
                        {at('source.' + e.source)}
                      </p>
                    </div>
                  ),
                },
                { header: at('site'), cell: (e) => e.siteName },
                {
                  header: at('collectedAt'),
                  cell: (e) => timestamp(e.deviceCapturedAt, timezone),
                },
                {
                  header: at('receivedAt'),
                  cell: (e) => timestamp(e.receivedAt, timezone),
                },
                {
                  header: at('disposition'),
                  cell: (e) => (
                    <div>
                      {at('disposition.' + e.disposition)}
                      <Codes codes={e.reasonCodes} />
                    </div>
                  ),
                },
                {
                  header: at('actions'),
                  cell: (e) =>
                    e.canOpen && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onEvent(e.id)}
                      >
                        {at('viewEvent')}
                      </Button>
                    ),
                },
              ]}
            />
            {page > Math.max(1, Math.ceil(data.total / 20)) && (
              <Button
                variant="outline"
                onClick={() => setPage(Math.max(1, Math.ceil(data.total / 20)))}
              >
                {at('lastPage')}
              </Button>
            )}
          </>
        )}
      </QueryBody>
    </section>
  );
}
