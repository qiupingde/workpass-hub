import { Download, FileText } from 'lucide-react';

import { type HrDocument } from '@/config/hr/types';
import { RecordGrid } from '@/components/hr/record-grid';

import { stamp, t } from './helpers';
import { Panel } from './primitives';
import type { WorkspaceState } from './state';
import type { ViewHelpersModel } from './view-helpers';

type Context = Pick<
  WorkspaceState,
  'can' | 'setUpload' | 'w' | 'applications'
> &
  Pick<ViewHelpersModel, 'Add' | 'searchRows' | 'personButton'>;
export function createDocuments(ctx: Context) {
  const { can, Add, setUpload, searchRows, w, applications, personButton } =
    ctx;
  const documentUrl = (d: HrDocument) =>
    '/api/hr/documents?companyId=' +
    encodeURIComponent(d.companyId) +
    '&id=' +
    encodeURIComponent(d.id);
  const renderDocuments = (pid?: string) => (
    <Panel
      title={t('documents')}
      description={t('documentHelp')}
      action={
        can('documents.write') && (
          <Add label="uploadDocument" onClick={() => setUpload('document')} />
        )
      }
    >
      <RecordGrid
        rows={searchRows(
          (w?.documents ?? []).filter((d) => !pid || d.personId === pid)
        )}
        emptyText={t('emptyDocuments')}
        columns={[
          {
            header: t('field.filename'),
            cell: (d) => (
              <div className="flex items-center gap-3">
                <div className="bg-muted rounded-lg p-2">
                  <FileText className="text-muted-foreground size-4" />
                </div>
                <div>
                  <a
                    href={documentUrl(d)}
                    target="_blank"
                    rel="noreferrer"
                    className="hr-action"
                  >
                    {d.filename}
                  </a>
                  <div className="text-muted-foreground mt-1 text-xs">
                    {Math.ceil(d.size / 1024)} KB · {t('document.' + d.kind)}
                  </div>
                </div>
              </div>
            ),
          },
          {
            header: t('field.personId'),
            cell: (d) => personButton(d.personId),
          },
          { header: t('recordedAt'), cell: (d) => stamp(d.createdAt) },
          { header: t('field.expiresOn'), cell: (d) => d.expiresOn || '—' },
          {
            header: t('actions'),
            cell: (d) => (
              <a
                className="hr-action inline-flex items-center gap-1"
                href={documentUrl(d)}
                target="_blank"
                rel="noreferrer"
              >
                <Download className="size-3.5" />
                {t('openFile')}
              </a>
            ),
          },
        ]}
      />
    </Panel>
  );
  return { documentUrl, renderDocuments };
}
export type DocumentsModel = ReturnType<typeof createDocuments>;
