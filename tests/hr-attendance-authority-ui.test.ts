import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';

import { CompanyAttendance } from '../src/blocks/hr/attendance-workspace/company';
import { PersonAccess } from '../src/blocks/hr/attendance-workspace/site-access';
import { attendanceQueryKey } from '../src/blocks/hr/attendance-workspace/use-attendance';
import {
  attendanceReadState,
  siteAccessKey,
  useAttendanceAuthority,
} from '../src/blocks/hr/attendance-workspace/use-site-access';
import type { AttendanceConfiguration } from '../src/config/hr/attendance';
import { ApiError } from '../src/lib/api-client';

const previous = {
  personId: 'synthetic-person',
  mode: 'selected' as const,
  siteIds: ['site-a'],
  version: 1,
};
const apiFailure = (status: number, validated = true) =>
  new ApiError(
    -1,
    'Synthetic failure',
    undefined,
    status,
    undefined,
    validated
  );

function AuthorityProbe({
  snapshot,
  queryKey,
  out,
}: {
  snapshot: Parameters<typeof useAttendanceAuthority>[0];
  queryKey: readonly unknown[];
  out: { state?: ReturnType<typeof useAttendanceAuthority> };
}) {
  out.state = useAttendanceAuthority(snapshot, queryKey);
  return null;
}
function authority(
  client: QueryClient,
  snapshot: Parameters<typeof useAttendanceAuthority>[0],
  queryKey: readonly unknown[]
) {
  const out: { state?: ReturnType<typeof useAttendanceAuthority> } = {};
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(AuthorityProbe, { snapshot, queryKey, out })
    )
  );
  return out.state!;
}

function observe(
  key: readonly unknown[] = attendanceQueryKey(
    { userId: 'synthetic-user', companyId: 'synthetic-company' },
    'configuration'
  )
) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
    },
  });
  client.mount();
  client.setQueryData(key, previous);
  let reject!: (error: Error) => void;
  let resolve!: (value: typeof previous) => void;
  const observer = new QueryObserver(client, {
    queryKey: key,
    queryFn: () =>
      new Promise<typeof previous>((yes, no) => {
        resolve = yes;
        reject = no;
      }),
  });
  const stop = observer.subscribe(() => undefined);
  return {
    client,
    key,
    observer,
    // Each read mounts a fresh component running the real hook against this
    // cache, so the denial latch must survive leaving and re-entering a view.
    policy: () => authority(client, observer.getCurrentResult(), key),
    reject: (error: Error) => reject(error),
    resolve: (value = previous) => resolve(value),
    close: () => {
      stop();
      client.unmount();
      client.clear();
    },
  };
}

test('a real query refresh retains the same authorized data and locks writes through 500/offline, then recovers', async () => {
  const run = observe();
  try {
    assert.deepEqual(run.policy(), {
      keepData: true,
      locked: false,
      denied: false,
    });
    for (const failure of [apiFailure(500), new ApiError(-1, 'Offline')]) {
      const refreshing = run.observer.refetch();
      assert.equal(run.policy().keepData, true);
      assert.equal(run.policy().locked, true);
      run.reject(failure);
      await refreshing;
      assert.strictEqual(run.observer.getCurrentResult().data, previous);
      assert.deepEqual(run.policy(), {
        keepData: true,
        locked: true,
        denied: false,
      });
    }
    const recovering = run.observer.refetch();
    assert.equal(run.policy().locked, true);
    run.resolve();
    await recovering;
    assert.deepEqual(run.policy(), {
      keepData: true,
      locked: false,
      denied: false,
    });
  } finally {
    run.close();
  }
});

