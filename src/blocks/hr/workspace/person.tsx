import { ArrowLeft, Check, FileText, Settings2, Upload } from 'lucide-react';

import { Button } from '@/components/ui/button';

import { FaceEnrollmentPanel } from '../face-enrollment';
import type { ApplicationsModel } from './applications';
import { AuditLog } from './audit-log';
import type { DocumentsModel } from './documents';
import { FamilyPanel } from './family-panel';
import type { FinanceModel } from './finance';
import type { FormsModel } from './forms';
import { t } from './helpers';
import { Badge, Panel } from './primitives';
import { snapshotValue } from './record-detail';
import type { RecordsModel } from './records';
import type { WorkspaceState } from './state';
import type { TimeModel } from './time';
import { Timeline } from './timeline';
import { PersonTab } from './types';

type Context = Pick<
  WorkspaceState,
  | 'activePerson'
  | 'applications'
  | 'can'
  | 'setPersonId'
  | 'setPassportImport'
  | 'setUpload'
  | 'w'
  | 'personTags'
  | 'setTagEdit'
  | 'setPersonTab'
  | 'personTab'
  | 'memberName'
  | 'setSource'
  | 'personName'
> &
  Pick<FormsModel, 'personForm'> &
  Pick<ApplicationsModel, 'renderApplications'> &
  Pick<RecordsModel, 'renderRecords'> &
  Pick<DocumentsModel, 'renderDocuments'> &
  Pick<FinanceModel, 'renderFinance'> &
  Pick<TimeModel, 'renderTime'>;
