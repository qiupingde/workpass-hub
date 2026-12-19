import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Camera, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';

import { useSession } from '@/core/auth/client';
import { Link } from '@/core/i18n/navigation';
import { apiGet, apiPost } from '@/lib/api-client';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import { faceServiceSummary } from './face-capture-status';
import { LegacyFaceCompatibilityNotice } from './face-legacy-notice';
import { stamp, t } from './workspace/helpers';

interface Bootstrap {
  companies: { id: string; name: string }[];
  company: { id: string; name: string } | null;
  permissions: string[];
}
interface Profile {
  id: string;
  version: number;
  personId: string;
  fullName: string;
  personnelCode: string;
  status: string;
  reviewImageBase64: string | null;
  reviewReason: string;
  enrolledAt: number;
  enrollmentMethod: string;
  previousMatch: string | null;
}
interface Attempt {
  id: string;
  version: number;
  fullName: string;
  personnelCode: string | null;
  purpose: string;
  outcome: string;
  reviewStatus: string;
  reviewNote: string;
  createdAt: number;
}
interface Clock {
  id: string;
  version: number;
  fullName: string;
  siteId: string;
  startedAt: number;
  endedAt: number | null;
  status: string;
}
interface FaceData {
  capabilities: {
    configured: boolean;
    recognitionReady: boolean;
    livenessAvailable: boolean;
    requireLiveness?: boolean;
    legacyClockInAllowed?: boolean;
  };
  profiles: Profile[];
  clocks: Clock[];
  attempts: Attempt[];
  profilesPage: PageInfo;
  clocksPage: PageInfo;
  attemptsPage: PageInfo;
}
interface PageInfo {
  page: number;
  pageSize: number;
  total: number;
}
type Command = {
  action: string;
  id: string;
  version: number;
  reason?: string;
  decision?: string;
  identityConfirmed?: boolean;
  resolution?: string;
  note?: string;
};

function AdminPager({
  value,
  busy,
  onPage,
}: {
  value?: PageInfo;
  busy: boolean;
  onPage: (page: number) => void;
}) {
  if (!value) return null;
  const pages = Math.max(1, Math.ceil(value.total / value.pageSize));
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="text-muted-foreground">
        {t('face.adminTotal')} {value.total} · {t('face.adminPage')}{' '}
        {value.page} / {pages}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={busy || value.page <= 1}
        onClick={() => onPage(value.page - 1)}
      >
        {t('face.adminPrevious')}
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={busy || value.page >= pages}
        onClick={() => onPage(value.page + 1)}
      >
        {t('face.adminNext')}
      </Button>
    </div>
  );
}

export function ProfileCard({
  row,
  busy,
  submit,
}: {
  row: Profile;
  busy: boolean;
  submit: (body: Command) => void;
}) {
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const review = (decision: string) =>
    submit({
      action: 'review',
      id: row.id,
      version: row.version,
      reason: reason.trim(),
      decision,
      identityConfirmed: confirmed,
    });
  return (
    <article className="bg-card space-y-4 rounded-xl border p-5">
      <div className="flex items-start gap-4">
        {row.reviewImageBase64 ? (
          <img
            className="size-24 rounded-lg border object-cover"
            src={'data:image/jpeg;base64,' + row.reviewImageBase64}
            alt={t('face.reviewImage')}
          />
        ) : (
          <Camera className="text-muted-foreground size-9" />
        )}
        <div>
          <h3 className="font-semibold">{row.fullName}</h3>
          <p className="text-muted-foreground text-sm">
            {row.personnelCode} · {t('face.status.' + row.status)}
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            {stamp(row.enrolledAt)} · {t('face.method.' + row.enrollmentMethod)}
          </p>
        </div>
      </div>
      {row.previousMatch && row.status === 'pending' && (
        <p
          role={row.previousMatch === 'matched' ? undefined : 'alert'}
          className={
            'text-sm ' +
            (row.previousMatch === 'not_matched'
              ? 'text-destructive font-medium'
              : row.previousMatch === 'matched'
                ? 'text-muted-foreground'
                : 'font-medium text-amber-800 dark:text-amber-300')
          }
        >
          {t('face.previousMatch.' + row.previousMatch)}
        </p>
      )}
      {row.reviewReason && <p className="text-sm">{row.reviewReason}</p>}
      {['pending', 'active'].includes(row.status) && (
        <>
          {row.status === 'pending' && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-1"
              />
              {t('face.confirmIdentity')}
            </label>
          )}
          <Input
            aria-label={t('face.reason')}
            placeholder={t('face.reason')}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
          />
          <div className="flex flex-wrap gap-2">
            {row.status === 'pending' ? (
              <>
                <Button
                  disabled={busy || !confirmed || !reason.trim()}
                  onClick={() => review('approve')}
                >
                  {t('face.approve')}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy || !reason.trim()}
                  onClick={() => review('reject')}
                >
                  {t('face.reject')}
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy || !reason.trim()}
                  onClick={() => review('void')}
                >
                  {t('face.void')}
                </Button>
              </>
            ) : (
              <Button
                variant="outline"
                disabled={busy || !reason.trim()}
                onClick={() => review('revoke')}
              >
                {t('face.revoke')}
              </Button>
            )}
          </div>
        </>
      )}
    </article>
  );
}