test('a real offline-paused refresh retains data and locks writes until the resumed read succeeds', async () => {
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(true);
  const run = observe();
  try {
    onlineManager.setOnline(false);
    const refreshing = run.observer.refetch();
    const paused = run.observer.getCurrentResult();
    assert.equal(paused.fetchStatus, 'paused');
    assert.equal(paused.isPaused, true);
    assert.equal(paused.isFetching, false);
    assert.equal(paused.error, null);
    assert.strictEqual(paused.data, previous);
    assert.deepEqual(run.policy(), {
      keepData: true,
      locked: true,
      denied: false,
    });
    onlineManager.setOnline(true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(run.observer.getCurrentResult().isPaused, false);
    assert.equal(run.observer.getCurrentResult().isFetching, true);
    assert.equal(run.policy().locked, true);
    assert.strictEqual(run.observer.getCurrentResult().data, previous);
    run.resolve({ ...previous, version: 2 });
    await refreshing;
    assert.deepEqual(run.policy(), {
      keepData: true,
      locked: false,
      denied: false,
    });
    assert.equal(run.observer.getCurrentResult().data?.version, 2);
  } finally {
    run.close();
    onlineManager.setOnline(wasOnline);
  }
});

test('validated denial cannot revive cached data while a real offline-paused read waits for recovery', async () => {
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(true);
  try {
    for (const status of [401, 403, 404]) {
      const run = observe();
      try {
        const denied = run.observer.refetch();
        run.reject(apiFailure(status));
        await denied;
        assert.equal(run.policy().denied, true);
        onlineManager.setOnline(false);
        const refreshing = run.observer.refetch();
        assert.equal(run.observer.getCurrentResult().isPaused, true);
        assert.equal(run.observer.getCurrentResult().isFetching, false);
        // A cache update may clear the error; it is not a successful authority
        // read. Keep the real paused fetch and its denial latch in force.
        run.client.setQueryData(run.key, previous);
        const paused = run.observer.getCurrentResult();
        assert.equal(paused.error, null);
        assert.equal(paused.fetchStatus, 'paused');
        assert.equal(paused.isPaused, true);
        assert.equal(paused.isFetching, false);
        assert.deepEqual(run.policy(), {
          keepData: false,
          locked: true,
          denied: true,
        });
        onlineManager.setOnline(true);
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(run.observer.getCurrentResult().isFetching, true);
        assert.equal(run.policy().keepData, false);
        assert.equal(run.policy().locked, true);
        run.resolve({ ...previous, version: 2 });
        await refreshing;
        assert.deepEqual(run.policy(), {
          keepData: true,
          locked: false,
          denied: false,
        });
      } finally {
        run.close();
        onlineManager.setOnline(true);
      }
    }
  } finally {
    onlineManager.setOnline(wasOnline);
  }
});

test('the actual person editor locks a real paused child read even when parent authority succeeded', async () => {
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(true);
  const ctx = { userId: 'synthetic-user', companyId: 'synthetic-company' };
  const run = observe(siteAccessKey(ctx, previous.personId));
  // Each static render creates a fresh hook observer. Suppress a new mount's
  // optimistic refetch so these snapshots represent the already mounted editor.
  run.client.setQueryDefaults(run.key, { refetchOnMount: false });
  const render = (authorityLocked = false) =>
    renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: run.client },
        createElement(PersonAccess, {
          ctx,
          personId: previous.personId,
          authorityLocked,
        })
      )
    );
  try {
    onlineManager.setOnline(false);
    const refreshing = run.observer.refetch();
    assert.equal(run.observer.getCurrentResult().isPaused, true);
    assert.equal(run.observer.getCurrentResult().isFetching, false);
    const paused = render();
    assert.match(paused, /<fieldset disabled=""/);
    assert.match(
      paused,
      /<button[^>]*disabled=""[^>]*>Save permitted sites<\/button>/
    );
    // Rendering the real hook shares its query options with this cache. Restore
    // the observer's deferred transport before reconnecting; pause/fetch state
    // remains managed by the real QueryClient and onlineManager.
    run.observer.setOptions(run.observer.options);
    onlineManager.setOnline(true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(run.observer.getCurrentResult().isFetching, true);
    assert.match(render(), /<fieldset disabled=""/);
    run.resolve({ ...previous, version: 2 });
    await refreshing;
    assert.doesNotMatch(render(), /<fieldset disabled=""/);
    assert.match(render(true), /<fieldset disabled=""/);

    // A child read error keeps writes locked but must leave its local reload
    // available when the parent still authorizes this editor.
    run.observer.setOptions(run.observer.options);
    const failing = run.observer.refetch();
    run.reject(apiFailure(500));
    await failing;
    assert.equal(run.observer.getCurrentResult().isFetching, false);
    assert.equal(run.observer.getCurrentResult().isPaused, false);
    assert.equal(
      (run.observer.getCurrentResult().error as ApiError).httpStatus,
      500
    );
    const failed = render();
    assert.match(failed, /<fieldset disabled=""/);
    const reload = failed.match(
      /<button[^>]*>Reload saved permissions<\/button>/
    )?.[0];
    assert.ok(reload);
    assert.doesNotMatch(reload, / disabled=""/);
  } finally {
    run.close();
    onlineManager.setOnline(wasOnline);
  }
});

