import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { apiPost } from '@/lib/api-client';
import { m } from '@/paraglide/messages.js';
import { Button } from '@/components/ui/button';

import { today } from '../workspace/helpers';
import type {
  BankExportView,
  BeneficiaryView,
  SubmitBankCommand,
} from './types';

type Line = {
  key: string;
  method: 'bank' | 'cash' | 'cheque';
  beneficiaryId?: string;
  basisPoints: number;
  remainderPriority: number;
};
type Rule = {
  id: string;
  version: number;
  revision: number;
  isCurrent: boolean;
  startsOn: string;
  endsOn: string | null;
  lines: Line[];
  expectedAccounts: { id: string; version: number }[];
};
const inputClass = 'bg-background w-full rounded-md border p-2';
function points(s: string): number | null {
  const found = /^(0|[1-9]\d{0,2})(?:\.(\d{1,2}))?$/.exec(s.trim());
  return found
    ? Number(found[1]) * 100 + Number((found[2] || '').padEnd(2, '0'))
    : null;
}
export function SplitRuleEditor({
  companyId,
  identityScope,
  data,
  busy,
  canConfigure,
  submit,
}: {
  companyId: string;
  identityScope: string;
  data: BankExportView;
  busy: boolean;
  canConfigure: boolean;
  submit: SubmitBankCommand;
}) {
  const [personId, setPersonId] = useState('');
  const [ruleId, setRuleId] = useState('');
  const [startsOn, setStartsOn] = useState(today());
  const [endsOn, setEndsOn] = useState('');
  const [values, setValues] = useState(['100', '0', '0', '0']);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const reviewedAccounts = useRef<BeneficiaryView[]>([]);
  const accounts = data.beneficiaries.filter((x) => x.personId === personId);
  const rules = useQuery({
    queryKey: ['hr-split-rules', identityScope, companyId, personId],
    queryFn: () =>
      apiPost<Rule[]>('/api/hr/bank-exports', {
        companyId,
        action: 'splitRule.list',
        personId,
      }),
    enabled: !!identityScope && !!personId && canConfigure,
    gcTime: 0,
    retry: false,
  });
  const visibleRules =
    !rules.isFetching && !rules.error ? rules.data : undefined;
  const selected = visibleRules?.find((r) => r.id === ruleId && r.isCurrent);
  const disabled = busy || pending || !canConfigure;
  function resetEditor() {
    setRuleId('');
    setStartsOn(today());
    setEndsOn('');
    setValues(['100', '0', '0', '0']);
    setError('');
  }
  useEffect(() => {
    if (rules.isFetching || rules.error) {
      setRuleId('');
      setStartsOn(today());
      setEndsOn('');
      setValues(['100', '0', '0', '0']);
      setError('');
    }
  }, [rules.isFetching, rules.error]);
  function choosePerson(id: string) {
    resetEditor();
    setPersonId(id);
    reviewedAccounts.current = data.beneficiaries.filter(
      (a) => a.personId === id
    );
  }
  function chooseRule(id: string) {
    if (!id) {
      resetEditor();
      reviewedAccounts.current = accounts;
      return;
    }
    const rule = visibleRules?.find((r) => r.id === id && r.isCurrent);
    if (!rule) return;
    const next = ['0', '0', '0', '0'];
    for (const line of rule.lines) {
      const slot =
        line.method === 'bank'
          ? (accounts.find((a) => a.id === line.beneficiaryId)?.slot ??
            (accounts.find((a) => a.id === line.beneficiaryId) ? 1 : 0))
          : 0;
      const index =
        line.method === 'bank' ? slot - 1 : line.method === 'cash' ? 2 : 3;
      if (index < 0 || index > 3) {
        setError(m['hr.bankExport.ruleAccountChanged']());
        return;
      }
      next[index] = String(line.basisPoints / 100);
    }
    setRuleId(id);
    setStartsOn(rule.startsOn);
    setEndsOn(rule.endsOn ?? '');
    setValues(next);
    setError('');
    reviewedAccounts.current = accounts;
  }
  async function save() {
    const parsed = values.map(points);
    if (
      !personId ||
      !startsOn ||
      (endsOn && endsOn < startsOn) ||
      parsed.some((v) => v === null) ||
      parsed.reduce<number>((a, b) => a + (b ?? 0), 0) !== 10000 ||
      (ruleId && !selected)
    ) {
      setError(m['hr.bankExport.ruleInvalid']());
      return;
    }
    const lines: Line[] = [];
    const expectedAccounts: { id: string; version: number }[] = [];
    for (let i = 0; i < 4; i++) {
      const value = parsed[i]!;
      if (!value) continue;
      if (i < 2) {
        const current = accounts.find((a) => (a.slot ?? 1) === i + 1);
        const reviewed = reviewedAccounts.current.find(
          (a) => (a.slot ?? 1) === i + 1
        );
        if (
          !current ||
          !current.confirmed ||
          !reviewed ||
          reviewed.id !== current.id ||
          reviewed.version !== current.version
        ) {
          setError(m['hr.bankExport.ruleAccountChanged']());
          return;
        }
        lines.push({
          key: i === 0 ? 'bank' : 'bank2',
          method: 'bank',
          beneficiaryId: current.id,
          basisPoints: value,
          remainderPriority: i,
        });
        expectedAccounts.push({ id: current.id, version: current.version });
      } else
        lines.push({
          key: i === 2 ? 'cash' : 'cheque',
          method: i === 2 ? 'cash' : 'cheque',
          basisPoints: value,
          remainderPriority: i,
        });
    }
    setError('');
    setPending(true);
    try {
      await submit({
        action: 'splitRule.save',
        personId,
        ...(selected ? { id: selected.id, version: selected.version } : {}),
        startsOn,
        ...(endsOn ? { endsOn } : {}),
        lines,
        expectedAccounts,
      });
      resetEditor();
      reviewedAccounts.current = data.beneficiaries.filter(
        (a) => a.personId === personId
      );
      await rules.refetch();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : m['hr.bankExport.validationFailed']()
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="bg-card space-y-4 rounded-xl border p-5 md:p-6">
      <h2 className="text-xl font-semibold">
        {m['hr.bankExport.ruleTitle']()}
      </h2>
      <p className="text-muted-foreground text-sm leading-6">
        {m['hr.bankExport.ruleHelp']()}
      </p>
      {!canConfigure ? (
        <p className="text-muted-foreground text-sm">
          {m['hr.bankExport.noEditPermission']()}
        </p>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span>{m['hr.bankExport.employee']()}</span>
              <select
                className={inputClass}
                value={personId}
                disabled={disabled}
                onChange={(e) => choosePerson(e.target.value)}
              >
                <option value="">—</option>
                {data.people.map((p) => (
                  <option value={p.id} key={p.id}>
                    {p.fullName}
                    {p.personnelCode ? ' · ' + p.personnelCode : ''}
                  </option>
                ))}
              </select>
            </label>
            {(!personId || (!rules.isFetching && !rules.error)) && (
              <>
                <label className="space-y-1 text-sm">
                  <span>{m['hr.bankExport.ruleChoose']()}</span>
                  <select
                    className={inputClass}
                    value={ruleId}
                    disabled={
                      disabled || !personId || rules.isFetching || !!rules.error
                    }
                    onChange={(e) => chooseRule(e.target.value)}
                  >
                    <option value="">{m['hr.bankExport.ruleNew']()}</option>
                    {visibleRules?.map((r) => (
                      <option value={r.id} key={r.id} disabled={!r.isCurrent}>
                        {r.startsOn} — {r.endsOn || '∞'} · r{r.revision}
                        {r.isCurrent
                          ? ''
                          : ' · ' + m['hr.bankExport.ruleHistorical']()}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-sm">
                  <span>{m['hr.bankExport.ruleStart']()}</span>
                  <input
                    className={inputClass}
                    type="date"
                    value={startsOn}
                    disabled={disabled}
                    onChange={(e) => setStartsOn(e.target.value)}
                  />
                </label>
                <label className="space-y-1 text-sm">
                  <span>{m['hr.bankExport.ruleEnd']()}</span>
                  <input
                    className={inputClass}
                    type="date"
                    value={endsOn}
                    disabled={disabled}
                    onChange={(e) => setEndsOn(e.target.value)}
                  />
                </label>
                {values.map((value, i) => {
                  const a =
                    i < 2
                      ? accounts.find((x) => (x.slot ?? 1) === i + 1)
                      : undefined;
                  const label =
                    i < 2
                      ? m['hr.bankExport.splitBankLabel']() +
                        ' ' +
                        m['hr.bankExport.accountSlot']({ slot: i + 1 }) +
                        (a ? ' · ' + a.bankBic + ' · ' + a.accountMasked : '') +
                        ' %'
                      : i === 2
                        ? m['hr.bankExport.splitCashPercent']()
                        : m['hr.bankExport.splitChequePercent']();
                  return (
                    <label className="space-y-1 text-sm" key={i}>
                      <span>{label}</span>
                      <input
                        className={inputClass}
                        inputMode="decimal"
                        maxLength={6}
                        value={value}
                        disabled={disabled}
                        onChange={(e) =>
                          setValues((old) =>
                            old.map((x, j) => (i === j ? e.target.value : x))
                          )
                        }
                      />
                    </label>
                  );
                })}
              </>
            )}
          </div>
          {rules.error && (
            <p role="alert" className="text-destructive text-sm">
              {m['hr.bankExport.ruleLoadFailed']()}
            </p>
          )}
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <Button
            type="submit"
            disabled={
              disabled || !personId || rules.isFetching || !!rules.error
            }
          >
            {m['hr.bankExport.saveRevision']()}
          </Button>
        </form>
      )}
      {selected?.expectedAccounts.some(
        (saved) =>
          !accounts.some(
            (a) =>
              a.id === saved.id && a.version === saved.version && a.confirmed
          )
      ) && (
        <p role="status" className="text-destructive text-sm">
          {m['hr.bankExport.ruleAccountChanged']()}
        </p>
      )}
    </section>
  );
}