const RESOLUTIONS = ['genuine_worker', 'technical', 'suspected_fraud'];

function AttemptRow({
  row,
  busy,
  submit,
}: {
  row: Attempt;
  busy: boolean;
  submit: (body: Command) => void;
}) {
  const [resolution, setResolution] = useState(RESOLUTIONS[0]);
  const [note, setNote] = useState('');
  return (
    <article className="bg-card space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>
          {row.fullName}
          {row.personnelCode ? ' · ' + row.personnelCode : ''}
        </strong>
        <span className="text-sm">
          {t('face.attemptStatus.' + row.reviewStatus)}
        </span>
      </div>
      <p className="text-sm">
        {t('face.purpose.' + row.purpose)} · {t('face.outcome.' + row.outcome)}
      </p>
      <p className="text-muted-foreground text-xs">{stamp(row.createdAt)}</p>
      {row.reviewStatus === 'pending' ? (
        <div className="flex flex-wrap gap-2">
          <select
            aria-label={t('face.resolutionLabel')}
            className="bg-card rounded-md border p-2 text-sm"
            value={resolution}
            onChange={(e) => setResolution(e.target.value)}
          >
            {RESOLUTIONS.map((value) => (
              <option key={value} value={value}>
                {t('face.resolution.' + value)}
              </option>
            ))}
          </select>
          <Input
            className="min-w-48 flex-1"
            aria-label={t('face.reason')}
            placeholder={t('face.reason')}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button
            variant="outline"
            disabled={busy || !note.trim()}
            onClick={() =>
              submit({
                action: 'attempt_review',
                id: row.id,
                version: row.version,
                resolution,
                note: note.trim(),
              })
            }
          >
            {t('face.resolve')}
          </Button>
        </div>
      ) : (
        row.reviewNote && (
          <p className="text-muted-foreground text-sm">{row.reviewNote}</p>
        )
      )}
    </article>
  );
}

function ClockRow({
  row,
  busy,
  submit,
}: {
  row: Clock;
  busy: boolean;
  submit: (body: Command) => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <article className="bg-card space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap justify-between gap-2">
        <strong>{row.fullName}</strong>
        <span className="text-sm">{t('face.clock.' + row.status)}</span>
      </div>
      <p className="text-muted-foreground text-sm">
        {stamp(row.startedAt)} →{' '}
        {row.endedAt ? stamp(row.endedAt) : t('face.clock.open')}
      </p>
      {!row.endedAt && (
        <div className="flex flex-wrap gap-2">
          <Input
            className="min-w-48 flex-1"
            placeholder={t('face.cancelReason')}
            aria-label={t('face.cancelReason')}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
          />
          <Button
            variant="outline"
            disabled={busy || !reason.trim()}
            onClick={() =>
              submit({
                action: 'cancel_clock',
                id: row.id,
                version: row.version,
                reason: reason.trim(),
              })
            }
          >
            {t('face.cancelClock')}
          </Button>
        </div>
      )}
    </article>
  );
}

