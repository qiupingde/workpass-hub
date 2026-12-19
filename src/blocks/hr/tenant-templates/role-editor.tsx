import { useState } from 'react';
import { LockKeyhole, ShieldCheck } from 'lucide-react';

import { ApiError } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import {
  ConflictNotice,
  ErrorNotice,
  hr,
  permissionLabel,
  Section,
  tt,
} from './common';
import type { RolePolicy } from './types';
import { useTemplateWrite } from './use-templates';

const samePermissions = (left: string[], right: string[]) =>
  JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());

function RoleEditor({
  userId,
  companyId,
  policy,
}: {
  userId: string;
  companyId: string;
  policy: RolePolicy;
}) {
  const [base, setBase] = useState(policy);
  const [permissions, setPermissions] = useState(policy.permissions);
  const [saved, setSaved] = useState(false);
  const write = useTemplateWrite<RolePolicy>(userId, companyId);
  const conflict =
    policy.version !== base.version ||
    (write.error instanceof ApiError && write.error.httpStatus === 409);
  const immutable =
    policy.role === 'admin' || !policy.editablePermissions.length;
  const dirty = !samePermissions(permissions, base.permissions);
  const reset = () => {
    setBase(policy);
    setPermissions(policy.permissions);
    setSaved(false);
    write.reset();
  };
  const save = async () => {
    if (immutable || !dirty || conflict || write.isPending) return;
    try {
      const result = await write.mutateAsync({
        action: 'role.save',
        data: { role: base.role, version: base.version, permissions },
      });
      setBase(result);
      setPermissions(result.permissions);
      setSaved(true);
    } catch {
      /* Keep the draft and its original version after failure. */
    }
  };
  return (
    <details className="border-border rounded-xl border p-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium">
        <span className="flex min-w-0 items-center gap-2">
          <ShieldCheck
            aria-hidden="true"
            className="text-primary size-4 shrink-0"
          />
          {hr('role.' + policy.role)}
        </span>
        <span className="text-muted-foreground text-xs">
          {tt('version')} {policy.version}
        </span>
      </summary>
      <div className="mt-4 space-y-4">
        <ErrorNotice error={write.error} />
        {conflict && (
          <ConflictNotice onReload={reset} pending={write.isPending} />
        )}
        {saved && !dirty && (
          <p role="status" className="text-primary text-sm">
            {hr('saved')}
          </p>
        )}
        {immutable ? (
          <p className="text-muted-foreground text-sm leading-6">
            {tt('role_locked')}
          </p>
        ) : (
          <fieldset
            disabled={write.isPending || conflict}
            className="space-y-3"
          >
            <legend className="mb-3 text-sm font-medium">
              {tt('editable_permissions')}
            </legend>
            {base.editablePermissions.map((permission) => (
              <label
                key={permission}
                className="flex items-start gap-3 text-sm"
              >
                <input
                  className="accent-primary mt-1 shrink-0"
                  type="checkbox"
                  checked={permissions.includes(permission)}
                  onChange={(event) => {
                    setSaved(false);
                    setPermissions(
                      event.target.checked
                        ? [...permissions, permission]
                        : permissions.filter((value) => value !== permission)
                    );
                  }}
                />
                <span>{permissionLabel(permission)}</span>
              </label>
            ))}
          </fieldset>
        )}
        <details className="bg-muted rounded-lg p-3">
          <summary className="cursor-pointer text-sm font-medium">
            {tt('inherent_permissions')} ({policy.lockedPermissions.length})
          </summary>
          <ul className="mt-3 space-y-2 text-sm">
            {policy.lockedPermissions.map((permission) => (
              <li key={permission} className="flex items-start gap-2">
                <LockKeyhole
                  aria-hidden="true"
                  className="text-muted-foreground mt-0.5 size-3.5 shrink-0"
                />
                {permissionLabel(permission)}
              </li>
            ))}
          </ul>
        </details>
        {!immutable && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              onClick={() => void save()}
              disabled={!dirty || conflict || write.isPending}
            >
              {tt('save_role')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={reset}
              disabled={write.isPending || !dirty}
            >
              {tt('discard')}
            </Button>
          </div>
        )}
      </div>
    </details>
  );
}

export function RolePolicies({
  userId,
  companyId,
  policies,
}: {
  userId: string;
  companyId: string;
  policies: RolePolicy[];
}) {
  return (
    <Section title={tt('roles_title')} description={tt('permission_scope')}>
      <div className="grid items-start gap-3 lg:grid-cols-2">
        {policies.map((policy) => (
          <RoleEditor
            key={policy.role}
            userId={userId}
            companyId={companyId}
            policy={policy}
          />
        ))}
      </div>
    </Section>
  );
}
