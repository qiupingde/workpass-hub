import { db } from '@/core/db';

/** Independent flat SELECT builders with distinct SQL output column names only.
 * D1 batch object results cannot preserve duplicate column names from joined
 * nested projections; those must use the ordinary query path instead.
 * SQLite/D1 execute one read batch; this
 * never substitutes for atomic() and its guards when any state is written. */
export async function readBatch<T>(queries: any[]): Promise<T> {
  const q = db();
  return (
    typeof q.batch === 'function'
      ? await q.batch(queries)
      : await Promise.all(queries)
  ) as T;
}
