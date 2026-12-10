// שרת לחנוכה שמח: קו פתוח בימות המשיח לכל המשפחות, עם תשובות בטלפון
// הסנכרון עם המשחק עובר דרך קבצים במערכת ימות המשיח (בלי צורך לפתוח כתובת חדשה בנטפרי)
// מצבים (המשחק קובע):
//   abcd  = טריוויה – מקישים 1 עד 4        buzz = "יש לנו תשובה" – מקישים 1, לפי הסדר
//   done  = "סיימנו!" – מקישים 1, לפי הסדר   count = מקישים מספר וסולמית
//   lock  = התשובות ננעלו (ואחר כך כל משפחה שומעת כמה נקודות קיבלה)
//   off   = אין שאלה פתוחה
const http = require('http');
const KEY = process.env.KEY || '';                 // סיסמה סודית לשלוחה (Render → Environment)
const YT = process.env.YEMOT_TOKEN || '';          // מספר_מערכת:סיסמה של ימות המשיח (Render → Environment)
const PORT = process.env.PORT || 3000;
const SELF = process.env.RENDER_EXTERNAL_URL || '';
const YAPI = process.env.YEMOT_API || 'https://www.call2all.co.il/ym/api/';
const F_STATE = 'ivr2:/chanuka_state.txt';         // המשחק כותב: שאלה, מצב, תשובות, תוצאות
const F_CALLS = 'ivr2:/chanuka_calls.txt';         // השרת כותב: מי ענה ומי מחובר
const WAIT_SEC = 15;                               // כל כמה שניות הקו "מתעורר" לבדוק אם יש שאלה חדשה
const ALIVE_MS = 150e3;                            // קו שלא פנה 150 שניות נחשב מנותק
const MODES = ['abcd', 'buzz', 'done', 'count', 'lock', 'off', 'first'];
const NUM = ['אחת', 'שתיים', 'שלוש', 'ארבע'];

let round = 1, mode = 'off', calls = [], st = {}, lastCall = 0;
const sessions = new Map();                        // ApiCallId → {phone, n, wait:'B'|'N', seen, heard}

