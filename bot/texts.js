// Botning barcha o'zbekcha matnlari va tugmalari bir joyda.

const MENU = {
  workout: "🏋️ Bugungi mashg'ulot",
  report: '📋 Hisobot berish',
  food: '🍽 Ovqatlanish',
  measure: "📏 O'lchamlar",
  profile: '👤 Profil',
  help: '❓ Yordam',
};

const MAIN_KEYBOARD = {
  reply_markup: {
    keyboard: [
      [{ text: MENU.workout }],
      [{ text: MENU.report }, { text: MENU.food }],
      [{ text: MENU.measure }, { text: MENU.profile }],
      [{ text: MENU.help }],
    ],
    resize_keyboard: true,
    is_persistent: true,
  },
};

const GOALS = {
  muscle: 'Mushak olish',
  strength: 'Kuch oshirish',
  fatloss: 'Ozish',
  recomp: "Tana tarkibini o'zgartirish",
  health: "Sog'lom forma",
};
const EXPERIENCE = {
  beginner: 'Yangi boshlovchi',
  intermediate: "O'rta daraja",
  advanced: 'Tajribali',
};
const ACTIVITY = {
  low: "Kam harakat (o'tirib ishlayman)",
  medium: "O'rtacha harakat",
  high: "Ko'p harakat (jismoniy ish)",
};
const GENDER = { male: 'Erkak', female: 'Ayol' };
const MUSCLES = {
  chest: "Ko'krak",
  back: 'Orqa',
  legs: 'Oyoq',
  shoulders: 'Yelka',
  arms: "Qo'llar",
  full: 'Butun tana',
  coach: 'Murabbiy tanlasin',
};
const TIMES = { 60: '1 soat', 90: '1,5 soat', 120: '2 soat', 150: '2,5 soat' };
const SLEEP = { 4: '4 soat va kam', 5: '5 soat', 6: '6 soat', 7: '7 soat', 8: '8 soat', 9: '9 soat va ko\'p' };
const FEELINGS = { 1: '😫', 2: '😕', 3: '😐', 4: '🙂', 5: '💪' };

