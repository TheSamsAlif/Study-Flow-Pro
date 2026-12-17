/**
 * Standalone browser-backed API engine mirroring server.py endpoints.
 * Used automatically when no live REACT_APP_BACKEND_URL is configured.
 */

const DB_KEY = "studyflow_local_db_v1";
const WS_CHANNEL = "studyflow_ws_channel";
const localListeners = new Set();

export function subscribeLocalWS(fn) {
  localListeners.add(fn);
  let bc = null;
  if (typeof BroadcastChannel !== "undefined") {
    bc = new BroadcastChannel(WS_CHANNEL);
    bc.onmessage = (ev) => {
      if (ev?.data) fn(ev.data);
    };
  }
  return () => {
    localListeners.delete(fn);
    try { bc?.close(); } catch {}
  };
}

function emitWS(userId, payload) {
  const msg = { targetUserId: userId, ...payload };
  localListeners.forEach((fn) => {
    try { fn(msg); } catch {}
  });
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const bc = new BroadcastChannel(WS_CHANNEL);
      bc.postMessage(msg);
      bc.close();
    } catch {}
  }
}

function nowIso() {
  return new Date().toISOString();
}

function todayStr(offsetDays = 0) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

function makeId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function httpError(status, detail) {
  const err = new Error(detail);
  err.response = { status, data: { detail } };
  return err;
}

function seedDatabase() {
  const ts = nowIso();
  const adminId = "seed-admin-001";
  const studentId = "seed-student-001";
  return {
    users: [
      {
        id: adminId,
        username: "admin",
        name: "অ্যাডমিন",
        password: "admin123",
        role: "admin",
        daily_goal_minutes: 120,
        theme: "dark",
        streak: 0,
        xp: 0,
        last_active: null,
        created_at: ts,
      },
      {
        id: studentId,
        username: "student",
        name: "শিক্ষার্থী",
        password: "student123",
        role: "student",
        daily_goal_minutes: 120,
        theme: "dark",
        streak: 1,
        xp: 20,
        last_active: todayStr(),
        created_at: ts,
      },
    ],
    subjects: [
      { id: makeId(), user_id: studentId, name: "গণিত", color: "#E07A5F", created_at: ts },
      { id: makeId(), user_id: studentId, name: "পদার্থবিজ্ঞান", color: "#81B29A", created_at: ts },
    ],
    tasks: [
      {
        id: makeId(),
        user_id: studentId,
        title: "আজকের ২৫ মিনিটের পোমোডোরো সেশন সম্পন্ন করো",
        subject: "গণিত",
        priority: "high",
        deadline: todayStr(),
        notes: "অধ্যায় ১ অনুশীলন",
        completed: false,
        assigned_by: null,
        created_at: ts,
        completed_at: null,
      },
    ],
    notes: [],
    flashcards: [],
    sessions: [],
    habits: [],
    habit_logs: [],
    moods: [],
    chat_messages: [],
    announcements: [
      {
        id: makeId(),
        title: "StudyFlow Pro-তে স্বাগতম!",
        body: "প্রতিদিন অন্তত ২৫ মিনিট মনোযোগ দিয়ে পড়াশোনা করে তোমার স্ট্রিক শুরু করো।",
        type: "motivation",
        target_ids: [],
        by: "অ্যাডমিন",
        created_at: ts,
      },
    ],
    messages: [],
  };
}

function loadDb() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  const fresh = seedDatabase();
  saveDb(fresh);
  return fresh;
}

function saveDb(db) {
  localStorage.setItem(DB_KEY, JSON.stringify(db));
}

function sanitizeUser(u) {
  if (!u) return null;
  const { password, ...rest } = u;
  return rest;
}

function requireUser(db) {
  const token = localStorage.getItem("sf_token") || "";
  if (!token.startsWith("local:")) throw httpError(401, "Not authenticated");
  const uid = token.slice(6);
  const user = db.users.find((u) => u.id === uid);
  if (!user) throw httpError(401, "User not found");
  return user;
}

