// The panel follows the workspace Orca focuses.
// Run with PLAYWRIGHT_MODULE=/absolute/path/to/playwright/index.mjs node tests/follow-check.mjs
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
const root = fileURLToPath(new URL('../', import.meta.url)).replace(/\/$/, '');
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    res.setHeader('Content-Type', path.endsWith('.mjs') ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html');
    res.end(await readFile(root + path));
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript({ content: await readFile(root + '/tests/ui-fixture.js', 'utf8') });
  await page.addInitScript(() => {
    // Three local workspaces; __focused is the one Orca focuses, and __focus(id) sends Orca's workspace.changed.
    window.__focused = 'two';
    const workspaces = ['one', 'two', 'three'].map(id => ({ id, name: 'main', branch: 'main', path: '/example/' + id }));
    const original = window.orca.plugin.request;
    window.orca.plugin.request = async (name, input, options) => {
      if (name !== 'workspaces') return original(name, input, options);
      __requests.push({ name, input });
      return { workspaces, selectedId: workspaces.some(w => w.id === window.__focused) ? window.__focused : null, remoteCount: 0 };
    };
    window.orca.on = (event, handler) => { if (event === 'workspace.changed') window.__changed = handler; };
    window.__focus = (id, terminals = []) => {
      window.__focused = id;
      window.__changed({ context: id && { workspaceId: id, branch: 'main', displayName: 'main', terminals } });
    };
  });
  const value = () => page.locator('#workspace').inputValue();
  const shows = id => page.waitForFunction(id => document.querySelector('#workspace').value === id && !document.querySelector('#refresh').disabled, id);
  const stays = async (id, message) => { await page.waitForTimeout(150); assert.equal(await value(), id, message); };

  await page.goto('http://127.0.0.1:' + server.address().port + '/src/panel.html');
  await shows('two');
  const loads = () => page.evaluate(() => __requests.filter(r => r.name === 'workspaces').length);
  const before = await loads();
  await page.evaluate(() => __focus('two'));
  await stays('two');
  assert.equal(await loads(), before, 'the first event, the current workspace, does not reload');

  await page.locator('#workspace').selectOption('one'); await shows('one');
  await page.evaluate(() => __focus('two', [{ id: 't1' }]));
  await stays('one', 'a terminal change in the same workspace keeps the chosen repository');
  await page.locator('#refresh').click(); await shows('one');

  await page.evaluate(() => __focus('three')); await shows('three');
  await page.evaluate(() => __focus(null));
  await stays('three', 'no focused workspace keeps the repository');
  await page.evaluate(() => __focus('remote-only'));
  await stays('three', 'a workspace the panel cannot show keeps the repository');

  await page.locator('#settings').click(); await page.waitForSelector('#settings-page:not([hidden])');
  await page.evaluate(() => __focus('one'));
  await stays('three', 'no switch under open settings');
  await page.locator('#settings-close').click(); await page.waitForSelector('#settings-page', { state: 'hidden' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await shows('one');

  assert.deepEqual(await page.evaluate(() => __errors), []);
  console.log('follows the focused workspace: startup, switches, chosen repository, Refresh, no focus, unlisted and settings passed');
} finally { await browser.close(); server.close(); }
