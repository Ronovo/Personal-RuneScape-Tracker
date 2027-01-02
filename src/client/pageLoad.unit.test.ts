/// <reference types="node" />
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './pageHarness.test.js';
import { loadPageData } from './pageLoad.js';

test('a crash while drawing is thrown, not put on the status line as if the load had failed', async () => {
  const page = loadPage('index.html', { routes: { 'GET /api/anything': { body: { rows: [] } } } });
  const statusEl = page.window.document.createElement('p');
  const load = loadPageData({
    url: '/api/anything',
    statusEl,
    isCurrent: () => true,
    loadingText: 'Loading...',
    errorText: 'Failed to load',
    render: () => {
      throw new TypeError('Cannot read properties of undefined');
    },
  });
  await assert.rejects(load, TypeError);
  assert.deepEqual([statusEl.textContent, statusEl.classList.contains('error')], ['', false]);
});