test('validated authority denial clears retained content and a subsequent 500 cannot resurrect it', async () => {
  for (const status of [401, 403, 404]) {
    const run = observe();
    try {
      let refreshing = run.observer.refetch();
      run.reject(apiFailure(status));
      await refreshing;
      assert.deepEqual(run.policy(), {
        keepData: false,
        locked: true,
        denied: true,
      });
      refreshing = run.observer.refetch();
      assert.equal(run.policy().keepData, false);
      run.reject(apiFailure(500));
      await refreshing;
      assert.deepEqual(run.policy(), {
        keepData: false,
        locked: true,
        denied: true,
      });
      refreshing = run.observer.refetch();
      assert.equal(run.policy().keepData, false);
      run.resolve({ ...previous, version: 2 });
      await refreshing;
      assert.deepEqual(run.policy(), {
        keepData: true,
        locked: false,
        denied: false,
      });
      assert.equal(run.observer.getCurrentResult().data?.version, 2);
    } finally {
      run.close();
    }
  }
});

test('unvalidated gateway 403 and validated conflict preserve data but never allow a write', () => {
  for (const error of [apiFailure(403, false), apiFailure(409)])
    assert.deepEqual(
      attendanceReadState({ data: previous, error, isFetching: false }),
      {
        keepData: true,
        locked: true,
        denied: false,
      }
    );
});

test('initial/no-data failures never create a retained editor', () => {
  for (const error of [null, apiFailure(500), new ApiError(-1, 'Offline')])
    assert.deepEqual(
      attendanceReadState({ data: undefined, error, isFetching: false }),
      {
        keepData: false,
        locked: true,
        denied: false,
      }
    );
});

test('a failed parent authority stays locked while the child read recovers', () => {
  const boot = attendanceReadState({
    data: { permissions: ['attendance.sites.manage'] },
    error: apiFailure(500),
    isFetching: false,
  });
  const configuration = attendanceReadState({
    data: previous,
    error: null,
    isFetching: false,
  });
  const access = attendanceReadState({
    data: previous,
    error: null,
    isFetching: false,
  });
  assert.equal(
    boot.keepData && configuration.keepData && access.keepData,
    true
  );
  assert.equal(boot.locked || configuration.locked || access.locked, true);
});

const cachedCtx = { userId: 'synthetic-user', companyId: 'synthetic-company' };
function renderCompany(
  error: Error | null,
  authorityLocked = false,
  viewer = cachedCtx
) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  const ctx = cachedCtx;
  const configuration: AttendanceConfiguration = {
    personId: null,
    timezone: 'Asia/Singapore',
    serverNow: 1_798_560_000_000,
    canRead: false,
    canReadTeam: false,
    canManageFences: false,
    canReviewCorrections: false,
    canCreatePlaceholders: false,
    canCreateDrafts: false,
    canRecordOwn: false,
    manualEnabled: false,
    offlineEnabled: false,
    openClock: null,
    limits: {
      maxSyncEvents: 20,
      maxSessionHours: 24,
      maxOfflineDays: 7,
      maxFutureMinutes: 5,
      maxPageSize: 20,
      maxCorrectionOperations: 20,
      maxAttachments: 5,
      maxAttachmentBytes: 1000,
    },
  };
  const key = attendanceQueryKey(ctx, 'configuration');
  client.setQueryData(key, configuration);
  if (error)
    client
      .getQueryCache()
      .find({ queryKey: key })!
      .setState({ error, status: 'error', fetchStatus: 'idle' });
  client.setQueryData(
    attendanceQueryKey(ctx, 'site-access-people', {
      search: '',
      page: '1',
      pageSize: '20',
    }),
    {
      items: [
        {
          id: 'synthetic-person',
          name: 'Synthetic retained employee',
          personCode: 'SYN-1',
        },
      ],
      total: 1,
      page: 1,
      pageSize: 20,
    }
  );
  try {
    return renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(CompanyAttendance, {
          ctx: viewer,
          canManageSiteAccess: true,
          authorityLocked,
        })
      )
    );
  } finally {
    client.clear();
  }
}