const norm = p => { p = String(p || '').replace(/\D/g, ''); if (p.startsWith('972')) p = '0' + p.slice(3); return p; };
const clean = t => String(t || '').replace(/[.\-־"'`׳״,:;!?()[\]{}=&%#*+/\\|<>]/g, ' ').replace(/\s+/g, ' ').trim(); // טקסט בטוח להקראה
const tok = () => 'token=' + encodeURIComponent(YT);

async function yget(what) {
  const r = await fetch(`${YAPI}GetTextFile?${tok()}&what=${encodeURIComponent(what)}`, { signal: AbortSignal.timeout(4000) });
  const j = await r.json();
  return j.responseStatus === 'OK' ? (j.contents || '') : '';
}
async function yput(what, contents) {
  await fetch(`${YAPI}UploadTextFile?${tok()}&what=${encodeURIComponent(what)}&contents=${encodeURIComponent(contents)}`, { signal: AbortSignal.timeout(6000) });
}
async function syncState() {
  if (!YT) return;
  try {
    const s = JSON.parse((await yget(F_STATE)) || '{}');
    if (!s.round) return;
    if (s.round !== round) { round = s.round; calls = []; }
    mode = MODES.includes(s.mode) ? s.mode : 'off';
    st = s;
  } catch (e) { console.log('state read failed', e.message); }
}
const online = () => [...new Set([...sessions.values()].filter(s => Date.now() - s.seen < ALIVE_MS).map(s => s.phone))];
let chain = Promise.resolve(), lastOnline = '';
function publish() {
  if (!YT) return;
  chain = chain.then(() => yput(F_CALLS, JSON.stringify({ round, mode, calls, online: online() }))).catch(e => console.log('publish failed', e.message));
}
function publishIfOnlineChanged() { const o = online().sort().join(','); if (o !== lastOnline) { lastOnline = o; publish(); } }
setInterval(() => { for (const [k, s] of sessions) if (Date.now() - s.seen > 3 * ALIVE_MS) sessions.delete(k); publishIfOnlineChanged(); }, 20e3);

// מה שומעים כשמתחילה שאלה חדשה
function intro() {
  switch (mode) {
    case 'abcd': {
      const o = (st.opts || []).map((x, i) => `לתשובה ${clean(x)} הקישו ${NUM[i]}`).join(' ');
      return `שאלת טריוויה ${o || 'הקישו את התשובה מאחת עד ארבע'}`;
    }
    case 'buzz': return 'שאלה חדשה יודעים את התשובה הקישו אחת';
    case 'done': return 'משימה חדשה ברגע שסיימתם הקישו אחת';
    case 'count': return `${clean(st.ask) || 'הקישו את המספר שלכם'} ובסיום הקישו סולמית`;
    case 'lock': return 'התשובות ננעלו';
    case 'first': return 'כשיש לכם תשובה הקישו אחת';
    default: return 'ממתינים לשאלה הבאה';
  }
}
// תזכורת קצרה בזמן המתנה
function remind() {
  return { abcd: 'הקישו את התשובה מאחת עד ארבע', buzz: 'יודעים הקישו אחת', done: 'סיימתם הקישו אחת', count: 'הקישו את המספר וסולמית', first: 'הקישו אחת' }[mode] || 'ממתינים';
}
// כמה נקודות קיבלה המשפחה (המשחק כותב אחרי החישוב)
function result(phone) {
  if (mode !== 'lock' || !st.res || st.res[phone] === undefined) return '';
  const v = st.res[phone];
  return v > 0 ? `כל הכבוד קיבלתם ${v} נקודות` : v < 0 ? `לא נורא ירדו לכם ${-v} נקודות` : 'הפעם בלי נקודות';
}
// בונה את התשובה לימות: מה לומר עכשיו + המתנה להקשה הבאה
function next(s, msg) {
  const say = [];
  if (msg) say.push(msg);
  const key = `${round}|${mode}|${st.res ? 'r' : ''}`;
  if (s.heard !== key) { s.heard = key; const r = result(s.phone); if (r) say.push(r); if (!s.got || !msg) say.push(intro()); }
  else if (!msg) say.push(remind());
  s.got = false;
  const text = clean(say.join(' ')) || 'ממתינים';
  s.n++;
  if (mode === 'count') { s.wait = 'N'; return `read=t-${text}=N${s.n},,3,1,${WAIT_SEC},Number,yes,no,,,1,Ok,None,,no`; }
  s.wait = 'B';
  return `read=t-${text}=B${s.n},,1,1,${WAIT_SEC},Digits,yes,no,,,1,Ok,None,,no`;
}
// הקשה של משפחה
function press(s, v) {
  const phone = s.phone, old = calls.find(c => c.phone === phone);
  const d = parseInt(String(v).replace(/\D/g, ''), 10);
  if (mode === 'count' && s.wait !== 'N') return '';        // עברנו למצב מספרים באמצע – מכריזים מחדש
  s.got = true;                                              // הייתה הקשה – אחרי התגובה לא צריך שוב את ההכרזה
  const add = o => { calls.push(Object.assign({ phone, t: Date.now() }, o)); publish(); };
  const pos = () => calls.findIndex(c => c.phone === phone) + 1;
  switch (mode) {
    case 'abcd':
      if (!(d >= 1 && d <= 4)) return 'הקישו מספר בין אחת לארבע';
      if (old) return 'כבר עניתם על השאלה הזו';
      add({ a: d }); return `תשובתכם נקלטה אתם במקום ${calls.length}`;
    case 'count':
      if (isNaN(d)) return '';
      if (old) return `כבר דיווחתם ${old.n}`;
      add({ n: d }); return `קיבלנו ${d}`;
    case 'buzz': case 'first':
      if (!old) add({}); return `נקלט אתם במקום ${pos()}`;
    case 'done':
      if (!old) add({}); return `כל הכבוד סיימתם במקום ${pos()}`;
    case 'lock': return 'התשובות כבר ננעלו';
    default: return 'כרגע אין שאלה פתוחה';
  }
}

function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': (type || 'text/plain') + '; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  res.end(body);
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
    let s = sessions.get(id);
    if (!s) {                                     // אחרי הפעלה מחדש של השרת – משחזרים לפי הפרמטרים שימות שולחת
      let k = 0, w = '';
      for (const key of Object.keys(q)) { const m = /^([BN])(\d+)$/.exec(key); if (m && +m[2] > k) { k = +m[2]; w = m[1]; } }
      if (k) { s = { phone, n: k, wait: w, heard: '' }; sessions.set(id, s); }
    }
    if (!s) {                                     // שיחה חדשה
      s = { phone, n: 0, wait: 'B', heard: '', seen: Date.now() }; sessions.set(id, s); publishIfOnlineChanged();
      return send(res, 200, next(s, 'שלום הקו מחובר השאירו אותו פתוח'));
    }
    s.seen = Date.now(); publishIfOnlineChanged();
    const v = q[s.wait + s.n];
    const pressed = v !== undefined && v !== '' && v !== 'None';
    return send(res, 200, next(s, pressed ? press(s, v) : ''));
  }

  if (path === '/calls') return send(res, 200, JSON.stringify({ round, mode, calls, online: online() }), 'application/json');
  send(res, 404, 'לא נמצא');
}).listen(PORT, () => console.log('listening on ' + PORT));

// שומר את השרת ער: פנייה אחת כל 10 דקות, רק במשך 4 שעות אחרי השיחה האחרונה
setInterval(() => {
  if (SELF && Date.now() - lastCall < 4 * 3600e3) fetch(SELF + '/', { signal: AbortSignal.timeout(10000) }).catch(() => {});
}, 10 * 60e3);
