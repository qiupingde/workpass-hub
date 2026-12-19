import { useState } from 'react';
import { ArrowLeft, Building2, RefreshCw, ShieldCheck } from 'lucide-react';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { BANK_EXPORT_BANKS } from '@/config/hr/bank-export';
import { m } from '@/paraglide/messages.js';
import { Button, buttonVariants } from '@/components/ui/button';

import { BatchCreator } from './bank-export-workspace/batch-creator';
import { BatchHistory } from './bank-export-workspace/batches';
import { BankConfiguration } from './bank-export-workspace/configuration';
import { InternalReview } from './bank-export-workspace/internal-review';
import { OpenSplitPlans } from './bank-export-workspace/open-split-plans';
import { PartialBatchCreator } from './bank-export-workspace/partial-batch-creator';
import { SavedSplitPreview } from './bank-export-workspace/saved-split-preview';
import { SplitPreview } from './bank-export-workspace/split-preview';
import { SplitRuleEditor } from './bank-export-workspace/split-rule-editor';
import {
  profileReady,
  type BankExportView,
} from './bank-export-workspace/types';
import { useBankExports } from './bank-export-workspace/use-bank-exports';

function specificationHelp(bankId: string) {
  const descriptions: Record<string, string> = {
    DBS: m['hr.bankExport.missing.DBS'](),
    OCBC: m['hr.bankExport.missing.OCBC'](),
    UOB: m['hr.bankExport.missing.UOB'](),
    SCB: m['hr.bankExport.missing.SCB'](),
    HSBC: m['hr.bankExport.missing.HSBC'](),
    MAYBANK: m['hr.bankExport.missing.MAYBANK'](),
    CIMB: m['hr.bankExport.missing.CIMB'](),
  };
  return descriptions[bankId];
}

