// 서버 공용 코드: Firebase Admin 초기화, VAPID 키, 푸시 보내기, 메시지
import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import webpush from 'web-push';

function app() {
  if (getApps().length) return getApps()[0];
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT 환경 변수가 없어요');
  const sa = JSON.parse(raw);
  if (sa.private_key) sa.private_key = sa.private_key.replace(/\\n/g, '\n');
  return initializeApp({ credential: cert(sa) });
}
export const db = () => getFirestore(app());
export const auth = () => getAuth(app());

// VAPID 키는 처음 한 번 만들어 Firestore(_server/vapid, 클라이언트 접근 불가)에 보관
let vapidCache = null;
export async function vapid() {
  if (vapidCache) return vapidCache;
  const ref = db().doc('_server/vapid');
  let s = await ref.get(), v = s.exists ? s.data() : null;
  if (!v) {
    const k = webpush.generateVAPIDKeys();
    try { await ref.create({ publicKey: k.publicKey, privateKey: k.privateKey, createdAt: Date.now() }); v = k; }
    catch { v = (await ref.get()).data(); }
  }
  webpush.setVapidDetails('mailto:' + (process.env.CONTACT_EMAIL || 'ironcat@example.com'), v.publicKey, v.privateKey);
  vapidCache = v;
  return v;
}

// 한 사용자의 모든 기기로 보내고, 만료된 구독은 정리
export async function sendTo(ref, subs, payload) {
  const dead = [];
  let ok = 0;
  for (const sub of subs || []) {
    try { await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 3600, urgency: 'normal' }); ok++; }
    catch (e) { if (e.statusCode === 404 || e.statusCode === 410) dead.push(sub.endpoint); else console.warn('push fail', e.statusCode, e.body); }
  }
  if (dead.length) await ref.update({ subs: (subs || []).filter(s => !dead.includes(s.endpoint)) });
  return ok;
}

export function localNow(tz = 'Asia/Seoul') {
  let p;
  try { p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()); }
  catch { return localNow('Asia/Seoul'); }
  const g = t => p.find(x => x.type === t)?.value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, min: (+g('hour')) * 60 + (+g('minute')) };
}
export const hm2m = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
export const PERIODS = { breakfast: '아침', lunch: '점심', dinner: '저녁', snack: '간식' };
export const NAG = {
  soft: ['근냥이가 기다리고 있어요. 가볍게 스쿼트 한 세트 어때요?', '오늘 원판 한 장만 끼워볼까요? 운동 하나면 +30lb!', '5분만 움직여도 오늘 출석이에요. 스트레칭부터 시작해요.', '물 한 잔 마시고 몸 좀 풀어볼까요? 근냥이도 같이 할게요.', '오늘의 루틴이 기다리고 있어요. 하나만 체크해 봐요.'],
  hard: ['YEAH BUDDY! 아직 0lb라니, 바벨이 울고 있어요.', '근손실 경보 발령! 지금 당장 일어나세요.', 'LIGHT WEIGHT, BABY! 핑계는 무게가 없어요.', '근냥이 화났다. 소파에서 내려와 스쿼트 10개!', '오늘도 쉬면 원판이 다 빠져요. 지금 움직여!']
};
export const pick = a => a[Math.floor(Math.random() * a.length)];

// 앱(Firebase Hosting)에서 이 서버를 부를 수 있게 허용하는 주소 목록
const ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://ironcat-150b3.web.app,https://ironcat-150b3.firebaseapp.com,https://ironcat-gym.netlify.app,http://localhost:5000')
  .split(',').map(s => s.trim()).filter(Boolean);
export function corsHeaders(req) {
  const o = req.headers.get('origin') || '';
  return {
    'access-control-allow-origin': ORIGINS.includes(o) ? o : ORIGINS[0],
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-max-age': '86400',
    vary: 'origin',
    'cache-control': 'no-store'
  };
}
