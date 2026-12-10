// שרת קטן לחנוכה שמח: מקבל שיחות מימות המשיח ורושם מי התקשר
// מצבים: first = מי התקשר ראשון | count = כל מתקשר מקיש מספר
// הסנכרון עם המשחק עובר דרך קבצים במערכת ימות המשיח (כדי שלא יצטרכו לפתוח כתובת חדשה בנטפרי)
const http = require('http');
const KEY = process.env.KEY || '';                 // סיסמה סודית לשלוחה (Render → Environment)
const YT = process.env.YEMOT_TOKEN || '';          // מספר_מערכת:סיסמה של ימות המשיח (Render → Environment)
const PORT = process.env.PORT || 3000;
const SELF = process.env.RENDER_EXTERNAL_URL || '';
const YAPI = process.env.YEMOT_API || 'https://www.call2all.co.il/ym/api/';
const F_STATE = 'ivr2:/chanuka_state.txt';         // המשחק כותב: מספר שאלה ומצב
const F_CALLS = 'ivr2:/chanuka_calls.txt';         // השרת כותב: רשימת המתקשרים

let round = 1, mode = 'first', calls = [];
let lastCall = 0;

const norm = p => { p = String(p || '').replace(/\D/g, ''); if (p.startsWith('972')) p = '0' + p.slice(3); return p; };
const tok = () => 'token=' + encodeURIComponent(YT);

async function yget(what) {
  const r = await fetch(`${YAPI}GetTextFile?${tok()}&what=${encodeURIComponent(what)}`, { signal: AbortSignal.timeout(4000) });
  const j = await r.json();
  return j.responseStatus === 'OK' ? (j.contents || '') : '';
}
async function yput(what, contents) {
  await fetch(`${YAPI}UploadTextFile?${tok()}&what=${encodeURIComponent(what)}&contents=${encodeURIComponent(contents)}`, { signal: AbortSignal.timeout(6000) });
}
// קורא מהמשחק אם התחילה שאלה חדשה
async function syncState() {
  if (!YT) return;
  try {
    const s = JSON.parse((await yget(F_STATE)) || '{}');
    const m = ['count', 'off', 'abcd', 'lock'].includes(s.mode) ? s.mode : 'first';
    if (s.round && s.round !== round) { round = s.round; mode = m; calls = []; }
    else if (s.round === round) mode = m;
  } catch (e) { console.log('state read failed', e.message); }
}
// כותב למשחק את הרשימה (בתור, כדי שהעדכון האחרון תמיד ינצח)
let chain = Promise.resolve();
function publish() {
  if (!YT) return;
  chain = chain.then(() => yput(F_CALLS, JSON.stringify({ round, mode, calls, online: online() }))).catch(e => console.log('publish failed', e.message));
}

