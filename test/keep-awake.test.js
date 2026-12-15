const test = require('node:test');
const assert = require('node:assert');
const { keepAwakeUrl, startKeepAwake } = require('../keep-awake');

test("uyg'oq ushlash manzili faqat Render'da yoqiladi", () => {
  assert.strictEqual(keepAwakeUrl({}), null);
  assert.strictEqual(keepAwakeUrl({ APP_URL: 'https://a.onrender.com' }), null);
  assert.strictEqual(keepAwakeUrl({ RENDER: 'true', RENDER_EXTERNAL_URL: 'https://a.onrender.com/' }), 'https://a.onrender.com/health');
  assert.strictEqual(keepAwakeUrl({ RENDER: 'true', APP_URL: 'https://b.onrender.com' }), 'https://b.onrender.com/health');
  assert.strictEqual(keepAwakeUrl({ RENDER: 'true', KEEP_AWAKE: '0', APP_URL: 'https://b.onrender.com' }), null);
  assert.strictEqual(keepAwakeUrl({ KEEP_AWAKE: '1', APP_URL: 'http://localhost:3000' }), 'http://localhost:3000/health');
});

test("uyg'oq ushlash: muvaffaqiyat va xato holati yoziladi", async () => {
  let tickFn = null;
  const timers = { setInterval: (fn) => { tickFn = fn; return 1; }, clearInterval: () => {} };
  const log = { log() {}, warn() {} };
  let ok = true;
  const calls = [];
  const fetchFn = async (url, opts) => { calls.push([url, opts.headers['x-keep-awake']]); return { ok, status: ok ? 200 : 503 }; };
  const ka = startKeepAwake({ url: 'https://a.onrender.com/health', fetchFn, log, timers });
  assert.ok(tickFn);
  await tickFn();
  assert.deepStrictEqual(calls[0], ['https://a.onrender.com/health', '1']);
  assert.ok(ka.state.lastOkAt);
  ok = false;
  await tickFn();
  assert.strictEqual(ka.state.failures, 1);
  assert.strictEqual(ka.state.lastError, 'HTTP 503');
  ok = true;
  await tickFn();
  assert.strictEqual(ka.state.failures, 0);
  assert.strictEqual(startKeepAwake({ url: null }).state.enabled, false);
});
