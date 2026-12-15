// Butun bot suhbatini soxta Telegram va soxta sun'iy intellekt bilan sinash.
// Ishga tushirish: npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFlow } = require('../bot/flow');
const { createFileStore } = require('../bot/store');
const { parsePlan, reportItems, mdToHtml } = require('../bot/plan');
const { MENU } = require('../bot/texts');

const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'public', 'exercise-catalog.json'), 'utf8'));

const SAMPLE_PLAN = `Bugun **ko'krak va yelka** ishlaymiz: energiyangiz yaxshi, oxirgi marta oyoq ishlangan.

### 1-bosqich: Qizib olish (8 daqiqa)
#### 1. Yugurish yo'lakchasida tez yurish {treadmill_walk}
- **Vaqt:** 6 daqiqa
### 2-bosqich: Yelka va bo'g'imlarni tayyorlash (~10 daqiqa)
#### 2. Qo'llarni aylantirish {arm_circles}
- **To'plam va takror:** 2 × 15
#### 3. Rezina bilan yelkani tashqariga burish {band_external_rotation}
- **To'plam va takror:** 2 × 12
### 3-bosqich: Yengil vazn bilan texnikani his qilish (~10 daqiqa)
#### 4. Yotib shtangani ko'krakdan itarish — yengil vazn {bench_press}
- **To'plam va takror:** 2 × 12
- **Vazn:** 20 kg
### 4-bosqich: Asosiy mashg'ulot (~85 daqiqa)
#### 5. **Yotib shtangani ko'krakdan itarish** {bench_press}
- **To'plam va takror:** 4 × 8–10
- **Vazn:** 50 kg
- **Dam olish:** 90 soniya
- **Texnika:** kuraklarni birlashtiring
#### 6. Qiya skameykada gantel itarish
- **To'plam va takror:** 3 × 10–12
#### 7. Yelka uchun maxsus aylanma mashq
- **To'plam va takror:** 3 × 12
### 5-bosqich: Tinchlanish va cho'zilish (7 daqiqa)
#### 8. Ko'krakni cho'zish
- **Vaqt:** 2 daqiqa
Keyingi safar asosiy mashqda vaznni 2,5 kg oshiring.`;

function setup({ failFirstPlan = false, botMode } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forma-test-'));
  const store = createFileStore(path.join(dir, 'db.json'));
  const sent = [];
  let msgId = 100;
  const api = {
    sendMessage: async (chatId, text, opts) => { const m = { message_id: ++msgId }; sent.push({ type: 'message', chatId, text, opts }); return m; },
    editMessageReplyMarkup: async (markup, opts) => { sent.push({ type: 'editMarkup', markup, opts }); },
    answerCallbackQuery: async () => {},
    sendChatAction: async () => {},
    deleteMessage: async (chatId, id) => { sent.push({ type: 'delete', chatId, id }); },
    sendMediaGroup: async (chatId, media) => { sent.push({ type: 'media', chatId, media }); },
    sendPhoto: async (chatId, photo, opts) => { sent.push({ type: 'photo', chatId, photo, opts }); },
  };
  const aiCalls = [];
  let failed = false;
  const callAI = async (messages, prompt) => {
    aiCalls.push({ messages, prompt });
    const last = messages[messages.length - 1].content;
    if (/to'liq mashg'ulot rejasini/.test(last)) {
      if (failFirstPlan && !failed) { failed = true; throw new Error('sinov xatosi'); }
      return SAMPLE_PLAN;
    }
    if (/retsept/.test(last)) return "### Tovuqli grechka\n- **Tovuq ko'kragi:** 150 g\n- **Grechka:** 80 g\nJami: 520 kkal, oqsil 45 g.";
    if (/^Holat:/.test(last)) return "Yaxshi ish! Keyingi safar vaznni oshiring.";
    return 'Murabbiy javobi: <tekshiruv> & **muhim**';
  };
  let clock = Date.parse('2026-12-15T09:00:00Z');
  const flow = createFlow({
    api, store, callAI, catalog, systemPrompt: 'TIZIM', appUrl: 'https://forma.example', imgDir: '/tmp',
    reportDelayMin: 120, botMode, now: () => clock, log: { error: () => {} },
  });
  const user = { id: 555, first_name: 'Sinov' };
  const chat = { id: 555, type: 'private' };
  let mid = 1;
  return {
    sent, aiCalls, store, flow,
    advance: (ms) => { clock += ms; },
    setClock: (iso) => { clock = Date.parse(iso); },
    say: (text) => flow.onMessage({ message_id: mid++, from: user, chat, text }),
    photo: (fileId) => flow.onMessage({ message_id: mid++, from: user, chat, photo: [{ file_id: fileId + '_s' }, { file_id: fileId }] }),
    tap: (data, messageId = 1) => flow.onCallback({ id: 'q' + mid++, from: user, data, message: { message_id: messageId, chat } }),
    lastMsg: () => [...sent].reverse().find((x) => x.type === 'message'),
    buttons: (m) => ((m.opts && m.opts.reply_markup && m.opts.reply_markup.inline_keyboard) || []).flat(),
  };
}

