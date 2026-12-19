import { claimToday } from '@/lib/hr-claim-date';
import { useState } from 'react';

import type { Draft, Receipt } from '@/modules/hr/claims/types';
import { Button } from '@/components/ui/button';

import { ct } from './copy';
import { receiptConfirmationText, editText as t } from './edit-copy';
import {
  applyReceiptOcrCandidate,
  editedDraft,
  receiptAmount,
  type EditableReceipt,
} from './edit-draft';
import { toMinorUnits } from './money';
import { claimError } from './error-copy';
import { claimCurrencies } from './fx-currencies';
import { fxEntryText as fxText } from './fx-entry-copy';
import { ReceiptOcrAssistant } from './receipt-ocr-assistant';

const control = 'border-input bg-background w-full rounded-md border px-3 py-2';
export function DraftEditor({
  draft,
  companyId,
  requestId,
  attachments,
  currency,
  disabled,
  save,
  cancel,
}: {
  draft: Draft;
  companyId: string;
  requestId: string;
  attachments: { id: string; mimeType: string; state: string }[];
  currency: string;
  disabled: boolean;
  save: (draft: Draft) => void;
  cancel: () => void;
}) {
  const [purpose, setPurpose] = useState(draft.purpose);
  const [rows, setRows] = useState<EditableReceipt[]>(() =>
    draft.receipts.map((receipt) => ({
      receipt: structuredClone(receipt),
      amount: receiptAmount(receipt.originalCents, receipt.originalCurrency),
      fxSource: receipt.fx
        ? receiptAmount(receipt.fx.denominator, receipt.originalCurrency)
        : '',
      fxTarget: receipt.fx ? receiptAmount(receipt.fx.numerator, currency) : '',
      fxReference: receipt.fx?.reference ?? '',
      fxConfirmed: receipt.fx?.confirmed ?? false,
    }))
  );
  const [invalid, setInvalid] = useState(false);
  const unsupported =
    !!draft.mileage ||
    rows.some(
      ({ receipt }) =>
        receipt.entryMode !== 'manual' ||
        (receipt.originalCurrency === currency && !!receipt.fx)
    );
  const availableCurrencies = claimCurrencies(
    currency,
    ...rows.map(({ receipt }) => receipt.originalCurrency)
  );
  function update(index: number, patch: Partial<EditableReceipt>) {
    setRows((old) =>
      old.map((row, i) => (i === index ? { ...row, ...patch } : row))
    );
  }
  function submit() {
    const next = editedDraft(draft, purpose, rows, currency);
    if (!next) {
      setInvalid(true);
      return;
    }
    save(next);
  }
  if (unsupported)
    return (
      <div>
        <p role="status">{t(9)}</p>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={cancel}
        >
          {ct(1)}
        </Button>
      </div>
    );
  return (
    <section className="space-y-4 rounded-lg border p-4">
      <h3 className="font-semibold">{t(0)}</h3>
      <p className="text-sm">{t(11)}</p>
      {invalid && (
        <p role="alert">
          {rows.some(row => !toMinorUnits(row.amount, row.receipt.originalCurrency)) ? claimError('INVALID_AMOUNT') : t(8)}{' '}
          {rows.some((row) => !row.receipt.confirmedFields) &&
            receiptConfirmationText()}
          {rows.some(
            (row) =>
              row.receipt.originalCurrency !== currency && !row.fxConfirmed
          ) && ` ${claimError('FX_CONFIRMATION_REQUIRED')}`}
        </p>
      )}
      <label className="block space-y-1 text-sm">
        {ct(13)}
        <input
          className={control}
          maxLength={500}
          value={purpose}
          disabled={disabled}
          onChange={(e) => setPurpose(e.target.value)}
        />
      </label>
      {rows.map((row, index) => (
        <fieldset
          key={index}
          className="space-y-3 rounded-lg border p-3"
          disabled={disabled}
        >
          <legend>
            {t(4)} {index + 1}
          </legend>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm">
              {fxText(0)}
              <select
                className={control}
                value={row.receipt.originalCurrency}
                onChange={(e) => {
                  const { fx: _oldFx, ...receiptWithoutFx } = row.receipt;
                  update(index, {
                    receipt: {
                      ...receiptWithoutFx,
                      originalCurrency: e.target.value,
                      confirmedFields: false,
                    },
                    amount: '',
                    fxSource: '',
                    fxTarget: '',
                    fxReference: '',
                    fxConfirmed: false,
                  });
                }}
              >
                {availableCurrencies.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              {ct(9)}
              <input
                className={control}
                type="date" max={claimToday()}
                value={row.receipt.occurredOn}
                onChange={(e) =>
                  update(index, {
                    receipt: {
                      ...row.receipt,
                      occurredOn: e.target.value,
                      confirmedFields: false,
                    },
                  })
                }
              />
            </label>
            <label className="text-sm">
              {ct(10)}
              <input
                className={control}
                maxLength={160}
                value={row.receipt.merchant}
                onChange={(e) =>
                  update(index, {
                    receipt: {
                      ...row.receipt,
                      merchant: e.target.value,
                      confirmedFields: false,
                    },
                  })
                }
              />
            </label>
            <label className="text-sm">
              {ct(11)}
              <input
                className={control}
                maxLength={100}
                value={row.receipt.receiptNumber}
                onChange={(e) =>
                  update(index, {
                    receipt: {
                      ...row.receipt,
                      receiptNumber: e.target.value,
                      confirmedFields: false,
                    },
                  })
                }
              />
            </label>
            <label className="text-sm">
              {fxText(2)} ({row.receipt.originalCurrency})
              <input
                className={control}
                inputMode="decimal"
                value={row.amount}
                onChange={(e) =>
                  update(index, {
                    amount: e.target.value,
                    receipt: { ...row.receipt, confirmedFields: false },
                  })
                }
              />
            </label>
          </div>
          {row.receipt.originalCurrency !== currency && (
            <div className="space-y-2 rounded border p-3">
              <p className="font-medium">{fxText(1)}</p>
              <p className="text-muted-foreground text-sm">{fxText(6)}</p>
              <div className="grid gap-3 md:grid-cols-2">
                <label className="text-sm">
                  {fxText(2)} ({row.receipt.originalCurrency})
                  <input
                    className={control}
                    inputMode="decimal"
                    maxLength={20}
                    value={row.fxSource ?? ''}
                    onChange={(e) =>
                      update(index, {
                        fxSource: e.target.value,
                        fxConfirmed: false,
                        receipt: { ...row.receipt, confirmedFields: false },
                      })
                    }
                  />
                </label>
                <label className="text-sm">
                  {fxText(3)} ({currency})
                  <input
                    className={control}
                    inputMode="decimal"
                    maxLength={20}
                    value={row.fxTarget ?? ''}
                    onChange={(e) =>
                      update(index, {
                        fxTarget: e.target.value,
                        fxConfirmed: false,
                        receipt: { ...row.receipt, confirmedFields: false },
                      })
                    }
                  />
                </label>
              </div>
              <label className="block text-sm">
                {fxText(4)}
                <input
                  className={control}
                  maxLength={160}
                  value={row.fxReference ?? ''}
                  onChange={(e) =>
                    update(index, {
                      fxReference: e.target.value,
                      fxConfirmed: false,
                      receipt: { ...row.receipt, confirmedFields: false },
                    })
                  }
                />
              </label>
              <label className="flex gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={row.fxConfirmed ?? false}
                  onChange={(e) =>
                    update(index, { fxConfirmed: e.target.checked })
                  }
                />
                {fxText(5)}
              </label>
            </div>
          )}
          <p className="text-sm">
            {t(6)}: {row.receipt.attachmentIds.length}
          </p>
          <ReceiptOcrAssistant
            key={row.receipt.attachmentIds
              .map(
                (id) =>
                  `${id}:${attachments.find((file) => file.id === id)?.state ?? 'missing'}`
              )
              .join('|')}
            companyId={companyId}
            requestId={requestId}
            attachments={attachments.filter((file) =>
              row.receipt.attachmentIds.includes(file.id)
            )}
            currency={row.receipt.originalCurrency}
            disabled={disabled}
            apply={(field, value) =>
              setRows((old) =>
                old.map((current, i) =>
                  i === index
                    ? applyReceiptOcrCandidate(current, field, value)
                    : current
                )
              )
            }
          />
          <label className="flex gap-2 text-sm">
            <input
              type="checkbox"
              checked={row.receipt.confirmedFields}
              onChange={(e) =>
                update(index, {
                  receipt: {
                    ...row.receipt,
                    confirmedFields: e.target.checked,
                  },
                })
              }
            />
            {t(7)}
          </label>
          {rows.length > 1 && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (!row.receipt.attachmentIds.length || window.confirm(t(10)))
                  setRows((old) => old.filter((_, i) => i !== index));
              }}
            >
              {t(3)}
            </Button>
          )}
        </fieldset>
      ))}
      {rows.length < 10 && (
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={() =>
            setRows((old) => [
              ...old,
              {
                receipt: {
                  occurredOn: '',
                  merchant: '',
                  receiptNumber: '',
                  originalCurrency: currency,
                  originalCents: 0,
                  entryMode: 'manual',
                  confirmedFields: false,
                  attachmentIds: [],
                },
                amount: '',
              },
            ])
          }
        >
          {t(2)}
        </Button>
      )}
      <div className="flex gap-2">
        <Button type="button" disabled={disabled} onClick={submit}>
          {t(1)}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          onClick={cancel}
        >
          {ct(1)}
        </Button>
      </div>
    </section>
  );
}
