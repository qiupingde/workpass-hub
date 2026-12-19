import { AsyncLocalStorage } from 'node:async_hooks';

export interface D1Metrics {
  label: string;
  calls: number;
  batches: number;
  statements: number;
  maxStatementsPerBatch: number;
  maxSqlBytes: number;
  maxBindingsPerStatement: number;
  maxBoundValueBytes: number;
  totalBoundBytes: number;
  failedCalls: number;
  /** Approximate SQL read table names; no SQL parameters or row data retained. */
  readTables: string[];
}

type StatementEvidence = {
  raw: any;
  sql: string;
  values: unknown[];
};

/** Measures real binding calls without retaining SQL parameters or result data. */
export function measureD1(binding: any) {
  const scope = new AsyncLocalStorage<D1Metrics>();
  const statements = new WeakMap<object, StatementEvidence>();

  const byteLength = (value: unknown) => {
    if (value === null || value === undefined) return 0;
    if (value instanceof ArrayBuffer) return value.byteLength;
    if (ArrayBuffer.isView(value)) return value.byteLength;
    return Buffer.byteLength(String(value), 'utf8');
  };
  function record(items: StatementEvidence[], batch: boolean) {
    const metrics = scope.getStore();
    if (!metrics) return;
    metrics.calls++;
    metrics.statements += items.length;
    if (batch) {
      metrics.batches++;
      metrics.maxStatementsPerBatch = Math.max(
        metrics.maxStatementsPerBatch,
        items.length
      );
    }
    for (const item of items) {
      for (const match of item.sql.matchAll(
        /\b(?:from|join)\s+["`\[]?([a-z_][a-z0-9_]*)/gi
      )) {
        const name = match[1]!.toLowerCase();
        if (!metrics.readTables.includes(name)) metrics.readTables.push(name);
      }
      metrics.maxSqlBytes = Math.max(
        metrics.maxSqlBytes,
        Buffer.byteLength(item.sql, 'utf8')
      );
      metrics.maxBindingsPerStatement = Math.max(
        metrics.maxBindingsPerStatement,
        item.values.length
      );
      for (const value of item.values) {
        const bytes = byteLength(value);
        metrics.maxBoundValueBytes = Math.max(
          metrics.maxBoundValueBytes,
          bytes
        );
        metrics.totalBoundBytes += bytes;
      }
    }
  }
  async function execute<T>(
    items: StatementEvidence[],
    batch: boolean,
    run: () => Promise<T>
  ) {
    record(items, batch);
    try {
      return await run();
    } catch (error) {
      const metrics = scope.getStore();
      if (metrics) metrics.failedCalls++;
      throw error;
    }
  }
  function wrapStatement(raw: any, sql: string, values: unknown[] = []) {
    const evidence = { raw, sql, values };
    const wrapper: Record<string, any> = {
      bind: (...next: unknown[]) => wrapStatement(raw.bind(...next), sql, next),
    };
    for (const method of ['all', 'run', 'raw', 'first']) {
      wrapper[method] = (...args: unknown[]) =>
        execute([evidence], false, () => raw[method](...args));
    }
    statements.set(wrapper, evidence);
    return wrapper;
  }
  function wrapDatabase(raw: any): any {
    return {
      prepare: (sql: string) => wrapStatement(raw.prepare(sql), sql),
      batch: (items: object[]) => {
        const evidence = items.map((item) => {
          const entry = statements.get(item);
          if (!entry) throw new Error('Unmeasured D1 statement in batch');
          return entry;
        });
        return execute(evidence, true, () =>
          raw.batch(evidence.map((item) => item.raw))
        );
      },
      // Migration exec has no bound parameters. Service probes use prepare/batch.
      exec: (sql: string) =>
        execute([{ raw: null, sql, values: [] }], false, () => raw.exec(sql)),
      withSession: (...args: unknown[]) =>
        wrapDatabase(raw.withSession(...args)),
      getBookmark: () => raw.getBookmark(),
    };
  }
  return {
    binding: wrapDatabase(binding),
    async run<T>(
      label: string,
      callback: () => Promise<T>,
      onComplete?: (metrics: D1Metrics) => void
    ) {
      const metrics: D1Metrics = {
        label,
        calls: 0,
        batches: 0,
        statements: 0,
        maxStatementsPerBatch: 0,
        maxSqlBytes: 0,
        maxBindingsPerStatement: 0,
        maxBoundValueBytes: 0,
        totalBoundBytes: 0,
        failedCalls: 0,
        readTables: [],
      };
      try {
        const result = await scope.run(metrics, callback);
        return { result, metrics };
      } finally {
        // Preserve failed service-call evidence as well as successful probes.
        onComplete?.({ ...metrics });
      }
    },
  };
}
