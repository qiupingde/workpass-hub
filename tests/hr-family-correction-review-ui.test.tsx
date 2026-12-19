import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  familyReviewText,
  Review,
} from '../src/blocks/hr/workspace/family-correction-review-candidate';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('family review candidate labels exist in all supported languages', () => {
  for (const locale of supportedLocales)
    for (let i = 0; i < 17; i++) assert.ok(familyReviewText(locale, i)?.trim());
});

for (const failure of ['lost', 'wrong receipt'] as const)
  test(`review retries the identical independent decision after ${failure}`, async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const oldFetch = globalThis.fetch,
      oldLocale = getLocale;
    overwriteGetLocale(() => 'en');
    const entry = {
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
      ...entry,
      before: { name: 'Old name', relation: 'child', birthDate: null },
      proposed: {
        name: 'New name',
        relation: 'child',
        birthDate: '2015-01-01',
      },
      reason: 'Typo',
      stale: false,
      review: null,
      personName: 'Synthetic employee',
      snapshotFingerprint: 'a'.repeat(64),
    };
    delete (detail as Partial<typeof detail>).decidedAt;
    const sent: any[] = [],
      refreshed: string[] = [];
    globalThis.fetch = async (url, init) => {
      if (init?.method === 'POST') {
        sent.push(JSON.parse(String(init.body)));
        if (sent.length === 1) {
          if (failure === 'lost') throw new Error('synthetic response lost');
          return Response.json({ code: 0, data: { id: 'other', version: 2 } });
        }
        return Response.json({ code: 0, data: { id: 'request', version: 2 } });
      }
      return Response.json({
        code: 0,
        data: String(url).includes('view=detail')
          ? detail
          : { items: [entry], nextCursor: null },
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
          <Review
            companyId="company"
            onDecided={(personId) => refreshed.push(personId)}
          />
        );
      });
      await act(async () => {
        button('Load requests').props.onClick();
        await new Promise((r) => setTimeout(r, 0));
      });
      await act(async () => {
        button('Review').props.onClick();
        await new Promise((r) => setTimeout(r, 0));
      });
      assert.match(JSON.stringify(ui.toJSON()), /Old name/);
      assert.match(JSON.stringify(ui.toJSON()), /New name/);
      assert.match(JSON.stringify(ui.toJSON()), /visible to employee/);
      await act(async () => {
        ui.root
          .findByType('textarea')
          .props.onChange({ target: { value: 'Verified' } });
      });
      await act(async () => {
        button('Reject').props.onClick();
        await new Promise((r) => setTimeout(r, 0));
      });
      assert.equal(sent[0].data.decision, 'reject');
      assert.deepEqual(refreshed, []);
      assert.ok(ui.root.findByType('textarea').props.disabled);
      await act(async () => {
        button('Retry').props.onClick();
        await new Promise((r) => setTimeout(r, 0));
      });
      assert.deepEqual(sent[1], sent[0]);
      assert.deepEqual(refreshed, ['person']);
      assert.match(JSON.stringify(ui.toJSON()), /Decision saved/);
    } finally {
      await act(async () => ui?.unmount());
      globalThis.fetch = oldFetch;
      overwriteGetLocale(oldLocale);
    }
  });

test('cross-company queue rows are rejected before display', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  globalThis.fetch = async () =>
    Response.json({
      code: 0,
      data: {
        items: [
          {
            id: 'foreign',
            companyId: 'other',
            personId: 'person',
            memberId: 'member',
            status: 'pending',
            version: 1,
            createdAt: 100,
            decidedAt: null,
          },
        ],
        nextCursor: null,
      },
    });
  let ui!: ReactTestRenderer;
  try {
    await act(async () => {
      ui = create(<Review companyId="company" />);
    });
    await act(async () => {
      ui.root.findByType('button').props.onClick();
      await new Promise((r) => setTimeout(r, 0));
    });
    assert.equal(ui.root.findAllByProps({ role: 'alert' }).length, 1);
    assert.doesNotMatch(JSON.stringify(ui.toJSON()), /foreign/);
  } finally {
    await act(async () => ui?.unmount());
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});

test('a stale family record cannot be approved from the review screen', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const entry = {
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
    ...entry,
    before: { name: 'Old', relation: 'child', birthDate: null },
    proposed: { name: 'New', relation: 'child', birthDate: null },
    reason: 'Correct',
    stale: true,
    review: null,
    personName: 'Synthetic',
    snapshotFingerprint: 'a'.repeat(64),
  };
  delete (detail as Partial<typeof detail>).decidedAt;
  globalThis.fetch = async (url) =>
    Response.json({
      code: 0,
      data: String(url).includes('view=detail')
        ? detail
        : { items: [entry], nextCursor: null },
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
      ui = create(<Review companyId="company" />);
    });
    await act(async () => {
      button('Load requests').props.onClick();
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      button('Review').props.onClick();
      await new Promise((r) => setTimeout(r, 0));
    });
    await act(async () => {
      ui.root
        .findByType('textarea')
        .props.onChange({ target: { value: 'No longer current' } });
    });
    assert.equal(button('Approve').props.disabled, true);
    assert.equal(button('Reject').props.disabled, false);
  } finally {
    await act(async () => ui?.unmount());
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});
