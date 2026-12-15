require('dotenv').config();

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const TelegramBot = require('node-telegram-bot-api');
const { FIT_COACH_SYSTEM_PROMPT } = require('./coach-prompt');

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN;
const APP_URL = process.env.APP_URL;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const REPORT_DELAY_MINUTES = Number(process.env.REPORT_DELAY_MINUTES) || 120;

const DB_PATH = path.join(__dirname, 'data', 'db.json');

function readDB() {
  try {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  } catch {
    return { users: {} };
  }
}

function writeDB(db) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

function getUser(db, key) {
  if (!db.users[key]) {
    db.users[key] = { profile: null, todayPlan: null, workouts: [], progress: [], chat: [] };
  }
  if (!Array.isArray(db.users[key].reports)) db.users[key].reports = [];
  return db.users[key];
}

function validateInitData(initData, botToken) {
  if (!initData || !botToken) return null;

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const dataCheckString = [...params.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const given = Buffer.from(hash, 'hex');
  const computed = Buffer.from(computedHash, 'hex');
  if (given.length !== computed.length || !crypto.timingSafeEqual(given, computed)) {
    return null;
  }

  const authDate = Number(params.get('auth_date') || 0);
  const now = Math.floor(Date.now() / 1000);
  if (!authDate || now - authDate > 86400) return null;

  const userJson = params.get('user');
  if (!userJson) return null;

  try {
    return JSON.parse(userJson);
  } catch {
    return null;
  }
}

function resolveUserKey(req) {
  const initData = req.headers['x-telegram-init-data'];
  if (initData) {
    const user = validateInitData(initData, BOT_TOKEN);
    if (user && user.id) {
      req.telegramUser = user;
      return `tg_${user.id}`;
    }
  }
  const guestId = req.headers['x-guest-id'];
  if (typeof guestId === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(guestId)) {
    return `guest_${guestId}`;
  }
  return null;
}

const DEMO_REPLY = "Demo rejim: serverga sun'iy intellekt kaliti ulanmagan. Hosting sozlamalariga GEMINI_API_KEY (bepul) yoki OPENAI_API_KEY kiritilishi kerak.";

async function callOpenAI(messages, systemPrompt) {
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      instructions: systemPrompt,
      input: messages,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`OpenAI javobi xato: ${response.status} ${errText}`);
  }

  const data = await response.json();

  if (typeof data.output_text === 'string' && data.output_text.trim()) {
    return data.output_text.trim();
  }

  if (Array.isArray(data.output)) {
    const parts = [];
    for (const item of data.output) {
      if (Array.isArray(item.content)) {
        for (const c of item.content) {
          if (typeof c.text === 'string') parts.push(c.text);
        }
      }
    }
    if (parts.length) return parts.join('\n').trim();
  }

  return "AI coach javob tayyorlay olmadi. Birozdan so'ng qayta urinib ko'ring.";
}

