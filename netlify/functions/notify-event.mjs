// 친구 알림: 콕 찌르기(재촉), 그룹 메시지, 친구 식단·운동 공유를 그룹 멤버들에게 바로 보내요.
// 앱이 POST { gid, kind: 'poke'|'msg'|'meal'|'ex', to?, ids? } 를 로그인 토큰과 함께 보내요.
// 보내는 내용은 앱이 보낸 글이 아니라 Firestore에 실제로 저장된 문서를 서버가 읽어서 만들어요(위조 방지).
import { db, auth, vapid, sendTo, corsHeaders, pick } from '../lib/push.mjs';
import { FieldValue } from 'firebase-admin/firestore';

const POKE_GAP = 30 * 60e3; // 같은 친구는 30분에 한 번만 찌를 수 있어요
const POKE_LINES = ['운동하러 가자! 오늘 원판 한 장 끼워 봐요.', '아직 0lb? 같이 하나만 해요!', '근냥이가 기다려요. 스쿼트 10개 어때요?', 'YEAH BUDDY! 지금 움직일 시간이에요.', '오늘 출석 도장 찍으러 와요!'];
const PREF = { poke: 'fPoke', msg: 'fMsg', meal: 'fMeal', ex: 'fEx' };
const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

export default async req => {
  const h = corsHeaders(req), J = (b, status = 200) => Response.json(b, { status, headers: h });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
  if (req.method !== 'POST') return J({ error: 'POST only' }, 405);
  let uid;
  try { uid = (await auth().verifyIdToken((req.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''))).uid; }
  catch { return J({ error: 'auth' }, 401); }
  try {
    const body = await req.json().catch(() => ({}));
    const gid = String(body.gid || ''), kind = String(body.kind || '');
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(gid) || !PREF[kind]) return J({ error: 'bad request' }, 400);
    const F = db(), g = F.doc(`groups/${gid}`);
    const [gs, meDoc] = await Promise.all([g.get(), g.collection('members').doc(uid).get()]);
    if (!gs.exists || !meDoc.exists) return J({ error: 'not member' }, 403);
    const gname = clip(gs.data().name || '그룹', 20), myName = clip(meDoc.data().name || '친구', 20);

    let targets, payload;
    if (kind === 'poke') {
      const to = String(body.to || '');
      if (!to || to === uid) return J({ error: 'bad target' }, 400);
      const tDoc = await g.collection('members').doc(to).get();
      if (!tDoc.exists) return J({ error: 'not member' }, 403);
      const lim = F.doc(`_pokes/${gid}_${uid}_${to}`), ls = await lim.get(), last = ls.exists ? ls.data().at || 0 : 0;
      if (Date.now() - last < POKE_GAP) return J({ error: 'too soon', wait: Math.ceil((POKE_GAP - (Date.now() - last)) / 60e3) }, 429);
      await lim.set({ at: Date.now() });
      const line = pick(POKE_LINES);
      // 앱이 열려 있으면 화면에도 띄울 수 있게 기록(하루 지난 기록은 정리)
      await g.collection('pokes').add({ from: uid, fromName: myName, to, text: line, createdAt: FieldValue.serverTimestamp() });
      try {
        const old = await g.collection('pokes').where('to', '==', to).limit(30).get(), cut = Date.now() - 24 * 3600e3;
        await Promise.all(old.docs.filter(d => (d.data().createdAt?.toMillis?.() || 0) < cut).map(d => d.ref.delete()));
      } catch (e) { console.warn('poke cleanup', e.message); }
      targets = [to];
      payload = { title: `${myName}님이 콕 찔렀어요`, body: line, tag: `poke-${gid}-${uid}`, url: './#home' };
    } else {
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(String).filter(x => /^[^/]{1,200}$/.test(x)).slice(0, 10);
      if (!ids.length) return J({ error: 'no ids' }, 400);
      const col = kind === 'msg' ? 'messages' : kind === 'meal' ? 'feed' : 'wfeed';
      const docs = (await Promise.all(ids.map(id => g.collection(col).doc(id).get()))).filter(d => d.exists && d.data().uid === uid);
      // 같은 문서로 두 번 알리지 않게 표시
      const fresh = [];
      for (const d of docs) { try { await F.doc(`_notified/${gid}_${col}_${d.id}`).create({ at: Date.now() }); fresh.push(d.data()); } catch {} }
      if (!fresh.length) return J({ sent: 0 });
      const names = fresh.map(d => d.mealName || d.exName).filter(Boolean);
      const what = names.length > 1 ? `${clip(names[0], 20)} 외 ${names.length - 1}개` : clip(names[0] || '', 24);
      if (kind === 'msg') {
        const m = fresh[fresh.length - 1];
        payload = { title: `${gname} · ${myName}`, body: m.text ? clip(m.text, 80) : '사진을 보냈어요', tag: `msg-${gid}`, url: './#group' };
      } else if (kind === 'meal') payload = { title: gname, body: `${myName}님이 ${what} 식단을 공유했어요`, tag: `meal-${gid}-${uid}`, url: './#group' };
      else payload = { title: gname, body: `${myName}님이 ${what} 운동을 완료했어요 · +${fresh.length * 30}lb`, tag: `ex-${gid}-${uid}`, url: './#group' };
      targets = (await g.collection('members').get()).docs.map(d => d.id).filter(x => x !== uid);
    }

    await vapid();
    let sent = 0;
    for (const t of targets) {
      const ref = F.doc(`pushSubs/${t}`), s = await ref.get();
      if (!s.exists) continue;
      const d = s.data();
      if (!d.subs?.length || d.nag?.[PREF[kind]] === false) continue;
      sent += await sendTo(ref, d.subs, payload);
    }
    return J({ sent, targets: targets.length });
  } catch (e) { console.error(e); return J({ error: 'server' }, 500); }
};