export function createPerson(ctx: Context) {
  const {
    activePerson,
    applications,
    can,
    setPersonId,
    setPassportImport,
    setUpload,
    personForm,
    w,
    personTags,
    setTagEdit,
    setPersonTab,
    personTab,
    memberName,
    setSource,
    personName,
    renderApplications,
    renderRecords,
    renderDocuments,
    renderFinance,
    renderTime,
  } = ctx;
  const renderPerson = () => {
    if (!activePerson) return null;
    const p = activePerson;
    const cases = applications.filter((a) => a.personId === p.id);
    const latest = cases[0];
    const reached = latest
      ? [
          'draft',
          'submitted',
          'ipa_approved',
          'preparing',
          'issued',
          'card_received',
          'closed',
        ].indexOf(latest.status)
      : 0;
    const tabs: PersonTab[] = [
      ...(can('timeline.read') ? ['timeline' as const] : []),
      'profile',
      ...(can('audit.read') ? ['audit' as const] : []),
      ...(can('application.read') ? ['applications' as const] : []),
      ...(can('record.read') || can('employment.read')
        ? ['records' as const]
        : []),
      ...(can('documents.read') ? ['documents' as const] : []),
      ...(can('finance.read') ? ['finance' as const] : []),
      ...(can('time.read') ? ['time' as const] : []),
    ];
    return (
      <div className="space-y-5">
        <button
          className="text-muted-foreground hover:text-primary inline-flex items-center gap-2 text-xs"
          onClick={() => setPersonId('')}
        >
          <ArrowLeft className="size-3.5" />
          {t('backToPeople')}
        </button>
        <Panel>
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div className="flex max-w-full min-w-0 gap-4">
              <div className="border-primary/15 bg-accent text-primary flex size-16 shrink-0 items-center justify-center rounded-xl border text-xl font-medium">
                {p.fullName.slice(0, 2).toUpperCase()}
              </div>
              <div>
                <div className="mb-2 flex flex-wrap items-center gap-3">
                  <h1 className="text-2xl font-semibold">{p.fullName}</h1>
                  <Badge value={p.status} />
                </div>
                <p className="text-muted-foreground text-sm">
                  {[p.nationality, p.occupation, p.fin]
                    .filter(Boolean)
                    .join(' · ') || t('personHelp')}
                </p>
                <p className="text-muted-foreground mt-2 text-xs">
                  {t('dossier')} · {t('status.' + p.origin)}
                </p>
              </div>
            </div>
            {can('person.write') && can('record.write') && (
              <Button variant="outline" onClick={() => setPassportImport(true)}>
                <FileText />
                {t('passport.import')}
              </Button>
            )}
            {can('documents.write') && can('application.write') && (
              <Button variant="outline" onClick={() => setUpload('ipa')}>
                <Upload />
                {t('linkIpa')}
              </Button>
            )}
            {can('person.write') && (
              <Button variant="outline" onClick={() => personForm(p)}>
                <Settings2 />
                {t('editPerson')}
              </Button>
            )}
          </div>
          <div className="mt-7 grid grid-cols-3 gap-3 border-t pt-5 md:grid-cols-5">
            {['dossier', 'application', 'ipa', 'permit', 'employment'].map(
              (step, i) => (
                <div key={step} className="flex items-center gap-2 text-xs">
                  <span
                    className={
                      'flex size-5 items-center justify-center rounded-full text-[10px] ' +
                      (i === 0 ||
                      (i === 1 && cases.length > 0) ||
                      (i === 2 && reached >= 2) ||
                      (i === 3 && reached >= 4) ||
                      (i === 4 &&
                        (w?.employments ?? []).some((e) => e.personId === p.id))
                        ? 'bg-primary text-primary-foreground'
                        : 'border-border text-muted-foreground border')
                    }
                  >
                    {i === 0 ? <Check className="size-3" /> : i + 1}
                  </span>
                  <span>{t('journey.' + step)}</span>
                </div>
              )
            )}
          </div>
          {can('tag.read') && (
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {personTags(p.id).map((tag) => (
                <span
                  key={tag.id}
                  className="rounded-full border px-3 py-1 text-xs"
                  style={{ borderColor: tag.color + '55', color: tag.color }}
                >
                  {tag.name}
                  {tag.archived ? ' · ' + t('tagArchived') : ''}
                </span>
              ))}
              {can('tag.write') && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setTagEdit(true)}
                >
                  {t('editPersonTags')}
                </Button>
              )}
            </div>
          )}
        </Panel>
        <div className="flex gap-1 overflow-x-auto border-b">
          {tabs.map((item) => (
            <button
              key={item}
              onClick={() => setPersonTab(item)}
              className={
                'shrink-0 border-b-2 px-4 py-3 text-sm ' +
                (personTab === item
                  ? 'border-primary text-primary font-semibold'
                  : 'text-muted-foreground hover:text-foreground border-transparent')
              }
            >
              {t(item)}
            </button>
          ))}
        </div>
        {personTab === 'timeline' && (
          <Timeline
            events={(w?.timeline ?? []).filter((e) => e.personId === p.id)}
            actorName={memberName}
            onSource={setSource}
            faceManage={can('face.manage')}
          />
        )}
        {personTab === 'audit' && (
          <AuditLog
            entries={(w?.auditLogs ?? []).filter((e) => e.personId === p.id)}
            personName={personName}
            actorName={memberName}
          />
        )}
        {personTab === 'profile' && (
          <Panel title={t('profile')} description={t('profileHelp')}>
            <dl className="grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
              {[
                'personnelCode',
                'fullName',
                'nationality',
                ...(w?.capabilities?.homeRegion ? ['homeRegion'] : []),
                'gender',
                'dob',
                'passportNumber',
                'passportExpiry',
                'fin',
                'wpNumber',
                'phone',
                'occupation',
                'chineseName',
                'profileEmail',
                'homeCountryAddress',
                'singaporeAddress',
                'emergencyContactName',
                'emergencyContactRelationship',
                'emergencyContactPhone',
                'fatherName',
                'motherName',
                'previousEmployer',
                'shoeSize',
              ].map((k) => (
                <div key={k}>
                  <dt className="text-muted-foreground mb-1.5 text-xs">
                    {t('field.' + k)}
                  </dt>
                  <dd className="text-sm font-medium">
                    {snapshotValue(
                      k,
                      (p as unknown as Record<string, unknown>)[k]
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </Panel>
        )}
        {personTab === 'profile' &&
          can('family.read') &&
          w?.company?.id &&
          w.membership?.userId && (
            <FamilyPanel
              key={`${w.membership.userId}:${w.company.id}:${p.id}:${w.membership.version}`}
              companyId={w.company.id}
              userId={w.membership.userId}
              personId={p.id}
              canWrite={can('family.write')}
            />
          )}
        {personTab === 'profile' && can('face.manage') && w?.company?.id && (
          <FaceEnrollmentPanel
            key={p.id}
            companyId={w.company.id}
            personId={p.id}
          />
        )}
        {personTab === 'applications' && renderApplications(p.id)}
        {personTab === 'records' && renderRecords()}
        {personTab === 'documents' && renderDocuments(p.id)}
        {personTab === 'finance' && renderFinance(p.id)}
        {personTab === 'time' && renderTime(p.id)}
      </div>
    );
  };
  return { renderPerson };
}
export type PersonModel = ReturnType<typeof createPerson>;
