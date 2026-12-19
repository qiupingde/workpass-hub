import { useState } from 'react';

import type { RosterMember, RosterPage, RosterTeam } from '@/config/hr/roster';
import { localeNames, supportedLocales, type AppLocale } from '@/config/locale';
import { configuredText } from '@/lib/hr-config-text';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

import { t, today } from '../workspace/helpers';
import {
  Field,
  Label,
  Notice,
  Pager,
  panelClass,
  QueryBody,
  rt,
  selectClass,
} from './common';
import { CandidatePicker } from './pickers';
import {
  useRosterOperations,
  useRosterQuery,
  type RosterContext,
} from './use-roster';

function TeamEditor({
  record,
  onClose,
}: {
  record?: RosterTeam;
  onClose: () => void;
}) {
  const ops = useRosterOperations();
  const [code, setCode] = useState(record?.code || ''),
    [name, setName] = useState(record?.name || ''),
    [translations, setTranslations] = useState<
      Partial<Record<AppLocale, string>>
    >(record?.nameTranslations || {}),
    [status, setStatus] = useState<'active' | 'inactive'>(
      record?.status || 'active'
    );
  return (
    <form
      className={panelClass}
      onSubmit={(e) => {
        e.preventDefault();
        void ops
          .run({
            action: 'team.save',
            data: {
              ...(record ? { id: record.id, version: record.version } : {}),
              code: code.trim(),
              name: name.trim(),
              nameTranslations: Object.fromEntries(
                Object.entries(translations)
                  .map(([locale, value]) => [locale, value?.trim()])
                  .filter(([, value]) => value)
              ),
              status,
            },
          })
          .then(onClose)
          .catch(() => {});
      }}
    >
      <fieldset disabled={ops.busy || ops.unresolved} className="space-y-3">
        <h3 className="font-semibold">{rt(record ? 'editTeam' : 'newTeam')}</h3>
        <Field label={rt('code')}>
          <Input
            required
            maxLength={40}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
        <Field label={rt('name')}>
          <Input
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <details className="rounded-lg border p-4">
          <summary className="cursor-pointer font-medium">
            {rt('teamNameTranslations')}
          </summary>
          <p className="text-muted-foreground mt-2 text-sm">
            {t('leaveManagement.policyNameTranslationsHint')}
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {supportedLocales.map((locale) => (
              <Field key={locale} label={localeNames[locale]}>
                <Input
                  maxLength={120}
                  value={translations[locale] || ''}
                  onChange={(event) =>
                    setTranslations((old) => ({
                      ...old,
                      [locale]: event.target.value,
                    }))
                  }
                />
              </Field>
            ))}
          </div>
        </details>
        <Field label={rt('status')}>
          <select
            className={selectClass}
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
          >
            <option value="active">{rt('status.active')}</option>
            <option value="inactive">{rt('status.inactive')}</option>
          </select>
        </Field>
        <Notice>
          {rt('membershipDoesNotWithdraw')}
          {record && (
            <>
              {' '}
              · {rt('futureImpact')}: {record.futurePublishedPersonDays}
            </>
          )}
        </Notice>
        <div className="flex gap-2">
          <Button type="submit">{rt('save')}</Button>
          <Button type="button" variant="outline" onClick={onClose}>
            {rt('close')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
function MemberEditor({
  ctx,
  teamId,
  record,
  onClose,
}: {
  ctx: RosterContext;
  teamId: string;
  record?: RosterMember;
  onClose: () => void;
}) {
  const ops = useRosterOperations();
  const [personId, setPerson] = useState(record?.personId || ''),
    [startOn, setStart] = useState(record?.startOn || today()),
    [endOn, setEnd] = useState(record?.endOn || ''),
    [status, setStatus] = useState<'active' | 'cancelled'>(
      record?.status || 'active'
    ),
    [reason, setReason] = useState(record?.reason || '');
  return (
    <form
      className={panelClass}
      onSubmit={(e) => {
        e.preventDefault();
        if (!personId) return;
        void ops
          .run({
            action: 'member.save',
            data: {
              ...(record ? { id: record.id, version: record.version } : {}),
              teamId,
              personId,
              startOn,
              endOn: endOn || null,
              status,
              reason: reason.trim(),
            },
          })
          .then(onClose)
          .catch(() => {});
      }}
    >
      <fieldset className="space-y-4" disabled={ops.busy || ops.unresolved}>
        <h3 className="font-semibold">
          {rt(record ? 'editMember' : 'addMember')}
        </h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={rt('startOn')}>
            <Input
              type="date"
              required
              value={startOn}
              onChange={(e) => setStart(e.target.value)}
            />
          </Field>
          <Field label={rt('endOn')} hint={rt('optionalEnd')}>
            <Input
              type="date"
              min={startOn}
              value={endOn}
              onChange={(e) => setEnd(e.target.value)}
            />
          </Field>
        </div>
        {record ? (
          <p>
            {record.personName} · {record.personCode}
          </p>
        ) : (
          <CandidatePicker
            key={startOn}
            ctx={ctx}
            kind="person"
            sourceId=""
            startOn={startOn}
            endOn={startOn}
            value={{ mode: 'explicit', personIds: personId ? [personId] : [] }}
            onChange={(v) => setPerson(v.personIds?.[0] || '')}
            maxPeople={1}
            single
          />
        )}
        <Field label={rt('status')}>
          <select
            className={selectClass}
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
          >
            <option value="active">{rt('status.active')}</option>
            <option value="cancelled">{rt('status.cancelled')}</option>
          </select>
        </Field>
        <Field label={rt('reason')}>
          <Textarea
            required
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <Notice>
          {rt('membershipDoesNotWithdraw')}
          {record && (
            <>
              {' '}
              · {rt('futureImpact')}: {record.futurePublishedPersonDays}
            </>
          )}
        </Notice>
        <div className="flex gap-2">
          <Button type="submit" disabled={!personId}>
            {rt('save')}
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            {rt('close')}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
function Members({ ctx, team }: { ctx: RosterContext; team: RosterTeam }) {
  const [page, setPage] = useState(1),
    [status, setStatus] = useState('active'),
    [edit, setEdit] = useState<RosterMember | null | undefined>(undefined);
  const query = useRosterQuery<RosterPage<RosterMember>>(ctx, 'members', {
    teamId: team.id,
    status,
    page: String(page),
    pageSize: '20',
  });
  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">
        {configuredText(team.name, team.nameTranslations, getLocale())} ·{' '}
        {rt('members')}
      </h2>
      <div className="flex flex-wrap gap-3">
        <select
          className={selectClass}
          aria-label={rt('status')}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
            setEdit(undefined);
          }}
        >
          <option value="active">{rt('status.active')}</option>
          <option value="cancelled">{rt('status.cancelled')}</option>
        </select>
        <Button onClick={() => setEdit(null)}>{rt('addMember')}</Button>
      </div>
      <QueryBody query={query}>
        {(data) => (
          <>
            {edit !== undefined && (
              <MemberEditor
                key={edit?.id + ':' + edit?.version}
                ctx={ctx}
                teamId={team.id}
                record={edit || undefined}
                onClose={() => setEdit(undefined)}
              />
            )}
            <div className="space-y-3">
              {data.items.map((row) => (
                <article className={panelClass} key={row.id}>
                  <strong>
                    {row.personName} · {row.personCode}
                  </strong>
                  <p>
                    {row.startOn}–{row.endOn || rt('noEnd')} ·{' '}
                    <Label group="status" value={row.status} />
                  </p>
                  <p>
                    {rt('futureImpact')}: {row.futurePublishedPersonDays}
                  </p>
                  {row.canEdit && (
                    <Button variant="outline" onClick={() => setEdit(row)}>
                      {rt('edit')}
                    </Button>
                  )}
                </article>
              ))}
            </div>
            {!data.items.length && <Notice>{rt('empty')}</Notice>}
            <Pager
              page={page}
              pageSize={20}
              total={data.total}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
    </section>
  );
}
export function Teams({ ctx }: { ctx: RosterContext }) {
  const [page, setPage] = useState(1),
    [status, setStatus] = useState('active'),
    [search, setSearch] = useState(''),
    [applied, setApplied] = useState(''),
    [edit, setEdit] = useState<RosterTeam | null | undefined>(undefined),
    [team, setTeam] = useState<RosterTeam | null>(null);
  const query = useRosterQuery<RosterPage<RosterTeam>>(ctx, 'teams', {
    status,
    search: applied,
    page: String(page),
    pageSize: '20',
  });
  return (
    <section className="space-y-4">
      <Notice>{rt('teamsHelp')}</Notice>
      <div className="flex flex-wrap gap-3">
        <Input
          aria-label={rt('search')}
          placeholder={rt('searchTeams')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          maxLength={100}
          className="max-w-xs"
        />
        <Button
          variant="outline"
          onClick={() => {
            setApplied(search.trim());
            setPage(1);
            setTeam(null);
          }}
        >
          {rt('search')}
        </Button>
        <select
          className={selectClass}
          aria-label={rt('status')}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
            setTeam(null);
          }}
        >
          <option value="active">{rt('status.active')}</option>
          <option value="inactive">{rt('status.inactive')}</option>
        </select>
        <Button onClick={() => setEdit(null)}>{rt('newTeam')}</Button>
      </div>
      <QueryBody query={query}>
        {(data) => (
          <>
            {edit !== undefined && (
              <TeamEditor
                key={edit?.id + ':' + edit?.version}
                record={edit || undefined}
                onClose={() => setEdit(undefined)}
              />
            )}
            <div className="grid gap-3 md:grid-cols-2">
              {data.items.map((row) => (
                <article className={panelClass} key={row.id}>
                  <h3 className="font-semibold">
                    {configuredText(
                      row.name,
                      row.nameTranslations,
                      getLocale()
                    )}{' '}
                    · {row.code}
                  </h3>
                  <p>
                    <Label group="status" value={row.status} /> ·{' '}
                    {rt('activeMembers')}: {row.activeMembers}
                  </p>
                  <p>
                    {rt('futureImpact')}: {row.futurePublishedPersonDays}
                  </p>
                  <div className="flex gap-3">
                    <Button variant="outline" onClick={() => setTeam(row)}>
                      {rt('members')}
                    </Button>
                    {row.canEdit && (
                      <Button variant="outline" onClick={() => setEdit(row)}>
                        {rt('edit')}
                      </Button>
                    )}
                  </div>
                </article>
              ))}
            </div>
            {!data.items.length && <Notice>{rt('empty')}</Notice>}
            <Pager
              page={page}
              pageSize={20}
              total={data.total}
              onPage={setPage}
            />
            {team && <Members key={team.id} ctx={ctx} team={team} />}
          </>
        )}
      </QueryBody>
    </section>
  );
}
