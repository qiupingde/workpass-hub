import { useState } from 'react';

import { m } from '@/paraglide/messages.js';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

import { BeneficiaryForm } from './beneficiary-form';
import { ProfileForm } from './profile-form';
import type { BankExportView, SubmitBankCommand } from './types';

const selectClass =
  'bg-background w-full min-w-0 rounded-md border p-2.5 text-sm';

export function BankConfiguration({
  data,
  busy,
  can,
  submit,
}: {
  data: BankExportView;
  busy: boolean;
  can: (permission: string) => boolean;
  submit: SubmitBankCommand;
}) {
  const [profileId, setProfileId] = useState('');
  const [personId, setPersonId] = useState('');
  const [slot, setSlot] = useState<1 | 2>(1);
  const profile = data.profiles.find((item) => item.id === profileId);
  const row = data.beneficiaries.find(
    (item) => item.personId === personId && (item.slot ?? 1) === slot
  );
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <section className="bg-card min-w-0 space-y-5 rounded-xl border p-5 md:p-6">
        <div>
          <h2 className="text-xl font-semibold">
            {m['hr.bankExport.profiles']()}
          </h2>
          <p className="text-muted-foreground mt-2 text-sm leading-6">
            {m['hr.bankExport.profileHelp']()}
          </p>
        </div>
        <label className="block space-y-2 text-sm">
          <span>{m['hr.bankExport.chooseProfile']()}</span>
          <select
            className={selectClass}
            value={profileId}
            onChange={(event) => setProfileId(event.target.value)}
            disabled={busy}
          >
            <option value="">{m['hr.bankExport.newProfile']()}</option>
            {data.profiles.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label} · {item.bankId} · r{item.revision} ·{' '}
                {item.debitAccountMasked}
              </option>
            ))}
          </select>
        </label>
        {can('profile.write') ? (
          <ProfileForm
            key={profileId + ':' + (profile?.version || 0)}
            profile={profile}
            busy={busy}
            submit={async (command) => {
              const result = await submit(command);
              if (result.id) setProfileId(result.id);
              return result;
            }}
          />
        ) : (
          <p className="text-muted-foreground text-sm">
            {m['hr.bankExport.noEditPermission']()}
          </p>
        )}
      </section>
      <section className="bg-card min-w-0 space-y-5 rounded-xl border p-5 md:p-6">
        <div>
          <h2 className="text-xl font-semibold">
            {m['hr.bankExport.beneficiaries']()}
          </h2>
          <p className="text-muted-foreground mt-2 text-sm leading-6">
            {m['hr.bankExport.accountPrivacy']()}
          </p>
        </div>
        <label className="block space-y-2 text-sm">
          <span>{m['hr.bankExport.employee']()}</span>
          <select
            className={selectClass}
            value={personId}
            onChange={(event) => setPersonId(event.target.value)}
            disabled={busy}
          >
            <option value="">{m['hr.bankExport.chooseEmployee']()}</option>
            {data.people.map((person) => (
              <option key={person.id} value={person.id}>
                {person.fullName}
                {person.personnelCode ? ' · ' + person.personnelCode : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-2 text-sm">
          <span>{m['hr.bankExport.accountSlot']({ slot })}</span>
          <select
            className={selectClass}
            value={slot}
            disabled={busy}
            onChange={(e) => setSlot(e.target.value === '2' ? 2 : 1)}
          >
            <option value="1">
              {m['hr.bankExport.accountSlot']({ slot: 1 })}
            </option>
            <option value="2">
              {m['hr.bankExport.accountSlot']({ slot: 2 })}
            </option>
          </select>
        </label>
        {!data.people.length ? (
          <p className="text-muted-foreground text-sm">
            {m['hr.bankExport.noEmployees']()}
          </p>
        ) : (
          personId &&
          (can('beneficiary.write') ? (
            <BeneficiaryForm
              key={personId + ':' + slot + ':' + (row?.version || 0)}
              personId={personId}
              slot={slot}
              row={row}
              busy={busy}
              submit={submit}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              {m['hr.bankExport.noEditPermission']()}
            </p>
          ))
        )}
        {data.beneficiaries.length > 0 && (
          <div className="space-y-2 border-t pt-4">
            <p className="text-muted-foreground text-sm leading-6">
              {m['hr.bankExport.beneficiaryCheckerHelp']()}
            </p>
            {data.beneficiaries.map((item) => (
              <div
                className="flex flex-wrap justify-between gap-2 rounded-lg border p-3 text-sm"
                key={item.id}
              >
                <span>
                  {item.employeeName ||
                    data.people.find((person) => person.id === item.personId)
                      ?.fullName}
                </span>
                <span className="text-muted-foreground">
                  {m['hr.bankExport.accountSlot']({ slot: item.slot ?? 1 })} ·{' '}
                  {item.bankBic} · {item.accountMasked}
                </span>
                <span className="flex w-full flex-wrap items-center justify-between gap-2">
                  <Badge variant={item.confirmed ? 'secondary' : 'destructive'}>
                    {item.confirmed
                      ? m['hr.bankExport.beneficiaryConfirmed']()
                      : m['hr.bankExport.beneficiaryPending']()}
                  </Badge>
                  {item.canConfirm && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void submit({
                          action: 'beneficiary.confirm',
                          id: item.id,
                          version: item.version,
                        }).catch(() => {})
                      }
                    >
                      {m['hr.bankExport.beneficiaryConfirm']()}
                    </Button>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
