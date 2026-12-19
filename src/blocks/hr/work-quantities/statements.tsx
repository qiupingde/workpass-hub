import { useState } from 'react';

import type {
  WorkQuantityConfiguration,
  WorkQuantityPage,
  WorkQuantityPerson,
  WorkQuantityStatement,
  WorkQuantityStatementSummary,
} from '@/config/hr/work-quantities';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import {
  Choice,
  dateTime,
  Empty,
  ErrorNotice,
  Field,
  Id,
  Label,
  Notice,
  Pager,
  qt,
  QueryBody,
  Section,
  Summary,
  Toggle,
} from './common';
import { PersonPicker } from './person-picker';
import { QuantityPreview } from './preview';
import { QuantityResult } from './result';
import { StatementSources } from './sources';
import {
  useQuantityQuery,
  useQuantityWrite,
  type QuantityContext,
} from './use-quantities';

export function Statements({
  ctx,
  configuration,
  onOpen,
}: {
  ctx: QuantityContext;
  configuration: WorkQuantityConfiguration;
  onOpen: (id: string) => void;
}) {
  const [scope, setScope] = useState(
      configuration.canReadTeam ? 'team' : 'mine'
    ),
    [status, setStatus] = useState(''),
    [page, setPage] = useState(1),
    [person, setPerson] = useState<WorkQuantityPerson | null>(null),
    [filterPerson, setFilterPerson] = useState(false);
  const query = useQuantityQuery<
    WorkQuantityPage<WorkQuantityStatementSummary>
  >(ctx, 'statements', {
    scope,
    page: String(page),
    pageSize: '20',
    ...(status ? { status } : {}),
    ...(!configuration.canManage ? { confirmedOnly: 'true' } : {}),
    ...(person && scope === 'team' ? { personId: person.id } : {}),
  });
  return (
    <Section title={qt('statements')}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Choice
          label={qt('scope')}
          group="scope"
          value={scope}
          options={configuration.canReadTeam ? ['mine', 'team'] : ['mine']}
          onChange={(v) => {
            setScope(v);
            setPage(1);
          }}
        />
        <Choice
          label={qt('status')}
          group="status"
          value={status}
          options={
            configuration.canManage
              ? ['', 'draft', 'confirmed', 'cancelled', 'superseded']
              : ['', 'confirmed', 'cancelled', 'superseded']
          }
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
      </div>
      {configuration.canManage && scope === 'team' && (
        <>
          <Toggle
            label={qt('filterPerson')}
            checked={filterPerson}
            onChange={(v) => {
              setFilterPerson(v);
              if (!v) {
                setPerson(null);
                setPage(1);
              }
            }}
          />
          {filterPerson && (
            <PersonPicker
              ctx={ctx}
              value={person}
              onChange={(v) => {
                setPerson(v);
                setPage(1);
              }}
            />
          )}
        </>
      )}
      <Notice>{qt('summaryFreshness')}</Notice>
      <QueryBody query={query}>
        {(data) => (
          <>
            {!data.items.length && <Empty>{qt('emptyStatements')}</Empty>}
            <div className="grid gap-3 md:grid-cols-2">
              {data.items.map((row) => (
                <article
                  className="space-y-3 rounded-lg border p-4"
                  key={row.id}
                >
                  <h3 className="font-semibold">{row.personName}</h3>
                  <p>
                    {row.startOn} – {row.endOn} ·{' '}
                    <Label group="status" value={row.status} />
                  </p>
                  <Id>{row.id}</Id>
                  <p className="text-muted-foreground text-sm">
                    {qt('createdAt')}: {dateTime(row.createdAt)}
                  </p>
                  {row.canOpen ? (
                    <Button variant="outline" onClick={() => onOpen(row.id)}>
                      {qt('openExact')}
                    </Button>
                  ) : (
                    <Notice>{qt('contactHR')}</Notice>
                  )}
                </article>
              ))}
            </div>
            <Pager
              page={page}
              pageSize={20}
              total={data.total}
              onPage={setPage}
            />
          </>
        )}
      </QueryBody>
    </Section>
  );
}
export function StatementDetail({
  ctx,
  id,
  configuration,
  onOpen,
}: {
  ctx: QuantityContext;
  id: string;
  configuration: WorkQuantityConfiguration;
  onOpen: (id: string) => void;
}) {
  const query = useQuantityQuery<WorkQuantityStatement>(ctx, 'statement', {
    id,
  });
  return (
    <QueryBody query={query}>
      {(record) => (
        <StatementCard
          key={record.id + ':' + record.version + ':' + record.sourceCurrent}
          ctx={ctx}
          record={record}
          configuration={configuration}
          onOpen={onOpen}
          onRefresh={() => void query.refetch()}
        />
      )}
    </QueryBody>
  );
}
function StatementCard({
  ctx,
  record,
  configuration,
  onOpen,
  onRefresh,
}: {
  ctx: QuantityContext;
  record: WorkQuantityStatement;
  configuration: WorkQuantityConfiguration;
  onOpen: (id: string) => void;
  onRefresh: () => void;
}) {
  const op = useQuantityWrite();
  const [action, setAction] = useState<'confirm' | 'cancel' | null>(null),
    [reason, setReason] = useState(''),
    [ack, setAck] = useState(false),
    [replacing, setReplacing] = useState(false),
    [error, setError] = useState<Error | null>(null);
  const apply = async () => {
    if (!action || !ack) return;
    setError(null);
    try {
      await op.run(
        action === 'confirm' ? 'statement.confirm' : 'statement.cancel',
        { id: record.id, version: record.version, reason }
      );
      setAction(null);
    } catch (e) {
      setError(e instanceof Error ? e : Error(qt('requestFailed')));
    }
  };
  return (
    <Section title={qt('statementDetail')}>
      <Id>{record.id}</Id>
      <Summary
        rows={[
          [qt('status'), <Label group="status" value={record.status} />],
          [qt('createdBy'), record.createdByName],
          [qt('confirmedBy'), record.confirmedByName ?? '—'],
          [qt('confirmedAt'), dateTime(record.confirmedAt)],
        ]}
      />
      {record.reason && (
        <p className="rounded border p-3 whitespace-pre-wrap">
          {qt('reason')}: {record.reason}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button variant="outline" onClick={onRefresh}>
          {qt('refresh')}
        </Button>
        {record.replacesId && (
          <Button variant="outline" onClick={() => onOpen(record.replacesId!)}>
            {qt('openReplaced')}
          </Button>
        )}
        {record.replacedById && (
          <Button
            variant="outline"
            onClick={() => onOpen(record.replacedById!)}
          >
            {qt('openReplacement')}
          </Button>
        )}
        {configuration.canManage && record.canConfirm && (
          <Button
            disabled={op.busy || op.unresolved}
            onClick={() => {
              setAction('confirm');
              setAck(false);
            }}
          >
            {qt('confirmQuantity')}
          </Button>
        )}
        {configuration.canManage && record.canCancel && (
          <Button
            variant="outline"
            disabled={op.busy || op.unresolved}
            onClick={() => {
              setAction('cancel');
              setAck(false);
            }}
          >
            {qt(record.status === 'draft' ? 'cancelDraft' : 'cancelConfirmed')}
          </Button>
        )}
        {configuration.canManage && record.canReplace && (
          <Button
            variant="outline"
            disabled={op.busy || op.unresolved}
            onClick={() => setReplacing((v) => !v)}
          >
            {qt('replace')}
          </Button>
        )}
      </div>
      {action && (
        <form
          className="space-y-4 rounded-xl border p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void apply();
          }}
        >
          <Notice>
            {qt(
              action === 'confirm'
                ? 'confirmHelp'
                : record.status === 'draft'
                  ? 'cancelDraftHelp'
                  : 'cancelConfirmedHelp'
            )}
          </Notice>
          <Field label={qt('reason')}>
            <Textarea
              required
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <Toggle checked={ack} onChange={setAck} label={qt('acknowledge')} />
          <ErrorNotice error={error} />
          <div className="flex flex-wrap gap-3">
            <Button
              type="submit"
              disabled={!ack || !reason.trim() || op.busy || op.unresolved}
            >
              {qt('confirmAction')}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={op.busy}
              onClick={() => setAction(null)}
            >
              {qt('close')}
            </Button>
          </div>
        </form>
      )}
      <QuantityResult value={record.preview} saved />
      {replacing && record.canReplace && configuration.canManage && (
        <QuantityPreview
          ctx={ctx}
          configuration={configuration}
          replacing={record}
        />
      )}
      <h3 className="text-lg font-semibold">{qt('sourceReferences')}</h3>
      <StatementSources ctx={ctx} id={record.id} />
    </Section>
  );
}
