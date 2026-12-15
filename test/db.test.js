// Ma'lumotlar omborini sinash: fayl va (soxta) Postgres.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDB } = require('../db');
const { createMemoryStore } = require('../bot/store');

const quiet = { log: () => {}, error: () => {} };

test("fayl ombori: saqlanadi va qayta yuklanadi", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'forma-db-')), 'db.json');
  const a = createDB({ filePath: file, log: quiet });
  await a.init();
  const db = a.read();
  db.users.tg_1 = { profile: { name: 'Ali', schedule: { days: [1, 3, 5] } } };
  a.write(db);
  const store = createMemoryStore(a);
  await store.update('tg_2', (u) => { u.profile = { name: 'Vali' }; });
  await a.flush();

  const b = createDB({ filePath: file, log: quiet });
  await b.init();
  assert.deepStrictEqual(b.read().users.tg_1.profile.schedule.days, [1, 3, 5]);
  assert.strictEqual(b.read().users.tg_2.profile.name, 'Vali');
  assert.deepStrictEqual(await createMemoryStore(b).keys(), ['tg_1', 'tg_2']);
});

test("Postgres ombori: jadval yaratiladi, faqat o'zgargan foydalanuvchilar yoziladi", async () => {
  const rowsInDb = new Map([['tg_9', { profile: { name: 'Eski' } }]]);
  const queries = [];
  const fakePool = {
    async query(sql, params) {
      queries.push(sql.trim().split(/\s+/).slice(0, 2).join(' '));
      if (/^SELECT/.test(sql.trim())) return { rows: [...rowsInDb].map(([key, data]) => ({ key, data })) };
      if (/^INSERT/.test(sql.trim())) rowsInDb.set(params[0], JSON.parse(params[1]));
      return { rows: [] };
    },
    async end() {},
  };
  const d = createDB({ databaseUrl: 'postgres://sinov', log: quiet, poolFactory: () => fakePool });
  await d.init();
  assert.strictEqual(d.kind, 'postgres');
  assert.strictEqual(d.read().users.tg_9.profile.name, 'Eski');
  assert.deepStrictEqual(queries.slice(0, 2), ['CREATE TABLE', 'SELECT key,']);

  const store = createMemoryStore(d);
  await store.update('tg_10', (u) => { u.profile = { name: 'Yangi' }; });
  await d.flush();
  const inserts = queries.filter((q) => q.startsWith('INSERT'));
  assert.strictEqual(inserts.length, 1); // tg_9 o'zgarmagan — qayta yozilmaydi
  assert.strictEqual(rowsInDb.get('tg_10').profile.name, 'Yangi');
  assert.strictEqual(rowsInDb.get('tg_10').reports.length, 0);

  await store.update('tg_9', (u) => { u.profile.name = 'Yangilangan'; });
  await d.close();
  assert.strictEqual(rowsInDb.get('tg_9').profile.name, 'Yangilangan');
});

test("DATABASE_URL: .env va psql ko'rinishidan toza manzil ajratiladi", () => {
  const { cleanDatabaseUrl } = require('../db');
  const url = 'postgresql://u:p@ep-x-pooler.us-west-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require';
  assert.strictEqual(cleanDatabaseUrl(url), url);
  assert.strictEqual(cleanDatabaseUrl(`DATABASE_URL=${url}`), url);
  assert.strictEqual(cleanDatabaseUrl(`DATABASE_URL="${url}"`), url);
  assert.strictEqual(cleanDatabaseUrl(`psql '${url}'`), url);
  assert.strictEqual(cleanDatabaseUrl(`  ${url}\n`), url);
});