export function FaceWorkspace() {
  const session = useSession();
  const qc = useQueryClient();
  const [companyId, setCompanyId] = useState(() =>
    typeof window === 'undefined'
      ? ''
      : new URLSearchParams(window.location.search).get('companyId') || ''
  );
  const [profileStatus, setProfileStatus] = useState('pending');
  const [clockStatus, setClockStatus] = useState('open');
  const [profilePage, setProfilePage] = useState(1);
  const [clockPage, setClockPage] = useState(1);
  const [attemptStatus, setAttemptStatus] = useState('pending');
  const [attemptPage, setAttemptPage] = useState(1);
  const bootstrap = useQuery({
    queryKey: ['face-companies', session.data?.user.id, companyId],
    queryFn: () =>
      apiGet<Bootstrap>(
        '/api/hr/mobile' +
          (companyId ? '?companyId=' + encodeURIComponent(companyId) : '')
      ),
    enabled: !!session.data?.user,
  });
  const selected = bootstrap.data?.company?.id;
  const allowed = bootstrap.data?.permissions.includes('face.manage');
  const records = useQuery({
    queryKey: [
      'face-admin',
      session.data?.user.id,
      selected,
      profileStatus,
      clockStatus,
      profilePage,
      clockPage,
      attemptStatus,
      attemptPage,
    ],
    queryFn: () =>
      apiGet<FaceData>(
        '/api/hr/face?' +
          new URLSearchParams({
            view: 'admin',
            companyId: selected!,
            profileStatus,
            clockStatus,
            profilePage: String(profilePage),
            clockPage: String(clockPage),
            attemptStatus,
            attemptPage: String(attemptPage),
            pageSize: '20',
          })
      ),
    enabled: !!selected && !!allowed,
  });
  const command = useMutation({
    mutationFn: (body: Command) =>
      apiPost('/api/hr/face', { ...body, companyId: selected }),
    onSuccess: (_data, body) => {
      toast.success(t('face.saved'));
      if (
        body.action === 'review' &&
        profileStatus !== 'all' &&
        records.data?.profiles.length === 1
      )
        setProfilePage((page) => Math.max(1, page - 1));
      if (
        body.action === 'cancel_clock' &&
        clockStatus === 'open' &&
        records.data?.clocks.length === 1
      )
        setClockPage((page) => Math.max(1, page - 1));
      if (
        body.action === 'attempt_review' &&
        attemptStatus === 'pending' &&
        records.data?.attempts.length === 1
      )
        setAttemptPage((page) => Math.max(1, page - 1));
      void qc.invalidateQueries({ queryKey: ['face-admin'] });
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const error = bootstrap.error || records.error;
  const cap = records.data?.capabilities;
  const serviceSummary = faceServiceSummary(cap);
  return (
    <main className="bg-background text-foreground min-h-screen p-5 md:p-9">
      <div className="mx-auto max-w-6xl space-y-7">
        <Link
          href={
            '/hr' +
            (selected || companyId
              ? '?companyId=' + encodeURIComponent(selected || companyId)
              : '')
          }
          className={buttonVariants({ variant: 'ghost' })}
        >
          <ArrowLeft />
          {t('face.back')}
        </Link>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-3 text-3xl font-semibold">
              <ShieldCheck />
              {t('face.title')}
            </h1>
            <p className="text-muted-foreground mt-2 max-w-3xl leading-7">
              {t('face.description')}
            </p>
          </div>
          <Button
            variant="outline"
            onClick={() => {
              void bootstrap.refetch();
              void records.refetch();
            }}
            disabled={!allowed || records.isFetching}
          >
            <RefreshCw />
            {t('face.refresh')}
          </Button>
        </header>
        {session.isPending ? (
          <p>{t('loading')}</p>
        ) : !session.data?.user ? (
          <Link
            href="/sign-in?callbackUrl=%2Fhr-face"
            className={buttonVariants()}
          >
            {t('signIn')}
          </Link>
        ) : (
          <>
            <label className="flex max-w-lg flex-col gap-2 text-sm">
              {t('face.company')}
              <select
                className="bg-card rounded-md border p-3"
                value={selected || ''}
                disabled={command.isPending || bootstrap.isFetching}
                onChange={(e) => {
                  setCompanyId(e.target.value);
                  const url = new URL(window.location.href);
                  url.searchParams.set('companyId', e.target.value);
                  window.history.replaceState(window.history.state, '', url);
                  setProfilePage(1);
                  setClockPage(1);
                }}
              >
                {bootstrap.data?.companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            {error && (
              <div
                role="alert"
                className="text-destructive rounded-lg border p-4"
              >
                {error.message}
              </div>
            )}
            {bootstrap.isPending || (allowed && records.isPending) ? (
              <p>{t('loading')}</p>
            ) : !allowed ? (
              <p>{t('face.noAccess')}</p>
            ) : (
              <>
                <section className="bg-muted/40 space-y-2 rounded-xl border p-5">
                  <h2 className="font-semibold">
                    {t('face.service')}:{' '}
                    {serviceSummary.ready
                      ? t('face.ready')
                      : t('face.unavailable')}
                  </h2>
                  {serviceSummary.detail && (
                    <p className="text-sm">
                      {t('face.' + serviceSummary.detail)}
                    </p>
                  )}
                  <p className="text-muted-foreground text-sm leading-6">
                    {t('face.limitations')}
                  </p>
                  {cap && (
                    <LegacyFaceCompatibilityNotice
                      allowed={cap.legacyClockInAllowed}
                    />
                  )}
                </section>
                <section className="space-y-4">
                  <h2 className="text-xl font-semibold">
                    {t('face.adminProfilesTitle')}
                  </h2>
                  <p className="text-muted-foreground text-sm">
                    {t('face.reviewHelp')}
                  </p>
                  <label className="flex max-w-sm flex-col gap-2 text-sm">
                    {t('face.adminProfileFilter')}
                    <select
                      className="bg-card rounded-md border p-3"
                      value={profileStatus}
                      disabled={command.isPending}
                      onChange={(e) => {
                        setProfileStatus(e.target.value);
                        setProfilePage(1);
                      }}
                    >
                      {[
                        'pending',
                        'active',
                        'rejected',
                        'revoked',
                        'void',
                        'withdrawn',
                        'superseded',
                        'all',
                      ].map((value) => (
                        <option key={value} value={value}>
                          {value === 'all'
                            ? t('face.adminAll')
                            : t('face.status.' + value)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <AdminPager
                    value={records.data?.profilesPage}
                    busy={records.isFetching || command.isPending}
                    onPage={setProfilePage}
                  />
                  {records.data?.profiles.length ? (
                    <div className="grid gap-4 md:grid-cols-2">
                      {records.data.profiles.map((row) => (
                        <ProfileCard
                          key={row.id + ':' + row.version}
                          row={row}
                          busy={command.isPending}
                          submit={(body) => command.mutate(body)}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="rounded-xl border border-dashed p-8 text-center">
                      {t('face.adminEmptyMatches')}
                    </p>
                  )}
                </section>
                <section className="space-y-4">
                  <h2 className="text-xl font-semibold">
                    {t('face.attemptsTitle')}
                  </h2>
                  <p className="text-muted-foreground text-sm leading-6">
                    {t('face.attemptsHelp')}
                  </p>
                  <label className="flex max-w-sm flex-col gap-2 text-sm">
                    {t('face.attemptFilter')}
                    <select
                      className="bg-card rounded-md border p-3"
                      value={attemptStatus}
                      disabled={command.isPending}
                      onChange={(e) => {
                        setAttemptStatus(e.target.value);
                        setAttemptPage(1);
                      }}
                    >
                      {['pending', 'resolved', 'all'].map((value) => (
                        <option key={value} value={value}>
                          {value === 'all'
                            ? t('face.adminAll')
                            : t('face.attemptStatus.' + value)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <AdminPager
                    value={records.data?.attemptsPage}
                    busy={records.isFetching || command.isPending}
                    onPage={setAttemptPage}
                  />
                  {records.data?.attempts.length ? (
                    <div className="grid gap-3 md:grid-cols-2">
                      {records.data.attempts.map((row) => (
                        <AttemptRow
                          key={row.id + ':' + row.version}
                          row={row}
                          busy={command.isPending}
                          submit={(body) => command.mutate(body)}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-muted-foreground">
                      {t('face.adminEmptyMatches')}
                    </p>
                  )}
                </section>
                <section className="space-y-4">
                  <h2 className="text-xl font-semibold">
                    {t('face.adminClocksTitle')}
                  </h2>
                  <p className="text-muted-foreground text-sm leading-6">
                    {t('face.clockHelp')}
                  </p>
                  <label className="flex max-w-sm flex-col gap-2 text-sm">
                    {t('face.adminClockFilter')}
                    <select
                      className="bg-card rounded-md border p-3"
                      value={clockStatus}
                      disabled={command.isPending}
                      onChange={(e) => {
                        setClockStatus(e.target.value);
                        setClockPage(1);
                      }}
                    >
                      {['open', 'closed', 'cancelled', 'all'].map((value) => (
                        <option key={value} value={value}>
                          {value === 'all'
                            ? t('face.adminAll')
                            : t('face.clock.' + value)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <AdminPager
                    value={records.data?.clocksPage}
                    busy={records.isFetching || command.isPending}
                    onPage={setClockPage}
                  />
                  {records.data?.clocks.length ? (
                    <div className="grid gap-3 md:grid-cols-2">
                      {records.data.clocks.map((row) => (
                        <ClockRow
                          key={row.id + ':' + row.version}
                          row={row}
                          busy={command.isPending}
                          submit={(body) => command.mutate(body)}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-muted-foreground">
                      {t('face.adminEmptyMatches')}
                    </p>
                  )}
                </section>
              </>
            )}
          </>
        )}
      </div>
    </main>
  );
}
