import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  FamilyCorrectionCandidate,
  familyCorrectionText,
} from '../src/blocks/hr/profile-change/family-correction-candidate';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';

test('candidate form labels exist in all supported languages', () => {
  for (const locale of supportedLocales)
    for (let i = 0; i < 8; i++)
      assert.ok(familyCorrectionText(locale, i)?.trim());
});

for (const failure of ['lost', 'invalid receipt'] as const)
  test(`family correction retries the original request after ${failure}`, async () => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    const originalFetch = globalThis.fetch,
      originalLocale = getLocale;
    const requests: any[] = [],
      locks: boolean[] = [];
    overwriteGetLocale(() => 'en');
    globalThis.fetch = async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      if (requests.length === 1) {
        if (failure === 'lost') throw new Error('synthetic lost response');
        return Response.json({ code: 0, data: { id: 'request', version: 2 } });
      }
      return Response.json({ code: 0, data: { id: 'request', version: 1 } });
    };
    let ui!: ReactTestRenderer;
    try {
      await act(async () => {
        ui = create(
          <FamilyCorrectionCandidate
            companyId="company"
            item={{
              id: 'member',
              version: 3,
              name: 'Synthetic',
              relation: 'child',
              birthDate: null,
            }}
            onLockedChange={(v) => locks.push(v)}
          />
        );
      });
      await act(async () => {
        ui.root.findByType('button').props.onClick();
      });
      await act(async () => {
        ui.root
          .findByType('textarea')
          .props.onChange({ target: { value: 'Correct typo' } });
      });
      await act(async () => {
        ui.root.findByType('form').props.onSubmit({ preventDefault() {} });
      });
      assert.equal(requests.length, 1);
      assert.equal(ui.root.findByType('fieldset').props.disabled, true);
      assert.equal(ui.root.findAllByProps({ role: 'alert' }).length, 1);
      await act(async () => {
        ui.root.findByType('form').props.onSubmit({ preventDefault() {} });
      });
      assert.equal(requests.length, 2);
      assert.deepEqual(requests[1], requests[0]);
      assert.deepEqual(locks, [true, true, true, false]);
      assert.equal(ui.root.findAllByProps({ role: 'status' }).length, 1);
      assert.match(JSON.stringify(ui.toJSON()), /Check its current status/);
    } finally {
      await act(async () => ui?.unmount());
      globalThis.fetch = originalFetch;
      overwriteGetLocale(originalLocale);
    }
  });

test('permission denial after a lost response hides sensitive form data', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  let calls = 0,
    denied = 0;
  overwriteGetLocale(() => 'en');
  globalThis.fetch = async () => {
    if (++calls === 1) throw new Error('synthetic lost response');
    return Response.json(
      { code: -1, message: 'Permission denied' },
      { status: 403 }
    );
  };
  let ui!: ReactTestRenderer;
  try {
    await act(async () => {
      ui = create(
        <FamilyCorrectionCandidate
          companyId="company"
          item={{
            id: 'member',
            version: 1,
            name: 'Synthetic private',
            relation: 'child',
            birthDate: '2015-01-01',
          }}
          onLockedChange={() => {}}
          onAccessDenied={() => {
            denied++;
          }}
        />
      );
    });
    await act(async () => {
      ui.root.findByType('button').props.onClick();
    });
    await act(async () => {
      ui.root
        .findByType('textarea')
        .props.onChange({ target: { value: 'Private reason' } });
    });
    await act(async () => {
      ui.root.findByType('form').props.onSubmit({ preventDefault() {} });
    });
    await act(async () => {
      ui.root.findByType('form').props.onSubmit({ preventDefault() {} });
    });
    assert.equal(denied, 1);
    assert.equal(ui.root.findByType('textarea').props.value, '');
    assert.equal(ui.root.findAllByType('input')[0].props.value, '');
    assert.equal(ui.root.findAllByType('input')[1].props.value, '');
  } finally {
    await act(async () => ui?.unmount());
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});

