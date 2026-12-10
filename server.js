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
const seen = new Set();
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
    if (s.round && s.round !== round) { round = s.round; mode = s.mode === 'count' ? 'count' : 'first'; calls = []; seen.clear(); }
  } catch (e) { console.log('state read failed', e.message); }
}
// כותב למשחק את הרשימה (בתור, כדי שהעדכון האחרון תמיד ינצח)
let chain = Promise.resolve();
function publish() {
  if (!YT) return;
  chain = chain.then(() => yput(F_CALLS, JSON.stringify({ round, mode, calls }))).catch(e => console.log('publish failed', e.message));
}

function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': (type || 'text/plain') + '; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  res.end(body);
}
const bye = text => `id_list_message=t-${text}&go_to_folder=hangup`; // בטקסט אסור נקודה ומקף

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const q = Object.fromEntries(u.searchParams);
  const path = u.pathname.replace(/\/+$/, '') || '/';

  if (path === '/') return send(res, 200, 'השרת של חנוכה שמח עובד 👍');
  if (!KEY || q.key !== KEY) return send(res, 403, 'סיסמה שגויה');

  if (path === '/yemot') {
    if (q.hangup === 'yes') return send(res, 200, '');
    lastCall = Date.now();
    await syncState();
    const id = q.ApiCallId || '';
    const phone = norm(q.ApiPhone);
    const old = calls.find(c => c.phone === phone);

    if (mode === 'count') {
      if (old) return send(res, 200, bye(`כבר דיווחתם ${old.n} בהצלחה`));
      const n = parseInt(String(q.Count || '').replace(/\D/g, ''), 10);
      if (isNaN(n)) return send(res, 200, 'read=t-הקישו את המספר ובסיום הקישו סולמית=Count,,3,1,15,Number,yes,no,,,,,,,no');
      calls.push({ phone, t: Date.now(), n });
      send(res, 200, bye(`קיבלנו ${n} בהצלחה`));
      return publish();
    }

    if (id && seen.has(id)) return send(res, 200, 'go_to_folder=hangup');
    if (id) seen.add(id);
    if (!old) calls.push({ phone, t: Date.now() });
    const pos = calls.findIndex(c => c.phone === phone) + 1;
    send(res, 200, bye(`שיחתך נקלטה אתם במקום ${pos} בהצלחה`));
    return publish();
  }

  // גישה ישירה (אם הכתובת פתוחה בנטפרי) – נשאר לגיבוי
  if (path === '/calls') return send(res, 200, JSON.stringify({ round, mode, calls, now: Date.now() }), 'application/json');
  if (path === '/reset') { round = Date.now(); calls = []; seen.clear(); mode = q.mode === 'count' ? 'count' : 'first'; publish(); return send(res, 200, JSON.stringify({ round, mode }), 'application/json'); }

  send(res, 404, 'לא נמצא');
}).listen(PORT, () => console.log('listening on ' + PORT));

// שומר את השרת ער: פנייה אחת כל 10 דקות, רק במשך 4 שעות אחרי השיחה האחרונה
setInterval(() => {
  if (SELF && Date.now() - lastCall < 4 * 3600e3) fetch(SELF + '/', { signal: AbortSignal.timeout(10000) }).catch(() => {});
}, 10 * 60e3);
