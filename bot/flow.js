// Forma botining butun suhbat mantig'i (faqat o'zbek tilida).
// Telegram'ga bog'liq emas: `api` obyekti orqali xabar yuboradi, shu sababli sinovda soxta `api` bilan tekshiriladi.
const crypto = require('crypto');
const path = require('path');
const {
  MENU, MAIN_KEYBOARD, GOALS, EXPERIENCE, ACTIVITY, GENDER, MUSCLES, TIMES, SLEEP, FEELINGS,
  T, STATUS, MEASURE_FIELDS, fmtTime, fmtDate,
} = require('./texts');
const {
  escapeHtml, mdToHtml, splitMessage, parsePlan, stageHtml, stageKeyboard, reportItems,
  nutritionTargets, workoutInstruction,
} = require('./plan');

const SCH = require('./schedule');

const REPORT_FEEDBACK_PROMPT =
  "Siz Forma murabbiyisiz. Foydalanuvchi bugungi mashg'ulot hisobotini yubordi. 3-4 qisqa gapda javob bering: " +
  "1) natijani halol baholang, 2) bitta aniq tavsiya bering (keyingi mashg'ulot, tiklanish yoki ovqatlanish), " +
  "3) og'riq aytilgan bo'lsa ehtiyot choralarini eslating. Faqat o'zbek tilida, chet so'z va jargonlarsiz. Sarlavha va ro'yxat ishlatmang.";

const MEASURE_ASK_ORDER = MEASURE_FIELDS; // weight, waist, chest, hips, arm, thigh

function ik(rows) {
  return { reply_markup: { inline_keyboard: rows } };
}
function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
function parseNum(text, min, max) {
  const v = Number(String(text).replace(',', '.').replace(/[^\d.]/g, ''));
  return Number.isFinite(v) && v >= min && v <= max ? Math.round(v * 10) / 10 : null;
}
function tashkentDay(ms) {
  const d = new Date(ms + 5 * 3600 * 1000);
  return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
}