const T = {
  welcomeNew:
    "Assalomu alaykum! 👋 Men <b>Forma</b> — shaxsiy fitnes murabbiyingizman.\n\n" +
    "Har kuni holatingizga qarab mashg'ulot tuzaman, har bir mashq uchun video ko'rsataman, " +
    "ovqatlanishni hisoblayman va natijangizni kuzatib boraman.\n\n" +
    "Avval siz bilan tanishib olaylik — bu 1 daqiqa vaqt oladi.",
  welcomeBack: (name) => `Xush kelibsiz, <b>${name}</b>! 💪 Pastdagi menyudan kerakli bo'limni tanlang.`,
  askName: 'Ismingiz nima?',
  askGender: 'Jinsingiz:',
  askAge: 'Yoshingiz nechada? (faqat raqam, masalan: 28)',
  askHeight: "Bo'yingiz necha santimetr? (masalan: 178)",
  askWeight: 'Vazningiz necha kilogramm? (masalan: 75)',
  askGoal: 'Asosiy maqsadingiz qaysi?',
  askExp: 'Mashg\'ulot tajribangiz qanday?',
  askFreq: 'Haftada necha marta mashg\'ulot qila olasiz?',
  askActivity: 'Kundalik hayotda qancha harakat qilasiz?',
  badNumber: (min, max) => `Iltimos, ${min} dan ${max} gacha bo'lgan raqam yozing.`,
  badName: 'Iltimos, ismingizni yozing (2–40 harf).',
  profileDone: (p, n) =>
    `Rahmat, <b>${p.name}</b>! Profilingiz tayyor ✅\n\n` +
    `🎯 Maqsad: ${GOALS[p.goal]}\n📏 ${p.height} sm, ${p.weight} kg, ${p.age} yosh\n` +
    `🏋️ Haftada ${p.weeklyFrequency} marta, ${EXPERIENCE[p.experience].toLowerCase()}\n\n` +
    `<b>Kunlik ovqatlanish maqsadingiz:</b>\n🔥 ${n.kcal} kkal\n🥩 Oqsil: ${n.proteinG} g\n🍚 Uglevod: ${n.carbG} g\n🥑 Yog': ${n.fatG} g\n\n` +
    "Mashg'ulotga tayyor bo'lsangiz — «🏋️ Bugungi mashg'ulot» tugmasini bosing.",

  briefStart: "Mashg'ulot tuzishdan oldin bugungi holatingizni bilishim kerak. 6 ta qisqa savol.\n\n<b>1/6.</b> Bugungi energiyangiz 1 dan 10 gacha qancha?",
  askSleep: '<b>2/6.</b> Bu kecha necha soat uxladingiz?',
  askLast: "<b>3/6.</b> Oxirgi mashg'ulot qachon bo'lgan va nima ishlangan?\n(masalan: 2 kun oldin, yelka)",
  askMuscle: '<b>4/6.</b> Bugun qaysi mushak guruhini ishlaymiz?',
  askTime: "<b>5/6.</b> Bugun mashg'ulot uchun qancha vaqtingiz bor? (o'rtacha me'yor — 2 soat)",
  askPain: "<b>6/6.</b> Biror joyingiz og'riyaptimi yoki noqulaylik bormi? Bo'lsa yozing.",
  briefSummary: (b) =>
    `Oldim ✅\n⚡ Energiya: ${b.energy}/10\n😴 Uyqu: ${SLEEP[b.sleep] || b.sleep + ' soat'}\n` +
    `🏋️ Oxirgi mashg'ulot: ${b.last}\n💪 Bugun: ${MUSCLES[b.muscle]}\n⏱ Vaqt: ${TIMES[b.time]}\n🩹 Og'riq: ${b.pain}`,
  generating: "⏳ Rejangizni tuzyapman, 20–60 soniya kuting...",
  aiFailed: "Kechirasiz, murabbiy hozir javob bera olmadi. Birozdan keyin qayta urinib ko'ring.",
  planReady: (name) => `📋 <b>${name ? name + ', b' : 'B'}ugungi rejangiz tayyor!</b>`,
  planFooter: (time) =>
    `Har bir mashq ostidagi <b>▶ Video</b> tugmasi texnikani ko'rsatadi, <b>🖼</b> — rasmini.\n\n` +
    `Mashg'ulot tugagach hisobot berasiz. ⏰ Taxminan <b>${time}</b> da o'zim so'rayman.`,
  noProfile: "Avval profilingizni to'ldiraylik. /start buyrug'ini bosing.",

  noPendingPlan: "Hozir hisobot kutilayotgan mashg'ulot yo'q. Avval «🏋️ Bugungi mashg'ulot» orqali reja oling.",
  alreadyReported: "Bu mashg'ulot bo'yicha hisobot allaqachon qabul qilingan ✅",
  reportAsk: (list) => `⏰ <b>Mashg'ulot qanday o'tdi?</b>\n\nBugungi rejangiz:\n${list}\n\nUshbu mashg'ulotni bajardingizmi?`,
  checklistTitle:
    "Bajarganlaringizni belgilang (tugmani bossangiz ✅ bo'ladi).\nRejada bo'lmagan mashq qilgan bo'lsangiz — «➕ Qo'shimcha mashq».",
  askExtra: "Qo'shimcha mashqni yozing: nomi va hajmi.\n(masalan: Planka 3 × 1 daqiqa yoki Turnikda tortilish 3 × 8)",
  extraAdded: (name) => `➕ Qo'shildi: ${name}`,
  askFeeling: "O'zingizni qanday his qildingiz?",
  askNoteDone: "Nimadir o'zgardimi? (vazn, takror, og'riq, kayfiyat) Yozib yuboring — hisobotga qo'shaman.",
  askNoteSkipped: "Hechqisi yo'q, bir kun hal qilmaydi. Sababi nima edi — vaqt, charchoq, og'riq yoki boshqa narsa?",
  reportSaved: (r, streak) =>
    `✅ <b>Hisobot qabul qilindi</b>\n${STATUS[r.status]} — ${r.exercises.filter((e) => e.done).length}/${r.exercises.length} band bajarildi` +
    (r.extras.length ? `\n➕ Qo'shimcha: ${r.extras.map((e) => e.name).join(', ')}` : '') +
    (r.feeling ? `\nKayfiyat: ${FEELINGS[r.feeling]}` : '') +
    (streak ? `\n🔥 ${streak} kun ketma-ket` : ''),
  coachSays: '🧑‍🏫 <b>Murabbiy fikri:</b>',

  foodTitle: (n) =>
    `🍽 <b>Kunlik ovqatlanish maqsadingiz</b>\n\n🔥 ${n.kcal} kkal\n🥩 Oqsil: ${n.proteinG} g\n🍚 Uglevod: ${n.carbG} g\n🥑 Yog': ${n.fatG} g\n\n` +
    "Kuniga 3–4 mahal ovqatlaning, har mahalda oqsilli mahsulot bo'lsin. Suv: kuniga taxminan 2–3 litr.",
  askRecipe: "Uyda qanday mahsulotlar bor? Yozing — shularga mos retsept beraman.",
  askFoodQ: "Ovqatlanish bo'yicha savolingizni yozing.",
  thinking: "⏳ O'ylayapman...",

  measureEmpty: "📏 Hali o'lcham kiritilmagan.\n\nHozirgi o'lchamlaringizni yozib qo'ysangiz, 1, 2, 3 oydan, hatto bir yildan keyin solishtirib ko'rasiz.",
  measureLast: (e) => `📏 <b>Oxirgi o'lchamlar</b> (${fmtDate(e.loggedAt)}):\n${measureLines(e)}`,
  askMeasure: {
    weight: '⚖️ Vazningiz (kg)?',
    waist: '📐 Bel aylanasi (sm)? Kindik ro\'parasidan o\'lchang.',
    chest: "📐 Ko'krak aylanasi (sm)?",
    hips: '📐 Son-dumba aylanasi (sm)? Eng keng joyidan.',
    arm: "💪 Qo'l (biseps) aylanasi (sm)?",
    thigh: '🦵 Son aylanasi (sm)?',
  },
  askPhoto: "📸 Endi rasm yuboring (oldindan va yondan, 1–2 ta). Rasm faqat sizga ko'rinadi.\nRasm kerak bo'lmasa — «Tayyor» tugmasini bosing.",
  photoGot: (n) => `📸 ${n} ta rasm qabul qilindi. Yana yuborishingiz yoki «Tayyor» tugmasini bosishingiz mumkin.`,
  measureSaved: "✅ O'lchamlar saqlandi! Keyingi safar shu natija bilan solishtiramiz.",
  compareNeedTwo: "Solishtirish uchun kamida 2 marta o'lcham kiritilgan bo'lishi kerak.",
  compare: (a, b, days) => `📊 <b>Solishtirish</b>: ${fmtDate(a.loggedAt)} → ${fmtDate(b.loggedAt)} (${days} kun)\n\n${compareLines(a, b)}`,

  profile: (p, n) =>
    `👤 <b>${p.name}</b>\n${GENDER[p.gender]}, ${p.age} yosh\n📏 ${p.height} sm, ${p.weight} kg\n` +
    `🎯 ${GOALS[p.goal]}\n🏋️ ${EXPERIENCE[p.experience]}, haftada ${p.weeklyFrequency} marta\n🚶 ${ACTIVITY[p.activity]}\n\n` +
    `🔥 Kunlik: ${n.kcal} kkal · oqsil ${n.proteinG} g · uglevod ${n.carbG} g · yog' ${n.fatG} g`,

  help:
    "<b>Forma qanday ishlaydi:</b>\n\n" +
    "🏋️ <b>Bugungi mashg'ulot</b> — 6 ta savoldan keyin qizib olishdan boshlanadigan to'liq reja, har mashqqa video va rasm.\n" +
    "📋 <b>Hisobot berish</b> — bajarganingizni belgilaysiz, murabbiy fikr bildiradi. Mashg'ulotdan keyin o'zim ham so'rayman.\n" +
    "🍽 <b>Ovqatlanish</b> — kunlik kaloriya, oqsil, uglevod, yog' va retseptlar.\n" +
    "📏 <b>O'lchamlar</b> — vazn, tana o'lchamlari va rasm, vaqt o'tib solishtirish.\n\n" +
    "Istalgan savolingizni oddiy xabar qilib yozing — murabbiy javob beradi.\n/bekor — joriy savollarni to'xtatish.",
  cancelled: "Bekor qilindi. Menyudan kerakli bo'limni tanlang.",
  stale: 'Bu savol eskirgan.',
  useButtons: "Iltimos, yuqoridagi tugmalardan birini tanlang (yoki /bekor).",
};

