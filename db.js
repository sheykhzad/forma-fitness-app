// Ma'lumotlar ombori: barcha foydalanuvchilar xotirada turadi, o'zgarishlar fonda saqlanadi.
// DATABASE_URL bo'lsa — Postgres (masalan, Neon bepul bazasi), aks holda — data/db.json fayli.
// Bepul Render har yangilanishda faylni o'chiradi, shuning uchun jonli serverda DATABASE_URL kerak.

const fs = require('fs');
const path = require('path');

// Neon'dan ko'pincha ".env" yoki "psql" ko'rinishida nusxalanadi — toza manzilni ajratib olamiz.
function cleanDatabaseUrl(value) {
  if (!value) return value;
  let v = String(value).trim();
  const m = v.match(/postgres(?:ql)?:\/\/[^\s'"]+/);
  if (m) v = m[0];
  return v;
}

function describeUrl(url) {
  try { const u = new URL(url); return u.host; } catch { return 'noma\'lum'; }
}

function createDB({ databaseUrl: rawUrl, filePath, log = console, flushDelayMs = 400, poolFactory } = {}) {
  const state = { users: {} };
  const saved = new Map(); // key → oxirgi saqlangan JSON (faqat o'zgarganlar yoziladi)
  let ready = false;
  let timer = null;
  let flushing = Promise.resolve();
  let pool = null;
  const databaseUrl = cleanDatabaseUrl(rawUrl);
  const kind = databaseUrl ? 'postgres' : 'file';

  async function init() {
    if (kind === 'postgres') {
      if (!poolFactory && !/^postgres(ql)?:\/\//.test(databaseUrl)) {
        throw new Error("DATABASE_URL noto'g'ri: u postgresql:// bilan boshlanadigan manzil bo'lishi kerak");
      }
      if (!poolFactory) log.log(`Postgres bazasiga ulanilmoqda: ${describeUrl(databaseUrl)}`);
      if (poolFactory) {
        pool = poolFactory();
      } else {
        const { Pool } = require('pg');
        pool = new Pool({ connectionString: databaseUrl, ssl: { rejectUnauthorized: false }, max: 3 });
      }
      await pool.query(`CREATE TABLE IF NOT EXISTS forma_users (
        key TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
      const { rows } = await pool.query('SELECT key, data FROM forma_users');
      for (const row of rows) {
        state.users[row.key] = row.data;
        saved.set(row.key, JSON.stringify(row.data));
      }
      // Eski fayldagi ma'lumotlar bo'lsa, bir marta bazaga ko'chiriladi.
      if (!rows.length && filePath && fs.existsSync(filePath)) {
        try {
          const old = JSON.parse(fs.readFileSync(filePath, 'utf8'));
          Object.assign(state.users, old.users || {});
          if (Object.keys(state.users).length) log.log(`Fayldan ${Object.keys(state.users).length} ta foydalanuvchi bazaga ko'chirildi.`);
        } catch { /* fayl buzilgan bo'lsa e'tiborsiz */ }
      }
    } else if (filePath) {
      try {
        const old = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        Object.assign(state.users, old.users || {});
      } catch { /* fayl hali yo'q */ }
      for (const [k, v] of Object.entries(state.users)) saved.set(k, JSON.stringify(v));
    }
    ready = true;
    if (kind === 'postgres') await flush();
    log.log(`Ma'lumotlar ombori: ${kind === 'postgres' ? 'Postgres' : 'fayl'}, ${Object.keys(state.users).length} ta foydalanuvchi.`);
  }

  async function writeOut() {
    const changed = [];
    for (const [key, user] of Object.entries(state.users)) {
      const json = JSON.stringify(user);
      if (saved.get(key) !== json) changed.push([key, json]);
    }
    if (!changed.length) return;
    if (kind === 'postgres') {
      for (const [key, json] of changed) {
        await pool.query(
          `INSERT INTO forma_users (key, data, updated_at) VALUES ($1, $2::jsonb, now())
           ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
          [key, json],
        );
        saved.set(key, json);
      }
    } else {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = filePath + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(state));
      fs.renameSync(tmp, filePath);
      for (const [key, json] of changed) saved.set(key, json);
    }
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    flushing = flushing.then(writeOut).catch((err) => {
      log.error('Ma\'lumotlarni saqlashda xato:', err.message);
      schedule(5000); // keyinroq qayta urinadi
    });
    return flushing;
  }

  function schedule(delay = flushDelayMs) {
    if (!timer) timer = setTimeout(flush, delay);
  }

  // Server kodi uchun: bir xil xotiradagi obyekt qaytariladi.
  function read() { return state; }
  function write(db) {
    if (db && db !== state && db.users) state.users = db.users;
    schedule();
  }

  return {
    kind, init, flush, read, write, isReady: () => ready,
    close: async () => { await flush(); if (pool && pool.end) await pool.end(); },
  };
}

module.exports = { createDB, cleanDatabaseUrl };
