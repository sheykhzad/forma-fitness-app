require('dotenv').config();

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const TelegramBot = require('node-telegram-bot-api');
const { FIT_COACH_SYSTEM_PROMPT } = require('./coach-prompt');
const { createFlow, BOT_COMMANDS } = require('./bot/flow');
const { createMemoryStore } = require('./bot/store');
const { createDB } = require('./db');
const { workoutInstruction } = require('./bot/plan');

const PORT = process.env.PORT || 3000;
const BOT_TOKEN = process.env.BOT_TOKEN;
const APP_URL = process.env.APP_URL;
const { keepAwakeUrl, startKeepAwake } = require('./keep-awake');
let keepAwake = { state: { enabled: false } };
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';
// Asosiy model band bo'lsa (503/429), navbat bilan shu modellar sinab ko'riladi.
const GEMINI_FALLBACK_MODELS = (process.env.GEMINI_FALLBACK_MODELS || 'gemini-2.5-flash,gemini-flash-lite-latest')
  .split(',').map((m) => m.trim()).filter((m) => m && m !== GEMINI_MODEL);
const REPORT_DELAY_MINUTES = Number(process.env.REPORT_DELAY_MINUTES) || 120;
// 'app' — bot ilovani ochadi (standart); 'chat' — hamma narsa bot yozishmasida.
const BOT_MODE = process.env.BOT_MODE === 'chat' ? 'chat' : 'app';

let EXERCISE_CATALOG = [];
try {
  EXERCISE_CATALOG = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'exercise-catalog.json'), 'utf8'));
} catch (err) {
  console.warn('Mashqlar katalogi topilmadi:', err.message);
}

const SERVER_MSG = {
  uz: {
    noUser: 'Foydalanuvchi aniqlanmadi',
    needText: 'Xabar matni kerak',
    chatError: "Murabbiy bilan bog'lanishda xatolik yuz berdi. Birozdan so'ng qayta urinib ko'ring.",
    busy: "Murabbiy hozir juda band (Google serverlari yuklangan). 1–2 daqiqadan so'ng qayta urinib ko'ring.",
    demo: "Namuna rejimi: serverga sun'iy intellekt kaliti ulanmagan. Hosting sozlamalariga GEMINI_API_KEY (bepul) yoki OPENAI_API_KEY kiritilishi kerak.",
    empty: "Murabbiy javob tayyorlay olmadi. Birozdan so'ng qayta urinib ko'ring.",
    noPlan: "Tarjima qilinadigan reja topilmadi",
  },
  ru: {
    noUser: 'Пользователь не определён',
    needText: 'Нужен текст сообщения',
    chatError: 'Не удалось связаться с тренером. Попробуйте ещё раз чуть позже.',
    busy: 'Тренер сейчас перегружен (серверы Google заняты). Попробуйте через 1–2 минуты.',
    demo: 'Пробный режим: к серверу не подключён ключ искусственного интеллекта. В настройках хостинга нужно указать GEMINI_API_KEY (бесплатно) или OPENAI_API_KEY.',
    empty: 'Тренер не смог подготовить ответ. Попробуйте ещё раз чуть позже.',
    noPlan: 'План для перевода не найден',
  },
};

function reqLang(req) {
  const l = (req.body && req.body.lang) || req.headers['x-lang'];
  return l === 'ru' ? 'ru' : 'uz';
}
function msg(req, key) {
  return SERVER_MSG[reqLang(req)][key];
}

const LANGUAGE_TOP = {
  uz: "MUHIM: barcha javoblaringiz FAQAT o'zbek tilida (lotin yozuvida) bo'lsin. Rus yoki ingliz tilidagi so'zlarni aralashtirmang.",
  ru: "ВАЖНО: все ответы — ТОЛЬКО на русском языке. Инструкция ниже написана на узбекском, но отвечать нужно исключительно по-русски, без узбекских и английских слов.",
};

