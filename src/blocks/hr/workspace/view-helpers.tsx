import { ChevronRight, Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';

import { t } from './helpers';
import type { WorkspaceState } from './state';

type Context = Pick<
  WorkspaceState,
  'search' | 'personName' | 'siteName' | 'setSource' | 'showPerson'
>;
export function createViewHelpers(ctx: Context) {
  const { search, personName, siteName, setSource, showPerson } = ctx;
  const searchRows = <T,>(rows: T[]) =>
    search
      ? rows.filter((row) => {
          const linked = row as { personId?: string; siteId?: string };
          return JSON.stringify([
            row,
            linked.personId ? personName(linked.personId) : '',
            linked.siteId ? siteName(linked.siteId) : '',
          ])
            .toLowerCase()
            .includes(search.toLowerCase());
        })
      : rows;
  const viewButton = (type: string, id: string) => (
    <button
      className="hr-action inline-flex items-center gap-1"
      onClick={() => setSource({ type, id })}
    >
      {t('view')}
      <ChevronRight className="size-3" />
    </button>
  );
  const personButton = (id: string, displayName?: string) => (
    <button className="hr-action" onClick={() => showPerson(id)}>
      {displayName ?? personName(id)}
    </button>
  );
  const Add = ({ label, onClick }: { label: string; onClick: () => void }) => (
    <Button onClick={onClick}>
      <Plus />
      {t(label)}
    </Button>
  );
  return { searchRows, viewButton, personButton, Add };
}
export type ViewHelpersModel = ReturnType<typeof createViewHelpers>;
