// Oddiy fayl ombori: { users: { [key]: user } }. Har bir o'zgarish o'qish→o'zgartirish→yozish bilan bajariladi.
const fs = require('fs');
const path = require('path');

function emptyUser() {
  return { profile: null, todayPlan: null, workouts: [], progress: [], chat: [], reports: [], session: null };
}

function createFileStore(dbPath) {
  function read() {
    try { return JSON.parse(fs.readFileSync(dbPath, 'utf8')); } catch { return { users: {} }; }
  }
  function write(db) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const tmp = dbPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, dbPath);
  }
  function normalize(u) {
    const base = emptyUser();
    const user = { ...base, ...(u || {}) };
    for (const k of ['workouts', 'progress', 'chat', 'reports']) if (!Array.isArray(user[k])) user[k] = [];
    return user;
  }
  return {
    async get(key) {
      return normalize(read().users[key]);
    },
    // fn foydalanuvchi obyektini o'zgartiradi; natija saqlanadi va qaytariladi.
    async update(key, fn) {
      const db = read();
      const user = normalize(db.users[key]);
      const result = fn(user);
      db.users[key] = user;
      write(db);
      return result === undefined ? user : result;
    },
    async keys() {
      return Object.keys(read().users);
    },
  };
}

// Server bilan umumiy xotiradagi ombor (db.js). Ma'lumot yuklanmaguncha bo'sh ro'yxat qaytaradi.
function createMemoryStore(database) {
  function normalize(u) {
    const user = { ...emptyUser(), ...(u || {}) };
    for (const k of ['workouts', 'progress', 'chat', 'reports']) if (!Array.isArray(user[k])) user[k] = [];
    return user;
  }
  return {
    async get(key) {
      return structuredClone(normalize(database.read().users[key]));
    },
    async update(key, fn) {
      const db = database.read();
      const user = normalize(db.users[key]);
      const result = fn(user);
      db.users[key] = user;
      database.write(db);
      return result === undefined ? user : result;
    },
    async keys() {
      return database.isReady() ? Object.keys(database.read().users) : [];
    },
  };
}

module.exports = { createFileStore, createMemoryStore, emptyUser };
