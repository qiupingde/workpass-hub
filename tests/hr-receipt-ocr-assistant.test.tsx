import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { receiptConfirmationCopy } from '../src/blocks/hr/claims/edit-copy';
import { ReceiptOcrAssistant } from '../src/blocks/hr/claims/receipt-ocr-assistant';
import { receiptOcrCopy } from '../src/blocks/hr/claims/receipt-ocr-copy';

const base = {
  companyId: 'tenant',
  requestId: 'claim',
  currency: 'SGD',
  disabled: false,
  apply: () => {},
};
test('only active linked PNG and JPEG images offer local reading', () => {
  const html = renderToStaticMarkup(
    createElement(ReceiptOcrAssistant, {
      ...base,
      attachments: [
        { id: 'a', mimeType: 'image/png', state: 'active' },
        { id: 'b', mimeType: 'image/jpeg', state: 'active' },
        { id: 'c', mimeType: 'application/pdf', state: 'active' },
        { id: 'd', mimeType: 'image/png', state: 'removed' },
      ],
    })
  );
  assert.equal((html.match(/Read linked image/g) ?? []).length, 2);
  assert.match(html, /not server-verified/);
  assert.equal(
    renderToStaticMarkup(
      createElement(ReceiptOcrAssistant, {
        ...base,
        attachments: [
          { id: 'x', mimeType: 'application/pdf', state: 'active' },
        ],
      })
    ),
    ''
  );
});
test('all supported locales explain that candidates require checking', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'my', 'ta']) {
    for (let i = 0; i < 9; i++) assert.ok(receiptOcrCopy(i, locale));
    assert.ok(receiptConfirmationCopy(locale));
    if (locale !== 'en')
      assert.notEqual(receiptOcrCopy(2, locale), receiptOcrCopy(2, 'en'));
    if (locale !== 'en')
      assert.notEqual(
        receiptConfirmationCopy(locale),
        receiptConfirmationCopy('en')
      );
  }
});

test('switching company, claim or attachment or disabling the editor cancels private image reads', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalFetch = globalThis.fetch;
  const signals: AbortSignal[] = [];
  globalThis.fetch = async (_url, init) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init!.signal as AbortSignal;
      signals.push(signal);
      signal.addEventListener('abort', () =>
        reject(new DOMException('Aborted', 'AbortError'))
      );
    });
  const props = {
    ...base,
    attachments: [{ id: 'image', mimeType: 'image/png', state: 'active' }],
  };
  let renderer!: ReactTestRenderer;
  try {
    await act(async () => {
      renderer = create(createElement(ReceiptOcrAssistant, props));
    });
    const start = async () => {
      const button = renderer.root.findAll(
        (node) =>
          node.type === 'button' && typeof node.props.onClick === 'function'
      )[0];
      await act(async () => button.props.onClick());
    };
    await start();
    assert.equal(signals[0].aborted, false);
    await act(async () => {
      renderer.update(
        createElement(ReceiptOcrAssistant, { ...props, requestId: 'other' })
      );
    });
    assert.equal(signals[0].aborted, true);
    await start();
    assert.equal(signals[1].aborted, false);
    await act(async () => {
      renderer.update(
        createElement(ReceiptOcrAssistant, {
          ...props,
          requestId: 'other',
          disabled: true,
        })
      );
    });
    assert.equal(signals[1].aborted, true);
    await act(async () => {
      renderer.update(
        createElement(ReceiptOcrAssistant, { ...props, requestId: 'other' })
      );
    });
    await start();
    await act(async () => {
      renderer.update(
        createElement(ReceiptOcrAssistant, {
          ...props,
          requestId: 'other',
          companyId: 'other-company',
        })
      );
    });
    assert.equal(signals[2].aborted, true);
    await start();
    await act(async () => {
      renderer.update(
        createElement(ReceiptOcrAssistant, {
          ...props,
          requestId: 'other',
          companyId: 'other-company',
          attachments: [
            { id: 'other-image', mimeType: 'image/png', state: 'active' },
          ],
        })
      );
    });
    assert.equal(signals[3].aborted, true);
  } finally {
    await act(async () => renderer?.unmount());
    globalThis.fetch = originalFetch;
  }
});