function createFlow({ api, store, callAI, catalog = [], systemPrompt = '', appUrl = '', imgDir = '', reportDelayMin = 120, botMode = 'chat', now = () => Date.now(), log = console }) {
  const byKey = Object.fromEntries(catalog.map((e) => [e.key, e]));

  // ---------- yuborish yordamchilari ----------
  function send(chatId, html, extra = {}) {
    return api.sendMessage(chatId, html, { parse_mode: 'HTML', disable_web_page_preview: true, ...extra });
  }
  async function sendLong(chatId, html, extra = {}) {
    const parts = splitMessage(html);
    let last;
    for (let i = 0; i < parts.length; i++) {
      last = await send(chatId, parts[i], i === parts.length - 1 ? extra : {});
    }
    return last;
  }
  function typing(chatId) {
    return Promise.resolve(api.sendChatAction(chatId, 'typing')).catch(() => {});
  }
  function dropButtons(q) {
    if (!q.message) return Promise.resolve();
    return Promise.resolve(api.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: q.message.chat.id, message_id: q.message.message_id })).catch(() => {});
  }
  async function setSession(key, session) {
    await store.update(key, (u) => { u.session = session ? { ...session, at: now() } : null; });
  }

  async function ai(messages, prompt = systemPrompt) {
    return callAI(messages, prompt);
  }

  // ---------- boshlash va tanishuv ----------
  async function start(chatId, key) {
    const user = await store.get(key);
    if (user.profile) {
      await setSession(key, null);
      return send(chatId, T.welcomeBack(escapeHtml(user.profile.name)), MAIN_KEYBOARD);
    }
    await send(chatId, T.welcomeNew, { reply_markup: { remove_keyboard: true } });
    return beginOnboarding(chatId, key);
  }

  async function beginOnboarding(chatId, key) {
    await setSession(key, { step: 'ob_name', data: {} });
    return send(chatId, T.askName);
  }

  const OB_NEXT = {
    ob_gender: () => ['ob_age', T.askAge, null],
    ob_age: () => ['ob_height', T.askHeight, null],
    ob_height: () => ['ob_weight', T.askWeight, null],
    ob_weight: () => ['ob_goal', T.askGoal, Object.entries(GOALS).map(([v, l]) => [{ text: l, callback_data: `ob:goal:${v}` }])],
    ob_goal: () => ['ob_exp', T.askExp, Object.entries(EXPERIENCE).map(([v, l]) => [{ text: l, callback_data: `ob:exp:${v}` }])],
    ob_exp: () => ['ob_freq', T.askFreq, [[2, 3, 4, 5, 6].map((n) => ({ text: `${n} marta`, callback_data: `ob:freq:${n}` }))]],
    ob_freq: () => ['ob_act', T.askActivity, Object.entries(ACTIVITY).map(([v, l]) => [{ text: l, callback_data: `ob:act:${v}` }])],
  };

  async function obAdvance(chatId, key, session) {
    const [step, text, rows] = OB_NEXT[session.step]();
    await setSession(key, { step, data: session.data });
    return send(chatId, text, rows ? ik(rows) : {});
  }

  async function finishOnboarding(chatId, key, data) {
    const profile = {
      name: data.name, gender: data.gender, age: data.age, height: data.height, weight: data.weight,
      goal: data.goal, experience: data.experience, weeklyFrequency: data.weeklyFrequency, activity: data.activity,
      updatedAt: new Date(now()).toISOString(),
    };
    await store.update(key, (u) => { u.profile = profile; u.session = null; });
    return send(chatId, T.profileDone({ ...profile, name: escapeHtml(profile.name) }, nutritionTargets(profile)), MAIN_KEYBOARD);
  }

  // ---------- bugungi holat so'rovi ----------
  async function startBrief(chatId, key) {
    const user = await store.get(key);
    if (!user.profile) return send(chatId, T.noProfile);
    await setSession(key, { step: 'br_energy', data: {} });
    const rows = [[1, 2, 3, 4, 5], [6, 7, 8, 9, 10]].map((r) => r.map((n) => ({ text: String(n), callback_data: `br:e:${n}` })));
    return send(chatId, T.briefStart, ik(rows));
  }

  async function askMuscle(chatId, key, data) {
    await setSession(key, { step: 'br_muscle', data });
    const rows = chunk(Object.entries(MUSCLES).map(([v, l]) => ({ text: l, callback_data: `br:m:${v}` })), 2);
    return send(chatId, T.askMuscle, ik(rows));
  }

  function recentReportsSummary(user) {
    return user.reports.slice(-3).map((r) => {
      const d = r.exercises.filter((e) => e.done).length;
      return `${r.createdAt.slice(0, 10)}: ${STATUS[r.status]}, ${d}/${r.exercises.length}${r.note ? `, izoh: ${r.note}` : ''}`;
    }).join('\n');
  }

  async function generatePlan(chatId, key, brief) {
    const user = await store.get(key);
    const p = user.profile;
    await send(chatId, T.briefSummary(brief));
    const wait = await send(chatId, T.generating);
    typing(chatId);

    const request =
      `Bugungi ma'lumotlar: maqsad=${GOALS[p.goal]}, tajriba=${EXPERIENCE[p.experience]}, energiya=${brief.energy}/10, ` +
      `uyqu=${SLEEP[brief.sleep] || brief.sleep}, oxirgi mashg'ulot=${brief.last}, bugungi mushak guruhi=${MUSCLES[brief.muscle]}, ` +
      `vaqt=${brief.time} daqiqa, og'riq/noqulaylik=${brief.pain}. Shu ma'lumotlarga asosan bugungi to'liq mashg'ulot rejasini tuzing.`;
    const messages = [
      { role: 'system', content: `Foydalanuvchi profili (JSON):\n${JSON.stringify(p)}` },
    ];
    const hist = recentReportsSummary(user);
    if (hist) messages.push({ role: 'system', content: `Oxirgi hisobotlar:\n${hist}` });
    messages.push({ role: 'system', content: workoutInstruction(Number(brief.time), catalog) });
    messages.push({ role: 'user', content: request });

    let reply;
    try {
      reply = await ai(messages);
    } catch (err) {
      log.error('Reja tuzishda xato:', err.message);
      await setSession(key, { step: 'br_failed', data: brief });
      return send(chatId, T.aiFailed, ik([[{ text: '🔁 Qayta urinish', callback_data: 'br:retry' }]]));
    } finally {
      if (wait && wait.message_id) Promise.resolve(api.deleteMessage(chatId, wait.message_id)).catch(() => {});
    }

    const parsed = parsePlan(reply, catalog);
    const items = reportItems(parsed);
    const minutes = Number(brief.time) || 120;
    const createdAt = now();
    const remindAt = createdAt + Math.max(reportDelayMin, minutes + 15) * 60000;

    await store.update(key, (u) => {
      u.session = null;
      u.todayPlan = {
        id: crypto.randomBytes(5).toString('hex'), brief, text: reply, exercises: items, lang: 'uz', minutes,
        createdAt: new Date(createdAt).toISOString(), remindAt: new Date(remindAt).toISOString(), reminded: false, reportedAt: null,
      };
      u.chat.push({ role: 'user', content: request, at: new Date(createdAt).toISOString() });
      u.chat.push({ role: 'assistant', content: reply, at: new Date(createdAt).toISOString() });
      u.chat = u.chat.slice(-60);
    });

    const hasItems = parsed.stages.some((s) => s.items.length);
    if (!hasItems) return sendLong(chatId, mdToHtml(reply), MAIN_KEYBOARD);

    const intro = parsed.intro.length ? '\n\n' + mdToHtml(parsed.intro.join('\n')) : '';
    await send(chatId, T.planReady(escapeHtml(p.name)) + intro);
    for (const st of parsed.stages) {
      if (!st.items.length && !st.notes.length) continue;
      const kb = stageKeyboard(st, catalog);
      await sendLong(chatId, stageHtml(st), kb ? { reply_markup: kb } : {});
    }
    return send(chatId, T.planFooter(fmtTime(remindAt)), ik([[{ text: '📋 Hisobot berish', callback_data: 'go:report' }]]));
  }

  // ---------- hisobot ----------
  function pendingPlan(user) {
    const p = user.todayPlan;
    return p && p.id && !p.reportedAt && Array.isArray(p.exercises) && p.exercises.length ? p : null;
  }

  function reportAskMessage(plan) {
    const list = plan.exercises.map((e, i) => `${i + 1}. ${escapeHtml(e.name)}${e.target ? ` — ${escapeHtml(e.target)}` : ''}`).join('\n');
    return [T.reportAsk(list), ik([
      [{ text: "✅ Ha, hammasini bajardim", callback_data: `rp:s:done:${plan.id}` }],
      [{ text: '🟡 Qisman — belgilayman', callback_data: `rp:s:partial:${plan.id}` }],
      [{ text: '❌ Bajarmadim', callback_data: `rp:s:skipped:${plan.id}` }],
    ])];
  }

  async function reportEntry(chatId, key) {
    const user = await store.get(key);
    const plan = pendingPlan(user);
    if (!plan) return send(chatId, user.todayPlan && user.todayPlan.reportedAt ? T.alreadyReported : T.noPendingPlan);
    await setSession(key, null);
    const [text, extra] = reportAskMessage(plan);
    return send(chatId, text, extra);
  }

  function checklistKeyboard(data) {
    const rows = data.exercises.map((e, i) => [{ text: `${e.done ? '✅' : '⬜'} ${i + 1}. ${e.name.slice(0, 40)}`, callback_data: `rp:t:${i}` }]);
    rows.push([{ text: "➕ Qo'shimcha mashq", callback_data: 'rp:x' }]);
    rows.push([{ text: '➡️ Davom etish', callback_data: 'rp:n' }]);
    return { inline_keyboard: rows };
  }

  async function sendChecklist(chatId, key, data) {
    const extras = data.extras.length ? `\n\n➕ Qo'shimcha: ${data.extras.map((e) => escapeHtml(e.name)).join(', ')}` : '';
    await setSession(key, { step: 'rp_check', data });
    return send(chatId, T.checklistTitle + extras, { reply_markup: checklistKeyboard(data) });
  }

  async function askFeeling(chatId, key, data) {
    await setSession(key, { step: 'rp_feeling', data });
    const row = Object.entries(FEELINGS).map(([v, e]) => ({ text: e, callback_data: `rp:f:${v}` }));
    return send(chatId, T.askFeeling, ik([row]));
  }

  async function askNote(chatId, key, data) {
    await setSession(key, { step: 'rp_note', data });
    const skipText = data.status === 'skipped' ? "O'tkazib yuborish" : "Yo'q, hammasi rejadagidek";
    return send(chatId, data.status === 'skipped' ? T.askNoteSkipped : T.askNoteDone, ik([[{ text: skipText, callback_data: 'rp:sk' }]]));
  }

  function computeStreak(reports) {
    const days = new Set(reports.filter((r) => r.status !== 'skipped').map((r) => tashkentDay(Date.parse(r.createdAt))));
    let t = now();
    if (!days.has(tashkentDay(t))) t -= 86400000;
    let n = 0;
    while (days.has(tashkentDay(t))) { n++; t -= 86400000; }
    return n;
  }

  async function finalizeReport(chatId, key, data, note) {
    const report = {
      id: crypto.randomBytes(5).toString('hex'), planId: data.planId, status: data.status,
      exercises: data.exercises, extras: data.extras, feeling: data.feeling || null,
      note: (note || '').slice(0, 1000), lang: 'uz', source: 'bot', createdAt: new Date(now()).toISOString(), feedback: '',
    };
    const user = await store.update(key, (u) => {
      u.session = null;
      u.reports.push(report);
      u.reports = u.reports.slice(-200);
      if (u.todayPlan && u.todayPlan.id === data.planId) u.todayPlan.reportedAt = report.createdAt;
    });
    await send(chatId, T.reportSaved(report, computeStreak(user.reports)), MAIN_KEYBOARD);

    typing(chatId);
    const lines = [`Holat: ${STATUS[report.status]}`];
    report.exercises.forEach((e) => lines.push(`${e.done ? '+' : '-'} ${e.name}${e.target ? ` (reja: ${e.target})` : ''}`));
    report.extras.forEach((e) => lines.push(`+ qo'shimcha: ${e.name}`));
    if (report.feeling) lines.push(`Kayfiyat: ${report.feeling}/5`);
    if (report.note) lines.push(`Izoh: ${report.note}`);
    try {
      const fb = await ai([
        { role: 'system', content: `Foydalanuvchi profili (JSON):\n${JSON.stringify(user.profile)}` },
        { role: 'user', content: lines.join('\n') },
      ], REPORT_FEEDBACK_PROMPT);
      if (fb) {
        await store.update(key, (u) => { const r = u.reports.find((x) => x.id === report.id); if (r) r.feedback = fb; });
        await sendLong(chatId, `${T.coachSays}\n${mdToHtml(fb)}`);
      }
    } catch (err) {
      log.error('Hisobot izohi xatosi:', err.message);
    }
  }

  // ---------- ovqatlanish ----------
  async function food(chatId, key) {
    const user = await store.get(key);
    if (!user.profile) return send(chatId, T.noProfile);
    return send(chatId, T.foodTitle(nutritionTargets(user.profile)), ik([
      [{ text: '🍳 Retsept olish', callback_data: 'nu:recipe' }],
      [{ text: '❓ Ovqat haqida savol', callback_data: 'nu:q' }],
    ]));
  }

  async function recipe(chatId, key, products) {
    const user = await store.get(key);
    const n = nutritionTargets(user.profile);
    await setSession(key, null);
    await send(chatId, T.thinking);
    typing(chatId);
    const prompt =
      `Kunlik maqsadim: ${n.kcal} kkal, oqsil ${n.proteinG} g, uglevod ${n.carbG} g, yog' ${n.fatG} g. ` +
      (products ? `Uyda shu mahsulotlar bor: ${products}. ` : '') +
      "Uyda tayyorlash mumkin bo'lgan 1 ta retsept bering: mahsulotlar grammda, tayyorlash bosqichlari, 1 porsiya kaloriyasi va oqsil/uglevod/yog'. Faqat o'zbek tilida.";
    try {
      const reply = await ai([
        { role: 'system', content: `Foydalanuvchi profili (JSON):\n${JSON.stringify(user.profile)}` },
        { role: 'user', content: prompt },
      ]);
      return sendLong(chatId, mdToHtml(reply), MAIN_KEYBOARD);
    } catch (err) {
      log.error('Retsept xatosi:', err.message);
      return send(chatId, T.aiFailed);
    }
  }

  // ---------- o'lchamlar ----------
  function measureEntries(user) {
    return user.progress.filter((e) => e && (e.type === 'measure' || e.weight || e.waist));
  }

  async function measure(chatId, key) {
    const user = await store.get(key);
    if (!user.profile) return send(chatId, T.noProfile);
    const list = measureEntries(user);
    if (!list.length) return send(chatId, T.measureEmpty, ik([[{ text: "➕ O'lcham kiritish", callback_data: 'm:new' }]]));
    const rows = [[{ text: "➕ Yangi o'lcham", callback_data: 'm:new' }]];
    if (list.length >= 2) rows.push([{ text: '📊 Birinchi va oxirgini solishtirish', callback_data: 'm:cmp' }]);
    return send(chatId, T.measureLast(list[list.length - 1]), ik(rows));
  }

  async function askMeasureField(chatId, key, data, idx) {
    if (idx >= MEASURE_ASK_ORDER.length) {
      await setSession(key, { step: 'm_photo', data });
      return send(chatId, T.askPhoto, ik([[{ text: '✅ Tayyor', callback_data: 'm:done' }]]));
    }
    const field = MEASURE_ASK_ORDER[idx];
    await setSession(key, { step: `m_${field}`, data });
    return send(chatId, T.askMeasure[field], ik([[{ text: "O'tkazib yuborish", callback_data: 'm:skip' }]]));
  }

  async function saveMeasure(chatId, key, data) {
    const entry = { type: 'measure', loggedAt: new Date(now()).toISOString(), photos: data.photos || [] };
    MEASURE_FIELDS.forEach((f) => { if (data[f]) entry[f] = data[f]; });
    await store.update(key, (u) => {
      u.session = null;
      u.progress.push(entry);
      if (entry.weight && u.profile) u.profile.weight = entry.weight;
    });
    return send(chatId, T.measureSaved, MAIN_KEYBOARD);
  }

  async function compare(chatId, key) {
    const list = measureEntries(await store.get(key));
    if (list.length < 2) return send(chatId, T.compareNeedTwo);
    const a = list[0];
    const b = list[list.length - 1];
    const days = Math.max(0, Math.round((Date.parse(b.loggedAt) - Date.parse(a.loggedAt)) / 86400000));
    await send(chatId, T.compare(a, b, days));
    if (a.photos && a.photos[0] && b.photos && b.photos[0]) {
      await api.sendMediaGroup(chatId, [
        { type: 'photo', media: a.photos[0], caption: 'Oldin' },
        { type: 'photo', media: b.photos[0], caption: 'Hozir' },
      ]);
    }
  }

  // ---------- profil ----------
  async function profile(chatId, key) {
    const user = await store.get(key);
    if (!user.profile) return send(chatId, T.noProfile);
    const p = { ...user.profile, name: escapeHtml(user.profile.name) };
    return send(chatId, T.profile(p, nutritionTargets(user.profile)), ik([[{ text: "✏️ Profilni qayta to'ldirish", callback_data: 'pf:redo' }]]));
  }

  // ---------- erkin savol (murabbiy bilan suhbat) ----------
  async function coachChat(chatId, key, text, extraSystem) {
    const user = await store.get(key);
    if (!user.profile) return start(chatId, key);
    typing(chatId);
    const messages = [{ role: 'system', content: `Foydalanuvchi profili (JSON):\n${JSON.stringify(user.profile)}` }];
    if (user.todayPlan && user.todayPlan.text) messages.push({ role: 'system', content: `Bugungi reja:\n${user.todayPlan.text.slice(0, 3000)}` });
    if (extraSystem) messages.push({ role: 'system', content: extraSystem });
    user.chat.slice(-10).forEach((m) => messages.push({ role: m.role, content: m.content }));
    messages.push({ role: 'user', content: text });
    let reply;
    try {
      reply = await ai(messages);
    } catch (err) {
      log.error('Suhbat xatosi:', err.message);
      return send(chatId, T.aiFailed);
    }
    await store.update(key, (u) => {
      u.session = null;
      const at = new Date(now()).toISOString();
      u.chat.push({ role: 'user', content: text, at }, { role: 'assistant', content: reply, at });
      u.chat = u.chat.slice(-60);
    });
    return sendLong(chatId, mdToHtml(reply));
  }

  // ---------- kiruvchi xabarlar ----------
  const MENU_ACTIONS = {
    [MENU.workout]: startBrief, '/mashgulot': startBrief,
    [MENU.report]: reportEntry, '/hisobot': reportEntry,
    [MENU.food]: food, '/ovqat': food,
    [MENU.measure]: measure, '/olcham': measure,
    [MENU.profile]: profile, '/profil': profile,
  };

  async function onMessage(msg) {
    if (!msg || !msg.from || !msg.chat || msg.chat.type !== 'private') return;
    const chatId = msg.chat.id;
    const key = `tg_${msg.from.id}`;
    try {
      if (msg.photo) return await onPhoto(chatId, key, msg);
      const text = typeof msg.text === 'string' ? msg.text.trim() : '';
      if (!text) return;
      const cmd = text.split(/\s|@/)[0].toLowerCase();

      if (cmd === '/start') return await start(chatId, key);
      if (cmd === '/bekor') { await setSession(key, null); return await send(chatId, T.cancelled, MAIN_KEYBOARD); }
      if (cmd === '/menu') { await setSession(key, null); return await send(chatId, '👇', MAIN_KEYBOARD); }
      if (cmd === '/yordam' || text === MENU.help) return await send(chatId, T.help, MAIN_KEYBOARD);
      const action = MENU_ACTIONS[text] || MENU_ACTIONS[cmd];
      if (action) { await setSession(key, null); return await action(chatId, key); }

      const user = await store.get(key);
      const s = user.session;
      if (s && s.step) return await onStepText(chatId, key, s, text);
      if (!user.profile) return await start(chatId, key);
      return await coachChat(chatId, key, text);
    } catch (err) {
      log.error('Xabarni qayta ishlashda xato:', err && err.message);
      return send(chatId, T.aiFailed).catch(() => {});
    }
  }

  async function onStepText(chatId, key, s, text) {
    const d = s.data || {};
    switch (s.step) {
      case 'ob_name': {
        const name = text.replace(/[<>]/g, '').trim();
        if (name.length < 2 || name.length > 40) return send(chatId, T.badName);
        await setSession(key, { step: 'ob_gender', data: { ...d, name } });
        return send(chatId, T.askGender, ik([Object.entries(GENDER).map(([v, l]) => ({ text: l, callback_data: `ob:g:${v}` }))]));
      }
      case 'ob_age': case 'ob_height': case 'ob_weight': {
        const [field, min, max] = { ob_age: ['age', 12, 90], ob_height: ['height', 120, 230], ob_weight: ['weight', 30, 250] }[s.step];
        const v = parseNum(text, min, max);
        if (v === null) return send(chatId, T.badNumber(min, max));
        return obAdvance(chatId, key, { step: s.step, data: { ...d, [field]: field === 'age' ? Math.round(v) : v } });
      }
      case 'br_last':
        return askMuscle(chatId, key, { ...d, last: text.slice(0, 200) });
      case 'br_pain':
        return generatePlan(chatId, key, { ...d, pain: text.slice(0, 200) });
      case 'rp_extra': {
        const extras = [...(d.extras || []), { name: text.slice(0, 100) }];
        await send(chatId, T.extraAdded(escapeHtml(text.slice(0, 100))));
        return sendChecklist(chatId, key, { ...d, extras });
      }
      case 'rp_note':
        return finalizeReport(chatId, key, d, text);
      case 'nu_recipe':
        return recipe(chatId, key, text.slice(0, 300));
      case 'nu_q':
        return coachChat(chatId, key, text, "Savol ovqatlanish haqida. Foydalanuvchining kunlik kaloriya va oqsil/uglevod/yog' maqsadini hisobga oling.");
      default:
        if (s.step.startsWith('m_') && s.step !== 'm_photo') {
          const field = s.step.slice(2);
          const v = parseNum(text, 1, 400);
          if (v === null) return send(chatId, T.badNumber(1, 400));
          return askMeasureField(chatId, key, { ...d, [field]: v }, MEASURE_ASK_ORDER.indexOf(field) + 1);
        }
        return send(chatId, T.useButtons);
    }
  }

  async function onPhoto(chatId, key, msg) {
    const user = await store.get(key);
    const s = user.session;
    if (!s || s.step !== 'm_photo') {
      return send(chatId, "Rasmni o'lchamlar bilan saqlash uchun «📏 O'lchamlar» → «Yangi o'lcham» bo'limidan foydalaning.");
    }
    const best = msg.photo[msg.photo.length - 1];
    const photos = [...(s.data.photos || []), best.file_id].slice(0, 4);
    await setSession(key, { step: 'm_photo', data: { ...s.data, photos } });
    return send(chatId, T.photoGot(photos.length), ik([[{ text: '✅ Tayyor', callback_data: 'm:done' }]]));
  }

  // ---------- tugma bosilishi ----------
  async function onCallback(q) {
    if (!q || !q.from) return;
    const chatId = q.message ? q.message.chat.id : q.from.id;
    const key = `tg_${q.from.id}`;
    const data = q.data || '';
    Promise.resolve(api.answerCallbackQuery(q.id)).catch(() => {});
    try {
      const user = await store.get(key);
      const s = user.session || {};
      const d = s.data || {};
      const [ns, a, b, c] = data.split(':');

      if (ns === 'go') { await dropButtons(q); return a === 'report' ? reportEntry(chatId, key) : startBrief(chatId, key); }
      if (ns === 'img') return sendImages(chatId, a);
      if (ns === 'rm') return onReminderAction(q, chatId, key, a);
      if (ns === 'pf' && a === 'redo') { await dropButtons(q); return beginOnboarding(chatId, key); }

      if (ns === 'ob') {
        const expected = { g: 'ob_gender', goal: 'ob_goal', exp: 'ob_exp', freq: 'ob_freq', act: 'ob_act' }[a];
        if (s.step !== expected) return send(chatId, T.stale);
        await dropButtons(q);
        const field = { g: 'gender', goal: 'goal', exp: 'experience', freq: 'weeklyFrequency', act: 'activity' }[a];
        const value = a === 'freq' ? Number(b) : b;
        const next = { ...d, [field]: value };
        if (a === 'act') return finishOnboarding(chatId, key, next);
        return obAdvance(chatId, key, { step: expected, data: next });
      }

      if (ns === 'br') {
        if (a === 'retry') {
          if (s.step !== 'br_failed') return send(chatId, T.stale);
          await dropButtons(q);
          return generatePlan(chatId, key, d);
        }
        const expected = { e: 'br_energy', s: 'br_sleep', last: 'br_last', m: 'br_muscle', t: 'br_time', p: 'br_pain' }[a];
        if (s.step !== expected) return send(chatId, T.stale);
        await dropButtons(q);
        if (a === 'e') {
          await setSession(key, { step: 'br_sleep', data: { ...d, energy: Number(b) } });
          return send(chatId, T.askSleep, ik(chunk(Object.entries(SLEEP).map(([v, l]) => ({ text: l, callback_data: `br:s:${v}` })), 3)));
        }
        if (a === 's') {
          await setSession(key, { step: 'br_last', data: { ...d, sleep: Number(b) } });
          return send(chatId, T.askLast, ik([[{ text: 'Eslay olmayman', callback_data: 'br:last:skip' }]]));
        }
        if (a === 'last') return askMuscle(chatId, key, { ...d, last: "noma'lum" });
        if (a === 'm') {
          await setSession(key, { step: 'br_time', data: { ...d, muscle: b } });
          const rows = chunk(Object.entries(TIMES).map(([v, l]) => ({ text: v === '120' ? `${l} ⭐` : l, callback_data: `br:t:${v}` })), 2);
          return send(chatId, T.askTime, ik(rows));
        }
        if (a === 't') {
          await setSession(key, { step: 'br_pain', data: { ...d, time: Number(b) } });
          return send(chatId, T.askPain, ik([[{ text: "Yo'q, hammasi yaxshi", callback_data: 'br:p:none' }]]));
        }
        if (a === 'p') return generatePlan(chatId, key, { ...d, pain: "yo'q" });
      }

      if (ns === 'rp') {
        if (a === 's') {
          const plan = pendingPlan(user);
          if (!plan || plan.id !== c) return send(chatId, user.todayPlan && user.todayPlan.reportedAt ? T.alreadyReported : T.stale);
          await dropButtons(q);
          const base = { planId: plan.id, status: b, extras: [], feeling: null };
          if (b === 'done') return askFeeling(chatId, key, { ...base, exercises: plan.exercises.map((e) => ({ ...e, done: true })) });
          if (b === 'skipped') return askNote(chatId, key, { ...base, exercises: plan.exercises.map((e) => ({ ...e, done: false })) });
          return sendChecklist(chatId, key, { ...base, exercises: plan.exercises.map((e) => ({ ...e, done: false })) });
        }
        if (a === 't') {
          if (s.step !== 'rp_check') return send(chatId, T.stale);
          const i = Number(b);
          const exercises = d.exercises.map((e, idx) => (idx === i ? { ...e, done: !e.done } : e));
          const nd = { ...d, exercises };
          await setSession(key, { step: 'rp_check', data: nd });
          if (q.message) {
            await Promise.resolve(api.editMessageReplyMarkup(checklistKeyboard(nd), { chat_id: chatId, message_id: q.message.message_id })).catch(() => {});
          }
          return;
        }
        if (a === 'x') {
          if (s.step !== 'rp_check') return send(chatId, T.stale);
          await dropButtons(q);
          await setSession(key, { step: 'rp_extra', data: d });
          return send(chatId, T.askExtra);
        }
        if (a === 'n') {
          if (s.step !== 'rp_check') return send(chatId, T.stale);
          await dropButtons(q);
          const doneCount = d.exercises.filter((e) => e.done).length;
          let status = doneCount === d.exercises.length ? 'done' : 'partial';
          if (!doneCount && !d.extras.length) status = 'skipped';
          if (status === 'skipped') return askNote(chatId, key, { ...d, status });
          return askFeeling(chatId, key, { ...d, status });
        }
        if (a === 'f') {
          if (s.step !== 'rp_feeling') return send(chatId, T.stale);
          await dropButtons(q);
          return askNote(chatId, key, { ...d, feeling: Number(b) });
        }
        if (a === 'sk') {
          if (s.step !== 'rp_note') return send(chatId, T.stale);
          await dropButtons(q);
          return finalizeReport(chatId, key, d, '');
        }
      }

      if (ns === 'nu') {
        await dropButtons(q);
        if (a === 'recipe') {
          await setSession(key, { step: 'nu_recipe', data: {} });
          return send(chatId, T.askRecipe, ik([[{ text: "Farqi yo'q", callback_data: 'nu:any' }]]));
        }
        if (a === 'any') return recipe(chatId, key, '');
        if (a === 'q') { await setSession(key, { step: 'nu_q', data: {} }); return send(chatId, T.askFoodQ); }
      }

      if (ns === 'm') {
        if (a === 'new') { await dropButtons(q); return askMeasureField(chatId, key, { photos: [] }, 0); }
        if (a === 'cmp') { await dropButtons(q); return compare(chatId, key); }
        if (a === 'skip') {
          if (!s.step || !s.step.startsWith('m_') || s.step === 'm_photo') return send(chatId, T.stale);
          await dropButtons(q);
          return askMeasureField(chatId, key, d, MEASURE_ASK_ORDER.indexOf(s.step.slice(2)) + 1);
        }
        if (a === 'done') {
          if (s.step !== 'm_photo') return send(chatId, T.stale);
          await dropButtons(q);
          return saveMeasure(chatId, key, d);
        }
      }
    } catch (err) {
      log.error('Tugmani qayta ishlashda xato:', err && err.message);
      return send(chatId, T.aiFailed).catch(() => {});
    }
  }

  async function sendImages(chatId, exKey) {
    const e = byKey[exKey];
    if (!e || !e.img) return;
    const caption = `${e.uz} — boshlanish va tugash holati`;
    const src = (i) => (appUrl ? `${appUrl.replace(/\/$/, '')}/ex-img/${e.key}-${i}.jpg` : path.join(imgDir, `${e.key}-${i}.jpg`));
    if (appUrl) {
      return api.sendMediaGroup(chatId, [
        { type: 'photo', media: src(0), caption },
        { type: 'photo', media: src(1) },
      ]);
    }
    await api.sendPhoto(chatId, src(0), { caption });
    return api.sendPhoto(chatId, src(1));
  }

  // ---------- mashg'ulot kuni eslatmasi ----------
  function lastWorkoutText(user) {
    const r = (user.reports || []).slice(-1)[0];
    if (!r) return '';
    const ex = r.exercises || [];
    const done = ex.filter((e) => e.done).length;
    const when = fmtDate(r.planCreatedAt || r.createdAt);
    return r.status === 'skipped' ? `${when} — bajarilmagan` : `${when} — ${done}/${ex.length} mashq bajarilgan`;
  }

  function startButton() {
    return botMode === 'app' && appUrl
      ? { text: "💪 Mashg'ulotni boshlash", web_app: { url: appUrl } }
      : { text: "💪 Mashg'ulotni boshlash", callback_data: 'go:workout' };
  }

  function reminderMessage(user, sched, today, kind) {
    const name = escapeHtml((user.profile && user.profile.name) || '');
    const last = lastWorkoutText(user);
    const head = kind === 'moved'
      ? `🏋️ <b>${name ? name + ', b' : 'B'}ugun ko'chirilgan mashg'ulot kuni!</b>`
      : kind === 'snooze'
        ? `⏰ <b>${name ? name + ', e' : 'E'}slatib qo'yaman: bugun mashg'ulot bor!</b>`
        : `🏋️ <b>${name ? name + ', b' : 'B'}ugun mashg'ulot kuni!</b> Esingizdami? 😉`;
    const lines = [head, ''];
    if (last) lines.push(`Oxirgi mashg'ulot: ${escapeHtml(last)}`);
    lines.push(`Jadvalingiz: ${SCH.daysLabel(sched.days)}.`);
    lines.push('', "Avval qisqa so'rovnoma, keyin murabbiy bugungi holatingizga mos rejani tuzadi. Qizib olishdan boshlashni unutmang!");
    return [lines.join('\n'), ik([
      [startButton()],
      [{ text: '⏰ 1 soatdan keyin', callback_data: 'rm:snooze' }, { text: "📅 Ertaga ko'chirish", callback_data: 'rm:move' }],
      [{ text: '😴 Bugun dam olaman', callback_data: 'rm:rest' }],
    ])];
  }

  async function onReminderAction(q, chatId, key, action) {
    const user = await store.get(key);
    const sched = SCH.effectiveSchedule(user.profile);
    const { date: today } = SCH.tashkentParts(now());
    await dropButtons(q);
    if (action === 'snooze') {
      const at = now() + 60 * 60 * 1000;
      await store.update(key, (u) => { u.reminders = { ...(u.reminders || {}), snoozeUntil: at }; });
      return send(chatId, `Yaxshi, soat ${fmtTime(at)} da yana eslataman ⏰`);
    }
    if (action === 'move') {
      const tomorrow = SCH.addDays(today, 1);
      await store.update(key, (u) => { u.reminders = { ...(u.reminders || {}), movedTo: tomorrow, snoozeUntil: null }; });
      return send(chatId, `📅 Mashg'ulot ertaga — ${SCH.DAY_FULL[SCH.weekdayOf(tomorrow)]} kuniga ko'chirildi. Ertaga soat ${sched.time} da eslataman.`);
    }
    if (action === 'rest') {
      await store.update(key, (u) => { u.reminders = { ...(u.reminders || {}), snoozeUntil: null }; });
      const next = SCH.nextTrainingDate(sched, today);
      const nextText = next ? ` Keyingi mashg'ulot: ${SCH.DAY_FULL[SCH.weekdayOf(next)]}, soat ${sched.time} da eslataman.` : '';
      return send(chatId, `Dam olish ham mashg'ulotning bir qismi 💤 Yaxshi uxlang va yetarli oqsil iste'mol qiling.${nextText}`);
    }
    return undefined;
  }

  // Har daqiqada: jadvaldagi kun va vaqt kelganda bir marta eslatadi (kechasi 22:00 dan keyin yubormaydi).
  async function reminderTick(key, user) {
    if (!user.profile) return;
    const sched = SCH.effectiveSchedule(user.profile);
    if (!sched.enabled) return;
    const t = now();
    const { date: today, wd, minutes } = SCH.tashkentParts(t);
    const rem = user.reminders || {};
    const chatId = key.slice(3);
    const planToday = user.todayPlan && user.todayPlan.createdAt && SCH.tashkentParts(Date.parse(user.todayPlan.createdAt)).date === today;

    if (rem.snoozeUntil && t >= rem.snoozeUntil) {
      await store.update(key, (u) => { u.reminders = { ...(u.reminders || {}), snoozeUntil: null }; });
      if (!planToday && minutes < 22 * 60) {
        const [text, extra] = reminderMessage(user, sched, today, 'snooze');
        await send(chatId, text, extra);
      }
      return;
    }

    const moved = rem.movedTo === today;
    const trainingDay = moved || sched.days.includes(wd);
    if (!trainingDay || rem.lastDay === today) return;
    if (minutes < SCH.timeToMinutes(sched.time) || minutes >= 22 * 60) return;
    await store.update(key, (u) => {
      u.reminders = { ...(u.reminders || {}), lastDay: today, movedTo: (u.reminders || {}).movedTo === today ? null : (u.reminders || {}).movedTo };
    });
    if (planToday) return; // bugun reja allaqachon olingan
    const [text, extra] = reminderMessage(user, sched, today, moved ? 'moved' : 'day');
    await send(chatId, text, extra);
  }

  // ---------- eslatma: mashg'ulotdan keyin "bajardingizmi?" ----------
  async function tick() {
    const keys = await store.keys();
    for (const key of keys) {
      if (!key.startsWith('tg_')) continue;
      const user = await store.get(key);
      try { await reminderTick(key, user); } catch (err) { log.error('Kun eslatmasi yuborilmadi:', key, err.message); }
      const plan = pendingPlan(user);
      if (!plan || plan.reminded || !plan.remindAt) continue;
      const due = Date.parse(plan.remindAt);
      if (now() < due) continue;
      await store.update(key, (u) => { if (u.todayPlan && u.todayPlan.id === plan.id) u.todayPlan.reminded = true; });
      if (now() - due > 12 * 3600 * 1000) continue;
      const [text, extra] = reportAskMessage(plan);
      try { await send(key.slice(3), text, extra); } catch (err) { log.error('Eslatma yuborilmadi:', key, err.message); }
    }
  }

  return { onMessage, onCallback, tick };
}

const BOT_COMMANDS = [
  { command: 'mashgulot', description: "Bugungi mashg'ulot" },
  { command: 'hisobot', description: 'Hisobot berish' },
  { command: 'ovqat', description: 'Ovqatlanish' },
  { command: 'olcham', description: "O'lchamlar" },
  { command: 'profil', description: 'Profil' },
  { command: 'yordam', description: 'Yordam' },
  { command: 'bekor', description: "Joriy savollarni to'xtatish" },
];

module.exports = { createFlow, BOT_COMMANDS };
