// Bepul Render serveri 15 daqiqa tashqaridan so'rov kelmasa uxlab qoladi.
// Server o'zining ochiq manziliga har 10 daqiqada murojaat qiladi — bu tashqi so'rov hisoblanadi
// va server uyg'oq turadi (eslatmalar vaqtida ketadi, birinchi javob kutilmaydi).

function keepAwakeUrl(env = process.env) {
  if (env.KEEP_AWAKE === '0') return null;
  const onRender = env.RENDER === 'true' || env.KEEP_AWAKE === '1';
  if (!onRender) return null;
  const base = env.KEEP_AWAKE_URL || env.RENDER_EXTERNAL_URL || env.APP_URL;
  if (!base || !/^https?:\/\//.test(base)) return null;
  return `${base.replace(/\/$/, '')}/health`;
}

function startKeepAwake({ url, intervalMs = 10 * 60 * 1000, fetchFn = fetch, log = console, timers = { setInterval, clearInterval } } = {}) {
  const state = { enabled: Boolean(url), lastOkAt: null, lastError: null, failures: 0 };
  if (!url) return { state, stop() {} };

  async function ping() {
    try {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(60 * 1000), headers: { 'x-keep-awake': '1' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (state.failures > 0) log.log("Uyg'oq ushlash yana ishlayapti.");
      state.lastOkAt = new Date().toISOString();
      state.lastError = null;
      state.failures = 0;
    } catch (err) {
      state.failures += 1;
      state.lastError = err.message;
      if (state.failures === 1 || state.failures % 6 === 0) log.warn("Uyg'oq ushlash so'rovi o'tmadi:", err.message);
    }
  }

  const id = timers.setInterval(ping, intervalMs);
  if (id && typeof id.unref === 'function') id.unref();
  log.log(`Server o'zini har ${Math.round(intervalMs / 60000)} daqiqada uyg'oq ushlaydi.`);
  return { state, ping, stop: () => timers.clearInterval(id) };
}

module.exports = { keepAwakeUrl, startKeepAwake };
