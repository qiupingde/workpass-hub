import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';

import type { AttendanceAttachment } from '@/config/hr/attendance';
import { ApiError, apiUpload } from '@/lib/api-client';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { at, Empty, ErrorNotice, Field } from './common';
import type { AttendanceContext } from './use-attendance';

export function AttachmentList({
  ctx,
  items,
  remove,
}: {
  ctx: AttendanceContext;
  items: AttendanceAttachment[];
  remove?: (id: string) => void;
}) {
  return (
    <section className="space-y-2">
      <h3 className="font-semibold">{at('attachments')}</h3>
      {!items.length ? (
        <Empty>{at('noAttachments')}</Empty>
      ) : (
        <ul className="space-y-2">
          {items.map((item) => (
            <li
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
              key={item.id}
            >
              <span className="min-w-0 text-sm break-all">
                {item.filename} · {(item.size / 1024).toFixed(1)} KB
              </span>
              <div className="flex gap-2">
                {item.canDownload && (
                  <a
                    href={
                      '/api/hr/attendance-files?' +
                      new URLSearchParams({
                        companyId: ctx.companyId,
                        id: item.id,
                      })
                    }
                    className={buttonVariants({
                      variant: 'outline',
                      size: 'sm',
                    })}
                    download
                  >
                    {at('download')}
                  </a>
                )}
                {remove && (
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    onClick={() => remove(item.id)}
                  >
                    {at('remove')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
export function AttachmentEditor({
  ctx,
  personId,
  businessDate,
  items,
  onChange,
  maxAttachments,
  maxBytes,
  disabled,
  onPendingChange,
}: {
  ctx: AttendanceContext;
  personId: string;
  businessDate: string;
  items: AttendanceAttachment[];
  onChange: (items: AttendanceAttachment[]) => void;
  maxAttachments: number;
  maxBytes: number;
  disabled?: boolean;
  onPendingChange: (value: boolean) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const uploadId = useRef('');
  const client = useQueryClient();
  const upload = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error(at('chooseFile'));
      if (!uploadId.current) uploadId.current = crypto.randomUUID();
      const form = new FormData();
      form.set('companyId', ctx.companyId);
      form.set('expectedPersonId', personId);
      form.set('businessDate', businessDate);
      form.set('purpose', 'correction');
      form.set('clientUploadId', uploadId.current);
      form.set('file', file);
      return apiUpload<AttendanceAttachment>('/api/hr/attendance-files', form);
    },
    onSuccess: (attachment) => {
      onChange([...items, attachment]);
      setFile(null);
      uploadId.current = '';
      if (input.current) input.current.value = '';
    },
    onError: async (error: Error) => {
      if (
        error instanceof ApiError &&
        [401, 403, 404].includes(error.httpStatus ?? 0)
      )
        await client.invalidateQueries({
          queryKey: ['attendance', ctx.userId, ctx.companyId],
        });
    },
  });
  useEffect(() => {
    onPendingChange(upload.isPending || !!file);
  }, [upload.isPending, file, onPendingChange]);
  useEffect(() => () => onPendingChange(false), [onPendingChange]);
  return (
    <div className="space-y-3">
      <AttachmentList
        ctx={ctx}
        items={items}
        remove={
          disabled || upload.isPending
            ? undefined
            : (id) => onChange(items.filter((x) => x.id !== id))
        }
      />
      {items.length < maxAttachments && (
        <div className="flex flex-wrap items-end gap-3">
          <Field label={at('attachEvidence')} hint={at('attachmentHelp')}>
            <Input
              ref={input}
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              disabled={disabled || upload.isPending}
              onChange={(e) => {
                setError('');
                upload.reset();
                const candidate = e.target.files?.[0] ?? null;
                if (
                  candidate &&
                  (!['application/pdf', 'image/png', 'image/jpeg'].includes(
                    candidate.type
                  ) ||
                    candidate.size === 0 ||
                    candidate.size > maxBytes)
                ) {
                  setError(at('invalidFile'));
                  setFile(null);
                  return;
                }
                uploadId.current = '';
                setFile(candidate);
              }}
            />
          </Field>
          <Button
            type="button"
            variant="outline"
            disabled={disabled || !file || upload.isPending}
            onClick={() => upload.mutate()}
          >
            {at(upload.isPending ? 'uploading' : 'upload')}
          </Button>
        </div>
      )}
      <ErrorNotice error={error || upload.error} />
    </div>
  );
}
