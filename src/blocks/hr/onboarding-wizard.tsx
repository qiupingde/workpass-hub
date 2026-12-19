import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, FileScan, FolderOpen, Plus } from 'lucide-react';
import { toast } from 'sonner';

import { intlLocale } from '@/config/locale';
import { displayDateTime } from '@/lib/display-intl';
import { getLocale } from '@/paraglide/runtime.js';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { DraftEditor } from './onboarding/editor';
import { Draft, DraftSummary, Origin, Props, t } from './onboarding/shared';

export function OnboardingWizard(props: Props) {
  const [selected, setSelected] = useState<Draft | 'new' | null>(
    props.initialPerson || props.initialOrigin ? 'new' : null
  );
  const [origin, setOrigin] = useState<Origin>(
    props.initialOrigin ?? (props.initialPerson ? 'passport' : 'ipa')
  );
  const [prefillActive, setPrefillActive] = useState(
    Boolean(props.initialPerson || props.initialFile)
  );
  const [loading, setLoading] = useState(false);
  const closeEditor = useRef<(() => Promise<boolean>) | null>(null);
  const query = useQuery({
    queryKey: ['hr-onboarding', props.companyId],
    queryFn: async () =>
      (await props.run('onboarding.list', {})) as unknown as {
        drafts: DraftSummary[];
      },
  });
  const close = async () => {
    if (loading) return;
    if (closeEditor.current && !(await closeEditor.current())) return;
    props.onClose();
  };
  const resume = async (id: string) => {
    setLoading(true);
    try {
      const draft = (await props.run('onboarding.get', {
        id,
      })) as unknown as Draft;
      setOrigin(draft.origin);
      setSelected(draft);
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    if (props.initialDraftId) void resume(props.initialDraftId);
  }, [props.initialDraftId]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void close();
      }}
    >
      <DialogContent className="hr-dialog max-h-[94dvh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('help')}</DialogDescription>
        </DialogHeader>
        {selected ? (
          <DraftEditor
            key={selected === 'new' ? 'new-' + origin : selected.id}
            {...props}
            origin={origin}
            initialPerson={
              selected === 'new' && prefillActive
                ? props.initialPerson
                : undefined
            }
            initialFile={
              selected === 'new' && prefillActive
                ? props.initialFile
                : undefined
            }
            initialPassportReview={
              selected === 'new' && prefillActive
                ? props.initialPassportReview
                : undefined
            }
            initial={selected === 'new' ? null : selected}
            closeEditor={closeEditor}
            onBackToList={() => {
              setPrefillActive(false);
              setSelected(null);
            }}
          />
        ) : (
          <div className="space-y-6">
            <div className="grid gap-3 sm:grid-cols-2">
              {(['ipa', 'passport'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="bg-background hover:bg-accent/40 rounded-xl border p-5 text-left transition-colors"
                  disabled={loading}
                  onClick={() => {
                    setOrigin(mode);
                    setSelected('new');
                  }}
                >
                  <FileScan className="text-primary mb-3 size-6" />
                  <span className="block font-medium">
                    {t('start.' + mode)}
                  </span>
                  <span className="text-muted-foreground mt-2 block text-sm leading-6">
                    {t('startHelp.' + mode)}
                  </span>
                  <span className="text-primary mt-3 inline-flex items-center gap-1 text-sm">
                    <Plus className="size-4" />
                    {t('newDraft')}
                  </span>
                </button>
              ))}
            </div>
            <div className="space-y-3 border-t pt-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <FolderOpen className="size-4" />
                {t('savedDrafts')}
              </h3>
              {query.isLoading ? (
                <p className="text-muted-foreground text-sm">{t('loading')}</p>
              ) : query.isError ? (
                <div className="text-destructive text-sm" role="alert">
                  {query.error.message}
                  <Button
                    className="ml-2"
                    variant="outline"
                    size="sm"
                    onClick={() => void query.refetch()}
                  >
                    {t('retry')}
                  </Button>
                </div>
              ) : !query.data?.drafts?.length ? (
                <p className="text-muted-foreground rounded-lg border border-dashed p-5 text-sm">
                  {t('noDrafts')}
                </p>
              ) : (
                <div className="max-h-64 space-y-2 overflow-y-auto">
                  {query.data.drafts.map((draft) => (
                    <button
                      key={draft.id}
                      type="button"
                      className="hover:bg-accent/30 flex w-full items-center justify-between gap-4 rounded-lg border p-4 text-left"
                      disabled={loading}
                      onClick={() => void resume(draft.id)}
                    >
                      <span>
                        <span className="block text-sm font-medium">
                          {draft.name || t('unnamed')}
                        </span>
                        <span className="text-muted-foreground mt-1 block text-xs">
                          {t('start.' + draft.origin)} ·{' '}
                          {t('step.' + draft.step)} ·{' '}
                          {displayDateTime(
                            new Date(draft.updatedAt),
                            intlLocale(getLocale())
                          )}
                        </span>
                      </span>
                      <span className="text-primary inline-flex shrink-0 items-center gap-1 text-sm">
                        {t('resume')}
                        <ArrowRight className="size-4" />
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
