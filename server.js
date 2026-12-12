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
const WAIT_SEC = 15;                               // כל כמה שניות הקו "מתעורר" לבדוק אם יש שאלה חדשה (בלי קובץ שקט)
const QUICK_SEC = 3;                               // עם קובץ quiet בשלוחה: בודקים בשקט כל 3 שניות
const aliveMs = () => audio.has('quiet') ? 25e3 : 150e3;   // קו שלא פנה זמן כזה נחשב מנותק
const MODES = ['abcd', 'buzz', 'done', 'count', 'lock', 'off', 'first'];
const NUM = ['אחת', 'שתיים', 'שלוש', 'ארבע'];
const ACTIVE = ['abcd', 'buzz', 'done', 'count', 'first'];

let round = 1, mode = 'off', calls = [], st = {}, lastCall = 0;
const sessions = new Map();                        // ApiCallId → {phone, n, wait:'B'|'N', seen, heard}

const norm = p => { p = String(p || '').replace(/\D/g, ''); if (p.startsWith('972')) p = '0' + p.slice(3); return p; };
const clean = t => String(t || '').replace(/([א-ת])["״׳'](?=[א-ת])/g, '$1').replace(/[.\-־"'`׳״,:;!?()[\]{}=&%#*+/\\|<>]/g, ' ').replace(/\s+/g, ' ').trim(); // טקסט בטוח להקראה
const tok = () => 'token=' + encodeURIComponent(YT);

async function yget(what) {
  const r = await fetch(`${YAPI}GetTextFile?${tok()}&what=${encodeURIComponent(what)}`, { signal: AbortSignal.timeout(4000) });
  const j = await r.json();
  return j.responseStatus === 'OK' ? (j.contents || '') : '';
}
async function yput(what, contents) {
  await fetch(`${YAPI}UploadTextFile?${tok()}&what=${encodeURIComponent(what)}&contents=${encodeURIComponent(contents)}`, { signal: AbortSignal.timeout(6000) });
}
// מצב המשחק מגיע בשתי דרכים: ישירות מהמשחק (/state, מהיר) או מקובץ בימות המשיח (גיבוי)
let lastDirect = 0, lastSync = 0;                  // מתי המשחק פנה אלינו ישירות לאחרונה
function applyState(s) {
  if (!s || !s.round) return;
  if (st.at && s.at && s.at < st.at) return;      // מצב ישן – מתעלמים
  const fresh = s.at !== st.at;
  if (s.round !== round) { round = s.round; calls = []; }
  mode = MODES.includes(s.mode) ? s.mode : 'off';
  s.until = fresh ? (typeof s.left === 'number' ? Date.now() + s.left * 1000 : null) : st.until;
  st = s;
}
async function syncState() {
  if (Date.now() - lastDirect < 5000) return;      // המשחק מחובר ישירות – אין צורך לשאול את ימות
  if (!YT || Date.now() - lastSync < 1000) return;  // לא יותר מפעם בשנייה
  lastSync = Date.now();
  try { applyState(JSON.parse((await yget(F_STATE)) || '{}')); }
  catch (e) { console.log('state read failed', e.message); }
}
// ===== הקלטות בקול שלכם =====
// קובץ שמע בשלוחה הראשית בשם מהטבלה (למשל welcome) מושמע במקום ההקראה. מה שלא הוקלט – מוקרא.
let audio = new Set();
async function loadAudio() {
  if (!YT) return;
  try {
    const r = await fetch(`${YAPI}GetIVR2Dir?${tok()}&path=${encodeURIComponent('ivr2:/')}`, { signal: AbortSignal.timeout(6000) });
    const j = await r.json();
    if (j.responseStatus === 'OK') {
      const a = new Set((j.files || []).filter(f => !f.fileType || f.fileType === 'AUDIO').map(f => String(f.name).replace(/\.[^.]+$/, '').toLowerCase()));
      if ([...a].join() !== [...audio].join()) console.log('recordings:', [...a].join(', ') || '(none)');
      audio = a;
    }
  } catch (e) { console.log('recordings list failed', e.message); }
}
loadAudio(); setInterval(loadAudio, 60e3);
const A = (key, text) => audio.has(key) ? { f: key } : { t: text };          // הקלטה אם קיימת, אחרת הקראה
const Nm = n => audio.has('n' + n) ? { f: 'n' + n } : { t: String(n) };      // מספר: n1, n2... אם הוקלטו
const render = parts => parts.flat(Infinity).filter(x => x && (x.f || clean(x.t))).map(x => x.f ? 'f-' + x.f : 't-' + clean(x.t)).join('.');

const online = () => [...new Set([...sessions.values()].filter(s => Date.now() - s.seen < aliveMs()).map(s => s.phone))];
let chain = Promise.resolve(), lastOnline = '';
function publish() {
  if (!YT) return;
  chain = chain.then(() => yput(F_CALLS, JSON.stringify({ round, mode, calls, online: online() }))).catch(e => console.log('publish failed', e.message));
}
function publishIfOnlineChanged() { const o = online().sort().join(','); if (o !== lastOnline) { lastOnline = o; publish(); } }
setInterval(() => { for (const [k, s] of sessions) if (Date.now() - s.seen > 600e3) sessions.delete(k); publishIfOnlineChanged(); }, 5e3);

// הזמן של השאלה נגמר (לפי השעון במשחק)
const timeUp = () => ACTIVE.includes(mode) && st.until && Date.now() > st.until;
// כמה שניות להמתין להקשה: בזמן שאלה פתוחה – עד סוף הזמן, ברצף (בלי רגעים "מתים")
function waitSec(s) {
  const quick = audio.has('quiet') ? QUICK_SEC : WAIT_SEC;
  if (!ACTIVE.includes(mode) || timeUp() || calls.some(c => c.phone === s.phone)) return quick;
  const min = mode === 'count' ? 10 : 3;
  if (st.until) return Math.min(90, Math.max(min, Math.ceil((st.until - Date.now()) / 1000) + 1));
  return Math.max(min, 30);
}
// מה שומעים כשמתחילה שאלה חדשה
function intro() {
  if (timeUp()) return [A('timeup', 'הזמן לשאלה הזו נגמר')];
  const Q = st.q ? [{ t: st.q }] : [];             // הקראת השאלה עצמה (אם המשחק שלח אותה)
  switch (mode) {
    case 'abcd': {
      const o = (st.opts || []).map((x, i) => ({ t: `לתשובה ${clean(x)} הקישו ${NUM[i]}` }));
      return [A('trivia', 'שאלת טריוויה'), Q, o.length ? o : { t: 'הקישו את התשובה מאחת עד ארבע' }];
    }
    case 'buzz': return Q.length ? [A('riddle', 'שאלה חדשה'), Q, { t: 'יודעים את התשובה הקישו אחת' }] : [A('riddle', 'שאלה חדשה יודעים את התשובה הקישו אחת')];
    case 'done': return Q.length ? [A('task', 'משימה חדשה'), Q, { t: 'ברגע שסיימתם הקישו אחת' }] : [A('task', 'משימה חדשה ברגע שסיימתם הקישו אחת')];
    case 'count': return [Q, audio.has('count') ? { f: 'count' } : { t: `${clean(st.ask) || 'הקישו את המספר שלכם'} ובסיום הקישו סולמית` }];
    case 'lock': return [A('locked', 'התשובות ננעלו')];
    case 'first': return [{ t: 'כשיש לכם תשובה הקישו אחת' }];
    default: return [A('next', 'ממתינים לשאלה הבאה')];
  }
}
// תזכורת קצרה בזמן המתנה
function remind() {
  const t = { abcd: 'הקישו את התשובה מאחת עד ארבע', buzz: 'יודעים הקישו אחת', done: 'סיימתם הקישו אחת', count: 'הקישו את המספר וסולמית', first: 'הקישו אחת' }[mode];
  return [t ? { t } : A('waiting', 'ממתינים')];
}
// כמה נקודות קיבלה המשפחה (המשחק כותב אחרי החישוב)
function result(phone) {
  if (mode !== 'lock' || !st.res || st.res[phone] === undefined) return [];
  const v = st.res[phone];
  if (v > 0) return [A('won', 'כל הכבוד קיבלתם'), { t: `${v} נקודות` }];
  if (v < 0) return [A('lost', 'לא נורא ירדו לכם'), { t: `${-v} נקודות` }];
  return [A('nopoints', 'הפעם בלי נקודות')];
}
// בונה את התשובה לימות: מה לומר עכשיו + המתנה להקשה הבאה
// ימות המשיח שולחת בכל פנייה את כל ההקשות הקודמות של השיחה, והכתובת מתארכת עם הזמן.
// אחרי הרבה סבבים הכתובת ארוכה מדי וההקשות מפסיקות להגיע – לכן מדי פעם, בזמן המתנה, "נכנסים מחדש" לשלוחה
// (בלי לנתק ובלי לשמוע כלום) וכך הרשימה מתאפסת.
const RESET_EVERY = +process.env.RESET_EVERY || 20;
const RESET_FOLDER = process.env.RESET_FOLDER || '/';
function next(s, msg) {
  const say = [];
  if (msg && msg.length) say.push(msg);
  const key = `${round}|${mode}|${st.res ? 'r' : ''}|${timeUp() ? 't' : ''}`;
  let idle = false;
  if (s.heard !== key) { s.heard = key; say.push(result(s.phone)); if (!s.got || !(msg && msg.length)) say.push(intro()); }
  else if (!(msg && msg.length)) { idle = true; say.push(audio.has('quiet') ? [{ f: 'quiet' }] : remind()); }
  const quiet = !ACTIVE.includes(mode) || timeUp() || calls.some(c => c.phone === s.phone);
  if (idle && quiet && s.n - (s.base || 0) >= RESET_EVERY) {   // איפוס הרשימה של ימות
    s.base = s.n; s.reset = Date.now(); s.got = false; console.log('reset', s.phone, s.n);
    return `go_to_folder=${RESET_FOLDER}`;
  }
  s.got = false;
  const text = render(say) || 't-ממתינים';
  const sec = waitSec(s);
  s.n++;
  if (mode === 'count') { s.wait = 'N'; return `read=${text}=N${s.n},,3,1,8,Number,yes,no,,,1,Ok,None,,no`; }   // 8 שניות: מספר בלי סולמית נקלט אחרי רגע
  s.wait = 'B';
  return `read=${text}=B${s.n},,1,1,${sec},Digits,yes,no,,,1,Ok,None,,no`;
}
// הקשה של משפחה
function press(s, v) {
  const phone = s.phone, old = calls.find(c => c.phone === phone);
  const d = parseInt(String(v).replace(/\D/g, ''), 10);
  if (mode === 'count' && s.wait !== 'N') return [];        // עברנו למצב מספרים באמצע – מכריזים מחדש
  s.got = true;                                              // הייתה הקשה – אחרי התגובה לא צריך שוב את ההכרזה
  if (timeUp() && !old) return [A('late', 'הזמן נגמר התשובה לא נקלטה')];
  const add = o => { calls.push(Object.assign({ phone, t: Date.now() }, o)); publish(); };
  const pos = () => calls.findIndex(c => c.phone === phone) + 1;
  switch (mode) {
    case 'abcd':
      if (!(d >= 1 && d <= 4)) return [A('badkey', 'הקישו מספר בין אחת לארבע')];
      if (old) return [A('again', 'כבר עניתם על השאלה הזו')];
      add({ a: d }); return [A('answered', 'תשובתכם נקלטה אתם במקום'), Nm(calls.length)];
    case 'count':
      if (isNaN(d)) return [];
      if (old) return [A('reported', 'כבר דיווחתם'), { t: String(old.n) }];
      add({ n: d }); return [A('gotnum', 'קיבלנו'), { t: String(d) }];
    case 'buzz': case 'first':
      if (!old) add({}); return [A('buzzed', 'נקלט אתם במקום'), Nm(pos())];
    case 'done':
      if (!old) add({}); return [A('finished', 'כל הכבוד סיימתם במקום'), Nm(pos())];
    case 'lock': return [A('closed', 'התשובות כבר ננעלו')];
    default: return [A('noq', 'כרגע אין שאלה פתוחה')];
  }
}

function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': (type || 'text/plain') + '; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', 'Pragma': 'no-cache', 'Expires': '0' });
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
    if (q.hangup === 'yes') { console.log('hangup', norm(q.ApiPhone)); sessions.delete(id); send(res, 200, ''); return publishIfOnlineChanged(); }
    lastCall = Date.now();
    await syncState();
    const phone = norm(q.ApiPhone);
    let s = sessions.get(id);
    if (!s) {                                     // אחרי הפעלה מחדש של השרת – משחזרים לפי הפרמטרים שימות שולחת
      let k = 0, w = '';
      for (const key of Object.keys(q)) { const m = /^([BN])(\d+)$/.exec(key); if (m && +m[2] > k) { k = +m[2]; w = m[1]; } }
      if (k) { s = { phone, n: k, wait: w, heard: '' }; sessions.set(id, s); }
    }
    if (!s) {                                     // אחרי איפוס – אותה שיחה חוזרת (אולי עם מזהה אחר)
      for (const [oid, o] of sessions) if (o.phone === phone && o.reset && Date.now() - o.reset < 20000) { sessions.delete(oid); s = o; sessions.set(id, s); break; }
    }
    if (!s) {                                     // שיחה חדשה
      s = { phone, n: 0, wait: 'B', heard: '', seen: Date.now() }; sessions.set(id, s); publishIfOnlineChanged(); console.log('call', phone, 'mode', mode);
      return send(res, 200, next(s, [A('welcome', 'שלום הקו מחובר השאירו אותו פתוח')]));
    }
    s.seen = Date.now(); publishIfOnlineChanged();
    const v = q[s.wait + s.n];
    const pressed = v !== undefined && v !== '' && v !== 'None';
    if (pressed) console.log('press', phone, v, 'mode', mode, 'round', round);
    return send(res, 200, next(s, pressed ? press(s, v) : []));
  }

  // חיבור ישיר מהמשחק
  if (path === '/calls') { lastDirect = Date.now(); return send(res, 200, JSON.stringify({ round, mode, calls, online: online() }), 'application/json'); }
  if (path === '/state') {
    try { applyState(JSON.parse(q.s || '{}')); lastDirect = Date.now(); return send(res, 200, JSON.stringify({ ok: true, round }), 'application/json'); }
    catch (e) { return send(res, 400, JSON.stringify({ ok: false }), 'application/json'); }
  }
  send(res, 404, 'לא נמצא');
}).listen(PORT, () => console.log('listening on ' + PORT));

// שומר את השרת ער: פנייה אחת כל 10 דקות, רק במשך 4 שעות אחרי השיחה האחרונה
setInterval(() => {
  if (SELF && Date.now() - lastCall < 4 * 3600e3) fetch(SELF + '/', { signal: AbortSignal.timeout(10000) }).catch(() => {});
}, 10 * 60e3);
