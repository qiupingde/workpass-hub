import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ReassignmentHistoryList } from '../src/blocks/hr/leave-workspace/reassignment-owner-history';
import { supportedLocales } from '../src/config/locale';
import { getLocale, overwriteGetLocale } from '../src/paraglide/runtime.js';
import { hrDictionary } from '../src/server/hr/localized-text';

test('owner history renders attribution, reason and escaped names; labels exist in all locales', () => {
  const before = getLocale;
  try {
    for (const locale of supportedLocales) {
      const dict = hrDictionary(locale);
      for (const suffix of [
        'reassignHistory',
        'reassignHistoryEmpty',
        'reassignHistoryReason',
        'reassignStep',
        'reassignActor',
        'reassignActorUnavailable',
      ])
        assert.ok(dict['hr.leaveManagement.' + suffix], `${locale}:${suffix}`);
    }
    overwriteGetLocale(() => 'zh');
    const output = renderToStaticMarkup(
      createElement(ReassignmentHistoryList, {
        items: [
          {
            step: 1,
            fromName: 'Old <name>',
            toName: 'New person',
            actorName: 'Manager',
            reason: 'Synthetic reason',
            createdAt: 1793750400000,
          },
        ],
      })
    );
    assert.match(output, /审批阶段/);
    assert.match(output, /操作人（当前姓名）/);
    assert.match(output, /Synthetic reason/);
    assert.match(output, /Old &lt;name&gt;/);
    assert.doesNotMatch(output, /<name>/);
  } finally {
    overwriteGetLocale(before);
  }
});
