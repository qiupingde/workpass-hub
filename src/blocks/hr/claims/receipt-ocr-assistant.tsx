import { useEffect, useRef, useState } from 'react';

import { readClaimReceiptImage } from '@/lib/hr-claim-receipt-image';
import type { ReceiptOcrCandidates } from '@/lib/receipt-ocr-candidates';
import { recognizeReceiptImage } from '@/lib/receipt-ocr-image';
import { Button } from '@/components/ui/button';

import { receiptOcrCopy as t } from './receipt-ocr-copy';

type Attachment = { id: string; mimeType: string; state: string };
type Props = {
  companyId: string;
  requestId: string;
  attachments: Attachment[];
  currency: string;
  disabled: boolean;
  apply: (field: 'date' | 'number' | 'amount', value: string) => void;
};

export function ReceiptOcrAssistant(props: Props) {
  // A result belongs to a specific claim and set of private files. Remounting
  // cancels in-flight reads and discards candidates before a new context renders.
  const context = JSON.stringify([
    props.companyId,
    props.requestId,
    props.disabled,
    props.attachments.map(({ id, mimeType, state }) => [id, mimeType, state]),
  ]);
  return <ReceiptOcrContext key={context} {...props} />;
}

function ReceiptOcrContext({
  companyId,
  requestId,
  attachments,
  currency,
  disabled,
  apply,
}: Props) {
  const [result, setResult] = useState<ReceiptOcrCandidates | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    []
  );
  useEffect(() => {
    if (disabled) {
      pending.current?.abort();
      pending.current = null;
      setBusy(false);
    }
  }, [disabled]);
  const images = attachments.filter(
    (a) =>
      a.state === 'active' && ['image/jpeg', 'image/png'].includes(a.mimeType)
  );
  if (!images.length) return null;
  async function read(file: Attachment) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(false);
    setResult(null);
    try {
      const blob = await readClaimReceiptImage({
        companyId,
        requestId,
        attachmentId: file.id,
        mimeType: file.mimeType,
        signal: controller.signal,
      });
      const recognized = await recognizeReceiptImage(
        new File([blob], 'receipt', { type: file.mimeType }),
        controller.signal
      );
      if (pending.current === controller) setResult(recognized.candidates);
    } catch {
      if (!controller.signal.aborted && pending.current === controller)
        setError(true);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  const totals =
    result?.totals.filter((x) => !x.currency || x.currency === currency) ?? [];
  const empty =
    result &&
    !result.dates.length &&
    !result.receiptNumbers.length &&
    !totals.length;
  return (
    <div
      className="space-y-2 rounded-md border p-3"
      data-testid="receipt-ocr-assistant"
    >
      <p className="text-muted-foreground text-sm">{t(2)}</p>
      {images.map((file, i) => (
        <Button
          key={file.id}
          type="button"
          variant="outline"
          disabled={disabled || busy}
          onClick={() => void read(file)}
        >
          {t(0)} {images.length > 1 ? i + 1 : ''}
        </Button>
      ))}
      {busy && (
        <div role="status">
          {t(1)}{' '}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              pending.current?.abort();
              pending.current = null;
              setBusy(false);
            }}
          >
            {t(8)}
          </Button>
        </div>
      )}
      {error && <p role="alert">{t(4)}</p>}
      {empty && <p role="status">{t(3)}</p>}
      {result && (
        <div className="space-y-2">
          {result.dates.map((value) => (
            <Button
              key={value}
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => apply('date', value)}
            >
              {t(5)}: {value}
            </Button>
          ))}
          {result.receiptNumbers.map((value) => (
            <Button
              key={value}
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => apply('number', value)}
            >
              {t(6)}: {value}
            </Button>
          ))}
          {totals.map((value) => (
            <Button
              key={`${value.currency ?? ''}:${value.amount}`}
              type="button"
              variant="outline"
              disabled={disabled}
              onClick={() => apply('amount', value.amount)}
            >
              {t(7)}: {value.currency ? `${value.currency} ` : ''}
              {value.amount}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
