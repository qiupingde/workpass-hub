import { useEffect, useRef, useState } from 'react';

import { apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { money } from '../workspace/helpers';
import {
  validBankComparison,
  validBankReferences,
} from './comparison-validation';

type Comparison = {
  rows: { line: number; result: 'matched' | 'mismatch' | 'duplicate' }[];
  matchedCount: number;
  expectedCount: number;
  missingCount: number;
};
type ReferenceRow = {
  reference: string;
  employeeName: string;
  accountMasked: string;
  amountCents: number;
};

/** Upload is transient. It never posts a bank result or updates money. */
export function ComparisonForm({
  companyId,
  batchId,
  batchItemCount,
  batchTotalCents,
}: {
  companyId: string;
  batchId: string;
  batchItemCount: number;
  batchTotalCents: number;
}) {
  const [result, setResult] = useState<Comparison | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [references, setReferences] = useState<ReferenceRow[] | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
    },
    []
  );
  const run = async (file: File | undefined) => {
    if (!file || busy) return;
    setResult(null);
    setError(false);
    setBusy(true);
    const abort = new AbortController();
    active.current = abort;
    try {
      if (!file.size || file.size > 100_000) throw Error('invalid file');
      const csv = new TextDecoder('utf-8', { fatal: true }).decode(
        await file.arrayBuffer()
      );
      if (abort.signal.aborted) return;
      const response = await apiPost<unknown>(
        '/api/hr/bank-exports',
        { companyId, action: 'receipt.preview', batchId, csv },
        { signal: abort.signal }
      );
      const checked = validBankComparison(response, batchItemCount);
      if (!checked) throw Error('Invalid comparison response');
      if (!abort.signal.aborted) setResult(checked);
    } catch {
      if (!abort.signal.aborted) setError(true);
    } finally {
      if (!abort.signal.aborted) {
        setBusy(false);
        active.current = null;
      }
    }
  };
  const showReferences = async () => {
    if (busy) return;
    setBusy(true);
    setError(false);
    setReferences(null);
    const abort = new AbortController();
    active.current = abort;
    try {
      const response = await apiPost<unknown>(
        '/api/hr/bank-exports',
        { companyId, action: 'receipt.references', batchId },
        { signal: abort.signal }
      );
      const checked = validBankReferences(
        response,
        batchItemCount,
        batchTotalCents
      );
      if (!checked) throw Error('Invalid comparison references');
      if (!abort.signal.aborted) setReferences(checked);
    } catch {
      if (!abort.signal.aborted) setError(true);
    } finally {
      if (!abort.signal.aborted) {
        setBusy(false);
        active.current = null;
      }
    }
  };
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h3 className="font-semibold">{m['hr.bankExport.comparison.title']()}</h3>
      <p className="text-muted-foreground text-sm">
        {m['hr.bankExport.comparison.help']()}
      </p>
      <code className="block overflow-x-auto text-xs">
        batch_reference,instruction_reference,account,currency,amount_cents
      </code>
      <p className="text-muted-foreground text-sm">
        {m['hr.bankExport.comparison.referenceHelp']()}
      </p>
      <Button
        variant="outline"
        type="button"
        disabled={busy}
        onClick={() => {
          if (references) setReferences(null);
          else void showReferences();
        }}
      >
        {references
          ? m['hr.bankExport.comparison.hideReferences']()
          : m['hr.bankExport.comparison.showReferences']()}
      </Button>
      {references && (
        <ul className="max-h-56 space-y-2 overflow-y-auto text-sm">
          {references.map((item) => (
            <li key={item.reference} className="rounded border p-2">
              <span className="font-medium">{item.employeeName}</span> ·{' '}
              {item.accountMasked} · {money(item.amountCents)}
              <code className="block break-all">{item.reference}</code>
            </li>
          ))}
        </ul>
      )}
      <label className="block space-y-2 text-sm">
        <span>{m['hr.bankExport.comparison.select']()}</span>
        <Input
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            void run(file);
          }}
        />
      </label>
      {busy && <p role="status">{m['hr.bankExport.comparison.checking']()}</p>}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {m['hr.bankExport.comparison.error']()}
        </p>
      )}
      {result && (
        <div role="status" className="space-y-2 text-sm">
          <p>
            {m['hr.bankExport.comparison.summary']({
              matched: result.matchedCount,
              expected: result.expectedCount,
              missing: result.missingCount,
            })}
          </p>
          <ul className="max-h-56 overflow-y-auto">
            {result.rows.map((row) => (
              <li key={row.line}>
                {m['hr.bankExport.comparison.line']({ line: row.line })}:{' '}
                {row.result === 'matched'
                  ? m['hr.bankExport.comparison.matched']()
                  : row.result === 'duplicate'
                    ? m['hr.bankExport.comparison.duplicate']()
                    : m['hr.bankExport.comparison.mismatch']()}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
