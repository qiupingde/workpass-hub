import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import {
  canShowSidebar,
  hrHomePath,
  isHrBusinessPath,
  normalizeHrPath,
  parseHrHomeSelection,
  sidebarLinkVisible,
  validEmptySidebarIdentity,
  validSidebarIdentity,
} from '../src/blocks/hr/hr-shell-routing';
import { sidebarLocationHref } from '../src/blocks/hr/hr-sidebar-location';
import { HR_ROLES, ROLE_PERMISSIONS } from '../src/config/hr/permissions';

// Discover pages from actual router registrations, not a second sidebar list.
const routeDir = join(process.cwd(), 'src/routes');
// Traverse nested HR route folders too; route layouts and private helpers are
// not standalone pages. A new concrete HR page fails until explicitly admitted.
function businessRouteFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) return businessRouteFiles(file);
    return entry.name.endsWith('.tsx') &&
      !entry.name.startsWith('-') &&
      entry.name !== 'route.tsx'
      ? [file]
      : [];
  });
}
const routeFiles = readdirSync(routeDir, { withFileTypes: true }).flatMap(
  (entry) => {
    const file = join(routeDir, entry.name);
    if (
      entry.isDirectory() &&
      (entry.name === 'hr' || entry.name.startsWith('hr-'))
    )
      return businessRouteFiles(file);
    return entry.isFile() && /^hr-.+\.tsx$/.test(entry.name) ? [file] : [];
  }
);
const routes = routeFiles.map((file) => {
  const match = readFileSync(file, 'utf8').match(
    /createFileRoute\(['"]([^'"]+)['"]\)/
  );
  assert.ok(match, `Missing route registration: ${file}`);
  return match[1].replace(/\/$/, '') || '/';
});

test('all registered HR pages receive the shell across supported locales, but lookalike paths do not', () => {
  assert.ok(
    routes.length >= 18,
    'Route discovery must include home and all existing HR pages'
  );
  for (const path of routes)
    for (const locale of [
      '',
      '/en',
      '/zh',
      '/bn',
      '/ms',
      '/th',
      '/hi',
      '/ta',
      '/my',
    ]) {
      assert.equal(
        isHrBusinessPath(`${locale}${path}?companyId=tenant-a`),
        true,
        `${locale}${path}`
      );
      assert.equal(
        normalizeHrPath(`${locale}${path}/?companyId=tenant-a`),
        path
      );
    }
  for (const path of [
    '/api/hr/claims',
    '/hr-claims-extra',
    '/hr/payrolls',
    '/sign-in',
    '/fr/hr-claims',
  ])
    assert.equal(isHrBusinessPath(path), false, path);
});

test('home links round-trip company and only whitelisted active section state', () => {
  const company = 'synthetic tenant & % 1';
  for (const [tab, team, finance] of [
    ['team', 'assignments', 'payrolls'],
    ['finance', 'sites', 'payments'],
    ['people', 'members', 'advances'],
  ] as const) {
    const url = new URL(
      hrHomePath(company, tab, team, finance),
      'https://synthetic.example'
    );
    assert.equal(url.pathname, '/hr');
    assert.equal(url.searchParams.get('companyId'), company);
    const selected = parseHrHomeSelection(url.search);
    assert.equal(selected.tab, tab);
    if (tab === 'team') assert.equal(selected.teamTab, team);
    if (tab === 'finance') assert.equal(selected.financeTab, finance);
    if (tab !== 'team') assert.equal(url.searchParams.has('teamTab'), false);
    if (tab !== 'finance')
      assert.equal(url.searchParams.has('financeTab'), false);
  }
  assert.deepEqual(
    parseHrHomeSelection('?tab=invalid&teamTab=invalid&financeTab=invalid'),
    {
      tab: 'overview',
      teamTab: 'sites',
      financeTab: 'payrolls',
    }
  );
});