test('actual company component retains the person selector under a transient error and disables it under either ancestor lock', () => {
  const fresh = renderCompany(null);
  assert.match(fresh, /Synthetic retained employee/);
  assert.doesNotMatch(fresh, /<fieldset disabled=""/);
  for (const html of [
    renderCompany(apiFailure(500)),
    renderCompany(null, true),
  ]) {
    assert.match(html, /Synthetic retained employee/);
    assert.match(html, /<fieldset disabled=""/);
  }
});

test('actual company component removes cached person content after a validated authority denial', () => {
  const html = renderCompany(apiFailure(403));
  assert.doesNotMatch(html, /Synthetic retained employee/);
  assert.doesNotMatch(html, /<select/);
  assert.match(html, /role="alert"/);
});

const switchedSessions = [
  { userId: cachedCtx.userId, companyId: 'synthetic-company-b' },
  { userId: 'synthetic-user-b', companyId: cachedCtx.companyId },
];

test('switching company or user cannot render the company data cached for the previous session', () => {
  assert.match(renderCompany(null), /Synthetic retained employee/);
  for (const viewer of switchedSessions) {
    assert.notDeepEqual(
      attendanceQueryKey(viewer, 'configuration'),
      attendanceQueryKey(cachedCtx, 'configuration')
    );
    const html = renderCompany(null, false, viewer);
    assert.doesNotMatch(html, /Synthetic retained employee/);
    assert.doesNotMatch(html, /<fieldset/);
  }
});

test('switching company or user cannot render the site access cached for the previous session', () => {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  client.setQueryData(siteAccessKey(cachedCtx, previous.personId), previous);
  const render = (ctx: typeof cachedCtx) =>
    renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client },
        createElement(PersonAccess, {
          ctx,
          personId: previous.personId,
          authorityLocked: false,
        })
      )
    );
  try {
    assert.match(render(cachedCtx), /Save permitted sites/);
    for (const viewer of switchedSessions) {
      assert.notDeepEqual(
        siteAccessKey(viewer, previous.personId),
        siteAccessKey(cachedCtx, previous.personId)
      );
      const html = render(viewer);
      assert.doesNotMatch(html, /Save permitted sites/);
      assert.doesNotMatch(html, /<fieldset/);
    }
  } finally {
    client.clear();
  }
});

test('a validated denial survives remounting the real editor while the denied data stays cached', async () => {
  const ctx = cachedCtx;
  const run = observe(siteAccessKey(ctx, previous.personId));
  run.client.setQueryDefaults(run.key, { refetchOnMount: false });
  const render = () =>
    renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: run.client },
        createElement(PersonAccess, {
          ctx,
          personId: previous.personId,
          authorityLocked: false,
        })
      )
    );
  try {
    assert.match(render(), /Save permitted sites/);
    let refreshing = run.observer.refetch();
    run.reject(apiFailure(403));
    await refreshing;
    assert.doesNotMatch(render(), /Save permitted sites/);
    // The 500 replaces the cached 403 while the denied data stays cached; a
    // newly mounted editor must still treat it as denied.
    run.observer.setOptions(run.observer.options);
    refreshing = run.observer.refetch();
    run.reject(apiFailure(500));
    await refreshing;
    assert.strictEqual(run.observer.getCurrentResult().data, previous);
    assert.doesNotMatch(render(), /Save permitted sites/);
    run.observer.setOptions(run.observer.options);
    refreshing = run.observer.refetch();
    run.resolve({ ...previous, version: 2 });
    await refreshing;
    assert.match(render(), /Save permitted sites/);
  } finally {
    run.close();
  }
});
