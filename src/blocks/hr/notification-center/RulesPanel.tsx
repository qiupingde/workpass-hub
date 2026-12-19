import { Button } from '@/components/ui/button';
import { TabsContent } from '@/components/ui/tabs';

import { t } from './shared';
import type { ReadyState } from './state';

export function RulesPanel(
  ctx: Pick<ReadyState, 'v' | 'setEditingRule' | 'setRecipientSearch'>
) {
  const { v, setEditingRule, setRecipientSearch } = ctx;
  return (
    <TabsContent value="rules" className="space-y-3 pt-3">
      <p className="text-muted-foreground text-sm">{t('rulesHelp')}</p>
      <div className="divide-y">
        {v.rules.map((r) => (
          <div
            key={r.kind}
            className="flex items-center justify-between gap-3 py-4"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium">{t('kind.' + r.kind)}</p>
              <p className="text-muted-foreground mt-1 text-xs">
                {r.data.enabled ? t('enabled') : t('paused')} ·{' '}
                {r.data.recipients.length
                  ? t('recipients') + ' ' + r.data.recipients.length
                  : t('noRecipients')}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setEditingRule(structuredClone(r));
                setRecipientSearch('');
              }}
            >
              {t('edit')}
            </Button>
          </div>
        ))}
      </div>
    </TabsContent>
  );
}
