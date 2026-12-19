import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { Children, isValidElement, type ReactNode } from 'react';

import { createNavigation } from '../src/blocks/hr/workspace/navigation';
import { ROLE_PERMISSIONS } from '../src/config/hr/permissions';

function links(
  role: 'admin' | 'employee' | 'foreman',
  activePath = '/hr-claims?companyId=other',
  onNavigate = () => {}
) {
  const permissions = ROLE_PERMISSIONS[role];
  const nothing = () => {};
  const nav = createNavigation({
    can: (permission: string) => permissions.includes(permission as never),
    w: {
      company: { id: 'tenant-a' },
      membership: { role, personId: 'person-a' },
      permissions,
    },
    setTeamTab: nothing,
    setTeamOpen: nothing,
    goto: nothing,
    teamOpen: false,
    setFinanceOpen: nothing,
    financeOpen: false,
    tab: 'overview',
    applications: [],
    financeTab: 'payrolls',
    setFinanceTab: nothing,
    setFinanceStatus: nothing,
    teamTab: 'sites',
    session: { data: { user: { name: 'Synthetic User' } } },
    activePath,
    onNavigate,
  } as any);
  const results: Array<{ href: string; current: unknown; onClick: unknown }> =
    [];
  function scan(node: ReactNode) {
    Children.forEach(node, (child) => {
      if (!isValidElement(child)) return;
      const props = child.props as {
        href?: string;
        children?: ReactNode;
        'aria-current'?: unknown;
        onClick?: unknown;
      };
      if (props.href)
        results.push({
          href: props.href,
          current: props['aria-current'],
          onClick: props.onClick,
        });
      if (props.children) scan(props.children);
    });
  }
  scan(nav.sidebar);
  return results;
}

test('actual sidebar link invokes the shared drawer-close callback', () => {
  let closed = false;
  const entry = links('employee', '/hr', () => {
    closed = true;
  }).find((x) => x.href.startsWith('/hr-claims?'));
  assert.ok(entry && typeof entry.onClick === 'function');
  (entry.onClick as () => void)();
  assert.equal(closed, true);
});

test('actual role navigation links keep tenant and active page, and self payroll uses own scope', () => {
  for (const role of ['admin', 'employee', 'foreman'] as const) {
    const result = links(role);
    assert.ok(result.length > 0, `${role}: no links`);
    for (const item of result) {
      const url = new URL(item.href, 'https://synthetic.example');
      assert.equal(
        url.searchParams.get('companyId'),
        'tenant-a',
        `${role}: ${url.pathname}`
      );
      if (url.pathname === '/hr-claims') assert.equal(item.current, 'page');
      else assert.notEqual(item.current, 'page');
      if (
        role === 'employee' &&
        ['/hr-payroll-settlement', '/hr-payroll-adjustments'].includes(
          url.pathname
        )
      )
        assert.equal(url.searchParams.get('scope'), 'mine');
    }
    const paths = result.map(
      (item) => new URL(item.href, 'https://synthetic.example').pathname
    );
    assert.ok(paths.includes('/hr-claims'));
    if (role === 'admin') {
      const root = join(process.cwd(), 'src/routes');
      const files = [
        ...readdirSync(root)
          .filter((x) => /^hr-.+\.tsx$/.test(x))
          .map((x) => join(root, x)),
        ...readdirSync(join(root, 'hr'))
          .filter((x) => x.endsWith('.tsx') && x !== 'index.tsx')
          .map((x) => join(root, 'hr', x)),
      ];
      for (const file of files) {
        const route = readFileSync(file, 'utf8').match(
          /createFileRoute\(['"]([^'"]+)['"]\)/
        )?.[1];
        assert.ok(
          route && paths.includes(route),
          `admin navigation omitted ${route || file}`
        );
      }
    } else
      for (const hidden of [
        '/hr/bank-exports',
        '/hr/domains',
        '/hr/setup',
        '/hr-roster',
        '/hr-face',
      ])
        assert.equal(paths.includes(hidden), false, `${role}: ${hidden}`);
  }
});
