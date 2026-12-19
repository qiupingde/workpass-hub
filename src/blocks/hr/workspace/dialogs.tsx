import { Loader2 } from 'lucide-react';

import { apiPost } from '@/lib/api-client';
import { RecordForm } from '@/components/hr/record-form';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { ConflictButton } from '../conflict-viewer';
import { NotificationCenter } from '../notification-center';
import { OnboardingWizard } from '../onboarding-wizard';
import { PassportImport } from '../passport-import';
import { useWorkLimitExecuted } from '../work-limits/use-work-limits';
import { choiceLabels, key, t } from './helpers';
import type { WorkspaceModel } from './model';
import { PayrollEditor } from './payroll-editor';
import { PersonTagEditor } from './person-tag-editor';
import { LinkedRecords, SourceDetail } from './record-detail';
import { createSourceActions } from './source-actions';
import { UploadDialog } from './upload-dialog';

export function WorkspaceDialogs(
  ctx: Pick<
    WorkspaceModel & ReturnType<typeof createSourceActions>,
    | 'form'
    | 'setForm'
    | 'w'
    | 'session'
    | 'notificationOpen'
    | 'setNotificationOpen'
    | 'notificationTab'
    | 'notificationInitialChannel'
    | 'notificationVerification'
    | 'setNotificationVerification'
    | 'setSource'
    | 'goto'
    | 'setProfileNoticeId'
    | 'onboarding'
    | 'setOnboarding'
    | 'showPerson'
    | 'workspace'
    | 'passportImport'
    | 'people'
    | 'personId'
    | 'personOptions'
    | 'setPassportImport'
    | 'personForm'
    | 'qc'
    | 'run'
    | 'tagEdit'
    | 'activePerson'
    | 'setTagEdit'
    | 'upload'
    | 'applications'
    | 'voucher'
    | 'documentVersion'
    | 'setUpload'
    | 'setVoucher'
    | 'setDocumentVersion'
    | 'payrollEdit'
    | 'setPayrollEdit'
    | 'source'
    | 'sourceRow'
    | 'personName'
    | 'memberName'
    | 'siteName'
    | 'sourceActions'
  >
) {
  const {
    form,
    setForm,
    w,
    session,
    notificationOpen,
    setNotificationOpen,
    notificationTab,
    notificationInitialChannel,
    notificationVerification,
    setNotificationVerification,
    setSource,
    goto,
    setProfileNoticeId,
    onboarding,
    setOnboarding,
    showPerson,
    workspace,
    passportImport,
    people,
    personId,
    personOptions,
    setPassportImport,
    personForm,
    qc,
    run,
    tagEdit,
    activePerson,
    setTagEdit,
    upload,
    applications,
    voucher,
    documentVersion,
    setUpload,
    setVoucher,
    setDocumentVersion,
    payrollEdit,
    setPayrollEdit,
    source,
    sourceRow,
    personName,
    memberName,
    siteName,
    sourceActions,
  } = ctx;
  useWorkLimitExecuted(w?.company?.id || '', ({ operation }) => {
    if (operation.action === 'time.save' && form?.onInspect) setForm(null);
  });
  return (
    <>
      {form && (
        <RecordForm
          key={form.title}
          spec={form}
          onClose={() => setForm(null)}
          saveLabel={t('save')}
          cancelLabel={t('cancel')}
          requiredLabel={t('required')}
          choiceLabels={choiceLabels()}
        />
      )}

      {w?.company && session.data?.user && (
        <Dialog open={notificationOpen} onOpenChange={setNotificationOpen}>
          <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>{t('notifications.title')}</DialogTitle>
              <DialogDescription>
                {t('notifications.subtitle')}
              </DialogDescription>
            </DialogHeader>
            <NotificationCenter
              key={
                w.company.id +
                notificationTab +
                (notificationInitialChannel || '')
              }
              initialTab={notificationTab}
              initialChannel={notificationInitialChannel}
              companyId={w.company.id}
              companyName={w.company.name}
              userId={session.data.user.id}
              sessionId={session.data.session.id}
              members={w.members || []}
              verification={
                notificationVerification &&
                notificationVerification.companyId === w.company.id
                  ? notificationVerification
                  : undefined
              }
              onVerified={() => setNotificationVerification(undefined)}
              onSource={(target) => {
                setNotificationOpen(false);
                if (target.type === 'profile_review') {
                  goto('people');
                  setProfileNoticeId(target.id);
                } else setSource(target);
              }}
            />
          </DialogContent>
        </Dialog>
      )}

      {onboarding && w?.company && (
        <OnboardingWizard
          companyId={w.company.id}
          companyName={w.company.name}
          companyUen={w.company.uen}
          existingPeople={w.people}
          key={onboarding.draftId || 'new'}
          initialDraftId={onboarding.draftId}
          initialOrigin={onboarding.origin}
          initialPerson={onboarding.passport?.person}
          initialFile={onboarding.passport?.file}
          initialPassportReview={onboarding.passport?.review}
          onClose={() => setOnboarding(null)}
          onCommitted={({ personId }) => {
            setOnboarding(null);
            showPerson(personId);
          }}
          onRefresh={() => workspace.refetch()}
          run={(action, data) =>
            apiPost<Record<string, unknown>>('/api/hr/command', {
              companyId: w.company!.id,
              action,
              data,
            })
          }
        />
      )}

      {passportImport && w?.company && (
        <PassportImport
          companyId={w.company.id}
          people={people}
          initialPersonId={personId}
          personOptions={personOptions}
          onClose={() => setPassportImport(false)}
          onManual={(targetId) => {
            setPassportImport(false);
            const target = people.find((p) => p.id === targetId);
            if (target) personForm(target);
            else setOnboarding({ origin: 'passport' });
          }}
          onNewPersonReviewed={(passport) => {
            setPassportImport(false);
            setOnboarding({ origin: 'passport', passport });
          }}
          onPerson={showPerson}
          onRefresh={() => qc.invalidateQueries({ queryKey: ['hr-workspace'] })}
          run={run}
        />
      )}

      {tagEdit && activePerson && (
        <PersonTagEditor
          person={activePerson}
          tags={w?.tags ?? []}
          selectedIds={(w?.personTags ?? [])
            .filter((l) => l.personId === activePerson.id)
            .map((l) => l.tagId)}
          onClose={() => setTagEdit(false)}
          onSave={async (tagIds) => {
            await run('person.tags.save', {
              personId: activePerson.id,
              version: activePerson.version,
              tagIds,
            });
            setTagEdit(false);
          }}
        />
      )}

      {upload && w?.company && (
        <UploadDialog
          mode={upload}
          companyId={w.company.id}
          initialPersonId={personId}
          personOptions={personOptions}
          people={people}
          applications={applications}
          records={w.records ?? []}
          companyName={w.company.name}
          sourceContext={voucher}
          previousDocument={documentVersion}
          onClose={() => {
            setUpload(null);
            setVoucher(null);
            setDocumentVersion(null);
          }}
          onRefresh={() => qc.invalidateQueries({ queryKey: ['hr-workspace'] })}
          run={run}
          onPerson={showPerson}
        />
      )}

      {payrollEdit && (
        <PayrollEditor
          payroll={payrollEdit === 'new' ? null : payrollEdit}
          personId={personId}
          people={people}
          personOptions={personOptions}
          onClose={() => setPayrollEdit(null)}
          onSave={async (values) => {
            await run(
              payrollEdit === 'new' ? 'payroll.create' : 'payroll.save',
              {
                ...(payrollEdit === 'new'
                  ? { idempotencyKey: key() }
                  : { id: payrollEdit.id, version: payrollEdit.version }),
                ...values,
              }
            );
            setPayrollEdit(null);
          }}
        />
      )}

      {source && (
        <Dialog
          open
          onOpenChange={(o) => {
            if (!o) setSource(null);
          }}
        >
          <DialogContent className="hr-dialog max-h-[85dvh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>{t('source.' + source.type)}</DialogTitle>
              <DialogDescription>{t('sourceHelp')}</DialogDescription>
            </DialogHeader>
            {sourceRow ? (
              <>
                <SourceDetail
                  row={sourceRow}
                  type={source.type}
                  personName={personName}
                  memberName={memberName}
                  siteName={siteName}
                  application={
                    source.type === 'record'
                      ? (applications.find(
                          (item) => item.id === sourceRow.applicationId
                        ) ?? null)
                      : null
                  }
                  companyId={w?.company?.id}
                  canViewAdvanceApproval={
                    !!w?.permissions.includes('finance.read')
                  }
                  identityKey={
                    session.data?.user?.id && session.data?.session?.id
                      ? `${session.data.user.id}:${session.data.session.id}`
                      : undefined
                  }
                />
                {sourceActions()}
                {['timesheet', 'time'].includes(source.type) && w?.company && (
                  <ConflictButton
                    companyId={w.company.id}
                    source={{ recordType: 'timesheet', id: source.id }}
                  />
                )}
                <LinkedRecords source={source} w={w!} onSource={setSource} />
              </>
            ) : workspace.isFetching ? (
              <p
                className="text-muted-foreground flex items-center gap-2 py-5"
                role="status"
              >
                <Loader2 className="size-4 animate-spin" />
                {t('loading')}
              </p>
            ) : workspace.isError ? (
              <div role="alert" className="space-y-3 py-5">
                <p className="text-destructive">{workspace.error.message}</p>
                <Button
                  variant="outline"
                  onClick={() => void workspace.refetch()}
                >
                  {t('retry')}
                </Button>
              </div>
            ) : (
              <p className="text-muted-foreground py-5">
                {t('sourceUnavailable')}
              </p>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
