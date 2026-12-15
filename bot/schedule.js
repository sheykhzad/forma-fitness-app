// Haftalik mashg'ulot jadvali va eslatma vaqtini hisoblash (Toshkent vaqti, UTC+5).

const TZ_MS = 5 * 3600 * 1000;
const DAY_SHORT = ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'];
const DAY_FULL = ['yakshanba', 'dushanba', 'seshanba', 'chorshanba', 'payshanba', 'juma', 'shanba'];

// Haftada necha marta — oraliqda dam olish kuni qoladigan qilib taqsimlanadi.
const DEFAULT_DAYS = {
  1: [3],
  2: [2, 5],
  3: [1, 3, 5],
  4: [1, 2, 4, 5],
  5: [1, 2, 3, 4, 5],
  6: [1, 2, 3, 4, 5, 6],
  7: [0, 1, 2, 3, 4, 5, 6],
};

function defaultDays(freq) {
  const n = Math.min(Math.max(Number(freq) || 3, 1), 7);
  return DEFAULT_DAYS[n].slice();
}

function validTime(t) {
  return typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
}

function effectiveSchedule(profile) {
  const s = (profile && profile.schedule) || {};
  const days = Array.isArray(s.days)
    ? [...new Set(s.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort()
    : defaultDays(profile && profile.weeklyFrequency);
  return {
    days,
    time: validTime(s.time) ? s.time : '09:00',
    enabled: s.enabled !== false,
  };
}

function tashkentParts(ms) {
  const d = new Date(ms + TZ_MS);
  const date = d.toISOString().slice(0, 10);
  return { date, wd: d.getUTCDay(), minutes: d.getUTCHours() * 60 + d.getUTCMinutes() };
}

function timeToMinutes(t) {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function weekdayOf(dateStr) {
  return new Date(`${dateStr}T00:00:00Z`).getUTCDay();
}

// Bugundan keyingi eng yaqin mashg'ulot kuni (bugun kirmaydi).
function nextTrainingDate(sched, todayStr) {
  for (let i = 1; i <= 7; i++) {
    const d = addDays(todayStr, i);
    if (sched.days.includes(weekdayOf(d))) return d;
  }
  return null;
}

function daysLabel(days) {
  return days.length === 7 ? 'har kuni' : days.map((d) => DAY_SHORT[d]).join(', ');
}

module.exports = {
  DAY_SHORT, DAY_FULL, defaultDays, effectiveSchedule, tashkentParts, timeToMinutes,
  addDays, weekdayOf, nextTrainingDate, daysLabel, validTime,
};
