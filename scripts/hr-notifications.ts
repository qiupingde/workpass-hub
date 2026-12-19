/** Local worker. Never sends when NOTIFY_SEND_MODE is disabled (the default). */
import { runNotificationSweep } from '../src/server/hr/notifications';

const watch = process.argv.includes('--watch');
do {
  const results = await runNotificationSweep();
  console.log(
    JSON.stringify({
      at: new Date().toISOString(),
      accounts: results.length,
      failed: results.filter((x) => 'error' in x).length,
      processed: results.reduce(
        (n, x) => n + ('processed' in x ? x.processed || 0 : 0),
        0
      ),
    })
  );
  if (watch) await new Promise((resolve) => setTimeout(resolve, 60_000));
} while (watch);