test('an explicit validation failure keeps the draft protected until cancel', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  const locks: boolean[] = [];
  overwriteGetLocale(() => 'en');
  globalThis.fetch = async () =>
    Response.json({ code: -1, message: 'Invalid request' }, { status: 400 });
  let ui!: ReactTestRenderer;
  try {
    await act(async () => {
      ui = create(
        <FamilyCorrectionCandidate
          companyId="company"
          item={{
            id: 'member',
            version: 1,
            name: 'Synthetic',
            relation: 'child',
            birthDate: null,
          }}
          onLockedChange={(v) => locks.push(v)}
        />
      );
    });
    await act(async () => {
      ui.root.findByType('button').props.onClick();
    });
    await act(async () => {
      ui.root
        .findByType('textarea')
        .props.onChange({ target: { value: 'Correct typo' } });
    });
    await act(async () => {
      ui.root.findByType('form').props.onSubmit({ preventDefault() {} });
    });
    assert.deepEqual(locks, [true, true]);
    assert.equal(ui.root.findByType('textarea').props.value, 'Correct typo');
    const cancel = ui.root
      .findAllByType('button')
      .find((v) => v.children.includes('Cancel'))!;
    await act(async () => {
      cancel.props.onClick();
    });
    assert.deepEqual(locks, [true, true, false]);
  } finally {
    await act(async () => ui?.unmount());
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});

test('submission does not reach the server if recovery metadata cannot be stored', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const oldFetch = globalThis.fetch,
    oldLocale = getLocale;
  overwriteGetLocale(() => 'en');
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return Response.json({ code: 0, data: { id: 'request', version: 1 } });
  };
  let ui!: ReactTestRenderer;
  try {
    await act(async () => {
      ui = create(
        <FamilyCorrectionCandidate
          companyId="company"
          item={{
            id: 'member',
            version: 1,
            name: 'Synthetic',
            relation: 'child',
            birthDate: null,
          }}
          onLockedChange={() => {}}
          recovery={{
            ready: true,
            error: false,
            tokens: [],
            remember: () => {
              throw new Error('storage blocked');
            },
            forget: () => {},
          }}
        />
      );
    });
    await act(async () => {
      ui.root.findByType('button').props.onClick();
    });
    await act(async () => {
      ui.root
        .findByType('textarea')
        .props.onChange({ target: { value: 'Correct' } });
    });
    await act(async () => {
      ui.root.findByType('form').props.onSubmit({ preventDefault() {} });
    });
    assert.equal(calls, 0);
    assert.equal(ui.root.findAllByProps({ role: 'alert' }).length, 1);
  } finally {
    await act(async () => ui?.unmount());
    globalThis.fetch = oldFetch;
    overwriteGetLocale(oldLocale);
  }
});

test('opening correction after the family record changes uses the latest values', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const item = {
    id: 'member',
    version: 1,
    name: 'Old name',
    relation: 'child' as const,
    birthDate: null,
  };
  const render = (value: typeof item) => (
    <FamilyCorrectionCandidate
      companyId="company"
      item={value}
      onLockedChange={() => {}}
    />
  );
  let ui!: ReactTestRenderer;
  try {
    await act(async () => {
      ui = create(render(item));
    });
    await act(async () => {
      ui.update(render({ ...item, version: 2, name: 'Updated name' }));
    });
    await act(async () => {
      ui.root.findByType('button').props.onClick();
    });
    assert.equal(ui.root.findAllByType('input')[0].props.value, 'Updated name');
  } finally {
    await act(async () => ui?.unmount());
    overwriteGetLocale(originalLocale);
  }
});

