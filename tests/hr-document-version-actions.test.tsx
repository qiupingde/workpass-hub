import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { createSourceActions } from '../src/blocks/hr/workspace/source-actions';

test('only the latest document version offers replacement from its detail', () => {
  const documents = [
    { id: 'old', kind: 'insurance', supersedesId: null },
    { id: 'latest', kind: 'insurance', supersedesId: 'old' },
  ];
  const render = (id: string, writable = true) =>
    renderToStaticMarkup(
      createSourceActions({
        source: { type: 'document', id },
        people: [],
        applications: [],
        w: { documents },
        can: (permission: string) =>
          writable && permission === 'documents.write',
        documentUrl: () => '/synthetic',
      } as any).sourceActions()
    );
  assert.doesNotMatch(render('old'), /<button/);
  assert.match(render('latest'), /<button/);
  assert.doesNotMatch(render('latest', false), /<button/);
});