function workoutFormatInstruction(lang) {
  const list = EXERCISE_CATALOG.map((e) => `${e.key} — ${lang === 'ru' ? e.ru : e.uz}`).join('\n');
  if (lang === 'ru') {
    return `ФОРМАТ ПЛАНА (строго соблюдай заголовки):
### Этап 1: Разминка (5–10 минут)
#### 1. Название упражнения {ключ}
- **Время:** ...
### Этап 2: Подготовка плеч и суставов
#### 2. Название {ключ}
- **Подходы и повторения:** 2 × 15
### Этап 3: Техника с лёгким весом
#### 3. Первое основное упражнение — лёгкий вес {ключ}
- **Подходы и повторения:** 2 × 10–12
- **Вес:** 40–50% от рабочего
### Этап 4: Основная тренировка
#### 4. Название {ключ}
- **Подходы и повторения:** ...
- **Вес:** ...
- **Отдых:** ...
- **Техника:** ...
### Этап 5: Заминка и растяжка
Нумерация упражнений сквозная. По возможности выбирай упражнения из списка ниже и после названия в фигурных скобках пиши его ключ, например {bench_press}. Ключ — служебная метка, пользователь её не увидит. Если упражнения нет в списке — ключ не пиши.
Список (ключ — название):
${list}`;
  }
  return `REJA FORMATI (sarlavhalarni aynan shunday yozing):
### 1-bosqich: Qizib olish (5–10 daqiqa)
#### 1. Mashq nomi {kalit}
- **Vaqti:** ...
### 2-bosqich: Yelka va bo'g'imlarni tayyorlash
#### 2. Mashq nomi {kalit}
- **To'plam va takror:** 2 × 15
### 3-bosqich: Yengil vazn bilan texnikani his qilish
#### 3. Birinchi asosiy mashq — yengil vazn {kalit}
- **To'plam va takror:** 2 × 10–12
- **Vazn:** ishchi vaznning 40–50%
### 4-bosqich: Asosiy mashg'ulot
#### 4. Mashq nomi {kalit}
- **To'plam va takror:** ...
- **Vazn:** ...
- **Dam olish:** ...
- **Texnika:** ...
### 5-bosqich: Tinchlanish va cho'zilish
Mashqlar raqami ketma-ket davom etadi. Mashqlarni iloji boricha quyidagi ro'yxatdan tanlang va nomidan keyin jingalak qavs ichida kalitini yozing, masalan {bench_press}. Kalit — xizmat belgisi, foydalanuvchi uni ko'rmaydi. Ro'yxatda bo'lmagan mashqqa kalit yozmang.
Ro'yxat (kalit — nomi):
${list}`;
}

const DB_PATH = path.join(__dirname, 'data', 'db.json');
// DATABASE_URL bo'lsa Postgres (doimiy), aks holda fayl. Ma'lumotlar xotirada, o'zgarishlar fonda saqlanadi.
const database = createDB({ databaseUrl: process.env.DATABASE_URL, filePath: DB_PATH });

function readDB() {
  return database.read();
}

function writeDB(db) {
  database.write(db);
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

  return '';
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

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: systemParts.join('\n\n') }] },
    contents,
  });
  const RETRYABLE = new Set([429, 500, 502, 503, 504]);
  const models = [GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS];
  const missing = new Set();
  let lastErr;
  // Google serverlari band bo'lganda 3 aylana: har aylanada barcha modellar, oralig'ida kutish.
  for (let round = 0; round < 3; round++) {
    if (round) await new Promise((r) => setTimeout(r, round * 4000));
    for (const model of models) {
      if (missing.has(model)) continue;
      let response;
      try {
        response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
          body,
          signal: AbortSignal.timeout(90000),
        });
      } catch (err) {
        lastErr = new Error(`Gemini (${model}) bilan aloqa uzildi: ${err.message}`);
        lastErr.busy = true;
        continue;
      }
      if (response.ok) {
        const data = await response.json();
        const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
        const text = parts.map((p) => p.text || '').join('').trim();
        if (model !== GEMINI_MODEL) console.log(`Gemini zaxira modeli ishlatildi: ${model}`);
        return text;
      }
      const errText = await response.text();
      lastErr = new Error(`Gemini (${model}) javobi xato: ${response.status} ${errText.slice(0, 300)}`);
      if (response.status === 404) { missing.add(model); continue; } // bunday model yo'q
      if (!RETRYABLE.has(response.status)) throw lastErr; // kalit yoki so'rov xatosi — qayta urinish foydasiz
      lastErr.busy = true;
      console.warn(`Gemini (${model}) band: ${response.status}`);
    }
  }
  throw lastErr;
}

