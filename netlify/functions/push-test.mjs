// 설정의 "테스트 알림" 버튼: 로그인한 본인 기기로 바로 한 번 보내요
import { db, auth, vapid, sendTo, corsHeaders } from '../lib/push.mjs';
export default async req => {
  const h = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
  if (req.method !== 'POST') return new Response('POST only', { status: 405, headers: h });
  try {
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { uid } = await auth().verifyIdToken(token);
    await vapid();
    const ref = db().doc(`pushSubs/${uid}`), s = await ref.get();
    if (!s.exists) return Response.json({ sent: 0 }, { headers: h });
    const sent = await sendTo(ref, s.data().subs, { title: '근냥이짐', body: '테스트 알림이에요. 앱을 닫아도 이렇게 와요!', tag: 'test', url: './#settings' });
    return Response.json({ sent }, { headers: h });
  } catch (e) { console.error(e); return new Response('error', { status: 401, headers: h }); }
};