test('bootstrap authorization is bound to the current user and requested company', () => {
  const boot = {
    user: { id: 'user-a' },
    company: { id: 'company-a' },
    companies: [{ id: 'company-a' }],
    membership: { id: 'member-a', role: 'employee', personId: 'person-a' },
    permissions: ['self.read'],
  };
  assert.equal(validSidebarIdentity('user-a', 'company-a', boot), true);
  assert.equal(validSidebarIdentity('user-a', '', boot), true);
  assert.equal(validSidebarIdentity('user-b', 'company-a', boot), false);
  assert.equal(validSidebarIdentity('user-a', 'company-b', boot), false);
  assert.equal(
    validSidebarIdentity('user-a', 'company-a', {
      ...boot,
      companies: [{ id: 'company-b' }],
    }),
    false
  );
  assert.equal(
    validSidebarIdentity('user-a', 'company-a', { ...boot, membership: null }),
    false
  );
  assert.equal(
    validSidebarIdentity('user-a', 'company-a', {
      ...boot,
      membership: { ...boot.membership, role: 'invented-role' },
    }),
    false
  );
  assert.equal(
    validSidebarIdentity('user-a', 'company-a', {
      ...boot,
      permissions: ['self.read', null],
    }),
    false
  );
  assert.equal(validSidebarIdentity('', 'company-a', boot), false);
  assert.equal(validSidebarIdentity('user-a', 'company-a', null), false);
});

test('session changes, failed refresh and out-of-order company responses cannot revive the prior sidebar', () => {
  const bootstrap = (company: string, user = 'user-a') => ({
    user: { id: user },
    company: { id: company },
    companies: [{ id: 'company-a' }, { id: 'company-b' }],
    membership: {
      id: `member-${company}`,
      role: 'employee',
      personId: `person-${company}`,
    },
    permissions: ['self.read'],
  });
  const ready = {
    sessionPending: false,
    sessionError: null,
    userId: 'user-a',
    requestedCompanyId: 'company-a',
    querySuccess: true,
    queryFetching: false,
    bootstrap: bootstrap('company-a'),
  };
  assert.equal(canShowSidebar(ready), true);
  // As soon as the selection changes, an old successful A response must not
  // render while B loads, fails or an earlier A request resolves afterward.
  const selectingB = { ...ready, requestedCompanyId: 'company-b' };
  assert.equal(canShowSidebar({ ...selectingB, queryFetching: true }), false);
  assert.equal(canShowSidebar({ ...selectingB, querySuccess: false }), false);
  assert.equal(canShowSidebar(selectingB), false);
  assert.equal(
    canShowSidebar({ ...selectingB, bootstrap: bootstrap('company-b') }),
    true
  );
  assert.equal(
    canShowSidebar({ ...selectingB, bootstrap: bootstrap('company-a') }),
    false
  );
  assert.equal(canShowSidebar({ ...ready, sessionPending: true }), false);
  assert.equal(
    canShowSidebar({ ...ready, sessionError: { status: 401 } }),
    false
  );
  assert.equal(canShowSidebar({ ...ready, userId: 'user-b' }), false);
  assert.equal(canShowSidebar({ ...ready, userId: '' }), false);
  assert.equal(canShowSidebar({ ...ready, requestedCompanyId: null }), false);
});

test('URL company change hides the previous sidebar before state synchronization', () => {
  const boot = (id: string) => ({
    user: { id: 'user-a' },
    company: { id },
    companies: [{ id: 'company-a' }, { id: 'company-b' }],
    membership: {
      id: `member-${id}`,
      role: 'employee',
      personId: `person-${id}`,
    },
    permissions: ['self.read'],
  });
  const ready = {
    sessionPending: false,
    sessionError: null,
    userId: 'user-a',
    requestedCompanyId: 'company-a',
    urlCompanyId: 'company-a',
    querySuccess: true,
    queryFetching: false,
    bootstrap: boot('company-a'),
  };
  assert.equal(canShowSidebar(ready), true);
  const locationChanged = { ...ready, urlCompanyId: 'company-b' };
  assert.equal(
    canShowSidebar(locationChanged),
    false,
    'Old A state must not render while the URL already names B'
  );
  const selectedB = { ...locationChanged, requestedCompanyId: 'company-b' };
  assert.equal(
    canShowSidebar(selectedB),
    false,
    'Old A bootstrap must not render after selection catches up'
  );
  assert.equal(
    canShowSidebar({
      ...selectedB,
      queryFetching: true,
      bootstrap: boot('company-b'),
    }),
    false
  );
  assert.equal(
    canShowSidebar({ ...selectedB, bootstrap: boot('company-b') }),
    true
  );
  assert.equal(
    canShowSidebar({ ...ready, urlCompanyId: null }),
    true,
    'No company query permits the verified default company'
  );
  assert.equal(canShowSidebar({ ...ready, urlCompanyId: '' }), true);
});

