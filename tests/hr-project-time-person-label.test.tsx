import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  projectTimePersonIdentityState,
  projectTimePersonName,
} from '../src/blocks/hr/workspace/project-time-person-identity';
import { createViewHelpers } from '../src/blocks/hr/workspace/view-helpers';

test('project-time employee button can use the report name without trusting markup or cache', () => {
  const helpers = createViewHelpers({
    search: '',
    personName: () => 'Unavailable',
    siteName: () => '',
    setSource: () => {},
    showPerson: () => {},
  });
  assert.match(
    renderToStaticMarkup(helpers.personButton('person')),
    /Unavailable/
  );
  const html = renderToStaticMarkup(
    helpers.personButton('person', 'Synthetic <worker>')
  );
  assert.match(html, /Synthetic &lt;worker&gt;/);
  assert.doesNotMatch(html, /Unavailable|<worker>/);
});

test('only report responses with verified person fields receive the current-identity notice', () => {
  assert.equal(projectTimePersonIdentityState([], []), 'none');
  assert.equal(
    projectTimePersonIdentityState(
      [{ personName: 'Synthetic', personnelCode: '' }],
      []
    ),
    'current'
  );
  assert.equal(
    projectTimePersonIdentityState([{ personId: 'old-server' }], []),
    'unverified'
  );
  assert.equal(
    projectTimePersonIdentityState(
      [{ personName: 'Synthetic', personnelCode: 'P1' }],
      [{ personId: 'legacy-stale' }]
    ),
    'unverified'
  );
  assert.equal(
    projectTimePersonIdentityState(
      [{ personName: ' ', personnelCode: 'P1' }],
      []
    ),
    'unverified'
  );
  assert.equal(projectTimePersonIdentityState([null], []), 'unverified');
  assert.equal(
    projectTimePersonIdentityState(
      [{ personName: 'Synthetic', personnelCode: {} }],
      []
    ),
    'unverified'
  );
  assert.equal(projectTimePersonName('   '), undefined);
  assert.equal(projectTimePersonName({}), undefined);
  assert.equal(projectTimePersonName('Synthetic'), 'Synthetic');
});
