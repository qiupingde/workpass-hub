import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

import { t, Toggle } from './shared';
import type { ReadyState } from './state';

export function RuleDialog(
  ctx: Pick<
    ReadyState,
    | 'editingRule'
    | 'setEditingRule'
    | 'recipientSearch'
    | 'setRecipientSearch'
    | 'busy'
    | 'run'
    | 'props'
  >
) {
  const {
    editingRule,
    setEditingRule,
    recipientSearch,
    setRecipientSearch,
    busy,
    run,
    props,
  } = ctx;
  return (
    <Dialog
      open={!!editingRule}
      onOpenChange={(open) => {
        if (!open) setEditingRule(null);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg [&_button]:min-h-11">
        <DialogHeader>
          <DialogTitle>{t('editRule')}</DialogTitle>
          <DialogDescription>
            {editingRule ? t('kind.' + editingRule.kind) : ''}
          </DialogDescription>
        </DialogHeader>
        {editingRule && (
          <div className="space-y-4">
            <Toggle
              label={t('enabled')}
              checked={editingRule.data.enabled}
              onChange={(x) =>
                setEditingRule({
                  ...editingRule,
                  data: { ...editingRule.data, enabled: x },
                })
              }
            />
            {editingRule.kind === 'expiry' && (
              <div className="space-y-4">
                <label className="block space-y-2 text-sm">
                  {t('expiryWindowDays')}
                  <Input
                    type="number"
                    min="0"
                    max="365"
                    inputMode="numeric"
                    value={editingRule.data.expiryWindowDays ?? 30}
                    onChange={(e) =>
                      setEditingRule({
                        ...editingRule,
                        data: {
                          ...editingRule.data,
                          expiryWindowDays: Number(e.target.value),
                        },
                      })
                    }
                  />
                </label>
                <label className="block space-y-2 text-sm">
                  {t('importantDays')}
                  <Input
                    type="number"
                    min="0"
                    max="30"
                    inputMode="numeric"
                    value={editingRule.data.importantDays}
                    onChange={(e) =>
                      setEditingRule({
                        ...editingRule,
                        data: {
                          ...editingRule.data,
                          importantDays: Number(e.target.value),
                        },
                      })
                    }
                  />
                </label>
              </div>
            )}
            <label className="block space-y-2 text-sm">
              {t('digestHour')}
              <Input
                type="number"
                min="0"
                max="23"
                inputMode="numeric"
                value={editingRule.data.digestHour}
                onChange={(e) =>
                  setEditingRule({
                    ...editingRule,
                    data: {
                      ...editingRule.data,
                      digestHour: Number(e.target.value),
                    },
                  })
                }
              />
            </label>
            <p className="text-sm font-medium">{t('recipients')}</p>
            <Input
              value={recipientSearch}
              aria-label={t('searchRecipient')}
              placeholder={t('searchRecipient')}
              onChange={(e) => setRecipientSearch(e.target.value)}
            />
            <div className="max-h-56 space-y-1 overflow-y-auto">
              {props.members
                .filter(
                  (x) =>
                    x.active &&
                    ((x.name || '') + ' ' + (x.email || ''))
                      .toLowerCase()
                      .includes(recipientSearch.toLowerCase())
                )
                .slice(0, 20)
                .map((m) => (
                  <Toggle
                    key={m.userId}
                    checked={editingRule.data.recipients.includes(m.userId)}
                    label={m.name || m.email || m.userId}
                    onChange={(x) =>
                      setEditingRule({
                        ...editingRule,
                        data: {
                          ...editingRule.data,
                          recipients: x
                            ? [...editingRule.data.recipients, m.userId]
                            : editingRule.data.recipients.filter(
                                (id) => id !== m.userId
                              ),
                        },
                      })
                    }
                  />
                ))}
            </div>
            <p className="text-muted-foreground text-xs">
              {t('recipientHelp')}
            </p>
            <Button
              disabled={busy}
              onClick={() =>
                void run('rule', editingRule)
                  .then(() => {
                    setEditingRule(null);
                    toast.success(t('saved'));
                  })
                  .catch(() => {})
              }
            >
              {t('saveRule')}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