test('native replaceState overrides only its observed router revision', () => {
  const a = '/hr-claims?companyId=company-a';
  const b = '/hr-claims?companyId=company-b';
  const replaced = { routerHref: b, href: `https://synthetic.example${a}` };
  assert.equal(sidebarLocationHref(b, null), b);
  assert.equal(
    sidebarLocationHref(b, replaced),
    replaced.href,
    'Native page company switch wins over the stale router snapshot'
  );
  const selected = new URL(
    sidebarLocationHref(b, replaced),
    'https://synthetic.example'
  ).searchParams.get('companyId');
  assert.equal(selected, 'company-a');
  assert.equal(
    sidebarLocationHref(a, replaced),
    a,
    'A later router revision must never reuse an earlier native override'
  );
  const c = '/hr-claims?companyId=company-c';
  assert.equal(
    sidebarLocationHref(c, replaced),
    c,
    'Router transition must hide old company immediately'
  );
});

test('administrator gets registered destination links, while self and manager roles do not inherit privileged links', () => {
  const admin = ROLE_PERMISSIONS.admin;
  for (const route of routes.filter((x) => x !== '/hr'))
    assert.equal(
      sidebarLinkVisible(admin, 'admin', 'person-a', route),
      true,
      `admin ${route}`
    );
  for (const role of ['employee', 'foreman'] as const) {
    const permissions = ROLE_PERMISSIONS[role];
    for (const sensitive of [
      '/hr/bank-exports',
      '/hr/domains',
      '/hr/setup',
      '/hr-roster',
    ])
      assert.equal(
        sidebarLinkVisible(permissions, role, 'person-a', sensitive),
        false,
        `${role} ${sensitive}`
      );
    for (const own of ['/hr-leave', '/hr-claims', '/hr-attendance'])
      assert.equal(
        sidebarLinkVisible(permissions, role, 'person-a', own),
        true,
        `${role} ${own}`
      );
  }
  for (const role of HR_ROLES)
    assert.equal(
      sidebarLinkVisible(
        ROLE_PERMISSIONS[role],
        role,
        'person-a',
        '/hr-not-real'
      ),
      false
    );
  assert.equal(sidebarLinkVisible([], 'employee', null, '/hr-leave'), false);
  assert.equal(
    sidebarLinkVisible([], 'foreman', null, '/hr-work-quantities'),
    false
  );
  assert.equal(
    sidebarLinkVisible(
      ['attendance.review'],
      'foreman',
      null,
      '/hr-work-quantities'
    ),
    true
  );
  assert.equal(sidebarLinkVisible([], 'foreman', null, '/hr-claims'), false);
  assert.equal(
    sidebarLinkVisible(['leave.approve'], 'caseworker', null, '/hr-claims'),
    false
  );
  assert.equal(
    sidebarLinkVisible(['leave.approve'], 'foreman', null, '/hr-claims'),
    true
  );
  assert.equal(
    sidebarLinkVisible(
      ROLE_PERMISSIONS.employee,
      'employee',
      'person-a',
      '/hr-face'
    ),
    false,
    'Self-clock permission does not grant access to face management'
  );
  assert.equal(
    sidebarLinkVisible([], 'finance', null, '/hr/bank-exports'),
    false
  );
  assert.equal(
    sidebarLinkVisible(
      ['bankExport.read'],
      'finance',
      null,
      '/hr/bank-exports'
    ),
    true
  );
});

test('empty sidebar onboarding requires the exact current user and no tenant or permissions', () => {
  const boot = {
    user: { id: 'new-user' },
    company: null,
    membership: null,
    companies: [],
    permissions: [],
  };
  assert.equal(validEmptySidebarIdentity('new-user', '', null, boot), true);
  assert.equal(validEmptySidebarIdentity('other', '', null, boot), false);
  assert.equal(
    validEmptySidebarIdentity('new-user', 'tenant-a', null, boot),
    false
  );
  assert.equal(
    validEmptySidebarIdentity('new-user', '', 'tenant-a', boot),
    false
  );
  assert.equal(
    validEmptySidebarIdentity('new-user', '', null, {
      ...boot,
      companies: [{ id: 'tenant-a' }],
    }),
    false
  );
  assert.equal(
    validEmptySidebarIdentity('new-user', '', null, {
      ...boot,
      permissions: ['self.read'],
    }),
    false
  );
  assert.equal(
    validEmptySidebarIdentity('new-user', '', null, {
      ...boot,
      membership: { id: 'm' },
    }),
    false
  );
});
