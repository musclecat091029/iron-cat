// 앱이 백그라운드 알림을 켤 때 공개 VAPID 키를 받아가는 주소: /.netlify/functions/push-key
import { vapid, corsHeaders } from '../lib/push.mjs';
export default async req => {
  const h = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
  try { const v = await vapid(); return Response.json({ publicKey: v.publicKey }, { headers: h }); }
  catch (e) { console.error(e); return new Response('push not configured', { status: 503, headers: h }); }
};
