import { useState } from 'react';
import { Loader2 } from 'lucide-react';

import { type HrPerson } from '@/config/hr/types';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

import { t } from './helpers';
import { PersonTag } from './types';

export function PersonTagEditor({
  person,
  tags,
  selectedIds,
  onClose,
  onSave,
}: {
  person: HrPerson;
  tags: PersonTag[];
  selectedIds: string[];
  onClose: () => void;
  onSave: (ids: string[]) => Promise<void>;
}) {
  const [ids, setIds] = useState(selectedIds);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="hr-dialog">
        <DialogHeader>
          <DialogTitle>
            {t('editPersonTags')} · {person.fullName}
          </DialogTitle>
          <DialogDescription>{t('personTagHelp')}</DialogDescription>
        </DialogHeader>
        <div className="max-h-72 space-y-2 overflow-y-auto">
          {tags
            .filter((tag) => !tag.archived || selectedIds.includes(tag.id))
            .map((tag) => (
              <label
                key={tag.id}
                className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm"
              >
                <input
                  type="checkbox"
                  checked={ids.includes(tag.id)}
                  onChange={(e) =>
                    setIds((old) =>
                      e.target.checked
                        ? [...old, tag.id]
                        : old.filter((id) => id !== tag.id)
                    )
                  }
                  className="size-4 accent-teal-700"
                  disabled={tag.archived && !ids.includes(tag.id)}
                />
                <span
                  className="size-2 rounded-full"
                  style={{ backgroundColor: tag.color }}
                />
                <span className="flex-1">
                  {tag.name}
                  <span className="text-muted-foreground mt-1 block text-xs">
                    {tag.description}
                  </span>
                </span>
                {tag.archived && (
                  <span className="text-muted-foreground text-xs">
                    {t('tagArchived')}
                  </span>
                )}
              </label>
            ))}
          {!tags.length && (
            <p className="text-muted-foreground py-5 text-sm">
              {t('createTagsFirst')}
            </p>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t pt-4">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onSave(ids);
              } catch {
                // Command mutation already presents the server error.
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy && <Loader2 className="animate-spin" />}
            {t('save')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
