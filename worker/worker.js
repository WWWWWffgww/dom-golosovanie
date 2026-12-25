// Cloudflare Worker «dom-golosovanie» — бекенд голосування ЖБК «Метробудівник-3» (D1).
// Це ЗБЕРЕЖЕНА З ПРОДАКШЕНУ ВЕРСІЯ + ЗАХИСТ (див. worker/README.md). Секрети — лише у змінних Worker
// (SETUP_KEY, RESEND_API_KEY, MAIL_FROM, TELEGRAM_*), у код їх не вписувати.

const MAX_APT = 240;
const TOKEN_DAYS = 1;
const REC_MIN = 15;
const PBKDF2_ITER = 100000; // максимум, який дозволяє Workers WebCrypto
const ALLOWED_ORIGINS = ["https://wwwwwffgww.github.io"];
const MAX_BODY = 20000;
const FIO_RE = /^[А-Яа-яЁёЇїІіЄєҐґ'’\-]{2,}(\s+[А-Яа-яЁёЇїІіЄєҐґ'’\-]{2,})+$/u;

function cfg(env) {
  return {
    SETUP_KEY: env.SETUP_KEY || "", // БЕЗ значення за замовчуванням: без SETUP_KEY перший адмін не створюється
    RESEND_KEY: env.RESEND_API_KEY || "",
    MAIL_FROM: env.MAIL_FROM || "onboarding@resend.dev"
  };
}

const J = (o, status = 200) => new Response(JSON.stringify(o), {
  status,
  headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
});
const now = () => Date.now();
const normEmail = (e) => String(e || "").trim().toLowerCase();
const clip = (s, n) => String(s == null ? "" : s).slice(0, n);
const escHtml = (s) => String(s == null ? "" : s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
const enc = (s) => new TextEncoder().encode(s);
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

// криптостійкий випадковий рядок без зсуву (rejection sampling)
const rnd = (n, abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789abcdefghijkmnpqrstuvwxyz") => {
  const limit = 256 - (256 % abc.length);
  let s = "";
  while (s.length < n) {
    const a = new Uint8Array(n * 2);
    crypto.getRandomValues(a);
    for (let i = 0; i < a.length && s.length < n; i++) if (a[i] < limit) s += abc[a[i] % abc.length];
  }
  return s;
};
// порівняння за постійний час
function safeEq(a, b) {
  a = String(a == null ? "" : a); b = String(b == null ? "" : b);
  let r = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return r === 0;
}
// паролі: PBKDF2-SHA256; старі хеші (SHA-256 salt:pw) перевіряються й оновлюються при вході
async function sha(pw, salt) { return hex(await crypto.subtle.digest("SHA-256", enc(salt + ":" + pw))); }
async function pbkdf2(pw, salt, iter) {
  const key = await crypto.subtle.importKey("raw", enc(pw), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc(salt), iterations: iter }, key, 256));
}
async function hashPw(pw, salt) { return "pbkdf2$" + PBKDF2_ITER + "$" + await pbkdf2(pw, salt, PBKDF2_ITER); }
async function verifyPw(pw, salt, stored) {
  stored = String(stored || "");
  if (stored.startsWith("pbkdf2$")) {
    const p = stored.split("$");
    return safeEq(await pbkdf2(pw, salt, Math.min(parseInt(p[1], 10) || PBKDF2_ITER, PBKDF2_ITER)), p[2]);
  }
  return safeEq(await sha(pw, salt), stored);
}

// ---------- ліміт запитів (у D1) ----------
let rateReady = false;
async function ensureRate(db) {
  if (rateReady) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS rate_limits(k TEXT PRIMARY KEY, n INTEGER, reset INTEGER)").run();
  rateReady = true;
}
// true — ліміт вичерпано
async function limited(db, key, max, windowMs) {
  await ensureRate(db);
  const t = now();
  const r = await db.prepare("SELECT n,reset FROM rate_limits WHERE k=?").bind(key).first();
  if (!r || Number(r.reset) < t) {
    await db.prepare("INSERT INTO rate_limits(k,n,reset) VALUES(?,1,?) ON CONFLICT(k) DO UPDATE SET n=1,reset=excluded.reset").bind(key, t + windowMs).run();
    return false;
  }
  if (Number(r.n) >= max) return true;
  await db.prepare("UPDATE rate_limits SET n=n+1 WHERE k=?").bind(key).run();
  return false;
}
const TOO_MANY = () => J({ ok: false, error: "Забагато спроб. Спробуйте через 15 хвилин." }, 429);
const clientIp = (req) => req.headers.get("CF-Connecting-IP") || "unknown";

