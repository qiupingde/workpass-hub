import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  FamilyCorrectionHistoryCandidate,
  familyHistoryText,
} from '../src/blocks/hr/profile-change/family-correction-history-candidate';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('family correction history has labels in every supported language', () => {
  for (const locale of supportedLocales)
    for (let i = 0; i < 23; i++)
      assert.ok(familyHistoryText(locale, i)?.trim());
});

for (const failure of ['lost', 'invalid receipt'] as const)
  test(`employee withdrawal retries same request after ${failure}`, async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const oldFetch = globalThis.fetch,
      oldLocale = getLocale;
    overwriteGetLocale(() => 'en');
    const row = {
      id: 'request',
      companyId: 'company',
      personId: 'person',
      memberId: 'member',
      status: 'pending',
      version: 1,
      createdAt: 100,
      decidedAt: null,
    };
    const detail = {
      ...row,
      before: { name: 'Old', relation: 'child', birthDate: null },
      proposed: { name: 'New', relation: 'child', birthDate: null },
      reason: 'Correction',
      stale: false,
      review: null,
    };
    delete (detail as Partial<typeof detail>).decidedAt;
    const sent: any[] = [],
      locks: boolean[] = [];
    const withdrawals: string[] = [];
    globalThis.fetch = async (url, init) => {
      if (init?.method === 'POST') {
        sent.push(JSON.parse(String(init.body)));
        if (sent.length === 1) {
          if (failure === 'lost') throw new Error('response lost');
          return Response.json({ code: 0, data: { id: 'other', version: 2 } });
        }
        return Response.json({ code: 0, data: { id: 'request', version: 2 } });
      }
      return Response.json({
        code: 0,
        data: String(url).includes('view=detail')
          ? detail
          : { items: [row], nextCursor: null },
      });
    };
    let ui!: ReactTestRenderer;
    const button = (label: string) =>
      ui.root
        .findAllByType('button')
        .find((x) =>
          x.children.some((v) => typeof v === 'string' && v.includes(label))
        )!;
    try {
      await act(async () => {
        ui = create(
          <FamilyCorrectionHistoryCandidate
            companyId="company"
            personId="person"
            disabled={false}
            onLockedChange={(v) => locks.push(v)}
            onAccessDenied={() => {}}
            onWithdrawn={(memberId) => withdrawals.push(memberId)}
          />
        );
      });
      await act(async () => {
        button('Load requests').props.onClick();
        await new Promise((r) => setTimeout(r, 0));
      });
      await act(async () => {
        button('View').props.onClick();
        await new Promise((r) => setTimeout(r, 0));
      });
      assert.match(JSON.stringify(ui.toJSON()), /Old/);
      assert.match(JSON.stringify(ui.toJSON()), /New/);
      await act(async () => {
        button('Withdraw request').props.onClick();
      });
      await act(async () => {
        ui.root
          .findByType('textarea')
          .props.onChange({ target: { value: 'Not needed' } });
      });
      await act(async () => {
        button('Withdraw request').props.onClick();
        await new Promise((r) => setTimeout(r, 0));
      });
      assert.equal(sent[0].data.decision, 'cancel');
      assert.equal(ui.root.findByType('textarea').props.disabled, true);
      await act(async () => {
        button('Retry').props.onClick();
        await new Promise((r) => setTimeout(r, 0));
      });
      assert.deepEqual(sent[1], sent[0]);
      assert.deepEqual(locks, [true, true, true, false]);
      assert.deepEqual(withdrawals, ['member']);
      assert.match(JSON.stringify(ui.toJSON()), /Request withdrawn/);
    } finally {
      await act(async () => ui?.unmount());
      globalThis.fetch = oldFetch;
      overwriteGetLocale(oldLocale);
    }
  });

test('employee history rejects another person and displays approved review reason', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let foreign = true;
  const row = {
    id: 'request',
    companyId: 'company',
    personId: 'person',
    memberId: 'member',
    status: 'approved',
    version: 2,
    createdAt: 100,
    decidedAt: 200,
  };
  const detail = {
    ...row,
    before: { name: 'Old', relation: 'child', birthDate: null },
    proposed: { name: 'New', relation: 'child', birthDate: null },
    reason: 'Correction',
    stale: null,
    review: {
      decision: 'approve',
      reason: 'Verified by HR',
      reviewerId: 'reviewer',
      decidedAt: 200,
    },
  };
  delete (detail as Partial<typeof detail>).decidedAt;
  globalThis.fetch = async (url) =>
    Response.json({
      code: 0,
      data: String(url).includes('view=detail')
        ? detail
        : {
            items: [{ ...row, personId: foreign ? 'other' : 'person' }],
            nextCursor: null,
          },
    });
  let ui!: ReactTestRenderer;
  const button = (label: string) =>
    ui.root
      .findAllByType('button')
      .find((x) =>
        x.children.some((v) => typeof v === 'string' && v.includes(label))
      )!;
  try {
    await act(async () => {
      ui = create(
        <FamilyCorrectionHistoryCandidate
          companyId="company"
          personId="person"
          disabled={false}
          onLockedChange={() => {}}
          onAccessDenied={() => {}}
          onWithdrawn={() => {}}
        />
      );
    });
    await act(async () => {
      button('Load requests').props.onClick();
      await new Promise((r) => setTimeout(r, 0));
    });
    assert.equal(ui.root.findAllByProps({ role: 'alert' }).length, 1);
    foreign = false;
    await act(async () => {
      button('Completed').props.onClick();
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      button('View').props.onClick();
      await new Promise((r) => setTimeout(r, 0));
    });
    assert.match(JSON.stringify(ui.toJSON()), /Verified by HR/);
    assert.equal(
      ui.root
        .findAllByType('button')
        .some((x) => x.children.includes('Withdraw request')),
      false
    );
  } finally {
    await act(async () => ui?.unmount());
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});