test('an open correction submits the version it was based on if the record changes', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalLocale = getLocale,
    originalFetch = globalThis.fetch;
  overwriteGetLocale(() => 'en');
  const requests: any[] = [];
  globalThis.fetch = async (_url, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return Response.json({ code: -1, message: 'stale' }, { status: 409 });
  };
  const item = {
    id: 'member',
    version: 1,
    name: 'Old name',
    relation: 'child' as const,
    birthDate: null,
  };
  const render = (value: typeof item, company = 'company') => (
    <FamilyCorrectionCandidate
      companyId={company}
      item={value}
      onLockedChange={() => {}}
    />
  );
  let ui!: ReactTestRenderer;
  try {
    await act(async () => {
      ui = create(render(item));
    });
    await act(async () => {
      ui.root.findByType('button').props.onClick();
    });
    await act(async () => {
      ui.root
        .findByType('textarea')
        .props.onChange({ target: { value: 'Correct typo' } });
    });
    await act(async () => {
      ui.update(render({ ...item, version: 2, name: 'Updated name' }));
    });
    await act(async () => {
      ui.root.findByType('form').props.onSubmit({ preventDefault() {} });
    });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].companyId, 'company');
    assert.equal(requests[0].data.memberVersion, 1);
    assert.equal(requests[0].data.proposed.name, 'Old name');
    assert.match(JSON.stringify(ui.toJSON()), /Cancel, reopen family details/);
  } finally {
    await act(async () => ui?.unmount());
    overwriteGetLocale(originalLocale);
    globalThis.fetch = originalFetch;
  }
});

test('an open correction never sends a draft after tenant or member changes', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalLocale = getLocale,
    originalFetch = globalThis.fetch;
  overwriteGetLocale(() => 'en');
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return Response.json({ code: 0, data: { id: 'request', version: 1 } });
  };
  const item = {
    id: 'member',
    version: 1,
    name: 'Old name',
    relation: 'child' as const,
    birthDate: null,
  };
  const render = (company: string, value = item) => (
    <FamilyCorrectionCandidate
      companyId={company}
      item={value}
      onLockedChange={() => {}}
    />
  );
  let ui!: ReactTestRenderer;
  try {
    await act(async () => {
      ui = create(render('company'));
    });
    await act(async () => {
      ui.root.findByType('button').props.onClick();
    });
    await act(async () => {
      ui.root
        .findByType('textarea')
        .props.onChange({ target: { value: 'Correct typo' } });
    });
    await act(async () => {
      ui.update(render('other-company'));
    });
    assert.equal(ui.root.findAllByType('form').length, 0);
    assert.doesNotMatch(JSON.stringify(ui.toJSON()), /Old name|Correct typo/);
    assert.equal(calls, 0);
    await act(async () => {
      ui.update(render('company', { ...item, id: 'another-member' }));
    });
    assert.equal(ui.root.findAllByType('form').length, 0);
    assert.doesNotMatch(JSON.stringify(ui.toJSON()), /Old name|Correct typo/);
    assert.equal(calls, 0);
    assert.equal(ui.root.findAllByProps({ role: 'alert' }).length, 1);
  } finally {
    await act(async () => ui?.unmount());
    overwriteGetLocale(originalLocale);
    globalThis.fetch = originalFetch;
  }
});

test('cancelling a correction discards its unsent edits before reopening', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalLocale = getLocale;
  overwriteGetLocale(() => 'en');
  const item = {
    id: 'member',
    version: 1,
    name: 'Original',
    relation: 'child' as const,
    birthDate: null,
  };
  let ui!: ReactTestRenderer;
  try {
    await act(async () => {
      ui = create(
        <FamilyCorrectionCandidate
          companyId="company"
          item={item}
          onLockedChange={() => {}}
        />
      );
    });
    await act(async () => {
      ui.root.findByType('button').props.onClick();
    });
    await act(async () => {
      ui.root
        .findAllByType('input')[0]
        .props.onChange({ target: { value: 'Unsent name' } });
    });
    await act(async () => {
      ui.root
        .findByType('textarea')
        .props.onChange({ target: { value: 'Unsent reason' } });
    });
    await act(async () => {
      ui.root
        .findAllByType('button')
        .find((v) => v.children.includes('Cancel'))!
        .props.onClick();
    });
    await act(async () => {
      ui.root.findByType('button').props.onClick();
    });
    assert.equal(ui.root.findAllByType('input')[0].props.value, 'Original');
    assert.equal(ui.root.findByType('textarea').props.value, '');
  } finally {
    await act(async () => ui?.unmount());
    overwriteGetLocale(originalLocale);
  }
});
