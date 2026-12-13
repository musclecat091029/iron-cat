// 10분마다 실행: 각 사용자의 시간대 기준으로 식단 알림 · 연속 기록 위기 알림 · 운동 재촉 알림을 보냄
import { db, vapid, sendTo, localNow, hm2m, PERIODS, NAG, pick } from '../lib/push.mjs';
export const config = { schedule: '*/10 * * * *' };
const WINDOW = 15; // 정한 시각부터 15분 안에 한 번

export default async () => {
  try { await vapid(); } catch (e) { console.error(e); return new Response('not configured', { status: 503 }); }
  const users = await db().collection('pushSubs').get();
  let sent = 0;
  for (const doc of users.docs) {
    try { sent += await handle(doc); } catch (e) { console.warn('user fail', doc.id, e.message); }
  }
  console.log(`push-cron: users=${users.size} sent=${sent}`);
  return new Response('ok');
};

async function handle(doc) {
  const d = doc.data(), uid = doc.id;
  if (!d.subs?.length) return 0;
  const { date, min } = localNow(d.tz), sentMap = { ...(d.sent || {}) };
  if (sentMap.day !== date) { sentMap.day = date; sentMap.fired = {}; sentMap.nagCount = 0; }
  const fired = sentMap.fired || (sentMap.fired = {});
  const out = [];
  const records = () => db().collection(`users/${uid}/records`).where('date', '==', date).limit(1).get();
  let none = null;
  const noWorkout = async () => none ?? (none = (await records()).empty);

  // 1) 끼니별 식단 알림 (그 끼니를 아직 기록 안 했을 때만)
  for (const [k, a] of Object.entries(d.alarms || {})) {
    if (!a?.on || fired['meal_' + k]) continue;
    const t = hm2m(a.time);
    if (min >= t && min < t + WINDOW) {
      fired['meal_' + k] = 1;
      const m = await db().collection(`users/${uid}/meals`).where('date', '==', date).where('period', '==', k).limit(1).get();
      if (m.empty) out.push({ title: '근냥이짐', body: `${PERIODS[k] || ''} 식단을 기록할 시간이에요!`, tag: 'meal-' + k, url: './#diet' });
    }
  }
  const n = d.nag || {};
  // 2) 연속 기록 위기 알림
  if (n.streakOn && !fired.streak) {
    const t = hm2m(n.streakTime || '21:00');
    if (min >= t && min < t + WINDOW) {
      fired.streak = 1;
      if (await noWorkout()) out.push({ title: '근냥이짐', body: '오늘 아직 운동 기록이 없어요! 하나만 해도 연속 기록이 지켜져요.', tag: 'streak', url: './#home' });
    }
  }
  // 3) 운동 재촉 알림 (정한 시간대 안에서 N시간마다, 하루 최대 횟수까지)
  if (n.on) {
    const s0 = hm2m(n.start || '10:00'), e0 = hm2m(n.end || '22:00');
    const inWin = s0 < e0 ? min >= s0 && min < e0 : (min >= s0 || min < e0);
    const every = Math.max(1, +n.every || 3) * 3600e3, max = +n.max || 6;
    if (inWin && (sentMap.nagCount || 0) < max && Date.now() - (sentMap.nagAt || 0) >= every - 5 * 60e3) {
      if (!n.onlyIfNone || await noWorkout()) {
        sentMap.nagAt = Date.now(); sentMap.nagCount = (sentMap.nagCount || 0) + 1;
        out.push({ title: '근냥이짐', body: pick(NAG[n.style] || NAG.soft), tag: 'nag', url: './#home' });
      }
    }
  }
  let sent = 0;
  for (const p of out) sent += await sendTo(doc.ref, d.subs, p);
  if (JSON.stringify(sentMap) !== JSON.stringify(d.sent || {})) await doc.ref.update({ sent: sentMap });
  return sent;
}