// Qaysi kalit kiritilgan bo'lsa, o'sha xizmat ishlatiladi (Gemini ustun).
async function callAI(messages, systemPrompt = FIT_COACH_SYSTEM_PROMPT, lang = 'uz') {
  const L = SERVER_MSG[lang] || SERVER_MSG.uz;
  let text = '';
  if (GEMINI_API_KEY) text = await callGemini(messages, systemPrompt);
  else if (OPENAI_API_KEY) text = await callOpenAI(messages, systemPrompt);
  else return L.demo;
  return text || L.empty;
}

function aiProviderName() {
  if (GEMINI_API_KEY) return `gemini:${GEMINI_MODEL}`;
  if (OPENAI_API_KEY) return `openai:${OPENAI_MODEL}`;
  return 'demo';
}

const app = express();
app.use(express.json({ limit: '8mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => res.json({
  ok: true, ai: aiProviderName(), storage: database.kind, storageReady: database.isReady(),
  keepAwake: keepAwake.state.enabled ? { lastOkAt: keepAwake.state.lastOkAt, lastError: keepAwake.state.lastError } : false,
}));

app.get('/api/profile', (req, res) => {
  const key = resolveUserKey(req);
  if (!key) return res.json({ profile: null });
  const db = readDB();
  res.json({ profile: getUser(db, key).profile });
});

app.post('/api/profile', (req, res) => {
  const key = resolveUserKey(req);
  if (!key) return res.status(400).json({ error: msg(req, 'noUser') });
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
  if (!key) return res.status(400).json({ error: msg(req, 'noUser') });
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
    remindAt: new Date(now + Math.max(REPORT_DELAY_MINUTES, (Number(req.body.brief && req.body.brief.time) || 0) + 15) * 60000).toISOString(),
    reminded: false,
    reportedAt: null,
  };
  writeDB(db);
  res.json({ todayPlan: user.todayPlan });
});

app.post('/api/workout/log', (req, res) => {
  const key = resolveUserKey(req);
  if (!key) return res.status(400).json({ error: msg(req, 'noUser') });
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
  if (!key) return res.status(400).json({ error: msg(req, 'noUser') });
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

function sanitizeNames(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 15).map((x) => cleanStr(typeof x === 'string' ? x : '', 60)).filter(Boolean);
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
    // Qaysi mushak guruhi va qaysi kungi reja ekanligi — keyingi rejani tuzishda kerak.
    // Qo'shimchalar: mashg'ulotdan oldin (so'rovnomada) va keyin (hisobotda) belgilanganlari.
    suppBefore: sanitizeNames(body.suppBefore || (plan && plan.brief && plan.brief.supplements)),
    suppAfter: sanitizeNames(body.suppAfter),
    focus: cleanStr(body.focus || (plan && plan.brief && plan.brief.muscleGroup) || '', 120),
    planCreatedAt: (plan && plan.createdAt) || (typeof body.planCreatedAt === 'string' ? body.planCreatedAt.slice(0, 40) : null),
    lang: body.lang === 'ru' ? 'ru' : (plan && plan.lang) || 'uz',
    source,
    createdAt: new Date().toISOString(),
    feedback: '',
  };
}

const REPORT_FEEDBACK_PROMPT = {
  uz: "Siz Forma murabbiyisiz. Foydalanuvchi bugungi mashg'ulot hisobotini yubordi. 3-4 qisqa gapda javob bering: 1) natijani halol baholang, 2) bitta aniq tavsiya bering (keyingi mashg'ulot, tiklanish yoki ovqatlanish), 3) agar og'riq aytilgan bo'lsa ehtiyot choralarini eslating, 4) qo'shimchalar yozilgan bo'lsa, kerak bo'lsagina bitta qisqa izoh bering (masalan, kreatin bilan ko'proq suv ichish, kechqurun kofein uyquni buzishi, oqsil yetarli bo'lsa BCAA shart emasligi). Faqat o'zbek tilida, chet so'z va jargonlarsiz. Sarlavha va ro'yxat ishlatmang.",
  ru: "Ты тренер Forma. Пользователь прислал отчёт о сегодняшней тренировке. Ответь 3-4 короткими предложениями: 1) честно оцени результат, 2) дай один конкретный совет (следующая тренировка, восстановление или питание), 3) если упомянута боль — напомни о мерах предосторожности, 4) если указаны добавки — при необходимости дай одно короткое замечание (например, пить больше воды с креатином, кофеин вечером мешает сну, при достаточном белке BCAA не нужны). Только на русском языке, без иностранных слов и жаргона. Без заголовков и списков.",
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
  if (report.suppBefore && report.suppBefore.length) lines.push((ru ? 'Добавки до тренировки: ' : "Mashg'ulotdan oldin qo'shimchalar: ") + report.suppBefore.join(', '));
  if (report.suppAfter && report.suppAfter.length) lines.push((ru ? 'Добавки после тренировки: ' : "Mashg'ulotdan keyin qo'shimchalar: ") + report.suppAfter.join(', '));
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
    return await callAI(messages, REPORT_FEEDBACK_PROMPT[report.lang] || REPORT_FEEDBACK_PROMPT.uz, report.lang);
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
  // Hisobot darhol saqlanadi; murabbiy fikri alohida so'rovda keladi — foydalanuvchi kutib qolmaydi.
  if (key) {
    saveReport(user, report);
    writeDB(db);
  }
  res.json({ ok: true, report });
});