function requireAdmin(db) {
  const user = requireUser(db);
  if (user.role !== "admin") throw httpError(403, "Admin access required");
  return user;
}

function updateStreak(user) {
  const today = todayStr();
  if (user.last_active === today) return;
  if (user.last_active === todayStr(-1)) user.streak = (user.streak || 0) + 1;
  else user.streak = 1;
  user.last_active = today;
}

function buildStats(db, userId) {
  const user = db.users.find((u) => u.id === userId) || {};
  const today = todayStr();
  const tasks = db.tasks.filter((t) => t.user_id === userId);
  const today_done = tasks.filter((t) => (t.completed_at || "").startsWith(today)).length;
  const today_total = tasks.filter((t) => !t.completed || (t.completed_at || "").startsWith(today)).length;

  const weekMap = {};
  for (let i = 6; i >= 0; i--) weekMap[todayStr(-i)] = 0;

  const pomodoros = db.sessions.filter((s) => s.user_id === userId && s.type === "pomodoro");
  for (const s of pomodoros) {
    if (s.date in weekMap) weekMap[s.date] += Number(s.duration_minutes) || 0;
  }

  const today_minutes = weekMap[today] || 0;
  const daily_goal = user.daily_goal_minutes || 120;
  const progress_pct = Math.min(100, Math.floor((today_minutes / Math.max(daily_goal, 1)) * 100));
  const total_minutes = pomodoros.reduce((sum, s) => sum + (Number(s.duration_minutes) || 0), 0);

  const badges = [];
  if ((user.streak || 0) >= 3) badges.push({ id: "s3", name: "৩ দিনের স্ট্রিক", icon: "Flame" });
  if ((user.streak || 0) >= 7) badges.push({ id: "s7", name: "সপ্তাহের যোদ্ধা", icon: "Trophy" });
  if ((user.xp || 0) >= 100) badges.push({ id: "x1", name: "১০০ XP", icon: "Star" });
  if ((user.xp || 0) >= 500) badges.push({ id: "x5", name: "৫০০ XP", icon: "Award" });
  if (total_minutes >= 60) badges.push({ id: "fh", name: "প্রথম ঘন্টা", icon: "Clock" });

  return {
    streak: user.streak || 0,
    xp: user.xp || 0,
    today_minutes,
    daily_goal,
    progress_pct,
    today_done,
    today_total,
    week_data: Object.entries(weekMap).map(([date, minutes]) => ({ date, minutes })),
    total_sessions: pomodoros.length,
    total_minutes,
    badges,
  };
}

function sortDesc(items, key = "created_at") {
  return [...items].sort((a, b) => (b[key] || "").localeCompare(a[key] || ""));
}

function safeMathEval(expr) {
  const cleaned = expr.replace(/[^0-9+\-*/().\s]/g, "").trim();
  if (!cleaned || !/[0-9]/.test(cleaned) || !/[+\-*/]/.test(cleaned)) return null;
  try {
    // Tokenize and evaluate simple arithmetic safely via recursive descent
    let pos = 0;
    const str = cleaned.replace(/\s+/g, "");
    const parseExpr = () => {
      let val = parseTerm();
      while (str[pos] === "+" || str[pos] === "-") {
        const op = str[pos++];
        const r = parseTerm();
        val = op === "+" ? val + r : val - r;
      }
      return val;
    };
    const parseTerm = () => {
      let val = parseFactor();
      while (str[pos] === "*" || str[pos] === "/") {
        const op = str[pos++];
        const r = parseFactor();
        val = op === "*" ? val * r : val / r;
      }
      return val;
    };
    const parseFactor = () => {
      if (str[pos] === "(") {
        pos++;
        const v = parseExpr();
        if (str[pos] === ")") pos++;
        return v;
      }
      if (str[pos] === "-") {
        pos++;
        return -parseFactor();
      }
      const start = pos;
      while (pos < str.length && /[0-9.]/.test(str[pos])) pos++;
      if (start === pos) throw new Error("bad");
      return Number(str.slice(start, pos));
    };
    const res = parseExpr();
    if (pos !== str.length || !Number.isFinite(res)) return null;
    return res;
  } catch {
    return null;
  }
}

