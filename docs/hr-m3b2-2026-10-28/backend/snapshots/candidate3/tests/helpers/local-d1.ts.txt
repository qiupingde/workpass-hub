import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createClient } from '@libsql/client';

/** Local workerd only: no account, remote ID, deployment config, or external binding. */
export async function useLocalD1(directory: string, sqliteUrl: string) {
  const sqlite = createClient({ url: sqliteUrl });
  const ddl = (
    await sqlite.execute(
      "select sql from sqlite_master where sql is not null and name not like 'sqlite_%' and name not like '__drizzle%' order by type = 'index'"
    )
  ).rows.map((row) => String(row.sql));
  sqlite.close();
  const configPath = join(directory, 'wrangler.json');
  await writeFile(
    configPath,
    JSON.stringify({
      name: 'isolated-backend-test',
      compatibility_date: '2025-01-01',
      d1_databases: [
        {
          binding: 'DB',
          database_name: 'isolated-backend-test',
          database_id: '00000000-0000-0000-0000-000000000001',
        },
      ],
    })
  );
  const { getPlatformProxy } = await import('wrangler');
  const proxy = await getPlatformProxy<{ DB: any }>({
    configPath,
    persist: { path: join(directory, 'd1') },
  });
  try {
    for (const statement of ddl) await proxy.env.DB.prepare(statement).run();
  } catch (error) {
    await proxy.dispose();
    throw error;
  }
  (globalThis as any).__CF_ENV__ = proxy.env;
  process.env.DATABASE_PROVIDER = 'd1';
  return proxy.dispose;
}