app.post('/api/workout/report/feedback', async (req, res) => {
  const key = resolveUserKey(req);
  const body = req.body || {};
  let report = null;
  let profile = body.profile || null;
  if (key) {
    const user = getUser(readDB(), key);
    report = user.reports.find((r) => r.id === body.reportId) || null;
    profile = user.profile || profile;
  } else if (body.report && typeof body.report === 'object') {
    report = buildReport(null, body.report, 'app');
  }
  if (!report) return res.status(404).json({ error: msg(req, 'chatError') });
  if (report.feedback) return res.json({ feedback: report.feedback });

  const feedback = await coachFeedback(report, profile);
  if (key && feedback) {
    // AI javobini kutish davomida fayl o'zgargan bo'lishi mumkin — qayta o'qiymiz.
    const db = readDB();
    const saved = getUser(db, key).reports.find((r) => r.id === report.id);
    if (saved) { saved.feedback = feedback; writeDB(db); }
  }
  res.json({ feedback });
});

const LANGUAGE_DIRECTIVE = {
  uz: "Javobni FAQAT o'zbek tilida bering. Hech qanday inglizcha yoki boshqa chet tilidagi so'z, qisqartma yoki jargon ishlatmang. Mashq nomlarini inglizcha-lotincha nomi bilan emas, balki o'zbekcha tarjima yoki tavsif bilan yozing (masalan 'Pull-Ups' emas — 'Turnikda tortilish', 'Bench Press' emas — 'Yotib ko'krakni itarish', 'Squat' emas — 'Cho'kkalab turish'). 'Set' o'rniga 'to'plam', 'rep' o'rniga 'takror' so'zlarini ishlating. 'RPE'/'RIR' kabi qisqartmalar o'rniga tushunarli o'zbekcha tavsif bering (masalan 'kuch sarfi darajasi 10 balldan 7 ball'). 'DOMS' o'rniga 'mashqdan keyingi mushak og'rig'i' deng.",
  ru: "Отвечай ТОЛЬКО на русском языке. Не используй иностранные слова, сокращения или жаргон. Названия упражнений переводи или описывай по-русски, а не оставляй на английском (например, не 'Pull-Ups', а 'Подтягивания на турнике'; не 'Bench Press', а 'Жим штанги лёжа'; не 'Squat', а 'Приседания'). Вместо 'RPE'/'RIR' используй понятное описание уровня нагрузки по-русски (например 'уровень нагрузки 7 из 10'). Вместо 'DOMS' говори 'мышечная боль после тренировки'.",
};

app.post('/api/coach/chat', async (req, res) => {
  try {
    const { message, profile, history, kind, minutes } = req.body;
    const lang = reqLang(req);
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: msg(req, 'needText') });
    }
    const languageDirective = LANGUAGE_DIRECTIVE[lang];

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
    if (kind === 'workout') {
      const mins = Math.min(Math.max(Number(minutes) || 120, 30), 180);
      messages.push({ role: 'system', content: lang === 'uz' ? workoutInstruction(mins, EXERCISE_CATALOG) : workoutFormatInstruction(lang) });
    }
    messages.push({ role: 'system', content: languageDirective });
    messages.push({ role: 'user', content: message });

    const reply = await callAI(messages, `${LANGUAGE_TOP[lang]}\n\n${FIT_COACH_SYSTEM_PROMPT}`, lang);

    if (user) {
      user.chat.push({ role: 'user', content: message, at: new Date().toISOString() });
      user.chat.push({ role: 'assistant', content: reply, at: new Date().toISOString() });
      user.chat = user.chat.slice(-100);
      writeDB(db);
    }

    res.json({ reply });
  } catch (err) {
    console.error('Coach chat xatosi:', err.message);
    if (err.busy) return res.status(503).json({ error: msg(req, 'busy') });
    res.status(500).json({ error: msg(req, 'chatError') });
  }
});