function pollOptions(poll) {
  try { const a = JSON.parse(poll.options || "[]"); return Array.isArray(a) ? a : []; } catch (_) { return []; }
}
async function tally(db, pollId) {
  const rs = await db.prepare("SELECT choice, COUNT(*) c FROM votes WHERE poll_id=? GROUP BY choice").bind(pollId).all();
  const by = {}; let total = 0;
  for (const row of rs.results || []) { by[String(row.choice)] = row.c; total += row.c; }
  return { by, total };
}
const POLL_COLS = "id,question,description,options,status,created,mode,ends_at,published";
async function activePoll(db) { return await db.prepare(`SELECT ${POLL_COLS} FROM polls WHERE status='active' ORDER BY id DESC LIMIT 1`).first(); }
async function getPoll(db, id) { return await db.prepare(`SELECT ${POLL_COLS} FROM polls WHERE id=?`).bind(id).first(); }

function resultsText(poll, t) {
  const opts = pollOptions(poll);
  const p = (n) => t.total ? Math.round(n / t.total * 100) : 0;
  const lines = opts.map((o, i) => { const c = t.by[String(i)] || 0; return `• ${escHtml(o)}: ${c} (${p(c)}%)`; }).join("\n");
  return `<b>Голосування ЖБК «Метробудівник-3»</b>\n${escHtml(poll.question)}\n\n${lines}\n\n👥 Усього голосів: ${t.total}`;
}
async function getSetting(db, k) { const r = await db.prepare("SELECT v FROM settings WHERE k=?").bind(k).first(); return r ? r.v : ""; }
async function setSetting(db, k, v) { await db.prepare("INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v").bind(k, v).run(); }
async function tgSend(db, text) {
  const tok = await getSetting(db, "tg_token"), chat = await getSetting(db, "tg_channel");
  if (!tok || !chat) return { ok: false, error: "Telegram не налаштовано в адмінці" };
  try {
    const res = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text, parse_mode: "HTML", disable_web_page_preview: true })
    });
    const j = await res.json();
    return j.ok ? { ok: true } : { ok: false, error: j.description || "Telegram error" };
  } catch (e) { return { ok: false, error: String(e) }; }
}
async function sendMail(c, to, subject, text) {
  if (!c.RESEND_KEY) return { ok: false, error: "email не налаштовано" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Authorization": "Bearer " + c.RESEND_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "Голосування ЖБК <" + c.MAIL_FROM + ">", to: [to], subject, text })
    });
    return res.ok ? { ok: true } : { ok: false, error: "mail " + res.status };
  } catch (e) { return { ok: false, error: String(e) }; }
}
async function getAdmin(db, email) { return await db.prepare("SELECT * FROM admins WHERE email=?").bind(normEmail(email)).first(); }
async function authToken(db, token) {
  if (!token) return null;
  const a = await db.prepare("SELECT * FROM admins WHERE token=?").bind(String(token)).first();
  if (!a || !a.token || a.status !== "active" || Number(a.token_exp) < now()) return null;
  return a;
}
async function issueToken(db, email) {
  const t = rnd(32), exp = now() + TOKEN_DAYS * 864e5;
  await db.prepare("UPDATE admins SET token=?, token_exp=? WHERE email=?").bind(t, exp, normEmail(email)).run();
  return t;
}
async function adminCount(db) { const r = await db.prepare("SELECT COUNT(*) c FROM admins").first(); return r ? r.c : 0; }

function withCors(req, res) {
  const o = req.headers.get("Origin");
  const h = new Headers(res.headers);
  h.set("Access-Control-Allow-Origin", o && ALLOWED_ORIGINS.includes(o) ? o : ALLOWED_ORIGINS[0]);
  h.set("Vary", "Origin");
  h.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  h.set("Access-Control-Allow-Headers", "Content-Type");
  return new Response(res.body, { status: res.status, headers: h });
}

