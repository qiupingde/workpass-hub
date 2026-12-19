import { useState } from 'react';

import type {
  AttendanceCorrection,
  AttendanceCorrectionPage,
} from '@/config/hr/attendance';
import { DataTable } from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import { AttachmentList } from './attachments';
import {
  at,
  attendanceDate,
  Codes,
  ErrorNotice,
  Field,
  panelClass,
  QueryBody,
  selectClass,
  Summary,
  timestamp,
} from './common';
import { EventEvidence } from './event-evidence';
import { FaceEvidenceCaution } from './face-evidence-caution';
import { OperationSummary } from './operation-editor';
import {
  useAttendanceQuery,
  useAttendanceWrite,
  type AttendanceContext,
} from './use-attendance';

export function CorrectionDetail({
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
  onDay: (date: string, personId: string, supersedesId?: string) => void;
}) {
  const query = useAttendanceQuery<AttendanceCorrection>(ctx, 'correction', {
    id,
  });
  const [reason, setReason] = useState('');
  const write = useAttendanceWrite(ctx);
  return (
    <section className={panelClass}>
      <div className="flex flex-wrap justify-between gap-3">
        <h2 className="text-xl font-semibold">{at('correctionDetail')}</h2>
        <Button variant="outline" onClick={onClose}>
          {at('close')}
        </Button>
      </div>
      <QueryBody query={query}>
        {(record) => (
          <>
            <Summary
              rows={[
                [at('person'), record.personName],
                [at('businessDate'), attendanceDate(record.businessDate)],
                [at('status'), at('status.' + record.status)],
                [at('requestedBy'), record.requestedByName],
                [at('createdAt'), timestamp(record.createdAt, timezone)],
                [at('correctionId'), record.id],
                [at('reviewedBy'), record.reviewedByName || at('notReviewed')],
                [at('reviewedAt'), timestamp(record.reviewedAt, timezone)],
              ]}
            />
            <div className="space-y-2">
              <h3 className="font-semibold">{at('reason')}</h3>
              <p className="text-sm break-words whitespace-pre-wrap">
                {record.reason}
              </p>
              {record.reviewReason && (
                <p className="text-sm break-words whitespace-pre-wrap">
                  {at('reviewReason')}: {record.reviewReason}
                </p>
              )}
            </div>
            {record.blockedReasonCodes.includes('source_changed') ? (
              <>
                <p role="status" className="text-sm">
                  {at(
                    record.canReject
                      ? 'correctionSourceChangedReviewer'
                      : record.canCancel
                        ? 'correctionSourceChangedRequester'
                        : 'correctionSourceChangedObserver'
                  )}
                </p>
                {record.blockedReasonCodes.some(
                  (code) => code !== 'source_changed'
                ) && (
                  <Codes
                    codes={record.blockedReasonCodes.filter(
                      (code) => code !== 'source_changed'
                    )}
                  />
                )}
              </>
            ) : (
              <Codes codes={record.blockedReasonCodes} />
            )}
            <section className="space-y-3">
              <h3 className="font-semibold">{at('requestedChanges')}</h3>
              {record.operations.map((operation, index) => (
                <div className="rounded-lg border p-3" key={index}>
                  <OperationSummary
                    operation={operation}
                    timezone={timezone}
                    events={record.before}
                  />
                </div>
              ))}
            </section>
            {record.before.map((event) => (
              <details key={event.id} className="rounded-lg border p-4">
                <summary className="cursor-pointer text-sm font-medium">
                  {at('original')} · {at('kind.' + event.original.kind)} ·{' '}
                  {timestamp(
                    event.original.deviceCapturedAt ??
                      event.original.receivedAt,
                    timezone
                  )}
                </summary>
                <div className="mt-4">
                  <EventEvidence event={event} timezone={timezone} />
                </div>
              </details>
            ))}
            <AttachmentList ctx={ctx} items={record.attachments} />
            <FaceEvidenceCaution events={record.before} />
            <ErrorNotice error={write.error} />
            {(record.canReview || (record.canReject ?? record.canReview)) && (
              <div className="space-y-3">
                <Field label={at('reviewReason')}>
                  <Textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={1000}
                    required
                  />
                </Field>
                <div className="flex gap-3">
                  <Button
                    disabled={
                      !reason.trim() ||
                      write.isPending ||
                      !record.canReview ||
                      record.blockedReasonCodes.length > 0
                    }
                    onClick={() =>
                      write.mutate({
                        action: 'correction.review',
                        data: {
                          id: record.id,
                          version: record.version,
                          decision: 'approved',
                          reason: reason.trim(),
                        },
                      })
                    }
                  >
                    {at('approve')}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={
                      !reason.trim() ||
                      write.isPending ||
                      !(record.canReject ?? record.canReview)
                    }
                    onClick={() =>
                      write.mutate({
                        action: 'correction.review',
                        data: {
                          id: record.id,
                          version: record.version,
                          decision: 'rejected',
                          reason: reason.trim(),
                        },
                      })
                    }
                  >
                    {at('reject')}
                  </Button>
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              {record.canCancel && (
                <Button
                  variant="outline"
                  disabled={write.isPending}
                  onClick={() =>
                    write.mutate({
                      action: 'correction.cancel',
                      data: { id: record.id, version: record.version },
                    })
                  }
                >
                  {at('withdraw')}
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => onDay(record.businessDate, record.personId)}
              >
                {at('viewDay')}
              </Button>
              {record.status === 'approved' && (
                <Button
                  variant="outline"
                  onClick={() =>
                    onDay(record.businessDate, record.personId, record.id)
                  }
                >
                  {at('requestFurtherCorrection')}
                </Button>
              )}
            </div>
          </>
        )}
      </QueryBody>
    </section>
  );
}
export function Corrections({
  ctx,
  canReview,
  timezone,
  onDetail,
}: {
  ctx: AttendanceContext;
  canReview: boolean;
  timezone: string;
  onDetail: (id: string) => void;
}) {
  const [scope, setScope] = useState(canReview ? 'review' : 'mine');
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const query = useAttendanceQuery<AttendanceCorrectionPage>(
    ctx,
    'corrections',
    {
      scope: canReview ? scope : 'mine',
      ...(status ? { status } : {}),
      page: String(page),
      pageSize: '20',
    }
  );
  return (
    <section className={panelClass}>
      <h2 className="text-xl font-semibold">{at('corrections')}</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {canReview && (
          <Field label={at('scope')}>
            <select
              className={selectClass}
              value={scope}
              onChange={(e) => {
                setScope(e.target.value);
                setPage(1);
              }}
            >
              <option value="review">{at('reviewQueue')}</option>
              <option value="mine">{at('myRequests')}</option>
            </select>
          </Field>
        )}
        <Field label={at('status')}>
          <select
            className={selectClass}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{at('all')}</option>
            {['pending', 'approved', 'rejected', 'cancelled'].map((x) => (
              <option value={x} key={x}>
                {at('status.' + x)}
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
              onRefresh={() => query.refetch()}
              emptyText={at('noCorrections')}
              columns={[
                { header: at('person'), cell: (x) => x.personName },
                {
                  header: at('businessDate'),
                  cell: (x) => attendanceDate(x.businessDate),
                },
                {
                  header: at('createdAt'),
                  cell: (x) => timestamp(x.createdAt, timezone),
                },
                { header: at('status'), cell: (x) => at('status.' + x.status) },
                {
                  header: at('actions'),
                  cell: (x) => (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onDetail(x.id)}
                    >
                      {at('details')}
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