function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': (type || 'text/plain') + '; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  res.end(body);
}
const bye = text => `id_list_message=t-${text}&go_to_folder=hangup`; // בטקסט אסור נקודה ומקף
const WAIT_SEC = 60;                     // כמה שניות ממתינים ללחיצה לפני שמבקשים שוב
const sessions = new Map();              // ApiCallId → {phone, n, wait, seen}
const ALIVE_MS = 150e3;                  // קו שלא פנה 150 שניות נחשב מנותק
const online = () => [...new Set([...sessions.values()].filter(s => Date.now() - s.seen < ALIVE_MS).map(s => s.phone))];
let lastOnline = '';
function publishIfOnlineChanged() { const o = online().sort().join(','); if (o !== lastOnline) { lastOnline = o; publish(); } }
setInterval(() => { for (const [k, s] of sessions) if (Date.now() - s.seen > 3 * ALIVE_MS) sessions.delete(k); publishIfOnlineChanged(); }, 20e3);
// שדות read: שם,קיים,מקס,מינ,זמן,סוג,חסום*,חסום0,החלפה,מקשים,חזרות,ריק מותר,טקסט לריק,מקלדת,אישור
function waitKey(s, msg) {
  s.n++; s.wait = 'buzz';
  const tail = { abcd: 'הקישו את התשובה מאחת עד ארבע', count: 'לדיווח מספר המילים לחצו 1', off: 'ממתינים לשאלה הבאה', lock: 'ממתינים לשאלה הבאה' }[mode] || 'כשיש לכם תשובה לחצו 1';
  const say = msg ? `${msg} ${tail}` : 'ממתינים';
  return `read=t-${say}=B${s.n},,1,1,${WAIT_SEC},Digits,yes,no,,,1,Ok,None,,no`;
}
function answer(s, phone, v) {
  const d = parseInt(String(v).replace(/\D/g, ''), 10);
  if (!(d >= 1 && d <= 4)) return waitKey(s, 'הקישו מספר בין אחת לארבע');
  if (calls.find(c => c.phone === phone)) return waitKey(s, 'כבר עניתם על השאלה הזו');
  calls.push({ phone, t: Date.now(), a: d }); publish();
  return waitKey(s, `תשובתכם נקלטה אתם במקום ${calls.length}`);
}
function askCount(s) {
  s.n++; s.wait = 'count';
  return `read=t-הקישו את מספר המילים ובסיום הקישו סולמית=N${s.n},,3,1,20,Number,yes,no,,,1,Ok,None,,no`;
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const q = Object.fromEntries(u.searchParams);
  const path = u.pathname.replace(/\/+$/, '') || '/';

  if (path === '/') return send(res, 200, 'השרת של חנוכה שמח עובד 👍');
  if (!KEY || q.key !== KEY) return send(res, 403, 'סיסמה שגויה');

  if (path === '/yemot') {
    const id = q.ApiCallId || '';
    if (q.hangup === 'yes') { sessions.delete(id); send(res, 200, ''); return publishIfOnlineChanged(); }
    lastCall = Date.now();
    await syncState();
    const phone = norm(q.ApiPhone);

    // שיחה שכבר פתוחה (קו פתוח): מוצאים את השאלה האחרונה ששאלנו את המתקשר
    let s = sessions.get(id);
    if (!s) {                                   // אחרי הפעלה מחדש של השרת – משחזרים לפי הפרמטרים שימות שולחת
      let k = 0, w = '';
      for (const key of Object.keys(q)) { const m = /^([BN])(\d+)$/.exec(key); if (m && +m[2] > k) { k = +m[2]; w = m[1]; } }
      if (k) { s = { phone, n: k, wait: w === 'N' ? 'count' : 'buzz' }; sessions.set(id, s); }
    }
    if (s) { s.seen = Date.now(); publishIfOnlineChanged(); }

    if (s) {
      const v = q[(s.wait === 'count' ? 'N' : 'B') + s.n];
      const pressed = v !== undefined && v !== '' && v !== 'None';
      if (s.wait === 'count') {
        const n = parseInt(String(v || '').replace(/\D/g, ''), 10);
        if (mode === 'count' && pressed && !isNaN(n) && !calls.find(c => c.phone === phone)) { calls.push({ phone, t: Date.now(), n }); publish(); return send(res, 200, waitKey(s, `קיבלנו ${n}`)); }
        return send(res, 200, waitKey(s, ''));
      }
      if (!pressed) return send(res, 200, waitKey(s, ''));          // לא לחצו – ממשיכים להמתין
      if (mode === 'off') return send(res, 200, waitKey(s, 'כרגע אין שאלה פתוחה לטלפון'));
      if (mode === 'lock') return send(res, 200, waitKey(s, 'התשובה כבר נחשפה'));
      if (mode === 'abcd') return send(res, 200, answer(s, phone, v));
      if (mode === 'count') {
        const old = calls.find(c => c.phone === phone);
        if (old) return send(res, 200, waitKey(s, `כבר דיווחתם ${old.n}`));
        return send(res, 200, askCount(s));
      }
      if (!calls.find(c => c.phone === phone)) { calls.push({ phone, t: Date.now() }); publish(); }
      const pos = calls.findIndex(c => c.phone === phone) + 1;
      return send(res, 200, waitKey(s, `נקלט אתם במקום ${pos}`));
    }

    // שיחה חדשה: נרשמת מיד (כמו קודם), ואז הקו נשאר פתוח
    s = { phone, n: 0, wait: 'buzz', seen: Date.now() }; sessions.set(id, s); publishIfOnlineChanged();
    if (mode === 'off' || mode === 'lock') return send(res, 200, waitKey(s, 'שלום הקו מחובר ונשאר פתוח'));
    if (mode === 'abcd') return send(res, 200, waitKey(s, 'שלום הקו מחובר'));
    if (mode === 'count') {
      const old = calls.find(c => c.phone === phone);
      if (old) return send(res, 200, waitKey(s, `כבר דיווחתם ${old.n} הקו נשאר פתוח לשאלה הבאה`));
      return send(res, 200, askCount(s));
    }
    if (!calls.find(c => c.phone === phone)) { calls.push({ phone, t: Date.now() }); publish(); }
    const pos = calls.findIndex(c => c.phone === phone) + 1;
    return send(res, 200, waitKey(s, `שיחתך נקלטה אתם במקום ${pos} הקו נשאר פתוח`));
  }

  // גישה ישירה (אם הכתובת פתוחה בנטפרי) – נשאר לגיבוי
  if (path === '/calls') return send(res, 200, JSON.stringify({ round, mode, calls, now: Date.now() }), 'application/json');
  if (path === '/reset') { round = Date.now(); calls = []; mode = q.mode === 'count' ? 'count' : 'first'; publish(); return send(res, 200, JSON.stringify({ round, mode }), 'application/json'); }

  send(res, 404, 'לא נמצא');
}).listen(PORT, () => console.log('listening on ' + PORT));

// שומר את השרת ער: פנייה אחת כל 10 דקות, רק במשך 4 שעות אחרי השיחה האחרונה
setInterval(() => {
  if (SELF && Date.now() - lastCall < 4 * 3600e3) fetch(SELF + '/', { signal: AbortSignal.timeout(10000) }).catch(() => {});
}, 10 * 60e3);