async function route(req, env) {
  if (req.method === "OPTIONS") return J({});
  const db = env.DB, c = cfg(env);
  if (req.method === "GET") {
    const poll = await activePoll(db);
    const ended = poll && poll.ends_at && Number(poll.ends_at) < now();
    return J({
      ok: true, ended: !!ended,
      poll: poll ? { id: poll.id, question: poll.question, description: poll.description || "", options: pollOptions(poll), mode: poll.mode || "identified", ends_at: poll.ends_at || null } : null,
      results: poll ? await tally(db, poll.id) : { by: {}, total: 0 }
    });
  }
  if (req.method !== "POST") return J({ ok: false, error: "method" }, 405);
  const origin = req.headers.get("Origin");
  if (origin && !ALLOWED_ORIGINS.includes(origin)) return J({ ok: false, error: "origin" }, 403);
  const raw = await req.text();
  if (raw.length > MAX_BODY) return J({ ok: false, error: "Запит завеликий" }, 413);
  let d;
  try { d = JSON.parse(raw); } catch (_) { return J({ ok: false, error: "Невірний запит" }, 400); }
  if (!d || typeof d !== "object") return J({ ok: false, error: "Невірний запит" }, 400);
  if (d.action) return await handleAdmin(d, db, c, req);
  return await handleVote(d, db, req);
}

export default {
  async fetch(req, env) {
    let res;
    try { res = await route(req, env); } catch (e) { console.error("worker error", String(e)); res = J({ ok: false, error: "Помилка сервера" }, 500); }
    return withCors(req, res);
  },
  // Авто-закриття голосувань за часом + публікація результату в Telegram + чистка лічильників
  async scheduled(event, env, ctx) {
    const db = env.DB;
    const rs = await db.prepare("SELECT * FROM polls WHERE status='active' AND ends_at IS NOT NULL AND ends_at < ? AND COALESCE(published,0)=0").bind(now()).all();
    for (const poll of rs.results || []) {
      await db.prepare("UPDATE polls SET status='closed', published=1 WHERE id=?").bind(poll.id).run();
      const t = await tally(db, poll.id);
      await tgSend(db, "🏁 <b>Голосування завершено</b>\n\n" + resultsText(poll, t));
    }
    try { await ensureRate(db); await db.prepare("DELETE FROM rate_limits WHERE reset < ?").bind(now()).run(); } catch (_) {}
  }
};