function BankCapabilityCards({ data }: { data: BankExportView }) {
  return (
    <details className="bg-card rounded-xl border p-5">
      <summary className="cursor-pointer text-sm font-medium">
        {m['hr.bankExport.bankReadiness']()}
      </summary>
      <p className="text-muted-foreground mt-3 text-sm leading-6">
        {m['hr.bankExport.readinessHelp']()}
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {BANK_EXPORT_BANKS.map((bank) => {
          const configured = data.profiles.some(
            (profile) => profile.bankId === bank.id && profileReady(profile)
          );
          return (
            <article key={bank.id} className="space-y-3 rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-sm">{bank.name}</strong>
                <span className="bg-muted rounded-full px-2 py-1 text-xs">
                  {configured
                    ? m['hr.bankExport.configured']()
                    : m['hr.bankExport.requiresConfiguration']()}
                </span>
              </div>
              <p className="text-muted-foreground text-xs leading-6">
                {specificationHelp(bank.id)}
              </p>
              <a
                href={bank.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="text-primary text-xs underline underline-offset-4"
              >
                {m['hr.bankExport.officialSource']()}
              </a>
            </article>
          );
        })}
      </div>
    </details>
  );
}

function BankWorkspaceContent({
  model,
}: {
  model: ReturnType<typeof useBankExports>;
}) {
  const data = model.query.data!;
  const [tab, setTab] = useState<
    'create' | 'history' | 'configuration' | 'review'
  >(data.profiles.some(profileReady) ? 'create' : 'configuration');
  const [activeBatch, setActiveBatch] = useState('');
  return (
    <>
      <div className="bg-card grid gap-3 rounded-xl border p-4 text-sm sm:grid-cols-4">
        <p>
          <strong className="block">
            {m['hr.bankExport.stage.approved']()}
          </strong>
          <span className="text-muted-foreground mt-1 block">
            {m['hr.bankExport.stage.approvedHelp']()}
          </span>
        </p>
        <p>
          <strong className="block">
            {m['hr.bankExport.stage.exported']()}
          </strong>
          <span className="text-muted-foreground mt-1 block">
            {m['hr.bankExport.stage.exportedHelp']()}
          </span>
        </p>
        <p>
          <strong className="block">
            {m['hr.bankExport.stage.submitted']()}
          </strong>
          <span className="text-muted-foreground mt-1 block">
            {m['hr.bankExport.stage.submittedHelp']()}
          </span>
        </p>
        <p>
          <strong className="block">{m['hr.bankExport.stage.paid']()}</strong>
          <span className="text-muted-foreground mt-1 block">
            {m['hr.bankExport.stage.paidHelp']()}
          </span>
        </p>
      </div>
      <BankCapabilityCards data={data} />
      <div
        className="flex flex-wrap gap-2"
        role="tablist"
        aria-label={m['hr.bankExport.title']()}
      >
        {(
          [
            { id: 'create', label: m['hr.bankExport.createBatch']() },
            { id: 'review', label: m['hr.bankExport.internalReview']() },
            { id: 'history', label: m['hr.bankExport.history']() },
            { id: 'configuration', label: m['hr.bankExport.configuration']() },
          ] as const
        ).map((item) => (
          <Button
            key={item.id}
            role="tab"
            aria-selected={tab === item.id}
            aria-controls={'bank-panel-' + item.id}
            id={'bank-tab-' + item.id}
            variant={tab === item.id ? 'default' : 'outline'}
            onClick={() => setTab(item.id)}
            disabled={model.busy}
          >
            {item.label}
          </Button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={'bank-panel-' + tab}
        aria-labelledby={'bank-tab-' + tab}
      >
        {tab === 'review' && (
          <InternalReview
            data={data}
            companyName={model.boot.data?.company?.name || ''}
            companyId={model.companyId!}
            fetchedAt={model.query.dataUpdatedAt}
            busy={model.busy || model.query.isFetching}
          />
        )}
        {tab === 'configuration' && (
          <>
            <BankConfiguration
              data={data}
              busy={model.busy || model.query.isFetching}
              can={model.can}
              submit={model.write.mutateAsync}
            />
            <SplitRuleEditor
              key={model.companyId}
              companyId={model.companyId!}
              identityScope={model.identityScope}
              data={data}
              busy={model.busy || model.query.isFetching}
              canConfigure={
                model.can('beneficiary.write') &&
                data.permissions.includes('finance.read')
              }
              submit={model.write.mutateAsync}
            />
          </>
        )}
        {tab === 'create' && (
          <>
            <OpenSplitPlans
              key={model.companyId}
              companyId={model.companyId!}
              identityScope={model.identityScope}
              canCreate={
                model.can('create') && data.permissions.includes('finance.read')
              }
              busy={model.busy || model.query.isFetching}
              submit={model.write.mutateAsync}
            />
            <SavedSplitPreview
              key={model.companyId}
              companyId={model.companyId!}
              identityScope={model.identityScope}
              data={data}
              canCreate={
                model.can('create') && data.permissions.includes('finance.read')
              }
              busy={model.busy || model.query.isFetching}
              submit={model.write.mutateAsync}
            />
            <SplitPreview
              key={model.companyId}
              companyId={model.companyId!}
              data={data}
              canCreate={
                !model.query.isFetching &&
                model.can('create') &&
                data.permissions.includes('finance.read')
              }
            />
            <PartialBatchCreator
              key={model.companyId}
              data={data}
              busy={model.busy || model.query.isFetching}
              canCreate={model.can('create')}
              submit={model.write.mutateAsync}
              onCreated={(id) => {
                setActiveBatch(id);
                setTab('history');
              }}
            />
            <BatchCreator
              data={data}
              busy={model.busy || model.query.isFetching}
              canCreate={model.can('create')}
              submit={model.write.mutateAsync}
              onCreated={(id) => {
                setActiveBatch(id);
                setTab('history');
              }}
            />
          </>
        )}
        {tab === 'history' && (
          <BatchHistory
            companyId={model.companyId!}
            data={data}
            activeId={activeBatch}
            onSelect={setActiveBatch}
            busy={model.busy}
            can={model.can}
            submit={model.write.mutateAsync}
            download={model.download.mutateAsync}
          />
        )}
      </div>
    </>
  );
}

export function BankExportWorkspace() {
  return <BankExportIdentityBoundary session={useSession()} />;
}

export function BankExportIdentityBoundary({
  session,
}: {
  session: ReturnType<typeof useSession>;
}) {
  const userId =
    !session.isPending && !session.error ? session.data?.user.id : undefined;
  const sessionId = userId ? session.data?.session.id : undefined;
  return (
    <BankExportForIdentity
      key={JSON.stringify([userId ?? '', sessionId ?? '', session.isPending])}
      session={session}
    />
  );
}

function BankExportForIdentity({
  session,
}: {
  session: ReturnType<typeof useSession>;
}) {
  const model = useBankExports(session);
  const error = model.boot.error || model.query.error;
  return (
    <main className="bg-background text-foreground min-h-screen p-4 md:p-9">
      <div className="mx-auto max-w-7xl space-y-6">
        <Link href="/hr" className={buttonVariants({ variant: 'ghost' })}>
          <ArrowLeft />
          {m['hr.bankExport.back']()}
        </Link>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-3 text-2xl font-semibold tracking-tight md:text-3xl">
              <Building2 className="shrink-0" />
              {m['hr.bankExport.title']()}
            </h1>
            <p className="text-muted-foreground mt-2 max-w-3xl text-sm leading-7">
              {m['hr.bankExport.description']()}
            </p>
          </div>
          <Button
            variant="outline"
            disabled={model.query.isFetching || model.busy || !model.companyId}
            onClick={() => void model.query.refetch()}
          >
            <RefreshCw
              className={model.query.isFetching ? 'animate-spin' : ''}
            />
            {m['hr.bankExport.refresh']()}
          </Button>
        </header>
        <div className="bg-muted/40 flex items-start gap-3 rounded-xl border p-4 text-sm leading-6">
          <ShieldCheck className="mt-1 size-5 shrink-0" />
          <p>{m['hr.bankExport.paymentBoundary']()}</p>
        </div>
        {model.session.isPending ? (
          <p role="status">{m['hr.bankExport.loading']()}</p>
        ) : !model.identityScope ? (
          <Link
            href="/sign-in?callbackUrl=%2Fhr%2Fbank-exports"
            className={buttonVariants()}
          >
            {m['hr.bankExport.signIn']()}
          </Link>
        ) : (
          <>
            <label className="flex max-w-lg flex-col gap-2 text-sm">
              <span>{m['hr.bankExport.company']()}</span>
              <select
                className="bg-card min-w-0 rounded-md border p-3"
                value={model.companyId || ''}
                disabled={model.busy || model.boot.isFetching}
                onChange={(event) => model.changeCompany(event.target.value)}
              >
                {!model.boot.data?.companies.length && (
                  <option value="">{m['hr.bankExport.noCompany']()}</option>
                )}
                {model.boot.data?.companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.name}
                  </option>
                ))}
              </select>
            </label>
            {error && (
              <div
                role="alert"
                className="text-destructive space-y-3 rounded-lg border p-4"
              >
                <p>{error.message}</p>
                <Button
                  variant="outline"
                  disabled={model.boot.isFetching || model.query.isFetching}
                  onClick={() => {
                    void model.boot.refetch();
                    if (model.companyId) void model.query.refetch();
                  }}
                >
                  {m['hr.bankExport.retry']()}
                </Button>
              </div>
            )}
            {model.boot.isPending ||
            model.boot.isFetching ||
            (model.companyId &&
              (model.query.isPending || model.query.isFetching)) ? (
              <p role="status">{m['hr.bankExport.loading']()}</p>
            ) : !model.companyId ? (
              <p className="text-muted-foreground rounded-lg border border-dashed p-8 text-center">
                {m['hr.bankExport.noCompany']()}
              </p>
            ) : model.query.data && !error ? (
              <BankWorkspaceContent key={model.companyId} model={model} />
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