const STATUS = {
  done: "✅ To'liq bajarildi",
  partial: '🟡 Qisman bajarildi',
  skipped: '❌ Bajarilmadi',
};

const MEASURE_FIELDS = ['weight', 'waist', 'chest', 'hips', 'arm', 'thigh'];
const MEASURE_LABEL = {
  weight: ['Vazn', 'kg'],
  waist: ['Bel', 'sm'],
  chest: "Ko'krak|sm".split('|'),
  hips: ['Son-dumba', 'sm'],
  arm: ["Qo'l", 'sm'],
  thigh: ['Son', 'sm'],
};

const MONTHS = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];
function fmtDate(iso) {
  const d = new Date(new Date(iso).getTime() + 5 * 3600 * 1000); // Toshkent vaqti
  return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}`;
}
function fmtTime(ms) {
  const d = new Date(ms + 5 * 3600 * 1000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
function measureLines(e) {
  return MEASURE_FIELDS.filter((f) => e[f]).map((f) => `• ${MEASURE_LABEL[f][0]}: ${e[f]} ${MEASURE_LABEL[f][1]}`).join('\n') || '—';
}
function compareLines(a, b) {
  return MEASURE_FIELDS.filter((f) => a[f] && b[f]).map((f) => {
    const diff = Math.round((b[f] - a[f]) * 10) / 10;
    const sign = diff > 0 ? '+' : '';
    return `• ${MEASURE_LABEL[f][0]}: ${a[f]} → ${b[f]} ${MEASURE_LABEL[f][1]} (${sign}${diff})`;
  }).join('\n') || "Umumiy o'lchamlar topilmadi.";
}

module.exports = {
  MENU, MAIN_KEYBOARD, GOALS, EXPERIENCE, ACTIVITY, GENDER, MUSCLES, TIMES, SLEEP, FEELINGS,
  T, STATUS, MEASURE_FIELDS, fmtDate, fmtTime,
};