async function onboard(t) {
  await t.say('/start');
  await t.say('Aziz');
  await t.tap('ob:g:male');
  await t.say('yigirma');
  assert.match(t.lastMsg().text, /12 dan 90 gacha/);
  await t.say('28');
  await t.say('178');
  await t.say('75,5');
  await t.tap('ob:goal:muscle');
  await t.tap('ob:exp:beginner');
  await t.tap('ob:freq:4');
  await t.tap('ob:act:medium');
}

async function briefAndPlan(t) {
  await t.say(MENU.workout);
  await t.tap('br:e:8');
  await t.tap('br:s:7');
  await t.say('2 kun oldin oyoq');
  await t.tap('br:m:chest');
  await t.tap('br:t:120');
  await t.tap('br:p:none');
}

test('rejani tahlil qilish: bosqichlar, kalitlar, hisobot bandlari', () => {
  const plan = parsePlan(SAMPLE_PLAN, catalog);
  assert.deepStrictEqual(plan.stages.map((s) => s.num), [1, 2, 3, 4, 5]);
  const all = plan.stages.flatMap((s) => s.items);
  assert.strictEqual(all.length, 8);
  assert.strictEqual(all[4].name, "Yotib shtangani ko'krakdan itarish");
  assert.strictEqual(all[4].key, 'bench_press');
  assert.strictEqual(all[5].key, 'incline_dumbbell_press', 'kalitsiz bo\'lsa ham nom bo\'yicha topiladi');
  assert.strictEqual(all[6].key, '', "katalogda yo'q mashq");
  const items = reportItems(plan);
  assert.strictEqual(items[0].name, "Qizib olish va bo'g'imlarni tayyorlash");
  assert.strictEqual(items[0].target, '3 ta mashq');
  assert.strictEqual(items.length, 5, "qizib olish + 4 ta asosiy, cho'zilish kirmaydi");
  assert.ok(!mdToHtml('A {bench_press} <b>').includes('{'), 'kalit ko\'rinmaydi');
});