// Bugungi rejani boshqa tilga o'girish (til almashtirilganda).
app.post('/api/workout/today/translate', async (req, res) => {
  try {
    const lang = reqLang(req);
    const key = resolveUserKey(req);
    const db = key ? readDB() : null;
    const user = key ? getUser(db, key) : null;
    const plan = user && user.todayPlan;
    const sourceText = (plan && plan.text) || (typeof req.body.text === 'string' ? req.body.text : '');
    if (!sourceText) return res.status(400).json({ error: msg(req, 'noPlan') });
    if (!GEMINI_API_KEY && !OPENAI_API_KEY) return res.status(503).json({ error: msg(req, 'demo') });
    if (plan && plan.translations && plan.translations[lang]) {
      return res.json({ text: plan.translations[lang] });
    }

    const prompt = lang === 'ru'
      ? 'Переведи план тренировки на русский язык. Полностью сохрани разметку: заголовки (###, ####), нумерацию, списки, жирный текст и служебные метки в фигурных скобках вроде {bench_press} — их не переводи и не удаляй. Заголовки этапов пиши как «### Этап N: ...». Без иностранных слов. Верни только перевод.'
      : "Mashg'ulot rejasini o'zbek tiliga (lotin yozuvida) tarjima qiling. Belgilashni to'liq saqlang: sarlavhalar (###, ####), raqamlar, ro'yxatlar, qalin matn va jingalak qavsdagi xizmat belgilari ({bench_press} kabi) — ularni tarjima qilmang va o'chirmang. Bosqich sarlavhalarini «### N-bosqich: ...» shaklida yozing. Chet so'zlarsiz. Faqat tarjimani qaytaring.";
    const text = await callAI([{ role: 'user', content: sourceText }], prompt, lang);

    if (key && (GEMINI_API_KEY || OPENAI_API_KEY)) {
      const db2 = readDB();
      const u2 = getUser(db2, key);
      if (u2.todayPlan && plan && u2.todayPlan.id === plan.id) {
        u2.todayPlan.translations = { ...(u2.todayPlan.translations || {}), [lang]: text };
        writeDB(db2);
      }
    }
    res.json({ text });
  } catch (err) {
    console.error('Tarjima xatosi:', err);
    res.status(500).json({ error: msg(req, 'chatError') });
  }
});

