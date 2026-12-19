import { useEffect, useState } from 'react';

import { apiGet, apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { ErrorNotice, lt, panelClass, selectClass } from './common';

type Setting = { enabled: boolean; version: number; available: boolean };

/** The server decides availability. Production never accepts the test switch. */
export function RosterTenantSetting({ companyId }: { companyId: string }) {
  const [setting, setSetting] = useState<Setting | null>(null);
  const [draft, setDraft] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setSetting(null);
    setError(null);
    setSaved(false);
    const url = `/api/hr/leave-management?${new URLSearchParams({ companyId, view: 'rosterFeature' })}`;
    apiGet<Setting>(url, { signal: controller.signal })
      .then((value) => {
        if (!controller.signal.aborted) {
          setSetting(value);
          setDraft(value.enabled);
        }
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error ? reason : new Error(lt('required'))
          );
      });
    return () => controller.abort();
  }, [companyId]);
  async function save() {
    if (!setting?.available || saving) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const result = await apiPost<{ enabled: boolean; version: number }>(
        '/api/hr/leave-management',
        {
          companyId,
          action: 'rosterFeature.save',
          data: { enabled: draft, version: setting.version },
        }
      );
      setSetting({ ...result, available: true });
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason : new Error(lt('required')));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section
      className={panelClass}
      aria-labelledby="roster-tenant-setting-title"
    >
      <h2 id="roster-tenant-setting-title" className="text-lg font-semibold">
        {lt('rosterSetting.title')}
      </h2>
      {(setting || !error) && (
        <p className="text-muted-foreground text-sm leading-6">
          {lt(
            !setting
              ? 'loading'
              : setting.available
                ? 'rosterSetting.testHelp'
                : 'rosterSetting.unavailable'
          )}
        </p>
      )}
      <label className="flex max-w-sm flex-col gap-2 text-sm">
        <span>{lt('rosterSetting.title')}</span>
        <select
          className={selectClass}
          value={draft ? 'enabled' : 'disabled'}
          disabled={!setting?.available || saving}
          onChange={(event) => {
            setDraft(event.target.value === 'enabled');
            setSaved(false);
          }}
        >
          <option value="disabled">{lt('rosterSetting.disabled')}</option>
          <option value="enabled">{lt('rosterSetting.enabled')}</option>
        </select>
      </label>
      {setting?.available && (
        <Button
          type="button"
          onClick={save}
          disabled={saving || draft === setting.enabled}
        >
          {lt('rosterSetting.save')}
        </Button>
      )}
      {saved && (
        <p role="status" className="text-sm">
          {lt('rosterSetting.testOnly')}
        </p>
      )}
      <ErrorNotice error={error} />
    </section>
  );
}
