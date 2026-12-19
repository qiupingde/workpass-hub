import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  approvalCheckFailure,
  ApprovalHelpContent,
} from '../src/blocks/hr/leave-workspace/approval-help';
import {
  RequestCard,
  type LeaveRow,
  type LeaveWrite,
} from '../src/blocks/hr/leave-workspace/request-card';
import { ApiError } from '../src/lib/api-client';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('withdrawing needs confirmation, can be abandoned, and is bound to the current version', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const row = {
    id: 'synthetic-request',
    personId: 'person',
    personName: 'Synthetic',
    leaveType: 'annual',
    startOn: '2030-09-10',
    endOn: '2030-09-10',
    reason: 'Synthetic',
    status: 'pending',
    version: 1,
    canCancel: true,
    canReview: false,
  } as LeaveRow;
  const writes: LeaveWrite[] = [];
  let renderer: ReactTestRenderer | undefined;
  const render = (version: number, busy = false, id = row.id) => (
    <RequestCard
      row={{ ...row, id, version }}
      busy={busy}
      submit={(command) => writes.push(command)}
    />
  );
  try {
    await act(async () => {
      renderer = create(render(1));
    });
    const button = (label: string) =>
      renderer!.root
        .findAllByType('button')
        .find((item) => item.children.includes(label));
    assert.ok(button('Withdraw pending request'));
    await act(async () => button('Withdraw pending request')!.props.onClick());
    assert.deepEqual(writes, []);
    assert.ok(button('Keep request'));
    await act(async () => button('Keep request')!.props.onClick());
    assert.deepEqual(writes, []);
    await act(async () => button('Withdraw pending request')!.props.onClick());
    await act(async () =>
      renderer!.update(render(1, false, 'another-request'))
    );
    assert.equal(button('Confirm withdrawal'), undefined);
    await act(async () => renderer!.update(render(1)));
    await act(async () => renderer!.update(render(2)));
    assert.equal(button('Confirm withdrawal'), undefined);
    await act(async () => button('Withdraw pending request')!.props.onClick());
    await act(async () => renderer!.update(render(2, true)));
    assert.equal(button('Confirm withdrawal')!.props.disabled, true);
    assert.equal(button('Keep request')!.props.disabled, true);
    await act(async () => renderer!.update(render(2)));
    await act(async () => button('Confirm withdrawal')!.props.onClick());
    assert.deepEqual(writes, [
      { action: 'cancel', data: { id: row.id, version: 2 } },
    ]);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    overwriteGetLocale(originalLocale);
  }
});

test('withdrawal confirmation has copy in all supported languages', () => {
  for (const language of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const messages = JSON.parse(
      readFileSync(`messages/${language}.json`, 'utf8')
    );
    for (const key of [
      'withdrawConfirmHelp',
      'withdrawConfirm',
      'withdrawKeep',
    ])
      assert.ok(
        messages['hr.leaveManagement.' + key]?.trim(),
        `${language}: ${key}`
      );
  }
});

test('approval help is offered only to the owner of an eligible pending request', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const row = {
    id: 'synthetic-help',
    personId: 'person',
    personName: 'Synthetic',
    leaveType: 'annual',
    startOn: '2030-09-10',
    endOn: '2030-09-10',
    reason: 'Synthetic',
    status: 'pending',
    version: 1,
    canCancel: true,
    canReview: false,
    managed: true,
  } as LeaveRow;
  let renderer: ReactTestRenderer | undefined;
  const render = (overrides: Partial<LeaveRow> = {}, isOwner = true) => (
    <RequestCard
      row={{ ...row, ...overrides }}
      isOwner={isOwner}
      busy={false}
      submit={() => {}}
    />
  );
  const help = () =>
    renderer!.root
      .findAllByType('summary')
      .some((node) => node.children.includes('Need help with approval?'));
  try {
    await act(async () => {
      renderer = create(render());
    });
    assert.equal(help(), true);
    await act(async () => renderer!.update(render({}, false)));
    assert.equal(help(), false);
    await act(async () => renderer!.update(render({ status: 'approved' })));
    assert.equal(help(), false);
    await act(async () => renderer!.update(render({ snapshotIssue: true })));
    assert.equal(help(), false);
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    overwriteGetLocale(originalLocale);
  }
});