function buildLocalChatReply(message) {
  const mathAns = safeMathEval(message);
  if (mathAns !== null) {
    return `হিসাবের ফলাফল: **${mathAns}**\n\nধাপে ধাপে অনুশীলন করলে যেকোনো গণিত আরও সহজ হয়ে যাবে!`;
  }
  const low = message.toLowerCase();
  if (low.includes("pomodoro") || message.includes("পোমোডোরো") || message.includes("সময়") || message.includes("রুটিন")) {
    return "কার্যকর পড়াশোনার জন্য **২৫ মিনিট ফোকাস + ৫ মিনিট বিরতি** (পোমোডোরো) পদ্ধতি ব্যবহার করো। প্রতি ৪ সেশন পর ১৫ মিনিট দীর্ঘ বিরতি নাও। Timer ট্যাব থেকে এখনই শুরু করতে পারো!";
  }
  return `তোমার প্রশ্নটি পেয়েছি: "${message}"\n\n**পরামর্শ:**\n- বিষয়টি ছোট ছোট অংশে ভাগ করে নোটস তৈরি করো\n- গুরুত্বপূর্ণ তথ্যগুলো থেকে ফ্ল্যাশকার্ড বানিয়ে রিভিশন দাও\n- ২৫ মিনিটের একটি পোমোডোরো সেশন চালু করে প্র্যাকটিস করো।\n\n*(নোট: বর্তমানে অ্যাপটি স্ট্যান্ডঅ্যালোন লোকাল মোডে চলছে; পূর্ণাঙ্গ GPT AI উত্তরের জন্য লাইভ ব্যাকএন্ড সার্ভার সংযুক্ত করুন।)*`;
}

