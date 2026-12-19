import { FileCheck2, FileScan, Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

import type { DraftEditorState } from './editor-state';
import { t } from './shared';

export function SourceStep(
  ctx: Pick<
    DraftEditorState,
    | 'step'
    | 'draft'
    | 'source'
    | 'dragging'
    | 'busy'
    | 'dragDepth'
    | 'setDragging'
    | 'chooseSource'
    | 'preview'
    | 'file'
    | 'sourceKind'
    | 'extractionFailed'
    | 'setError'
    | 'origin'
    | 'props'
  >
) {
  const {
    step,
    draft,
    source,
    dragging,
    busy,
    dragDepth,
    setDragging,
    chooseSource,
    preview,
    file,
    sourceKind,
    extractionFailed,
    setError,
    origin,
    props,
  } = ctx;
  return (
    <>
      {step === 'source' && (
        <div className="space-y-4">
          <div>
            <h3 className="font-semibold">{t('sourceTitle.' + origin)}</h3>
            <p className="text-muted-foreground mt-2 text-sm leading-6">
              {t('sourceHelp.' + origin)}
            </p>
          </div>
          {draft?.sourceFileId && (
            <a
              className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"
              href={
                '/api/hr/onboarding-file?companyId=' +
                encodeURIComponent(props.companyId) +
                '&draftId=' +
                encodeURIComponent(draft.id)
              }
              target="_blank"
              rel="noreferrer"
            >
              <FileCheck2 className="size-5" />
              <span>
                {t('originalSaved')}
                <span className="mt-1 block text-xs">
                  {source.filename || draft.data.source.filename}
                </span>
              </span>
            </a>
          )}
          <label
            className={
              'block cursor-pointer space-y-3 rounded-xl border border-dashed p-6 text-center transition-colors ' +
              (dragging ? 'border-primary bg-accent' : 'hover:bg-accent/20')
            }
            onDragEnter={(event) => {
              event.preventDefault();
              if (event.dataTransfer.types.includes('Files') && !busy) {
                dragDepth.current++;
                setDragging(true);
              }
            }}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              dragDepth.current = Math.max(0, dragDepth.current - 1);
              if (!dragDepth.current) setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              chooseSource(event.dataTransfer.files);
            }}
          >
            {preview.isPending ? (
              <Loader2 className="text-primary mx-auto size-8 animate-spin" />
            ) : (
              <FileScan className="text-primary mx-auto size-8" />
            )}
            <span className="block text-sm font-medium">
              {preview.isPending
                ? t('detecting')
                : file?.name ||
                  t(origin === 'ipa' ? 'dropPdf' : 'choosePassport')}
            </span>
            <Input
              className="mx-auto max-w-sm"
              aria-label={t(origin === 'ipa' ? 'choosePdf' : 'choosePassport')}
              type="file"
              accept={
                origin === 'ipa' ? 'application/pdf' : 'image/jpeg,image/png'
              }
              disabled={busy}
              onChange={(event) => {
                if (event.target.files?.length)
                  chooseSource(event.target.files);
                event.target.value = '';
              }}
            />
            <span className="text-muted-foreground block text-xs">
              {t('sourceStored')}
            </span>
          </label>
          {origin === 'ipa' &&
            (file || draft?.sourceFileId) &&
            !preview.isPending && (
              <div
                role="status"
                className={
                  'rounded-lg border p-3 text-sm leading-6 ' +
                  (sourceKind === 'ipa_unknown' || extractionFailed
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-900')
                }
              >
                {extractionFailed
                  ? t('extractionFailed')
                  : sourceKind === 'ipa_unknown'
                    ? t('unknownTemplate')
                    : t(
                        sourceKind === 'ipa_worker'
                          ? 'detectedWorker'
                          : 'detectedEmployer'
                      )}
              </div>
            )}
          {origin === 'ipa' && (file || draft?.sourceFileId) && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setError('');
                preview.mutate(undefined);
              }}
            >
              {preview.isPending ? (
                <Loader2 className="animate-spin" />
              ) : (
                <FileScan />
              )}
              {t('retryExtraction')}
            </Button>
          )}
          <p className="text-muted-foreground text-xs leading-5">
            {t('manualAllowed')}
          </p>
        </div>
      )}
    </>
  );
}
