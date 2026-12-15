// Reja matnini tahlil qilish, Telegram uchun formatlash va ovqatlanish hisobi.

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function stripKeys(s) {
  return String(s || '').replace(/\s*\{[a-z0-9_]+\}/g, '');
}

// Oddiy belgilashni (### sarlavha, **qalin**, - ro'yxat) Telegram HTML'ga o'girish.
function mdToHtml(text) {
  return stripKeys(text)
    .split('\n')
    .map((raw) => {
      let line = escapeHtml(raw.trimEnd());
      const h = line.match(/^\s*#{1,6}\s+(.*)$/);
      if (h) line = `<b>${h[1].replace(/\*\*/g, '')}</b>`;
      line = line.replace(/^\s*[-*]\s+/, '• ');
      line = line.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
      if (/^\s*-{3,}\s*$/.test(line)) line = '';
      return line;
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Telegram xabari 4096 belgidan oshmasligi uchun bo'laklash (qatorlar bo'yicha).
function splitMessage(html, limit = 3900) {
  if (html.length <= limit) return [html];
  const parts = [];
  let cur = '';
  for (const line of html.split('\n')) {
    if ((cur + '\n' + line).length > limit && cur) { parts.push(cur); cur = line; }
    else cur = cur ? cur + '\n' + line : line;
  }
  if (cur) parts.push(cur);
  return parts;
}

function normName(s) {
  return String(s || '').toLowerCase().replace(/[ʻʼ‘’`]/g, "'").replace(/[^a-zа-яё0-9']+/g, ' ').trim();
}

function findCatalogKey(name, catalog) {
  const n = normName(String(name).replace(/\s+[—-]\s+.*$/, ''));
  const hit = catalog.find((e) => normName(e.uz) === n);
  return hit ? hit.key : '';
}

// Reja matni -> { intro, stages: [{ num, title, items: [{ num, name, key, rows }], notes }] }
function parsePlan(text, catalog = []) {
  const keys = new Set(catalog.map((e) => e.key));
  const plan = { intro: [], stages: [] };
  let stage = null;
  let item = null;
  let n = 0;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line || /^-{3,}$/.test(line)) continue;
    const ex = line.match(/^#{3,6}\s+(\d+)\.\s*(.+)$/);
    if (ex) {
      let title = ex[2].replace(/\*\*/g, '').trim();
      let key = '';
      const km = title.match(/\s*\{([a-z0-9_]+)\}\s*/);
      if (km) { key = km[1]; title = title.replace(km[0], ' ').trim(); }
      if (!keys.has(key)) key = findCatalogKey(title, catalog);
      if (!stage) { stage = { num: 0, title: '', items: [], notes: [] }; plan.stages.push(stage); }
      item = { num: ++n, name: title, key, rows: [] };
      stage.items.push(item);
      continue;
    }
    const h = line.match(/^#{1,3}\s+(.*)$/);
    if (h) {
      const title = h[1].replace(/\*\*/g, '').trim();
      const sm = title.match(/(\d+)\s*-\s*bosqich/i);
      if (sm || plan.stages.length) {
        stage = { num: sm ? Number(sm[1]) : 0, title, items: [], notes: [] };
        plan.stages.push(stage);
        item = null;
      } else {
        plan.intro.push(title);
      }
      continue;
    }
    const body = stripKeys(line.replace(/^[-*]\s+/, ''));
    if (item) {
      const lm = body.match(/^\*\*(.+?):\*\*\s*(.*)$/);
      item.rows.push(lm ? { label: lm[1], value: lm[2] } : { label: '', value: body });
    } else if (stage) {
      stage.notes.push(body);
    } else {
      plan.intro.push(body);
    }
  }
  return plan;
}

function itemHtml(it) {
  let s = `<b>${it.num}. ${escapeHtml(it.name)}</b>`;
  for (const r of it.rows) {
    const v = escapeHtml(r.value).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    s += r.label ? `\n   ${escapeHtml(r.label)}: ${v}` : `\n   <i>${v}</i>`;
  }
  return s;
}

function stageHtml(stage) {
  const parts = [];
  if (stage.title) parts.push(`🔹 <b>${escapeHtml(stage.title)}</b>`);
  stage.items.forEach((it) => parts.push(itemHtml(it)));
  stage.notes.forEach((nt) => parts.push(escapeHtml(nt).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')));
  return parts.join('\n\n');
}

function shorten(s, max) {
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

// Har bir mashq uchun video (va rasm bo'lsa) tugmalari.
function stageKeyboard(stage, catalog) {
  const byKey = Object.fromEntries(catalog.map((e) => [e.key, e]));
  const rows = [];
  for (const it of stage.items) {
    const e = byKey[it.key];
    const label = `▶ ${it.num}. ${shorten(it.name, 28)}`;
    if (e) {
      const row = [{ text: label, url: `https://www.youtube.com/watch?v=${e.videoUz || e.videoRu}` }];
      if (e.img) row.push({ text: '🖼', callback_data: `img:${e.key}` });
      rows.push(row);
    } else {
      const q = encodeURIComponent(`${it.name} mashqi texnikasi`);
      rows.push([{ text: `🔎 ${it.num}. ${shorten(it.name, 26)}`, url: `https://www.youtube.com/results?search_query=${q}` }]);
    }
  }
  return rows.length ? { inline_keyboard: rows } : undefined;
}

// Hisobot uchun bandlar: 1–2-bosqich bitta "qizib olish" bandi, 5-bosqich kirmaydi.
function reportItems(plan) {
  const warm = [];
  const main = [];
  for (const st of plan.stages) {
    for (const it of st.items) {
      if (st.num === 1 || st.num === 2) warm.push(it);
      else if (!(st.num >= 5)) main.push(it);
    }
  }
  const target = (it) => {
    const keyRe = /to'plam|takror|vazn|kuch sarfi|vaqt/i;
    const parts = it.rows.filter((r) => keyRe.test(r.label)).map((r) => r.value.replace(/\*\*/g, ''));
    return shorten(parts.slice(0, 2).join(' · '), 80);
  };
  const out = [];
  if (warm.length) out.push({ name: "Qizib olish va bo'g'imlarni tayyorlash", target: `${warm.length} ta mashq` });
  main.forEach((it) => out.push({ name: shorten(it.name, 100), target: target(it) }));
  return out.slice(0, 20);
}

// --- Ovqatlanish hisobi (Mifflin–St Jeor) ---
const GOAL_PROTEIN_PER_KG = { muscle: 2.0, strength: 2.0, fatloss: 2.2, recomp: 2.2, health: 1.6 };
const ACTIVITY_MULTIPLIER = { low: 1.2, medium: 1.55, high: 1.75 };
const GOAL_KCAL_ADJUST = { fatloss: -500, muscle: 300, strength: 200, recomp: -200, health: 0 };

function nutritionTargets(p = {}) {
  const weight = Number(p.weight) || 70;
  const height = Number(p.height) || 170;
  const age = Number(p.age) || 28;
  const goal = p.goal || 'muscle';
  const bmr = p.gender === 'female'
    ? 10 * weight + 6.25 * height - 5 * age - 161
    : 10 * weight + 6.25 * height - 5 * age + 5;
  const kcal = Math.round(bmr * (ACTIVITY_MULTIPLIER[p.activity] || 1.4) + (GOAL_KCAL_ADJUST[goal] ?? 0));
  const proteinG = Math.round(weight * (GOAL_PROTEIN_PER_KG[goal] || 1.8));
  const fatKcal = Math.round(kcal * 0.25);
  const fatG = Math.round(fatKcal / 9);
  const carbG = Math.round(Math.max(kcal - proteinG * 4 - fatKcal, 0) / 4);
  return { kcal, proteinG, fatG, carbG };
}

// --- Mashg'ulot so'rovi uchun AI ko'rsatmasi (vaqtga qarab) ---
function workoutInstruction(minutes, catalog) {
  const warm = 8;
  const mob = 10;
  const tech = 10;
  const cool = 7;
  const main = Math.max(minutes - warm - mob - tech - cool, 20);
  const exMin = Math.max(3, Math.round(main / 13));
  const exMax = exMin + 1;
  const list = catalog.map((e) => `${e.key} — ${e.uz}`).join('\n');
  return `REJA FORMATI (sarlavhalarni aynan shunday yozing, faqat o'zbek tilida):
Avval 1–2 gapda bugungi qaror (qaysi mushak guruhi va nega).
### 1-bosqich: Qizib olish (5–10 daqiqa)
#### 1. Mashq nomi {kalit}
- **Vaqt:** 5 daqiqa
### 2-bosqich: Yelka va bo'g'imlarni tayyorlash (~${mob} daqiqa)
#### 2. Mashq nomi {kalit}
- **To'plam va takror:** 2 × 15
### 3-bosqich: Yengil vazn bilan texnikani his qilish (~${tech} daqiqa)
#### 3. Birinchi asosiy mashq — yengil vazn {kalit}
- **To'plam va takror:** 2 × 10–12
- **Vazn:** ishchi vaznning 40–50%
### 4-bosqich: Asosiy mashg'ulot (~${main} daqiqa)
#### 4. Mashq nomi {kalit}
- **To'plam va takror:** 4 × 8–10
- **Vazn:** ... kg yoki kuch sarfi darajasi
- **Dam olish:** ... soniya
- **Texnika:** bitta qisqa muhim eslatma
### 5-bosqich: Tinchlanish va cho'zilish (5–10 daqiqa)
#### N. Mashq nomi
- **Vaqt:** ...
Oxirida 1 qatorda: keyingi safar yuklamani qanday oshirish.

QOIDALAR:
- Umumiy vaqt: ${minutes} daqiqa. Qizib olish 5–10 daqiqa. Asosiy qismda ${exMin}–${exMax} ta mashq bo'lsin.
- 1-bosqichda 1–2 ta, 2-bosqichda 2–4 ta yengil yelka/bo'g'im mashqi bo'lsin.
- Mashqlar raqami butun reja bo'ylab ketma-ket davom etadi.
- Mashqlarni iloji boricha quyidagi ro'yxatdan tanlang va nomidan keyin jingalak qavsda kalitini yozing, masalan {bench_press}. Kalit — xizmat belgisi, foydalanuvchi uni ko'rmaydi. Ro'yxatda bo'lmagan mashqqa kalit yozmang.
- Mashq nomini ro'yxatdagi o'zbekcha nom bilan yozing.
Ro'yxat (kalit — nomi):
${list}`;
}

module.exports = {
  escapeHtml, stripKeys, mdToHtml, splitMessage, parsePlan, stageHtml, stageKeyboard,
  reportItems, nutritionTargets, workoutInstruction, normName,
};