// ===== Telegram bot (chat ko'rinishi, faqat o'zbek tilida) =====
const botStats = { mode: 'off', updates: 0, lastUpdateAt: null, expectedUrl: null };
if (!BOT_TOKEN) app.get('/api/bot-status', (req, res) => res.json({ enabled: false }));
if (BOT_TOKEN) {
  const usePolling = process.env.BOT_POLLING === '1' || !APP_URL;
  const bot = new TelegramBot(BOT_TOKEN, { polling: false });
  const flow = createFlow({
    api: bot,
    store: createMemoryStore(database),
    callAI: (messages, prompt) => callAI(messages, prompt, 'uz'),
    catalog: EXERCISE_CATALOG,
    systemPrompt: `${LANGUAGE_TOP.uz}\n\n${FIT_COACH_SYSTEM_PROMPT}`,
    appUrl: APP_URL,
    imgDir: path.join(__dirname, 'public', 'ex-img'),
    reportDelayMin: REPORT_DELAY_MINUTES,
    botMode: BOT_MODE,
  });

  if (BOT_MODE === 'chat') {
    // To'liq chat ko'rinishi: hamma narsa bot yozishmasida.
    bot.on('message', (msg) => { flow.onMessage(msg); });
    bot.setMyCommands(BOT_COMMANDS).catch((err) => console.error('Buyruqlar ro\'yxati o\'rnatilmadi:', err.message));
  } else {
    // Ilova rejimi (standart): bot faqat ilovani ochish tugmasini beradi.
    bot.setMyCommands([]).catch(() => {});
    bot.on('message', (msg) => {
      if (!msg.chat || msg.chat.type !== 'private') return;
      const first = msg.text && msg.text.startsWith('/start');
      const text = first
        ? "Assalomu alaykum! 👋 Men <b>Forma</b> — shaxsiy fitnes murabbiyingizman.\n\nPastdagi tugmani bosib ilovani oching."
        : 'Barcha bo\'limlar ilovada — pastdagi tugmani bosing 👇';
      const opts = { parse_mode: 'HTML' };
      if (APP_URL) opts.reply_markup = { inline_keyboard: [[{ text: '💪 Formani ochish', web_app: { url: APP_URL } }]] };
      bot.sendMessage(msg.chat.id, text, opts).catch((err) => console.error('Xabar yuborilmadi:', err.message));
    });
  }
  // Mashg'ulotdan keyingi "bajardingizmi?" tugmalari ikkala rejimda ham ishlaydi.
  bot.on('callback_query', (q) => { flow.onCallback(q); });

  // Bot holatini tekshirish (maxfiy ma'lumotsiz): webhook to'g'ri joyga ulanganmi, xabarlar kelyaptimi.
  botStats.mode = usePolling ? 'polling' : 'webhook';
  app.get('/api/bot-status', async (req, res) => {
    const out = { enabled: true, mode: botStats.mode, botMode: BOT_MODE, appUrl: APP_URL || null, updatesReceived: botStats.updates, lastUpdateAt: botStats.lastUpdateAt };
    try {
      const me = await bot.getMe();
      out.botUsername = me.username;
      const info = await bot.getWebHookInfo();
      out.webhookPointsHere = !!botStats.expectedUrl && info.url === botStats.expectedUrl;
      out.webhookHost = info.url ? new URL(info.url).host : null;
      out.pendingUpdates = info.pending_update_count;
      out.lastError = info.last_error_message || null;
      out.lastErrorAt = info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : null;
    } catch (err) {
      out.telegramError = err.message;
    }
    res.json(out);
  });

  if (usePolling) {
    bot.deleteWebHook().catch(() => {}).finally(() => bot.startPolling());
    bot.on('polling_error', (err) => console.error('Telegram polling xatosi:', err.message));
    console.log('Telegram bot polling rejimida ishga tushdi.');
  } else {
    // Webhook: Telegram har bir xabarni serverga yuboradi — uxlab qolgan bepul server ham uyg'onadi.
    const hookPath = `/tg-webhook/${crypto.createHash('sha256').update(BOT_TOKEN).digest('hex').slice(0, 32)}`;
    app.post(hookPath, (req, res) => {
      botStats.updates += 1;
      botStats.lastUpdateAt = new Date().toISOString();
      console.log('Telegram xabari keldi:', Object.keys(req.body || {}).filter((k) => k !== 'update_id').join(',') || 'bo\'sh');
      bot.processUpdate(req.body);
      res.sendStatus(200);
    });
    botStats.expectedUrl = `${APP_URL.replace(/\/$/, '')}${hookPath}`;
    bot.setWebHook(`${APP_URL.replace(/\/$/, '')}${hookPath}`, { allowed_updates: JSON.stringify(['message', 'callback_query']) })
      .then(() => console.log(`Telegram bot webhook rejimida ishga tushdi (${APP_URL.replace(/\/$/, '')}/tg-webhook/…).`))
      .catch((err) => console.error('Webhook o\'rnatilmadi:', err.message));
  }

  setInterval(() => { flow.tick().catch((e) => console.error('Eslatma xatosi:', e.message)); }, 60 * 1000);
  setTimeout(() => flow.tick().catch(() => {}), 15 * 1000);
} else {
  console.warn("BOT_TOKEN topilmadi — Telegram bot ishga tushmadi. Faqat veb rejim ishlaydi.");
}

// Avval ma'lumotlar yuklanadi, keyin server so'rov qabul qiladi.
database.init()
  .catch((err) => { console.error('Ma\'lumotlar omboriga ulanib bo\'lmadi:', err.message); process.exit(1); })
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Forma server ${PORT}-portda ishga tushdi.`);
      keepAwake = startKeepAwake({ url: keepAwakeUrl() });
    });
  });

// Render yangilanishda serverni to'xtatadi — oxirgi o'zgarishlar saqlanib qoladi.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    database.close().catch(() => {}).finally(() => process.exit(0));
  });
}