// Google Gemini (AI Studio kaliti, bepul darajasi bor).
async function callGemini(messages, systemPrompt) {
  const systemParts = [systemPrompt];
  const contents = [];
  for (const m of messages) {
    if (m.role === 'system') { systemParts.push(m.content); continue; }
    const role = m.role === 'assistant' ? 'model' : 'user';
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts[0].text += '\n\n' + m.content;
    } else {
      contents.push({ role, parts: [{ text: m.content }] });
    }
  }
  if (!contents.length || contents[0].role !== 'user') {
    contents.unshift({ role: 'user', parts: [{ text: '.' }] });
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemParts.join('\n\n') }] },
      contents,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini javobi xato: ${response.status} ${errText}`);
  }

  const data = await response.json();
  const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
  const text = parts.map((p) => p.text || '').join('').trim();
  return text || "AI coach javob tayyorlay olmadi. Birozdan so'ng qayta urinib ko'ring.";
}

// Qaysi kalit kiritilgan bo'lsa, o'sha xizmat ishlatiladi (Gemini ustun).
async function callAI(messages, systemPrompt = FIT_COACH_SYSTEM_PROMPT) {
  if (GEMINI_API_KEY) return callGemini(messages, systemPrompt);
  if (OPENAI_API_KEY) return callOpenAI(messages, systemPrompt);
  return DEMO_REPLY;
}

function aiProviderName() {
  if (GEMINI_API_KEY) return `gemini:${GEMINI_MODEL}`;
  if (OPENAI_API_KEY) return `openai:${OPENAI_MODEL}`;
  return 'demo';
}

const app = express();
app.use(express.json({ limit: '8mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => res.json({ ok: true, ai: aiProviderName() }));

app.get('/api/profile', (req, res) => {
  const key = resolveUserKey(req);
  if (!key) return res.json({ profile: null });
  const db = readDB();
  res.json({ profile: getUser(db, key).profile });
});

app.post('/api/profile', (req, res) => {
  const key = resolveUserKey(req);
  if (!key) return res.status(400).json({ error: "Foydalanuvchi aniqlanmadi" });
  const db = readDB();
  const user = getUser(db, key);
  user.profile = { ...(user.profile || {}), ...req.body, updatedAt: new Date().toISOString() };
  writeDB(db);
  res.json({ profile: user.profile });
});

app.get('/api/workout/today', (req, res) => {
  const key = resolveUserKey(req);
  if (!key) return res.json({ todayPlan: null });
  const db = readDB();
  res.json({ todayPlan: getUser(db, key).todayPlan });
});

app.post('/api/workout/today', (req, res) => {
  const key = resolveUserKey(req);
  if (!key) return res.status(400).json({ error: "Foydalanuvchi aniqlanmadi" });
  const db = readDB();
  const user = getUser(db, key);
  const now = Date.now();
  const exercises = sanitizeExercises(req.body.exercises);
  user.todayPlan = {
    brief: req.body.brief || null,
    text: typeof req.body.text === 'string' ? req.body.text : '',
    exercises,
    lang: req.body.lang === 'ru' ? 'ru' : 'uz',
    id: crypto.randomBytes(5).toString('hex'),
    createdAt: new Date(now).toISOString(),
    remindAt: new Date(now + REPORT_DELAY_MINUTES * 60000).toISOString(),
    reminded: false,
    reportedAt: null,
  };
  writeDB(db);
  res.json({ todayPlan: user.todayPlan });
});

app.post('/api/workout/log', (req, res) => {
  const key = resolveUserKey(req);
  if (!key) return res.status(400).json({ error: "Foydalanuvchi aniqlanmadi" });
  const db = readDB();
  const user = getUser(db, key);
  const entry = { ...req.body, loggedAt: new Date().toISOString() };
  user.workouts.push(entry);
  user.progress.push({ type: 'workout', ...entry });
  writeDB(db);
  res.json({ ok: true, entry });
});

app.get('/api/progress', (req, res) => {
  const key = resolveUserKey(req);
  if (!key) return res.json({ progress: [] });
  const db = readDB();
  res.json({ progress: getUser(db, key).progress });
});

app.post('/api/progress', (req, res) => {
  const key = resolveUserKey(req);
  if (!key) return res.status(400).json({ error: "Foydalanuvchi aniqlanmadi" });
  const db = readDB();
  const user = getUser(db, key);
  const entry = { ...req.body, loggedAt: new Date().toISOString() };
  user.progress.push(entry);
  writeDB(db);
  res.json({ ok: true, entry });
});

function cleanStr(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function sanitizeExercises(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 20).map((e) => ({
    name: cleanStr(e && e.name, 120),
    target: cleanStr(e && e.target, 120),
    done: !!(e && e.done),
    sets: cleanStr(e && String(e.sets ?? ''), 10),
    reps: cleanStr(e && String(e.reps ?? ''), 10),
    weight: cleanStr(e && String(e.weight ?? ''), 10),
  })).filter((e) => e.name);
}

function buildReport(plan, body, source) {
  const status = ['done', 'partial', 'skipped'].includes(body.status) ? body.status : 'done';
  let exercises = sanitizeExercises(body.exercises);
  if (!exercises.length && plan && Array.isArray(plan.exercises)) {
    exercises = plan.exercises.map((e) => ({ ...e, done: status === 'done' }));
  }
  const feeling = Number(body.feeling);
  return {
    id: crypto.randomBytes(5).toString('hex'),
    planId: plan ? plan.id : null,
    status,
    exercises,
    extras: sanitizeExercises(body.extras),
    feeling: feeling >= 1 && feeling <= 5 ? feeling : null,
    note: cleanStr(body.note, 1000),
    lang: body.lang === 'ru' ? 'ru' : (plan && plan.lang) || 'uz',
    source,
    createdAt: new Date().toISOString(),
    feedback: '',
  };
}

const REPORT_FEEDBACK_PROMPT = {
  uz: "Siz Forma murabbiyisiz. Foydalanuvchi bugungi mashg'ulot hisobotini yubordi. 3-4 qisqa gapda javob bering: 1) natijani halol baholang, 2) bitta aniq tavsiya bering (keyingi mashg'ulot, tiklanish yoki ovqatlanish), 3) agar og'riq aytilgan bo'lsa ehtiyot choralarini eslating. Faqat o'zbek tilida, chet so'z va jargonlarsiz. Sarlavha va ro'yxat ishlatmang.",
  ru: "Ты тренер Forma. Пользователь прислал отчёт о сегодняшней тренировке. Ответь 3-4 короткими предложениями: 1) честно оцени результат, 2) дай один конкретный совет (следующая тренировка, восстановление или питание), 3) если упомянута боль — напомни о мерах предосторожности. Только на русском языке, без иностранных слов и жаргона. Без заголовков и списков.",
};

function reportSummaryText(report) {
  const ru = report.lang === 'ru';
  const statusText = {
    done: ru ? 'выполнил полностью' : "to'liq bajardi",
    partial: ru ? 'выполнил частично' : 'qisman bajardi',
    skipped: ru ? 'не выполнил' : 'bajarmadi',
  }[report.status];
  const lines = [(ru ? 'Статус: ' : 'Holat: ') + statusText];
  for (const e of report.exercises) {
    const fact = [e.sets && `${e.sets}x${e.reps || '?'}`, e.weight && `${e.weight} kg`].filter(Boolean).join(', ');
    lines.push(`${e.done ? '+' : '-'} ${e.name}${e.target ? ` (${ru ? 'план' : 'reja'}: ${e.target})` : ''}${fact ? ` — ${ru ? 'факт' : 'amalda'}: ${fact}` : ''}`);
  }
  if (report.extras.length) {
    lines.push(ru ? 'Дополнительно:' : "Qo'shimcha:");
    for (const e of report.extras) lines.push(`+ ${e.name} ${e.sets ? `${e.sets}x${e.reps}` : ''} ${e.weight ? `${e.weight} kg` : ''}`.trim());
  }
  if (report.feeling) lines.push((ru ? 'Самочувствие: ' : "O'zini his qilish: ") + `${report.feeling}/5`);
  if (report.note) lines.push((ru ? 'Комментарий: ' : 'Izoh: ') + report.note);
  return lines.join('\n');
}

async function coachFeedback(report, profile) {
  if (!GEMINI_API_KEY && !OPENAI_API_KEY) return '';
  try {
    const messages = [];
    if (profile) messages.push({ role: 'system', content: `Foydalanuvchi profili (JSON):\n${JSON.stringify(profile)}` });
    messages.push({ role: 'user', content: reportSummaryText(report) });
    return await callAI(messages, REPORT_FEEDBACK_PROMPT[report.lang] || REPORT_FEEDBACK_PROMPT.uz);
  } catch (err) {
    console.error('Hisobot izohi xatosi:', err.message);
    return '';
  }
}

function saveReport(user, report) {
  user.reports.push(report);
  user.reports = user.reports.slice(-200);
  if (user.todayPlan && (!report.planId || user.todayPlan.id === report.planId)) {
    user.todayPlan.reportedAt = report.createdAt;
  }
}

app.get('/api/workout/reports', (req, res) => {
  const key = resolveUserKey(req);
  if (!key) return res.json({ reports: [] });
  const db = readDB();
  res.json({ reports: getUser(db, key).reports.slice(-60) });
});

app.post('/api/workout/report', async (req, res) => {
  const key = resolveUserKey(req);
  const body = req.body || {};
  let db = key ? readDB() : null;
  let user = key ? getUser(db, key) : null;
  const plan = user ? user.todayPlan : null;
  const report = buildReport(plan, body, 'app');
  const profile = (user && user.profile) || body.profile || null;

  report.feedback = await coachFeedback(report, profile);

  if (key) {
    // AI javobini kutish davomida fayl o'zgargan bo'lishi mumkin — qayta o'qiymiz.
    db = readDB();
    user = getUser(db, key);
    saveReport(user, report);
    writeDB(db);
  }
  res.json({ ok: true, report });
});

const LANGUAGE_DIRECTIVE = {
  uz: "Javobni FAQAT o'zbek tilida bering. Hech qanday inglizcha yoki boshqa chet tilidagi so'z, qisqartma yoki jargon ishlatmang. Mashq nomlarini inglizcha-lotincha nomi bilan emas, balki o'zbekcha tarjima yoki tavsif bilan yozing (masalan 'Pull-Ups' emas — 'Turnikda tortilish', 'Bench Press' emas — 'Yotib ko'krakni itarish', 'Squat' emas — 'Cho'kkalab turish'). 'Set' o'rniga 'to'plam', 'rep' o'rniga 'takror' so'zlarini ishlating. 'RPE'/'RIR' kabi qisqartmalar o'rniga tushunarli o'zbekcha tavsif bering (masalan 'kuch sarfi darajasi 10 balldan 7 ball'). 'DOMS' o'rniga 'mashqdan keyingi mushak og'rig'i' deng.",
  ru: "Отвечай ТОЛЬКО на русском языке. Не используй иностранные слова, сокращения или жаргон. Названия упражнений переводи или описывай по-русски, а не оставляй на английском (например, не 'Pull-Ups', а 'Подтягивания на турнике'; не 'Bench Press', а 'Жим штанги лёжа'; не 'Squat', а 'Приседания'). Вместо 'RPE'/'RIR' используй понятное описание уровня нагрузки по-русски (например 'уровень нагрузки 7 из 10'). Вместо 'DOMS' говори 'мышечная боль после тренировки'.",
};

app.post('/api/coach/chat', async (req, res) => {
  try {
    const { message, profile, history, lang } = req.body;
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Xabar matni kerak' });
    }
    const languageDirective = LANGUAGE_DIRECTIVE[lang] || LANGUAGE_DIRECTIVE.uz;

    const key = resolveUserKey(req);
    const db = key ? readDB() : null;
    const user = key ? getUser(db, key) : null;

    const effectiveProfile = profile || (user && user.profile) || null;
    const recentHistory = Array.isArray(history)
      ? history.slice(-12)
      : (user ? user.chat.slice(-12) : []);

    const messages = [];
    if (effectiveProfile) {
      messages.push({
        role: 'system',
        content: `Foydalanuvchi profili (JSON):\n${JSON.stringify(effectiveProfile)}`,
      });
    }
    for (const turn of recentHistory) {
      if (turn && (turn.role === 'user' || turn.role === 'assistant') && typeof turn.content === 'string') {
        messages.push({ role: turn.role, content: turn.content });
      }
    }
    messages.push({ role: 'system', content: languageDirective });
    messages.push({ role: 'user', content: message });

    const reply = await callAI(messages);

    if (user) {
      user.chat.push({ role: 'user', content: message, at: new Date().toISOString() });
      user.chat.push({ role: 'assistant', content: reply, at: new Date().toISOString() });
      user.chat = user.chat.slice(-100);
      writeDB(db);
    }

    res.json({ reply });
  } catch (err) {
    console.error('Coach chat xatosi:', err);
    res.status(500).json({ error: "AI coach bilan bog'lanishda xatolik yuz berdi. Birozdan so'ng qayta urinib ko'ring." });
  }
});

const BOT_TEXT = {
  uz: {
    start: "Assalomu alaykum! Men Forma — sizning shaxsiy fitness AI murabbiyingizman.\n\nPastdagi tugmani bosib ilovani oching va shaxsiy profilingizni to'ldiring.",
    openApp: '💪 Formani ochish',
    remind: (plan) => `⏰ Mashg'ulot vaqti tugadi!\n\nBugungi rejangiz:\n${plan.exercises.map((e, i) => `${i + 1}. ${e.name}${e.target ? ` — ${e.target}` : ''}`).join('\n') || '—'}\n\nUshbu mashg'ulotni bajardingizmi?`,
    btnDone: '✅ Ha, to\'liq bajardim',
    btnPartial: '🟡 Qisman bajardim',
    btnSkipped: '❌ Bajarmadim',
    btnDetailed: '📝 Batafsil hisobot',
    askDone: "Barakalla! 🔥 Hisobot saqlandi.\n\nQo'shimcha mashq qildingizmi yoki nimadir o'zgardimi (vazn, takror, og'riq, kayfiyat)? Shu yerga yozib yuboring — hisobotga qo'shaman.",
    askPartial: "Yaxshi, qisman ham natija! Qaysi mashqlar qolib ketdi va nima sababdan? Qo'shimcha mashq qilgan bo'lsangiz, ularni ham yozing.\n\nYoki ilovada mashqlarni belgilab chiqing 👇",
    askSkipped: "Hechqisi yo'q, bir kun hal qilmaydi. Sababi nima edi — vaqt, charchoq, og'riq yoki boshqa narsa? Yozib yuboring, keyingi rejani shunga moslayman.",
    noteSaved: '✍️ Izoh hisobotga qo\'shildi.',
    already: 'Bu mashg\'ulot bo\'yicha hisobot allaqachon qabul qilingan.',
  },
  ru: {
    start: "Здравствуйте! Я Forma — ваш личный фитнес-тренер с искусственным интеллектом.\n\nНажмите кнопку ниже, откройте приложение и заполните профиль.",
    openApp: '💪 Открыть Forma',
    remind: (plan) => `⏰ Время тренировки прошло!\n\nВаш план на сегодня:\n${plan.exercises.map((e, i) => `${i + 1}. ${e.name}${e.target ? ` — ${e.target}` : ''}`).join('\n') || '—'}\n\nВы выполнили эту тренировку?`,
    btnDone: '✅ Да, полностью',
    btnPartial: '🟡 Частично',
    btnSkipped: '❌ Не выполнил',
    btnDetailed: '📝 Подробный отчёт',
    askDone: "Отлично! 🔥 Отчёт сохранён.\n\nДелали дополнительные упражнения или что-то изменилось (вес, повторения, боль, самочувствие)? Напишите сюда — добавлю в отчёт.",
    askPartial: "Хорошо, частичный результат — тоже результат! Какие упражнения остались и почему? Если делали что-то дополнительно — тоже напишите.\n\nИли отметьте упражнения в приложении 👇",
    askSkipped: "Ничего страшного, один день ничего не решает. Что помешало — время, усталость, боль или что-то другое? Напишите, и я подстрою следующий план.",
    noteSaved: '✍️ Комментарий добавлен в отчёт.',
    already: 'Отчёт по этой тренировке уже принят.',
  },
};

function appUrlWith(query) {
  if (!APP_URL) return null;
  return APP_URL + (APP_URL.includes('?') ? '&' : '?') + query;
}

if (BOT_TOKEN) {
  const bot = new TelegramBot(BOT_TOKEN, { polling: true });

  bot.onText(/\/start/, (msg) => {
    const tx = BOT_TEXT[msg.from && msg.from.language_code === 'ru' ? 'ru' : 'uz'];
    const options = APP_URL
      ? { reply_markup: { inline_keyboard: [[{ text: tx.openApp, web_app: { url: APP_URL } }]] } }
      : {};
    bot.sendMessage(msg.chat.id, tx.start, options);
  });

  // 2 soat o'tgach "bajardingizmi?" deb so'rash.
  async function sendDueReminders() {
    const db = readDB();
    const now = Date.now();
    let changed = false;
    for (const [key, user] of Object.entries(db.users)) {
      if (!key.startsWith('tg_')) continue;
      const plan = user.todayPlan;
      if (!plan || !plan.id || plan.reminded || plan.reportedAt || !plan.remindAt) continue;
      const due = Date.parse(plan.remindAt);
      if (now < due) continue;
      plan.reminded = true;
      changed = true;
      if (now - due > 12 * 3600 * 1000) continue; // juda eski — bezovta qilmaymiz
      const tx = BOT_TEXT[plan.lang] || BOT_TEXT.uz;
      const keyboard = [
        [{ text: tx.btnDone, callback_data: `rep:done:${plan.id}` }],
        [{ text: tx.btnPartial, callback_data: `rep:partial:${plan.id}` }, { text: tx.btnSkipped, callback_data: `rep:skipped:${plan.id}` }],
      ];
      const detailedUrl = appUrlWith('report=1');
      if (detailedUrl) keyboard.push([{ text: tx.btnDetailed, web_app: { url: detailedUrl } }]);
      try {
        await bot.sendMessage(key.slice(3), tx.remind(plan), { reply_markup: { inline_keyboard: keyboard } });
      } catch (err) {
        console.error('Eslatma yuborilmadi:', key, err.message);
      }
    }
    if (changed) writeDB(db);
  }
  setInterval(() => { sendDueReminders().catch((e) => console.error('Eslatma xatosi:', e.message)); }, 60 * 1000);
  setTimeout(() => sendDueReminders().catch(() => {}), 10 * 1000);

  bot.on('callback_query', async (q) => {
    const m = /^rep:(done|partial|skipped):([a-f0-9]+)$/.exec(q.data || '');
    if (!m) return bot.answerCallbackQuery(q.id).catch(() => {});
    const [, status, planId] = m;
    const key = `tg_${q.from.id}`;
    const db = readDB();
    const user = getUser(db, key);
    const plan = user.todayPlan;
    const tx = BOT_TEXT[(plan && plan.lang) || 'uz'];
    bot.answerCallbackQuery(q.id).catch(() => {});
    const chatId = q.message ? q.message.chat.id : q.from.id;

    if (!plan || plan.id !== planId || plan.reportedAt) {
      return bot.sendMessage(chatId, tx.already).catch(() => {});
    }

    const report = buildReport(plan, { status, lang: plan.lang }, 'bot');
    saveReport(user, report);
    user.awaitingNote = { reportId: report.id, until: Date.now() + 6 * 3600 * 1000 };
    writeDB(db);

    if (q.message) {
      bot.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: chatId, message_id: q.message.message_id }).catch(() => {});
    }
    const ask = status === 'done' ? tx.askDone : status === 'partial' ? tx.askPartial : tx.askSkipped;
    const opts = {};
    const detailedUrl = appUrlWith('report=1');
    if (status === 'partial' && detailedUrl) {
      opts.reply_markup = { inline_keyboard: [[{ text: tx.btnDetailed, web_app: { url: detailedUrl } }]] };
    }
    bot.sendMessage(chatId, ask, opts).catch(() => {});
  });

  // Hisobotdan keyingi erkin matn — izoh sifatida qo'shiladi va murabbiy javob beradi.
  bot.on('message', async (msg) => {
    if (!msg.text || msg.text.startsWith('/') || !msg.from) return;
    const key = `tg_${msg.from.id}`;
    let db = readDB();
    let user = getUser(db, key);
    const waiting = user.awaitingNote;
    if (!waiting || Date.now() > waiting.until) return;
    const report = user.reports.find((r) => r.id === waiting.reportId);
    if (!report) return;

    report.note = [report.note, cleanStr(msg.text, 1000)].filter(Boolean).join('\n');
    writeDB(db);
    const tx = BOT_TEXT[report.lang] || BOT_TEXT.uz;
    bot.sendChatAction(msg.chat.id, 'typing').catch(() => {});

    const feedback = await coachFeedback(report, user.profile);
    db = readDB();
    user = getUser(db, key);
    const saved = user.reports.find((r) => r.id === waiting.reportId);
    if (saved && feedback) saved.feedback = feedback;
    writeDB(db);
    bot.sendMessage(msg.chat.id, feedback ? `${tx.noteSaved}\n\n🧑‍🏫 ${feedback}` : tx.noteSaved).catch(() => {});
  });

  bot.on('polling_error', (err) => console.error('Telegram polling xatosi:', err.message));

  console.log('Telegram bot polling rejimida ishga tushdi.');
} else {
  console.warn("BOT_TOKEN topilmadi — Telegram bot ishga tushmadi. Faqat web demo rejimi ishlaydi.");
}

app.listen(PORT, () => {
  console.log(`Forma server ${PORT}-portda ishga tushdi.`);
});