async function handleVote(d, db, req) {
  const ip = clientIp(req);
  if (await limited(db, "vote:ip:" + ip, 30, 15 * 60000)) return TOO_MANY();
  const choice = String(d.choice == null ? "" : d.choice).trim();
  const pollId = parseInt(d.poll_id, 10);
  const poll = await getPoll(db, pollId);
  if (!poll || poll.status !== "active") return J({ ok: false, error: "Голосування неактивне або не існує" });
  if (poll.ends_at && Number(poll.ends_at) < now()) return J({ ok: false, error: "Голосування завершено" });
  const opts = pollOptions(poll);
  const ci = parseInt(choice, 10);
  if (!(ci >= 0 && ci < opts.length) || String(ci) !== choice) return J({ ok: false, error: "Оберіть варіант відповіді" });

  if (poll.mode === "code") {
    const aptNo = parseInt(d.apt, 10);
    const code = String(d.code == null ? "" : d.code).trim();
    if (!(aptNo >= 1 && aptNo <= MAX_APT) || !/^\d{6}$/.test(code)) return J({ ok: false, error: "Невірний номер квартири або код" });
    if (await limited(db, "code:apt:" + aptNo, 10, 15 * 60000)) return TOO_MANY();
    const apt2 = await db.prepare("SELECT apt_no,code FROM apartments WHERE apt_no=?").bind(aptNo).first();
    // однакова відповідь для «немає квартири» і «невірний код» — не розкриваємо, що саме не так
    if (!apt2 || !safeEq(apt2.code, code)) return J({ ok: false, error: "Невірний номер квартири або код" });
    const dup = await db.prepare("SELECT 1 FROM voted_apartments WHERE poll_id=? AND apt_no=?").bind(pollId, aptNo).first();
    if (dup) return J({ ok: false, error: `Квартира № ${aptNo} вже проголосувала.`, results: await tally(db, pollId) });
    const ts = new Date().toISOString();
    try {
      await db.batch([
        db.prepare("INSERT INTO voted_apartments(poll_id,apt_no,ts) VALUES(?,?,?)").bind(pollId, aptNo, ts),
        db.prepare("INSERT INTO votes(poll_id,ts,choice) VALUES(?,?,?)").bind(pollId, ts, choice)
      ]);
    } catch (_) {
      return J({ ok: false, error: `Квартира № ${aptNo} вже проголосувала.`, results: await tally(db, pollId) });
    }
    return J({ ok: true, anon: true, results: await tally(db, pollId) });
  }

  const apt = parseInt(d.apt, 10);
  const fio = clip(d.fio, 120).trim().replace(/\s+/g, " ");
  const digits = clip(d.phone, 40).replace(/\D/g, "");
  if (!(apt >= 1 && apt <= MAX_APT)) return J({ ok: false, error: "Невірний номер квартири" });
  if (!FIO_RE.test(fio)) return J({ ok: false, error: "ПІБ — лише українські/російські літери, мінімум прізвище та ім'я" });
  if (!/^(?:38)?0\d{9}$/.test(digits)) return J({ ok: false, error: "Невірний номер телефону" });
  const exists = await db.prepare("SELECT 1 FROM votes WHERE poll_id=? AND apt=?").bind(pollId, apt).first();
  if (exists) return J({ ok: false, error: `Квартира № ${apt} вже проголосувала. Змінити голос не можна.`, results: await tally(db, pollId) });
  // IP, геолокація, User-Agent і будь-які поля, що надіслав клієнт, НЕ зберігаються (мінімізація даних; усе це підроблюється)
  try {
    await db.prepare(`INSERT INTO votes(poll_id,ts,apt,place,fio,phone,choice,ip,ip_city,ip_region,ip_country,lat,lon,acc,device,ua)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(pollId, new Date().toISOString(), apt, "кв. " + apt, fio, digits, choice, "", "", "", "", "", "", "", "", "").run();
  } catch (_) {
    return J({ ok: false, error: `Квартира № ${apt} вже проголосувала. Змінити голос не можна.`, results: await tally(db, pollId) });
  }
  return J({ ok: true, results: await tally(db, pollId) });
}

const EMAIL_RE = /^[^@\s<>"']+@[^@\s<>"']+\.[^@\s<>"']+$/;

async function handleAdmin(d, db, c, req) {
  const a = String(d.action);
  const ip = clientIp(req);
  if (a === "admin_status") return J({ ok: true, exists: await adminCount(db) > 0 });
  const email = clip(normEmail(d.email), 200), pw = clip(d.password, 200);

  if (a === "admin_setup") {
    if (await limited(db, "setup:ip:" + ip, 10, 60 * 60000)) return TOO_MANY();
    if (!c.SETUP_KEY || !safeEq(d.setupKey, c.SETUP_KEY)) return J({ ok: false, error: "Невірний код налаштування" });
    if (await adminCount(db) > 0) return J({ ok: false, error: "Адміністратор вже створений. Скористайтесь входом." });
    if (!EMAIL_RE.test(email)) return J({ ok: false, error: "Невірний email" });
    if (pw.length < 8) return J({ ok: false, error: "Пароль мінімум 8 символів" });
    const salt = rnd(16);
    await db.prepare("INSERT INTO admins(email,hash,salt,status,created,token,token_exp,rec_code,rec_exp) VALUES(?,?,?,?,?,?,?,?,?)").bind(email, await hashPw(pw, salt), salt, "active", new Date().toISOString(), "", 0, "", 0).run();
    return J({ ok: true, token: await issueToken(db, email), me: { email, status: "active" } });
  }

  if (a === "admin_register") {
    if (await limited(db, "reg:ip:" + ip, 3, 60 * 60000)) return TOO_MANY();
    if (await adminCount(db) === 0) return J({ ok: false, error: "Спочатку має бути створений перший адміністратор" });
    if (!EMAIL_RE.test(email)) return J({ ok: false, error: "Невірний email" });
    if (pw.length < 8) return J({ ok: false, error: "Пароль мінімум 8 символів" });
    if (await getAdmin(db, email)) return J({ ok: false, error: "Такий email вже зареєстрований" });
    const pend = await db.prepare("SELECT COUNT(*) c FROM admins WHERE status='pending'").first();
    if (pend && pend.c >= 10) return J({ ok: false, error: "Забагато заявок, спробуйте пізніше" });
    const salt = rnd(16);
    await db.prepare("INSERT INTO admins(email,hash,salt,status,created,token,token_exp,rec_code,rec_exp) VALUES(?,?,?,?,?,?,?,?,?)").bind(email, await hashPw(pw, salt), salt, "pending", new Date().toISOString(), "", 0, "", 0).run();
    return J({ ok: true, pending: true });
  }

  if (a === "admin_login") {
    if (await limited(db, "login:email:" + email, 8, 15 * 60000) || await limited(db, "login:ip:" + ip, 30, 15 * 60000)) return TOO_MANY();
    const u = await getAdmin(db, email);
    if (!u) { await hashPw(pw, "x"); return J({ ok: false, error: "Невірний email або пароль" }); } // вирівнюємо час відповіді
    if (!(await verifyPw(pw, u.salt, u.hash))) return J({ ok: false, error: "Невірний email або пароль" });
    if (u.status === "banned") return J({ ok: false, error: "Доступ заборонено" });
    if (u.status === "pending") return J({ ok: false, error: "Акаунт очікує підтвердження першим адміністратором" });
    if (!String(u.hash).startsWith("pbkdf2$")) { // оновлюємо старий хеш
      const salt = rnd(16);
      await db.prepare("UPDATE admins SET salt=?, hash=? WHERE email=?").bind(salt, await hashPw(pw, salt), email).run();
    }
    return J({ ok: true, token: await issueToken(db, email), me: { email, status: "active" } });
  }

  if (a === "admin_recover_request") {
    if (await limited(db, "recreq:ip:" + ip, 10, 60 * 60000) || await limited(db, "recreq:email:" + email, 3, 15 * 60000)) return J({ ok: true });
    const u = await getAdmin(db, email);
    if (u && u.status !== "banned") {
      const code = rnd(6, "0123456789");
      await db.prepare("UPDATE admins SET rec_code=?, rec_exp=?, rec_tries=0 WHERE email=?").bind(code, now() + REC_MIN * 6e4, email).run();
      const mail = await sendMail(c, email, "Код відновлення доступу — голосування ЖБК", `Ваш код відновлення: ${code}\nДійсний ${REC_MIN} хв.\nЯкщо ви не запитували — проігноруйте.`);
      if (!mail.ok) console.error("recovery mail failed", mail.error); // код НІКОЛИ не публікуємо в Telegram
    }
    return J({ ok: true });
  }

  if (a === "admin_recover_confirm") {
    if (await limited(db, "recconf:email:" + email, 8, 15 * 60000) || await limited(db, "recconf:ip:" + ip, 30, 15 * 60000)) return TOO_MANY();
    const u = await getAdmin(db, email);
    if (!u || !u.rec_code) return J({ ok: false, error: "Невірний код" });
    if (Number(u.rec_exp) < now()) return J({ ok: false, error: "Код прострочено" });
    if (Number(u.rec_tries || 0) >= 5) {
      await db.prepare("UPDATE admins SET rec_code='', rec_exp=0 WHERE email=?").bind(email).run();
      return J({ ok: false, error: "Забагато невдалих спроб. Запитайте новий код." });
    }
    if (!safeEq(u.rec_code, String(d.code == null ? "" : d.code))) {
      await db.prepare("UPDATE admins SET rec_tries=COALESCE(rec_tries,0)+1 WHERE email=?").bind(email).run();
      return J({ ok: false, error: "Невірний код" });
    }
    if (pw.length < 8) return J({ ok: false, error: "Пароль мінімум 8 символів" });
    const salt = rnd(16);
    await db.prepare("UPDATE admins SET salt=?, hash=?, rec_code='', rec_exp=0, rec_tries=0, token='', token_exp=0 WHERE email=?").bind(salt, await hashPw(pw, salt), email).run();
    const token = u.status === "active" ? await issueToken(db, email) : "";
    return J({ ok: true, token, status: u.status });
  }

  // ---------- далі лише для активного адміна ----------
  const me = await authToken(db, d.token);
  if (!me) return J({ ok: false, error: "Потрібен вхід", needLogin: true });

  if (a === "admin_polls") {
    const rs = await db.prepare(`SELECT p.id,p.question,p.status,p.created,p.mode,p.ends_at,p.published,
      (SELECT COUNT(*) FROM votes v WHERE v.poll_id=p.id) total FROM polls p ORDER BY p.id DESC`).all();
    return J({ ok: true, polls: rs.results || [], nowTs: now() });
  }
  if (a === "admin_create_poll") {
    const q = clip(d.question, 300).trim();
    const desc = clip(d.description, 2000).trim();
    const mode = d.mode === "code" ? "code" : "identified";
    let opts = Array.isArray(d.options) ? d.options.map((x) => clip(x, 100).trim()).filter(Boolean) : [];
    if (q.length < 5) return J({ ok: false, error: "Введіть заголовок (мін. 5 символів)" });
    if (opts.length < 2) return J({ ok: false, error: "Потрібно щонайменше 2 варіанти відповіді" });
    if (opts.length > 8) opts = opts.slice(0, 8);
    const days = Math.min(Math.max(Number(d.durationDays) || 0, 0), 365);
    const ends_at = days > 0 ? now() + Math.round(days * 864e5) : null;
    await db.prepare("UPDATE polls SET status='closed' WHERE status='active'").run();
    const r = await db.prepare("INSERT INTO polls(question,description,options,status,created,mode,ends_at,published) VALUES(?,?,?,?,?,?,?,0)").bind(q, desc, JSON.stringify(opts), "active", new Date().toISOString(), mode, ends_at).run();
    return J({ ok: true, id: r.meta.last_row_id });
  }
  if (a === "admin_update_poll") {
    const pid = parseInt(d.poll_id, 10);
    const poll = await getPoll(db, pid);
    if (!poll) return J({ ok: false, error: "Голосування не знайдено" });
    if (poll.published) return J({ ok: false, error: "Голосування завершено — редагувати не можна" });
    const q = clip(d.question, 300).trim();
    if (q.length < 5) return J({ ok: false, error: "Введіть заголовок (мін. 5 символів)" });
    const desc = clip(d.description, 2000).trim();
    const vc = await db.prepare("SELECT COUNT(*) c FROM votes WHERE poll_id=?").bind(pid).first();
    const hasVotes = vc && vc.c > 0;
    const sets = ["question=?", "description=?"]; const binds = [q, desc];
    if (!hasVotes) {
      let opts = Array.isArray(d.options) ? d.options.map((x) => clip(x, 100).trim()).filter(Boolean) : null;
      if (opts) {
        if (opts.length < 2) return J({ ok: false, error: "Потрібно щонайменше 2 варіанти" });
        if (opts.length > 8) opts = opts.slice(0, 8);
        sets.push("options=?"); binds.push(JSON.stringify(opts));
      }
      if (d.mode === "code" || d.mode === "identified") { sets.push("mode=?"); binds.push(d.mode); }
    }
    if (d.durationDays !== undefined && d.durationDays !== -1 && d.durationDays !== "keep") {
      const days = Math.min(Math.max(Number(d.durationDays) || 0, 0), 365);
      const ends = days > 0 ? (Date.parse(poll.created) || now()) + Math.round(days * 864e5) : null;
      sets.push("ends_at=?"); binds.push(ends);
    }
    binds.push(pid);
    await db.prepare("UPDATE polls SET " + sets.join(",") + " WHERE id=?").bind(...binds).run();
    return J({ ok: true, id: pid, votesLocked: !!hasVotes });
  }
  if (a === "admin_set_status") {
    const pid = parseInt(d.poll_id, 10), st = d.status === "active" ? "active" : "closed";
    if (!await getPoll(db, pid)) return J({ ok: false, error: "Голосування не знайдено" });
    if (st === "active") await db.prepare("UPDATE polls SET status='closed' WHERE status='active'").run();
    await db.prepare("UPDATE polls SET status=? WHERE id=?").bind(st, pid).run();
    return J({ ok: true });
  }
  if (a === "admin_poll_data") {
    const pid = parseInt(d.poll_id, 10);
    const poll = await getPoll(db, pid);
    if (!poll) return J({ ok: false, error: "Голосування не знайдено" });
    const rs = await db.prepare("SELECT * FROM votes WHERE poll_id=? ORDER BY id").bind(pid).all();
    const rows = (rs.results || []).map((x) => ({
      time: x.ts, apt: x.apt, place: x.place, fio: x.fio, phone: x.phone, choice: x.choice,
      ip: x.ip, ipCity: x.ip_city, ipRegion: x.ip_region, ipCountry: x.ip_country, lat: x.lat, lon: x.lon, acc: x.acc, device: x.device, ua: x.ua
    }));
    let votedApts = [];
    if (poll.mode === "code") {
      const va = await db.prepare("SELECT apt_no,ts FROM voted_apartments WHERE poll_id=? ORDER BY apt_no").bind(pid).all();
      votedApts = (va.results || []).map((x) => ({ apt: x.apt_no, time: x.ts }));
    }
    return J({ ok: true, poll: { id: poll.id, question: poll.question, description: poll.description || "", options: pollOptions(poll), status: poll.status, mode: poll.mode || "identified", ends_at: poll.ends_at || null }, results: await tally(db, pid), rows, votedApts, me: { email: me.email } });
  }
  if (a === "admin_publish") {
    const pid = parseInt(d.poll_id, 10);
    const poll = await getPoll(db, pid);
    if (!poll) return J({ ok: false, error: "Голосування не знайдено" });
    const res = await tgSend(db, resultsText(poll, await tally(db, pid)));
    return res.ok ? J({ ok: true }) : J({ ok: false, error: res.error });
  }
  if (a === "admin_get_settings") return J({ ok: true, tg_channel: await getSetting(db, "tg_channel"), tg_token_set: !!await getSetting(db, "tg_token") });
  if (a === "admin_save_settings") {
    if (typeof d.tg_token === "string" && d.tg_token.trim()) await setSetting(db, "tg_token", clip(d.tg_token.trim(), 200));
    if (typeof d.tg_channel === "string") await setSetting(db, "tg_channel", clip(d.tg_channel.trim(), 100));
    return J({ ok: true });
  }
  if (a === "admin_test_telegram") {
    const res = await tgSend(db, "✅ Тест: Telegram підключено до голосування ЖБК «Метробудівник-3».");
    return res.ok ? J({ ok: true }) : J({ ok: false, error: res.error });
  }
  if (a === "admin_apartments") {
    const parade = parseInt(d.parade, 10);
    const rs = parade >= 1 && parade <= 6
      ? await db.prepare("SELECT id,parade,floor,num,apt_no,code,code_updated FROM apartments WHERE parade=? ORDER BY floor,num").bind(parade).all()
      : await db.prepare("SELECT id,parade,floor,num,apt_no,code,code_updated FROM apartments ORDER BY apt_no").all();
    return J({ ok: true, apartments: rs.results || [] });
  }
  if (a === "admin_seed_apartments") {
    const cnt = await db.prepare("SELECT COUNT(*) c FROM apartments").first();
    if (cnt && cnt.c > 0) return J({ ok: true, already: true, count: cnt.c });
    const stmts = []; let no = 0;
    for (let par = 1; par <= 6; par++) for (let fl = 1; fl <= 10; fl++) for (let nu = 1; nu <= 4; nu++) {
      if (par === 5 && fl === 1 && nu === 4) continue;
      no++;
      stmts.push(db.prepare("INSERT INTO apartments(parade,floor,num,apt_no,code,code_updated) VALUES(?,?,?,?,?,?)").bind(par, fl, nu, no, rnd(6, "0123456789"), new Date().toISOString()));
    }
    await db.batch(stmts);
    return J({ ok: true, count: stmts.length });
  }
  if (a === "admin_regen_code") {
    const code = rnd(6, "0123456789"), ts = new Date().toISOString();
    await db.prepare("UPDATE apartments SET code=?, code_updated=? WHERE id=?").bind(code, ts, parseInt(d.id, 10)).run();
    return J({ ok: true, code, code_updated: ts });
  }
  if (a === "admin_regen_all") {
    const rs = await db.prepare("SELECT id FROM apartments").all();
    const ts = new Date().toISOString();
    const stmts = (rs.results || []).map((r) => db.prepare("UPDATE apartments SET code=?, code_updated=? WHERE id=?").bind(rnd(6, "0123456789"), ts, r.id));
    if (stmts.length) await db.batch(stmts);
    return J({ ok: true, count: stmts.length });
  }
  if (a === "admin_list") {
    const rs = await db.prepare("SELECT email,status,created FROM admins ORDER BY created").all();
    return J({ ok: true, admins: (rs.results || []).map((x) => ({ email: x.email, status: x.status, created: x.created, me: normEmail(x.email) === normEmail(me.email) })) });
  }
  if (a === "admin_approve" || a === "admin_ban" || a === "admin_unban") {
    const t = await getAdmin(db, d.target);
    if (!t) return J({ ok: false, error: "Адміна не знайдено" });
    if (normEmail(t.email) === normEmail(me.email)) return J({ ok: false, error: "Не можна змінювати власний статус" });
    const ns = a === "admin_ban" ? "banned" : "active";
    await db.prepare("UPDATE admins SET status=?, token=? WHERE email=?").bind(ns, ns === "banned" ? "" : t.token, normEmail(t.email)).run();
    return J({ ok: true });
  }
  return J({ ok: false, error: "Невідома дія" });
}