test('approval help exists in all web and Android language resources', () => {
  for (const language of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const messages = JSON.parse(
      readFileSync(`messages/${language}.json`, 'utf8')
    );
    for (const key of [
      'approvalHelp',
      'approvalCheck',
      'approvalNeedsAttention',
      'approvalNotDetected',
      'approvalUnknown',
      'approvalChanged',
    ])
      assert.ok(
        messages['hr.leaveManagement.workflow.' + key]?.trim(),
        `${language}:${key}`
      );
    const folder = language === 'en' ? 'values' : `values-${language}`;
    const xml = readFileSync(
      `mobile/android/app/src/main/res/${folder}/strings.xml`,
      'utf8'
    );
    assert.match(xml, /name="leave_approval_help">[^<]+<\/string>/);
    assert.match(xml, /name="leave_reviewer_changes">[^<]+<\/string>/);
    for (const key of [
      'leave_approval_check',
      'leave_approval_needs_attention',
      'leave_approval_not_detected',
      'leave_approval_unknown',
      'leave_approval_changed',
    ])
      assert.match(
        xml,
        new RegExp(`name="${key}">[^<]+<\\/string>`),
        `${language}:${key}`
      );
  }
});

test('approval check displays advisory outcomes and does not imply approval', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const before = getLocale;
  overwriteGetLocale(() => 'en');
  let clicks = 0,
    refreshes = 0;
  let renderer: ReactTestRenderer | undefined;
  const render = (
    status?: 'needs_attention' | 'not_detected' | 'unknown' | 'changed',
    loading = false,
    refreshing = false
  ) => (
    <ApprovalHelpContent
      ready
      loading={loading}
      checked={!!status}
      status={status}
      refreshing={refreshing}
      onRefresh={() => {
        refreshes++;
      }}
      onClose={() => {}}
      onCheck={() => {
        clicks++;
      }}
    />
  );
  try {
    await act(async () => {
      renderer = create(render());
    });
    const button = renderer!.root
      .findAllByType('button')
      .find((node) => node.children.includes('Check approval status'))!;
    await act(async () => button.props.onClick());
    assert.equal(clicks, 1);
    for (const [status, text] of [
      [
        'needs_attention',
        'A required approval may not be possible. Contact HR.',
      ],
      [
        'not_detected',
        'No eligibility problem was detected at the time of this check. Approval is not guaranteed.',
      ],
      ['unknown', 'Unable to check now. Contact HR.'],
      [
        'changed',
        'The request or approval may have changed. Refresh the leave list and try again.',
      ],
    ] as const) {
      await act(async () => renderer!.update(render(status)));
      assert.ok(
        renderer!.root
          .findAllByProps({ role: 'status' })
          .some((node) => node.children.includes(text))
      );
    }
    const refresh = renderer!.root
      .findAllByType('button')
      .find((node) => node.children.includes('Refresh'));
    assert.ok(refresh);
    await act(async () => refresh.props.onClick());
    assert.equal(refreshes, 1);
    await act(async () => renderer!.update(render('changed', false, true)));
    assert.equal(
      renderer!.root
        .findAllByType('button')
        .find((node) => node.children.includes('Refresh'))!.props.disabled,
      true
    );
    await act(async () => renderer!.update(render('needs_attention')));
    assert.equal(
      renderer!.root
        .findAllByType('button')
        .some((node) => node.children.includes('Refresh')),
      false
    );
    await act(async () => renderer!.update(render('needs_attention', true)));
    assert.equal(
      renderer!.root
        .findAllByType('button')
        .find((node) => node.children.includes('Check approval status'))!.props
        .disabled,
      true
    );
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    overwriteGetLocale(before);
  }
});

test('approval check tells the employee to refresh only for HTTP conflicts', () => {
  assert.equal(
    approvalCheckFailure(new ApiError(-1, 'conflict', undefined, 409)),
    'changed'
  );
  assert.equal(
    approvalCheckFailure(new ApiError(-1, 'unauthorized', undefined, 401)),
    'unknown'
  );
  assert.equal(approvalCheckFailure(new Error('offline')), 'unknown');
});
