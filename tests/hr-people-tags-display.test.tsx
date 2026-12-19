import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Children, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { createPeople } from '../src/blocks/hr/workspace/people';

test('people list distinguishes an empty category from unavailable category access', () => {
  let allowed = true;
  let tags: any[] = [];
  const view = createPeople({
    can: (permission: string) => permission === 'tag.read' && allowed,
    w: { company: { id: 'company' }, tags: [] },
    tagFilter: [],
    personTags: () => tags,
    search: '',
  } as any);
  const columns = () => {
    const panel = view.renderPeople();
    const list = Children.toArray(panel.props.children).find(
      (child: any) => isValidElement(child) && (child.props as any)?.columns
    ) as any;
    return list.props.columns;
  };
  const withAccess = columns();
  assert.equal(withAccess.length, 8);
  assert.equal(withAccess[2].cell({ id: 'worker' }), '—');
  tags = [{ id: 'tag', name: 'Welder', color: '#125F65' }];
  assert.match(
    renderToStaticMarkup(withAccess[2].cell({ id: 'worker' })),
    /Welder/
  );
  allowed = false;
  assert.equal(columns().length, 7);
});
