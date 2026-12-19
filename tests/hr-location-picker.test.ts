import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  locationIssue,
  LocationPicker,
} from '../src/components/hr/location-picker';
import {
  decodeLocation,
  encodeLocation,
} from '../src/components/hr/record-form';

// Server-side render only: no Google Maps script, key or network is involved.
const labels = Object.fromEntries(
  [
    'address',
    'latitude',
    'longitude',
    'search',
    'searchButton',
    'searchEmpty',
    'help',
    'unavailable',
    'loading',
    'outside',
    'incomplete',
    'clear',
    'region',
  ].map((k) => [k, `label:${k}`])
) as any;
const render = (value: any, apiKey = '') =>
  renderToStaticMarkup(
    createElement(LocationPicker, {
      value,
      onChange: () => {},
      labels,
      apiKey,
    })
  );

test('without a Maps key the address and coordinates stay editable by hand', () => {
  const html = render({
    address: '1 Synthetic Road',
    latitude: '1.3',
    longitude: '103.8',
  });
  assert.match(html, /label:unavailable/);
  assert.doesNotMatch(html, /label:searchButton/);
  assert.doesNotMatch(html, /role="region"/);
  assert.match(html, /value="1 Synthetic Road"/);
  assert.match(html, /value="1.3"/);
  assert.match(html, /value="103.8"/);
  assert.doesNotMatch(html, /role="alert"/);
});

test('with a key the map container and search render while the script loads', () => {
  const html = render(
    { address: '', latitude: '', longitude: '' },
    'synthetic-browser-key'
  );
  assert.match(html, /role="region"/);
  assert.match(html, /label:loading/);
  assert.match(html, /label:searchButton/);
  // The key is only used by the browser loader, never rendered into markup.
  assert.doesNotMatch(html, /synthetic-browser-key/);
});

test('typed points outside Singapore or half-filled are flagged before saving', () => {
  const v = (latitude: string, longitude: string) => ({
    address: '',
    latitude,
    longitude,
  });
  assert.equal(locationIssue(v('', '')), null);
  assert.equal(locationIssue(v('1.3521', '103.8198')), null);
  assert.equal(locationIssue(v('1.3', '')), 'incomplete');
  assert.equal(locationIssue(v('103.8198', '1.3521')), 'outside');
  assert.equal(locationIssue(v('0', '0')), 'outside');
  assert.equal(locationIssue(v('1e0', '103.8')), 'outside');
  assert.match(render(v('103.8198', '1.3521')), /label:outside/);
});

test('the record-form location value round-trips and tolerates bad input', () => {
  const value = { address: 'A "quoted" road', latitude: '1.3', longitude: '' };
  assert.deepEqual(decodeLocation(encodeLocation(value)), value);
  assert.deepEqual(decodeLocation('not json'), {
    address: '',
    latitude: '',
    longitude: '',
  });
});
