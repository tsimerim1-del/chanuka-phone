// שרת קטן לחנוכה שמח: מקבל שיחות מימות המשיח ורושם מי התקשר ראשון
// שני מצבים: first = מי התקשר ראשון | count = כל מתקשר מקיש מספר (למשל כמה מילים מצא)
const http = require('http');
const KEY = process.env.KEY || '';          // סיסמה סודית – מוגדרת ב-Render (Environment)
const PORT = process.env.PORT || 3000;

let round = 1;           // מספר הסבב (מתחלף בכל שאלה חדשה)
let mode = 'first';      // first | count
let calls = [];          // [{phone, t, n}] לפי סדר ההגעה
const seen = new Set();  // מזהי שיחות שכבר נרשמו

const norm = p => { p = String(p || '').replace(/\D/g, ''); if (p.startsWith('972')) p = '0' + p.slice(3); return p; };

function send(res, code, body, type) {
  res.writeHead(code, {
    'Content-Type': (type || 'text/plain') + '; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}
const bye = text => `id_list_message=t-${text}&go_to_folder=hangup`; // בטקסט אסור נקודה ומקף

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const q = Object.fromEntries(u.searchParams);
  const path = u.pathname.replace(/\/+$/, '') || '/';

  if (path === '/') return send(res, 200, 'השרת של חנוכה שמח עובד 👍');
  if (!KEY || q.key !== KEY) return send(res, 403, 'סיסמה שגויה');

  // ימות המשיח פונה לכאן בכל שיחה
  if (path === '/yemot') {
    if (q.hangup === 'yes') return send(res, 200, '');           // דיווח ניתוק – לא רושמים
    const id = q.ApiCallId || '';
    const phone = norm(q.ApiPhone);
    const old = calls.find(c => c.phone === phone);

    if (mode === 'count') {
      if (old) return send(res, 200, bye(`כבר דיווחתם ${old.n} בהצלחה`));
      const n = parseInt(String(q.Count || '').replace(/\D/g, ''), 10);
      if (isNaN(n)) // עדיין לא הקיש – מבקשים מספר (שדה 15 = no: בלי "לאישור הקישו 1")
        return send(res, 200, 'read=t-הקישו את המספר ובסיום הקישו סולמית=Count,,3,1,15,Number,yes,no,,,,,,,no');
      calls.push({ phone, t: Date.now(), n });
      return send(res, 200, bye(`קיבלנו ${n} בהצלחה`));
    }

    if (id && seen.has(id)) return send(res, 200, 'go_to_folder=hangup'); // אותה שיחה שוב – לנתק
    if (id) seen.add(id);
    if (!old) calls.push({ phone, t: Date.now() });
    const pos = calls.findIndex(c => c.phone === phone) + 1;
    return send(res, 200, bye(`שיחתך נקלטה אתם במקום ${pos} בהצלחה`));
  }

  // המשחק שואל כל שנייה מי התקשר
  if (path === '/calls') return send(res, 200, JSON.stringify({ round, mode, calls, now: Date.now() }), 'application/json');

  // המשחק מאפס בכל שאלה חדשה ובוחר מצב
  if (path === '/reset') {
    round++; calls = []; seen.clear(); mode = q.mode === 'count' ? 'count' : 'first';
    return send(res, 200, JSON.stringify({ round, mode }), 'application/json');
  }

  send(res, 404, 'לא נמצא');
}).listen(PORT, () => console.log('listening on ' + PORT));
