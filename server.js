// שרת קטן לזירת האש: מקבל שיחות מימות המשיח ורושם מי התקשר ראשון
const http = require('http');
const KEY = process.env.KEY || '';          // סיסמה סודית – מוגדרת ב-Render (Environment)
const PORT = process.env.PORT || 3000;

let round = 1;           // מספר הסבב (מתחלף בכל שאלה חדשה)
let calls = [];          // [{phone, t}] לפי סדר ההגעה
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
    if (id && seen.has(id)) return send(res, 200, 'go_to_folder=hangup'); // אותה שיחה שוב – לנתק
    if (id) seen.add(id);
    let pos = calls.findIndex(c => c.phone === phone) + 1;
    if (!pos) { calls.push({ phone, t: Date.now() }); pos = calls.length; }
    // בטקסט אסור נקודה ומקף
    return send(res, 200, `id_list_message=t-מספר ${pos} בזירת האש של משפחת לוי בהצלחה&go_to_folder=hangup`);
  }

  // המשחק שואל כל שנייה מי התקשר
  if (path === '/calls') return send(res, 200, JSON.stringify({ round, calls, now: Date.now() }), 'application/json');

  // המשחק מאפס בכל שאלה חדשה
  if (path === '/reset') { round++; calls = []; seen.clear(); return send(res, 200, JSON.stringify({ round }), 'application/json'); }

  send(res, 404, 'לא נמצא');
}).listen(PORT, () => console.log('listening on ' + PORT));
