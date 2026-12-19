import { TabsContent } from '@/components/ui/tabs';

import { date, t } from './shared';
import type { ReadyState } from './state';

export function HistoryPanel(ctx: Pick<ReadyState, 'v'>) {
  const { v } = ctx;
  return (
    <TabsContent value="history" className="pt-3">
      <p className="text-muted-foreground mb-4 text-sm">{t('historyHelp')}</p>
      <div className="divide-y">
        {v.deliveries.length ? (
          v.deliveries.map((d) => (
            <div
              key={d.id}
              className="flex flex-wrap justify-between gap-2 py-3 text-sm"
            >
              <div>
                <p>
                  {t(d.channel)} ·{' '}
                  {d.kind === 'test' ? t('test') : t('kind.' + d.kind)}
                </p>
                <p className="text-muted-foreground mt-1 text-xs">
                  {date(d.createdAt)}
                </p>
              </div>
              <div className="text-right">
                <p>{t('delivery.' + d.status)}</p>
                {d.reason && (
                  <p className="text-muted-foreground mt-1 text-xs">
                    {t('reason.' + d.reason)}
                  </p>
                )}
              </div>
            </div>
          ))
        ) : (
          <p className="text-muted-foreground py-12 text-center text-sm">
            {t('noDeliveries')}
          </p>
        )}
      </div>
    </TabsContent>
  );
}
