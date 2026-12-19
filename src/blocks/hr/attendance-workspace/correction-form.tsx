import { useRef, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import type {
  AttendanceAttachment,
  AttendanceConfiguration,
  AttendanceCorrectionOperation,
  AttendanceDay,
  AttendanceEventSummary,
} from '@/config/hr/attendance';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import { AttachmentEditor } from './attachments';
import {
  at,
  attendanceDate,
  ErrorNotice,
  Field,
  Notice,
  panelClass,
} from './common';
import { OperationEditor, OperationSummary } from './operation-editor';
import { useAttendanceWrite, type AttendanceContext } from './use-attendance';

export function CorrectionForm({
  ctx,
  day,
  configuration,
  onClose,
  onCreated,
  supersedesId,
}: {
  ctx: AttendanceContext;
  day: AttendanceDay;
  configuration: AttendanceConfiguration;
  onClose: () => void;
  onCreated: (id: string) => void;
  supersedesId?: string;
}) {
  const [operations, setOperations] = useState<AttendanceCorrectionOperation[]>(
    []
  );
  const [editing, setEditing] = useState(true);
  const [attachments, setAttachments] = useState<AttendanceAttachment[]>([]);
  const [error, setError] = useState('');
  const [originals, setOriginals] = useState<AttendanceEventSummary[]>([]);
  const [attachmentPending, setAttachmentPending] = useState(false);
  const fingerprint = useRef(day.sourceFingerprint);
  const write = useAttendanceWrite(ctx);
  const stale = fingerprint.current !== day.sourceFingerprint;
  const form = useForm({
    defaultValues: { reason: '' },
    validators: {
      onSubmit: z.object({
        reason: z.string().trim().min(1, at('reasonRequired')).max(1000),
      }),
    },
    onSubmit: async ({ value }) => {
      setError('');
      if (
        !operations.length ||
        !fingerprint.current ||
        stale ||
        attachmentPending
      ) {
        setError(at(stale ? 'sourceChanged' : 'operationRequired'));
        return;
      }
      try {
        const result = await write.mutateAsync({
          action: 'correction.submit',
          data: {
            personId: day.personId,
            businessDate: day.businessDate,
            sourceFingerprint: fingerprint.current,
            operations,
            reason: value.reason.trim(),
            attachmentIds: attachments.map((x) => x.id),
            ...(supersedesId ? { supersedesId } : {}),
          },
        });
        onCreated(result.id);
      } catch {
        /* retain the request for correction/retry */
      }
    },
  });
  return (
    <section className={panelClass}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xl font-semibold">
          {at('requestCorrection')} · {attendanceDate(day.businessDate)}
        </h3>
        <Button variant="outline" onClick={onClose}>
          {at('close')}
        </Button>
      </div>
      <Notice>{at('correctionHelp')}</Notice>
      {supersedesId && (
        <Notice>
          {at('followsCorrection')}: {supersedesId}
        </Notice>
      )}
      {stale && <ErrorNotice error={at('sourceChanged')} />}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit();
        }}
        className="space-y-5"
      >
        <fieldset disabled={write.isPending || stale} className="space-y-5">
          {operations.map((operation, index) => (
            <div
              className="flex items-start justify-between gap-3 rounded-lg border p-3"
              key={index}
            >
              <OperationSummary
                operation={operation}
                timezone={day.timezone}
                events={originals}
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  setOperations(operations.filter((_, i) => i !== index))
                }
              >
                {at('remove')}
              </Button>
            </div>
          ))}
          {editing ? (
            <OperationEditor
              ctx={ctx}
              personId={day.personId}
              date={day.businessDate}
              timezone={day.timezone}
              operations={operations}
              onAdd={(operation, original) => {
                setOperations([...operations, operation]);
                if (original)
                  setOriginals((items) => [
                    ...items.filter((x) => x.id !== original.id),
                    original,
                  ]);
                setEditing(false);
              }}
              onClose={() => setEditing(false)}
            />
          ) : (
            operations.length <
              configuration.limits.maxCorrectionOperations && (
              <Button
                variant="outline"
                type="button"
                onClick={() => setEditing(true)}
              >
                {at('addOperation')}
              </Button>
            )
          )}
          <form.Field name="reason">
            {(field) => (
              <Field label={at('reason')}>
                <Textarea
                  value={field.state.value}
                  maxLength={1000}
                  required
                  onChange={(e) => field.handleChange(e.target.value)}
                  onBlur={field.handleBlur}
                />
                {field.state.meta.errors.length > 0 && (
                  <ErrorNotice error={at('reasonRequired')} />
                )}
              </Field>
            )}
          </form.Field>
          <AttachmentEditor
            ctx={ctx}
            personId={day.personId}
            businessDate={day.businessDate}
            items={attachments}
            onChange={setAttachments}
            maxAttachments={configuration.limits.maxAttachments}
            maxBytes={configuration.limits.maxAttachmentBytes}
            disabled={write.isPending}
            onPendingChange={setAttachmentPending}
          />
          <ErrorNotice error={error || write.error} />
          <Button
            type="submit"
            disabled={
              editing ||
              !operations.length ||
              !fingerprint.current ||
              attachmentPending
            }
          >
            {at('submitCorrection')}
          </Button>
        </fieldset>
      </form>
    </section>
  );
}