test("to'liq yo'l: tanishuv → so'rov → reja → eslatma → hisobot", async () => {
  const t = setup();
  await onboard(t);
  const done = t.lastMsg();
  assert.match(done.text, /Profilingiz tayyor/);
  assert.match(done.text, /kkal/);
  const prof = (await t.store.get('tg_555')).profile;
  assert.deepStrictEqual([prof.name, prof.age, prof.weight, prof.weeklyFrequency], ['Aziz', 28, 75.5, 4]);

  await briefAndPlan(t);
  const req = t.aiCalls.find((c) => /to'liq mashg'ulot rejasini/.test(c.messages.at(-1).content));
  assert.ok(req, "reja so'raldi");
  assert.match(req.messages.at(-1).content, /vaqt=120 daqiqa/);
  assert.match(req.messages.at(-1).content, /bugungi mushak guruhi=Ko'krak/);
  const instr = req.messages.find((m) => /REJA FORMATI/.test(m.content)).content;
  assert.match(instr, /Umumiy vaqt: 120 daqiqa\. Qizib olish 5–10 daqiqa/);
  assert.match(instr, /bench_press — Yotib shtangani/);

  const stageMsgs = t.sent.filter((x) => x.type === 'message' && /🔹/.test(x.text));
  assert.strictEqual(stageMsgs.length, 5, '5 ta bosqich xabari');
  const allButtons = stageMsgs.flatMap((m) => t.buttons(m));
  const bench = allButtons.find((b) => /5\. Yotib shtangani/.test(b.text));
  assert.strictEqual(bench.url, 'https://www.youtube.com/watch?v=XUeE5cTzsfo');
  assert.ok(allButtons.some((b) => b.callback_data === 'img:bench_press'), 'rasm tugmasi');
  const unknown = allButtons.find((b) => /7\. Yelka uchun/.test(b.text));
  assert.match(unknown.url, /youtube\.com\/results\?search_query=/);
  assert.ok(!stageMsgs.some((m) => m.text.includes('{')), "xizmat kalitlari ko'rinmaydi");
  assert.match(t.lastMsg().text, /16:15/, 'eslatma vaqti: 09:00Z +2s15d = Toshkent 16:15');
  assert.ok(t.sent.some((x) => x.type === 'delete'), '"tuzyapman" xabari o\'chiriladi');

  await t.tap('img:bench_press');
  const media = t.sent.filter((x) => x.type === 'media').at(-1);
  assert.strictEqual(media.media[0].media, 'https://forma.example/ex-img/bench_press-0.jpg');

  // eslatma vaqti kelmagan
  const before = t.sent.length;
  await t.flow.tick();
  assert.strictEqual(t.sent.length, before);
  t.advance(136 * 60000);
  await t.flow.tick();
  const ask = t.lastMsg();
  assert.match(ask.text, /Mashg'ulot qanday o'tdi/);
  assert.match(ask.text, /1\. Qizib olish va bo'g'imlarni tayyorlash — 3 ta mashq/);
  const planId = (await t.store.get('tg_555')).todayPlan.id;
  assert.ok(t.buttons(ask).some((b) => b.callback_data === `rp:s:partial:${planId}`));
  await t.flow.tick();
  assert.strictEqual(t.lastMsg(), ask, 'eslatma ikki marta yuborilmaydi');

  await t.tap(`rp:s:partial:${planId}`);
  assert.match(t.lastMsg().text, /Bajarganlaringizni belgilang/);
  await t.tap('rp:t:0', 77);
  await t.tap('rp:t:2', 77);
  const edit = t.sent.filter((x) => x.type === 'editMarkup' && x.markup.inline_keyboard.length).at(-1);
  assert.match(edit.markup.inline_keyboard[0][0].text, /^✅/);
  assert.match(edit.markup.inline_keyboard[1][0].text, /^⬜/);
  await t.tap('rp:x');
  await t.say('Planka 3 × 1 daqiqa');
  assert.match(t.lastMsg().text, /Qo'shimcha: Planka/);
  await t.tap('rp:n');
  assert.match(t.lastMsg().text, /his qildingiz/);
  await t.tap('rp:f:4');
  await t.say("Oxirgi to'plamda kuch yetmadi");
  const u = await t.store.get('tg_555');
  const r = u.reports.at(-1);
  assert.strictEqual(r.status, 'partial');
  assert.deepStrictEqual(r.exercises.map((e) => e.done), [true, false, true, false, false]);
  assert.strictEqual(r.extras[0].name, 'Planka 3 × 1 daqiqa');
  assert.strictEqual(r.feeling, 4);
  assert.strictEqual(r.note, "Oxirgi to'plamda kuch yetmadi");
  assert.ok(u.todayPlan.reportedAt);
  assert.strictEqual(r.feedback, 'Yaxshi ish! Keyingi safar vaznni oshiring.');
  assert.match(t.sent.filter((x) => x.type === 'message').at(-2).text, /Hisobot qabul qilindi[\s\S]*2\/5[\s\S]*🔥 1 kun/);
  assert.match(t.lastMsg().text, /Murabbiy fikri/);

  await t.say(MENU.report);
  assert.match(t.lastMsg().text, /allaqachon qabul qilingan/);
});

test("hisobot: «hammasini bajardim» va «bajarmadim» yo'llari", async () => {
  const t = setup();
  await onboard(t);
  await briefAndPlan(t);
  let id = (await t.store.get('tg_555')).todayPlan.id;
  await t.say(MENU.report);
  await t.tap(`rp:s:done:${id}`);
  await t.tap('rp:f:5');
  await t.tap('rp:sk');
  let r = (await t.store.get('tg_555')).reports.at(-1);
  assert.strictEqual(r.status, 'done');
  assert.ok(r.exercises.every((e) => e.done));

  await briefAndPlan(t);
  id = (await t.store.get('tg_555')).todayPlan.id;
  await t.say('/hisobot');
  await t.tap(`rp:s:skipped:${id}`);
  assert.match(t.lastMsg().text, /Sababi nima edi/);
  await t.say('Vaqtim bo\'lmadi');
  r = (await t.store.get('tg_555')).reports.at(-1);
  assert.strictEqual(r.status, 'skipped');
  assert.strictEqual(r.note, "Vaqtim bo'lmadi");
});

test("ovqatlanish, retsept, o'lchamlar va solishtirish", async () => {
  const t = setup();
  await onboard(t);
  await t.say(MENU.food);
  assert.match(t.lastMsg().text, /kkal[\s\S]*Oqsil: 151 g/);
  await t.tap('nu:recipe');
  await t.say('tovuq, grechka, pomidor');
  const rc = t.aiCalls.at(-1).messages.at(-1).content;
  assert.match(rc, /kkal/);
  assert.match(rc, /tovuq, grechka/);
  assert.match(t.lastMsg().text, /<b>Tovuqli grechka<\/b>/);

  await t.say(MENU.measure);
  assert.match(t.lastMsg().text, /Hali o'lcham kiritilmagan/);
  await t.tap('m:new');
  await t.say('80');
  await t.say('abc');
  assert.match(t.lastMsg().text, /1 dan 400 gacha/);
  await t.say('86');
  for (let i = 0; i < 4; i++) await t.tap('m:skip');
  assert.match(t.lastMsg().text, /rasm yuboring/);
  await t.photo('FILE_A');
  assert.match(t.lastMsg().text, /1 ta rasm/);
  await t.tap('m:done');
  t.advance(30 * 86400000);
  await t.say(MENU.measure);
  await t.tap('m:new');
  await t.say('78');
  await t.say('82,5');
  for (let i = 0; i < 4; i++) await t.tap('m:skip');
  await t.photo('FILE_B');
  await t.tap('m:done');
  const u = await t.store.get('tg_555');
  assert.strictEqual(u.profile.weight, 78, "profil vazni yangilanadi");
  await t.say(MENU.measure);
  await t.tap('m:cmp');
  const cmp = t.lastMsg().text;
  assert.match(cmp, /30 kun/);
  assert.match(cmp, /Vazn: 80 → 78 kg \(-2\)/);
  assert.match(cmp, /Bel: 86 → 82\.5 sm \(-3\.5\)/);
  const media = t.sent.filter((x) => x.type === 'media').at(-1);
  assert.deepStrictEqual(media.media.map((m) => m.media), ['FILE_A', 'FILE_B']);
});

test('erkin savol, eskirgan tugma, xatodan keyin qayta urinish', async () => {
  const t = setup({ failFirstPlan: true });
  await t.tap('ob:g:male');
  assert.match(t.lastMsg().text, /eskirgan/);
  await onboard(t);
  await t.say('Oqsilni qachon ichish kerak?');
  assert.strictEqual(t.lastMsg().text, 'Murabbiy javobi: &lt;tekshiruv&gt; &amp; <b>muhim</b>');

  await briefAndPlan(t);
  assert.match(t.lastMsg().text, /javob bera olmadi/);
  assert.strictEqual(t.buttons(t.lastMsg())[0].callback_data, 'br:retry');
  await t.tap('br:retry');
  assert.match(t.lastMsg().text, /o'zim so'rayman/);

  // so'rov o'rtasida menyu tugmasi bosilsa, so'rov to'xtaydi
  await t.say(MENU.workout);
  await t.say(MENU.profile);
  assert.match(t.lastMsg().text, /Aziz/);
  assert.strictEqual((await t.store.get('tg_555')).session, null);
});

test("barcha xabarlar o'zbek tilida (kirill harflari va inglizcha so'zlar yo'q)", async () => {
  const t = setup();
  await onboard(t);
  await briefAndPlan(t);
  await t.say(MENU.food);
  await t.say(MENU.measure);
  await t.say(MENU.profile);
  await t.say('/yordam');
  // Foydalanuvchiga ko'rinadigan matnlar: xabar va tugma yozuvlari (ichki kodlar emas).
  const texts = t.sent.filter((x) => x.type === 'message').flatMap((x) => {
    const rm = (x.opts && x.opts.reply_markup) || {};
    const btns = [...(rm.inline_keyboard || []), ...(rm.keyboard || [])].flat().map((b) => b.text);
    return [x.text.replace(/<[^>]+>/g, ''), ...btns];
  });
  for (const s of texts) {
    assert.ok(!/[а-яё]/i.test(s), `kirill harfi: ${s.slice(0, 80)}`);
    assert.ok(!/\b(coach|workout|AI|plan|report|ok|menu|demo)\b/i.test(s), `inglizcha so'z: ${s.slice(0, 120)}`);
  }
});

test("mashg'ulot kuni eslatmasi: vaqt, takrorlanmaslik, keyinroq, ko'chirish, dam olish", async () => {
  const t = setup({ botMode: 'app' });
  await onboard(t);
  // Jadval: dushanba, chorshanba, juma — soat 09:00 (Toshkent)
  await t.store.update('tg_555', (u) => { u.profile.schedule = { days: [1, 3, 5], time: '09:00', enabled: true }; });
  const reminders = () => t.sent.filter((x) => x.type === 'message' && /mashg'ulot (kuni|bor)/.test(x.text));

  t.setClock('2026-12-16T03:00:00Z'); // chorshanba 08:00 — hali erta
  await t.flow.tick();
  assert.strictEqual(reminders().length, 0);

  t.setClock('2026-12-16T04:01:00Z'); // chorshanba 09:01
  await t.flow.tick();
  assert.strictEqual(reminders().length, 1);
  const r1 = reminders()[0];
  assert.match(r1.text, /Aziz, bugun mashg'ulot kuni!/);
  assert.match(r1.text, /Du, Ch, Ju/);
  const btns = t.buttons(r1);
  assert.deepStrictEqual(btns[0].web_app, { url: 'https://forma.example' });
  assert.deepStrictEqual(btns.slice(1).map((b) => b.callback_data), ['rm:snooze', 'rm:move', 'rm:rest']);
  assert.ok(!/[\u0400-\u04FF]/.test(r1.text + btns.map((b) => b.text).join('')));

  await t.flow.tick(); // bir kunda bir marta
  assert.strictEqual(reminders().length, 1);

  await t.tap('rm:snooze');
  assert.match(t.lastMsg().text, /soat 10:01 da yana eslataman/);
  t.advance(30 * 60000);
  await t.flow.tick();
  assert.strictEqual(reminders().length, 1);
  t.advance(31 * 60000);
  await t.flow.tick();
  assert.strictEqual(reminders().length, 2);
  assert.match(reminders()[1].text, /eslatib qo'yaman: bugun mashg'ulot bor/);

  await t.tap('rm:move');
  assert.match(t.lastMsg().text, /ertaga — payshanba kuniga ko'chirildi/);
  t.setClock('2026-12-17T04:05:00Z'); // payshanba — jadvalda yo'q, lekin ko'chirilgan
  await t.flow.tick();
  assert.strictEqual(reminders().length, 3);
  assert.match(reminders()[2].text, /ko'chirilgan mashg'ulot kuni/);

  t.setClock('2026-12-18T04:05:00Z'); // juma
  await t.flow.tick();
  assert.strictEqual(reminders().length, 4);
  await t.tap('rm:rest');
  assert.match(t.lastMsg().text, /Keyingi mashg'ulot: dushanba, soat 09:00/);

  t.setClock('2026-12-19T04:05:00Z'); // shanba — dam olish kuni
  await t.flow.tick();
  assert.strictEqual(reminders().length, 4);

  t.setClock('2026-12-23T17:30:00Z'); // chorshanba 22:30 — kechasi yubormaydi
  await t.flow.tick();
  assert.strictEqual(reminders().length, 4);

  // Bugun reja allaqachon olingan bo'lsa eslatmaydi
  t.setClock('2026-12-25T03:30:00Z'); // juma 08:30
  await t.store.update('tg_555', (u) => { u.todayPlan = { id: 'x1', createdAt: new Date(Date.parse('2026-12-25T03:20:00Z')).toISOString(), exercises: [] }; });
  t.setClock('2026-12-25T04:05:00Z');
  await t.flow.tick();
  assert.strictEqual(reminders().length, 4);

  // O'chirilgan bo'lsa eslatmaydi
  await t.store.update('tg_555', (u) => { u.profile.schedule.enabled = false; u.todayPlan = null; });
  t.setClock('2026-12-28T04:05:00Z'); // dushanba
  await t.flow.tick();
  assert.strictEqual(reminders().length, 4);
});

test("jadval: chastotaga qarab standart kunlar", () => {
  const SCH = require('../bot/schedule');
  assert.deepStrictEqual(SCH.defaultDays(3), [1, 3, 5]);
  assert.deepStrictEqual(SCH.defaultDays(2), [2, 5]);
  assert.deepStrictEqual(SCH.effectiveSchedule({ weeklyFrequency: 4 }), { days: [1, 2, 4, 5], time: '09:00', enabled: true });
  assert.strictEqual(SCH.daysLabel([1, 3, 5]), 'Du, Ch, Ju');
  assert.strictEqual(SCH.nextTrainingDate({ days: [1, 3, 5] }, '2026-12-18'), '2026-12-21');
});