function summarizeLocally(text) {
  const parts = text
    .split(/(?<=[।.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 5);
  const bullets = (parts.length ? parts : [text.trim()]).slice(0, 6).map((s) => `• ${s}`);
  return bullets.join("\n");
}

function generateFlashcardsLocally(text, count) {
  const sentences = text
    .split(/(?<=[।.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 8);
  const source = sentences.length ? sentences : [text.trim()];
  const cards = [];
  for (let i = 0; i < Math.min(count, Math.max(1, source.length)); i++) {
    const line = source[i % source.length];
    if (line.includes(":") || line.includes("-")) {
      const sep = line.includes(":") ? ":" : "-";
      const idx = line.indexOf(sep);
      const q = line.slice(0, idx).trim();
      const a = line.slice(idx + 1).trim();
      if (q && a) {
        cards.push({ question: `${q} কী?`, answer: a });
        continue;
      }
    }
    cards.push({
      question: `টপিক #${i + 1}: "${line.slice(0, 48)}${line.length > 48 ? "..." : ""}" সম্পর্কে মূল তথ্য কী?`,
      answer: line,
    });
  }
  return cards;
}

export async function handleLocalRequest(method, rawUrl, rawData, params) {
  let data = rawData;
  if (typeof rawData === "string") {
    try { data = JSON.parse(rawData); } catch {}
  }
  const db = loadDb();
  const m = method.toUpperCase();
  const [pathOnly, queryStr] = rawUrl.split("?");
  const path = pathOnly.replace(/^\/+/, "/");
  const qp = new URLSearchParams(queryStr || "");
  if (params) Object.entries(params).forEach(([k, v]) => qp.set(k, String(v)));

  // ---- Auth ----
  if (m === "POST" && path === "/auth/register") {
    const uname = (data?.username || "").toLowerCase().trim();
    if (uname.length < 3) throw httpError(400, "ইউজারনেম অন্তত ৩ অক্ষরের হতে হবে");
    if ((data?.password || "").length < 4) throw httpError(400, "পাসওয়ার্ড অন্তত ৪ অক্ষরের হতে হবে");
    if (db.users.find((u) => u.username === uname)) throw httpError(400, "এই ইউজারনেম ইতিমধ্যে আছে");
    const newUser = {
      id: makeId(),
      username: uname,
      name: (data?.name || uname).trim(),
      password: data.password,
      role: "student",
      daily_goal_minutes: 120,
      theme: "dark",
      streak: 0,
      xp: 0,
      last_active: null,
      created_at: nowIso(),
    };
    db.users.push(newUser);
    saveDb(db);
    return { data: { token: `local:${newUser.id}`, user: sanitizeUser(newUser) } };
  }

  if (m === "POST" && path === "/auth/login") {
    const uname = (data?.username || "").toLowerCase().trim();
    const user = db.users.find((u) => u.username === uname);
    if (!user || user.password !== data?.password) throw httpError(401, "ইউজারনেম বা পাসওয়ার্ড ভুল");
    return { data: { token: `local:${user.id}`, user: sanitizeUser(user) } };
  }

  if (m === "GET" && path === "/auth/me") {
    return { data: sanitizeUser(requireUser(db)) };
  }

  if (m === "PATCH" && path === "/auth/profile") {
    const user = requireUser(db);
    if (data?.name !== undefined) user.name = data.name;
    if (data?.daily_goal_minutes !== undefined) user.daily_goal_minutes = Number(data.daily_goal_minutes);
    if (data?.theme !== undefined) user.theme = data.theme;
    saveDb(db);
    return { data: sanitizeUser(user) };
  }

  if (m === "POST" && path === "/auth/change-password") {
    const user = requireUser(db);
    if (user.password !== data?.current_password) throw httpError(400, "বর্তমান পাসওয়ার্ড ভুল");
    if ((data?.new_password || "").length < 4) throw httpError(400, "নতুন পাসওয়ার্ড অন্তত ৪ অক্ষরের হতে হবে");
    user.password = data.new_password;
    saveDb(db);
    return { data: { ok: true } };
  }

  // ---- Tasks ----
  if (m === "GET" && path === "/tasks") {
    const user = requireUser(db);
    return { data: sortDesc(db.tasks.filter((t) => t.user_id === user.id)) };
  }
  if (m === "POST" && path === "/tasks") {
    const user = requireUser(db);
    const doc = {
      id: makeId(),
      user_id: user.id,
      title: data.title,
      subject: data.subject || null,
      priority: data.priority || "medium",
      deadline: data.deadline || null,
      notes: data.notes || null,
      completed: false,
      assigned_by: null,
      created_at: nowIso(),
      completed_at: null,
    };
    db.tasks.push(doc);
    saveDb(db);
    return { data: doc };
  }
  const taskMatch = path.match(/^\/tasks\/([^/]+)$/);
  if (taskMatch) {
    const user = requireUser(db);
    const tid = taskMatch[1];
    const idx = db.tasks.findIndex((t) => t.id === tid && t.user_id === user.id);
    if (m === "PATCH") {
      if (idx === -1) throw httpError(404, "Not found");
      const task = db.tasks[idx];
      const wasCompleted = task.completed;
      Object.assign(task, {
        ...(data.title !== undefined && { title: data.title }),
        ...(data.subject !== undefined && { subject: data.subject }),
        ...(data.priority !== undefined && { priority: data.priority }),
        ...(data.deadline !== undefined && { deadline: data.deadline }),
        ...(data.notes !== undefined && { notes: data.notes }),
        ...(data.completed !== undefined && { completed: data.completed }),
      });
      if (data.completed && !wasCompleted) {
        task.completed_at = nowIso();
        user.xp = (user.xp || 0) + 10;
      } else if (data.completed === false) {
        task.completed_at = null;
      }
      saveDb(db);
      return { data: task };
    }
    if (m === "DELETE") {
      if (idx !== -1) db.tasks.splice(idx, 1);
      saveDb(db);
      return { data: { ok: true } };
    }
  }

  // ---- Subjects ----
  if (m === "GET" && path === "/subjects") {
    const user = requireUser(db);
    return { data: sortDesc(db.subjects.filter((s) => s.user_id === user.id)) };
  }
  if (m === "POST" && path === "/subjects") {
    const user = requireUser(db);
    const doc = { id: makeId(), user_id: user.id, name: data.name, color: data.color || "#E07A5F", created_at: nowIso() };
    db.subjects.push(doc);
    saveDb(db);
    return { data: doc };
  }
  const subMatch = path.match(/^\/subjects\/([^/]+)$/);
  if (subMatch && m === "DELETE") {
    const user = requireUser(db);
    db.subjects = db.subjects.filter((s) => !(s.id === subMatch[1] && s.user_id === user.id));
    saveDb(db);
    return { data: { ok: true } };
  }

  // ---- Notes ----
  if (m === "GET" && path === "/notes") {
    const user = requireUser(db);
    return { data: sortDesc(db.notes.filter((n) => n.user_id === user.id), "updated_at") };
  }
  if (m === "POST" && path === "/notes") {
    const user = requireUser(db);
    const ts = nowIso();
    const doc = { id: makeId(), user_id: user.id, title: data.title, content: data.content, subject: data.subject || null, summary: null, created_at: ts, updated_at: ts };
    db.notes.push(doc);
    saveDb(db);
    return { data: doc };
  }
  const noteMatch = path.match(/^\/notes\/([^/]+)$/);
  if (noteMatch) {
    const user = requireUser(db);
    const nid = noteMatch[1];
    if (m === "PATCH") {
      const note = db.notes.find((n) => n.id === nid && n.user_id === user.id);
      if (!note) throw httpError(404, "Not found");
      note.title = data.title ?? note.title;
      note.content = data.content ?? note.content;
      note.subject = data.subject !== undefined ? data.subject : note.subject;
      note.updated_at = nowIso();
      saveDb(db);
      return { data: note };
    }
    if (m === "DELETE") {
      db.notes = db.notes.filter((n) => !(n.id === nid && n.user_id === user.id));
      saveDb(db);
      return { data: { ok: true } };
    }
  }

  // ---- Flashcards ----
  if (m === "GET" && path === "/flashcards") {
    const user = requireUser(db);
    return { data: sortDesc(db.flashcards.filter((f) => f.user_id === user.id)) };
  }
  if (m === "POST" && path === "/flashcards") {
    const user = requireUser(db);
    const doc = {
      id: makeId(), user_id: user.id, question: data.question, answer: data.answer,
      subject: data.subject || null, deck: data.deck || "Default",
      review_count: 0, correct_count: 0, created_at: nowIso(),
    };
    db.flashcards.push(doc);
    saveDb(db);
    return { data: doc };
  }
  const fcReviewMatch = path.match(/^\/flashcards\/([^/]+)\/review$/);
  if (fcReviewMatch && m === "POST") {
    const user = requireUser(db);
    const card = db.flashcards.find((f) => f.id === fcReviewMatch[1] && f.user_id === user.id);
    if (card) {
      card.review_count += 1;
      if (qp.get("correct") === "true") card.correct_count += 1;
      saveDb(db);
    }
    return { data: { ok: true } };
  }
  const fcDelMatch = path.match(/^\/flashcards\/([^/]+)$/);
  if (fcDelMatch && m === "DELETE") {
    const user = requireUser(db);
    db.flashcards = db.flashcards.filter((f) => !(f.id === fcDelMatch[1] && f.user_id === user.id));
    saveDb(db);
    return { data: { ok: true } };
  }

  // ---- Sessions & Stats ----
  if (m === "GET" && path === "/sessions") {
    const user = requireUser(db);
    return { data: sortDesc(db.sessions.filter((s) => s.user_id === user.id)) };
  }
  if (m === "POST" && path === "/sessions") {
    const user = requireUser(db);
    const doc = {
      id: makeId(), user_id: user.id,
      duration_minutes: Number(data.duration_minutes) || 25,
      subject: data.subject || null,
      type: data.type || "pomodoro",
      date: todayStr(),
      created_at: nowIso(),
    };
    db.sessions.push(doc);
    if (doc.type === "pomodoro") {
      updateStreak(user);
      user.xp = (user.xp || 0) + doc.duration_minutes;
    }
    saveDb(db);
    return { data: doc };
  }
  if (m === "GET" && path === "/stats") {
    const user = requireUser(db);
    return { data: buildStats(db, user.id) };
  }

  // ---- Habits & Mood ----
  if (m === "GET" && path === "/habits") {
    const user = requireUser(db);
    const today = todayStr();
    const habits = sortDesc(db.habits.filter((h) => h.user_id === user.id));
    return {
      data: habits.map((h) => {
        const completed_dates = db.habit_logs
          .filter((l) => l.user_id === user.id && l.habit_id === h.id)
          .map((l) => l.date);
        return { ...h, completed_dates, done_today: completed_dates.includes(today) };
      }),
    };
  }
  if (m === "POST" && path === "/habits") {
    const user = requireUser(db);
    const doc = { id: makeId(), user_id: user.id, name: data.name, icon: data.icon || "Target", created_at: nowIso() };
    db.habits.push(doc);
    saveDb(db);
    return { data: doc };
  }
  const habitDelMatch = path.match(/^\/habits\/([^/]+)$/);
  if (habitDelMatch && m === "DELETE") {
    const user = requireUser(db);
    db.habits = db.habits.filter((h) => !(h.id === habitDelMatch[1] && h.user_id === user.id));
    db.habit_logs = db.habit_logs.filter((l) => !(l.habit_id === habitDelMatch[1] && l.user_id === user.id));
    saveDb(db);
    return { data: { ok: true } };
  }
  if (m === "POST" && path === "/habits/log") {
    const user = requireUser(db);
    const idx = db.habit_logs.findIndex(
      (l) => l.user_id === user.id && l.habit_id === data.habit_id && l.date === data.date
    );
    if (idx !== -1) {
      db.habit_logs.splice(idx, 1);
      saveDb(db);
      return { data: { toggled: "off" } };
    }
    db.habit_logs.push({ id: makeId(), user_id: user.id, habit_id: data.habit_id, date: data.date, created_at: nowIso() });
    saveDb(db);
    return { data: { toggled: "on" } };
  }
  if (m === "GET" && path === "/mood") {
    const user = requireUser(db);
    return { data: sortDesc(db.moods.filter((x) => x.user_id === user.id), "date") };
  }
  if (m === "POST" && path === "/mood") {
    const user = requireUser(db);
    const date = data.date || todayStr();
    db.moods = db.moods.filter((x) => !(x.user_id === user.id && x.date === date));
    const doc = { id: makeId(), user_id: user.id, mood: data.mood, note: data.note || null, date, created_at: nowIso() };
    db.moods.push(doc);
    saveDb(db);
    return { data: doc };
  }

  // ---- AI ----
  if (m === "GET" && path === "/chat/history") {
    const user = requireUser(db);
    return { data: db.chat_messages.filter((c) => c.user_id === user.id) };
  }
  if (m === "DELETE" && path === "/chat/history") {
    const user = requireUser(db);
    db.chat_messages = db.chat_messages.filter((c) => c.user_id !== user.id);
    saveDb(db);
    return { data: { ok: true } };
  }
  if (m === "POST" && path === "/chat") {
    const user = requireUser(db);
    const sid = data.session_id || `user-${user.id}`;
    db.chat_messages.push({ id: makeId(), user_id: user.id, role: "user", content: data.message, created_at: nowIso() });
    const reply = buildLocalChatReply(data.message || "");
    db.chat_messages.push({ id: makeId(), user_id: user.id, role: "assistant", content: reply, created_at: nowIso() });
    saveDb(db);
    return { data: { reply, session_id: sid } };
  }
  if (m === "POST" && path === "/ai/summarize") {
    requireUser(db);
    if ((data?.text || "").trim().length < 30) throw httpError(400, "অন্তত ৩০ অক্ষর লাগবে");
    return { data: { summary: summarizeLocally(data.text) } };
  }
  if (m === "POST" && path === "/ai/generate-flashcards") {
    const user = requireUser(db);
    const rawCards = generateFlashcardsLocally(data?.text || "", Number(data?.count) || 5);
    const saved = rawCards.map((c) => {
      const doc = {
        id: makeId(), user_id: user.id, question: c.question, answer: c.answer,
        subject: data.subject || null, deck: data.deck || "Generated",
        review_count: 0, correct_count: 0, created_at: nowIso(),
      };
      db.flashcards.push(doc);
      return doc;
    });
    saveDb(db);
    return { data: { cards: saved, count: saved.length } };
  }
  if (m === "POST" && path === "/ai/solve-image") {
    requireUser(db);
    const file = data?.get ? data.get("file") : null;
    const question = data?.get ? data.get("question") : "";
    const fname = file?.name || "uploaded-file";
    const isPdf = fname.toLowerCase().endsWith(".pdf");
    const solution =
      `ফাইল "${fname}" গ্রহণ করা হয়েছে।${question ? `\nপ্রশ্ন: ${question}` : ""}\n\n` +
      `ধাপে ধাপে সমাধানের কাঠামো:\n` +
      `১. প্রদত্ত তথ্য ও শর্তগুলো আলাদা করে নোট করো।\n` +
      `২. সংশ্লিষ্ট সূত্র বা নিয়ম চিহ্নিত করো।\n` +
      `৩. প্রতিটি ধাপ যাচাই করে চূড়ান্ত উত্তর বের করো।\n\n` +
      `*(নোট: ছবি/PDF থেকে স্বয়ংক্রিয় OCR ও GPT সমাধানের জন্য লাইভ ব্যাকএন্ড সার্ভার সংযুক্ত করুন।)*`;
    return { data: { solution, type: isPdf ? "pdf" : "image" } };
  }

  // ---- Inbox & Announcements ----
  if (m === "GET" && path === "/announcements") {
    const user = requireUser(db);
    return {
      data: sortDesc(
        db.announcements.filter(
          (a) => !a.target_ids || a.target_ids.length === 0 || a.target_ids.includes(user.id)
        )
      ),
    };
  }
  if (m === "GET" && path === "/messages") {
    const user = requireUser(db);
    return { data: sortDesc(db.messages.filter((x) => x.student_id === user.id)) };
  }
  const msgReadMatch = path.match(/^\/messages\/([^/]+)\/read$/);
  if (msgReadMatch && m === "POST") {
    const user = requireUser(db);
    const msg = db.messages.find((x) => x.id === msgReadMatch[1] && x.student_id === user.id);
    if (msg) {
      msg.read = true;
      saveDb(db);
    }
    return { data: { ok: true } };
  }

  // ---- Admin ----
  if (m === "GET" && path === "/admin/overview") {
    requireAdmin(db);
    const today = todayStr();
    return {
      data: {
        students: db.users.filter((u) => u.role === "student").length,
        total_tasks: db.tasks.length,
        done_tasks: db.tasks.filter((t) => t.completed).length,
        today_sessions: db.sessions.filter((s) => s.date === today && s.type === "pomodoro").length,
      },
    };
  }
  if (m === "GET" && path === "/admin/students") {
    requireAdmin(db);
    return {
      data: sortDesc(db.users.filter((u) => u.role === "student")).map((s) => {
        const sTasks = db.tasks.filter((t) => t.user_id === s.id);
        const sSessions = db.sessions.filter((x) => x.user_id === s.id && x.type === "pomodoro");
        return {
          ...sanitizeUser(s),
          total_tasks: sTasks.length,
          done_tasks: sTasks.filter((t) => t.completed).length,
          total_minutes: sSessions.reduce((sum, x) => sum + (Number(x.duration_minutes) || 0), 0),
          session_count: sSessions.length,
        };
      }),
    };
  }
  const adminStudentMatch = path.match(/^\/admin\/students\/([^/]+)$/);
  if (adminStudentMatch && m === "GET") {
    requireAdmin(db);
    const s = db.users.find((u) => u.id === adminStudentMatch[1] && u.role === "student");
    if (!s) throw httpError(404, "Student not found");
    return {
      data: {
        student: sanitizeUser(s),
        stats: buildStats(db, s.id),
        tasks: sortDesc(db.tasks.filter((t) => t.user_id === s.id)),
      },
    };
  }
  if (m === "POST" && path === "/admin/assign-task") {
    const admin = requireAdmin(db);
    let ids = data.student_ids || [];
    if (!ids.length) ids = db.users.filter((u) => u.role === "student").map((u) => u.id);
    ids.forEach((sid) => {
      const doc = {
        id: makeId(), user_id: sid, title: data.title, subject: data.subject || null,
        priority: data.priority || "medium", deadline: data.deadline || null, notes: data.notes || null,
        completed: false, assigned_by: admin.name, created_at: nowIso(), completed_at: null,
      };
      db.tasks.push(doc);
      emitWS(sid, { event: "task_assigned", data: { id: doc.id, title: doc.title, priority: doc.priority, by: admin.name, deadline: doc.deadline } });
    });
    saveDb(db);
    return { data: { assigned: ids.length } };
  }
  if (m === "GET" && path === "/admin/announcements") {
    requireAdmin(db);
    return { data: sortDesc(db.announcements) };
  }
  if (m === "POST" && path === "/admin/announce") {
    const admin = requireAdmin(db);
    const doc = {
      id: makeId(), title: data.title, body: data.body, type: data.type || "motivation",
      target_ids: data.target_ids || [], by: admin.name, created_at: nowIso(),
    };
    db.announcements.push(doc);
    saveDb(db);
    const targets = doc.target_ids.length
      ? doc.target_ids
      : db.users.filter((u) => u.role === "student").map((u) => u.id);
    targets.forEach((sid) => emitWS(sid, { event: "announcement", data: doc }));
    return { data: doc };
  }
  const annDelMatch = path.match(/^\/admin\/announcements\/([^/]+)$/);
  if (annDelMatch && m === "DELETE") {
    requireAdmin(db);
    db.announcements = db.announcements.filter((a) => a.id !== annDelMatch[1]);
    saveDb(db);
    return { data: { ok: true } };
  }
  if (m === "POST" && path === "/admin/message") {
    const admin = requireAdmin(db);
    const doc = {
      id: makeId(), student_id: data.student_id, body: data.body,
      urgent: Boolean(data.urgent), by: admin.name, read: false, created_at: nowIso(),
    };
    db.messages.push(doc);
    saveDb(db);
    emitWS(data.student_id, { event: "message", data: doc });
    return { data: doc };
  }
  const adminMsgMatch = path.match(/^\/admin\/messages\/([^/]+)$/);
  if (adminMsgMatch && m === "GET") {
    requireAdmin(db);
    return { data: sortDesc(db.messages.filter((x) => x.student_id === adminMsgMatch[1])) };
  }

  throw httpError(404, `Unknown endpoint: ${m} ${path}`);
}
