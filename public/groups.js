// 근냥이짐 그룹 — 초대 코드, 현황판, 채팅, 식단 피드, 운동 피드, 공동 일정
// Firestore: groups/{gid} · groupCodes/{CODE} · groups/{gid}/members|messages|feed|wfeed|events
const IC = window.IronCat, U = IC.util, esc = U.esc;
const $ = id => document.getElementById(id);
const root = $('grp');
const CODE_CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const VOTE = { yes: '참여', maybe: '미정', no: '불참' };
// 식단 공유 기록(어떤 식단을 어느 그룹에 올렸는지) — cloud.js의 자동 공유와 같은 저장소를 써요
const SHK = 'ironcat_shared';
const loadSh = () => { try { return JSON.parse(localStorage.getItem(SHK)) || {}; } catch { return {}; } };
const saveSh = m => { try { localStorage.setItem(SHK, JSON.stringify(m)); } catch {} };
const SHX = 'ironcat_shared_ex';
const loadShx = () => { try { return JSON.parse(localStorage.getItem(SHX)) || {}; } catch { return {}; } };
const saveShx = m => { try { localStorage.setItem(SHX, JSON.stringify(m)); } catch {} };
const SRC = { routine: '루틴', free: '자유 운동', proof: '사진 인증' };
export function exDoc(F, r, uid, name) {
  const d = { uid, name, recId: String(r.id).slice(0, 100), exName: String(r.name).slice(0, 40), source: SRC[r.source] ? r.source : 'free',
    verified: !!r.verified, date: r.date, createdAt: F.serverTimestamp() };
  if (r.thumb && r.thumb.length < 115000) d.thumb = r.thumb;
  return d;
}
export function feedDoc(F, m, uid, name) {
  const d = { uid, name, mealId: String(m.id).slice(0, 100), mealName: String(m.name).slice(0, 60), grams: Math.min(10000, Math.max(0.1, Number(m.grams) || 100)),
    kcal: Math.min(100000, Math.max(0, Number(m.kcal) || 0)), date: m.date, createdAt: F.serverTimestamp() };
  if (m.period && U.PERIODS[m.period]) d.period = m.period;
  if (m.thumb && m.thumb.length < 115000) d.thumb = m.thumb;
  return d;
}

let ctx = null, gid = null, pane = 'chat', unsub = [], lastKey = '';
// 친구 알림 서버에 알리기 (실패해도 채팅·공유는 그대로)
const tell = body => { try { cloud().notifyEvent?.(body).catch(e => console.warn('notify', e.message)); } catch {} };
const pref = k => IC.get().nag?.[k] !== false;
const pushOn = () => !!IC.get().push?.on;
// 앱이 열려 있을 때 화면 알림. 백그라운드 알림이 꺼져 있으면 기기 알림도 띄움(켜져 있으면 서버가 보낸 알림이 따로 와요)
function localAlert(text, tag, url) {
  if (pushOn()) { IC.toast(text); return; }
  try { IC.notify ? IC.notify(text, tag, url) : IC.toast(text); } catch { IC.toast(text); }
}
// 나를 콕 찌른 기록: 내가 들어간 모든 그룹을 지켜봄
let pokeUnsub = [], pokeKey = '', pokeStart = Date.now();
const SEENP = 'ironcat_pokes_seen';
function watchPokes() {
  const key = JSON.stringify([me()?.uid, groups().map(g => g.id)]);
  if (key === pokeKey) return;
  pokeKey = key; pokeUnsub.forEach(f => { try { f(); } catch {} }); pokeUnsub = [];
  if (!me() || !ctx) return;
  const { F, db } = ctx;
  for (const g of groups()) {
    pokeUnsub.push(F.onSnapshot(F.query(F.collection(db, 'groups', g.id, 'pokes'), F.where('to', '==', me().uid), F.limit(30)), s => {
      let seen = {}; try { seen = JSON.parse(localStorage.getItem(SEENP)) || {}; } catch {}
      let ch = false;
      for (const d of s.docs) {
        if (seen[d.id]) continue;
        const p = d.data({ serverTimestamps: 'estimate' }), at = p.createdAt?.toMillis?.() ?? p.createdAt?.toDate?.()?.getTime?.() ?? Date.now();
        seen[d.id] = Date.now(); ch = true;
        if (at < pokeStart - 10 * 60e3 || !pref('fPoke')) continue; // 앱을 열기 한참 전 기록은 조용히 넘김
        localAlert(`${p.fromName || '친구'}님이 콕 찔렀어요: ${p.text || '운동하러 가자!'}`, 'poke-' + g.id, './#home');
      }
      if (ch) { for (const k of Object.keys(seen)) if (Date.now() - seen[k] > 3 * 864e5) delete seen[k]; try { localStorage.setItem(SEENP, JSON.stringify(seen)); } catch {} }
    }, () => {}));
  }
}
// 지금 보고 있는 그룹의 새 메시지·공유: 다른 탭을 보고 있을 때만 알려 줌
const firstSnap = new Set();
function onNew(kind, s, fmt) {
  if (!firstSnap.has(kind)) { firstSnap.add(kind); return; }
  if (!document.hidden && location.hash === '#group') return;
  for (const c of s.docChanges()) {
    if (c.type !== 'added') continue;
    const d = c.doc.data({ serverTimestamps: 'estimate' });
    if (!d || d.uid === me()?.uid) continue;
    const pk = { msg: 'fMsg', feed: 'fMeal', wfeed: 'fEx' }[kind];
    if (!pref(pk)) continue;
    localAlert(fmt(d), kind + '-' + gid, './#group');
  }
}
let G = { group: null, members: [], messages: [], feed: [], wfeed: [], events: [], bans: [], err: null }, banUnsub = null;

const cloud = () => window.IronCatCloud || {};
const groups = () => IC.get().groups || [];
const me = () => ctx?.user;
const myName = () => String(IC.get().profile.name || '근냥이').slice(0, 20);
const fmtDay = s => { const d = U.parse(s); return `${d.getMonth() + 1}/${d.getDate()} (${U.DN[d.getDay()]})`; };
const fmtTime = ts => { const d = ts?.toDate ? ts.toDate() : null; if (!d) return ''; const t = U.iso(d) === U.today() ? '' : `${d.getMonth() + 1}/${d.getDate()} `; return t + d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }); };

function stop() { unsub.forEach(f => { try { f(); } catch {} }); unsub = []; banUnsub?.(); banUnsub = null; G = { group: null, members: [], messages: [], feed: [], wfeed: [], events: [], bans: [], err: null }; }

// ---------- 전체 화면 ----------
function paint() {
  const st = cloud().status;
  if (!me()) {
    stop(); lastKey = JSON.stringify([st, undefined, groups(), gid]);
    const why = { framed: '미리보기 화면 안에서는 로그인할 수 없어요. 배포한 주소에서 열어 주세요.', unconfigured: 'Firebase 설정 후 사용할 수 있어요.', offline: '인터넷 연결을 확인해 주세요.' }[st] || 'Google 계정으로 로그인하면 친구들과 그룹을 만들 수 있어요.';
    root.innerHTML = `<p class="lead">친구와 출석·lb·식단을 나누고, 같이 운동 일정을 잡아요.</p>
      <div class="card" style="text-align:center;padding:36px 20px"><h2>그룹은 로그인 후에 열려요</h2><p class="note" style="margin-top:8px">${esc(why)}</p>
      <div class="btns" style="justify-content:center"><button class="btn" type="button" data-tab="settings">설정에서 로그인하기</button></div></div>`;
    return;
  }
  const list = groups();
  if (gid && gid !== 'new' && !list.some(g => g.id === gid)) gid = null;
  if (!gid) gid = list[0]?.id || 'new';
  lastKey = JSON.stringify([st, me()?.uid, list, gid]);
  const chips = `<div class="gchips" role="group" aria-label="내 그룹">${list.map(g => `<button type="button" data-gsel="${esc(g.id)}" aria-pressed="${g.id === gid}">${esc(g.name)}</button>`).join('')}<button type="button" data-gsel="new" aria-pressed="${gid === 'new'}">+ 만들기 · 참여</button></div>`;
  if (gid === 'new') { stop(); root.innerHTML = `<p class="lead">초대 코드로 친구를 모으고 서로의 원판 스택을 비교해 보세요.</p>${chips}${newView(list.length)}`; return; }
  root.innerHTML = `${chips}<div id="g-head" class="card ghead"></div>
   <div class="grid2" style="grid-template-columns:minmax(0,1fr) minmax(0,1.15fr)">
    <div class="card"><div class="head"><div><h2>이번 달 현황판</h2><p>lb 순위 · 오늘 출석 · 연속 일수</p></div></div><div id="g-board"><p class="sub">불러오는 중…</p></div></div>
    <div class="card">
     <div class="seg" id="g-pane" role="tablist"><button type="button" data-pane="chat">채팅</button><button type="button" data-pane="feed">식단 피드</button><button type="button" data-pane="wfeed">운동 피드</button><button type="button" data-pane="events">운동 일정</button></div>
     <div data-p="chat"><div class="msgs" id="g-msgs"></div>
      <form class="chatf" id="g-chat"><label class="icon-btn" for="g-img" title="사진 보내기" style="cursor:pointer"><svg class="ico"><use href="#i-up"/></svg></label><input id="g-img" type="file" accept="image/*" hidden>
      <input class="field" id="g-text" maxlength="500" autocomplete="off" placeholder="메시지 보내기"><button class="btn" type="submit">보내기</button></form>
      <p class="small" id="g-imgname" style="margin-top:6px"></p></div>
     <div data-p="feed" hidden>
      <div class="set" style="margin-top:10px"><div><strong>식단 자동 공유</strong><p>식단을 기록하면 내 모든 그룹 피드에 자동으로 올라가요. 식단을 지우면 피드에서도 지워져요.</p></div><label class="sw"><input type="checkbox" id="g-auto" aria-label="식단 자동 공유"><i></i></label></div>
      <h3 style="margin-top:14px">오늘 내 식단</h3><div id="g-mymeals"></div><hr><div id="g-feed"></div></div>
     <div data-p="wfeed" hidden>
      <div class="set" style="margin-top:10px"><div><strong>운동 자동 공유</strong><p>운동을 기록하면 내 모든 그룹 피드에 자동으로 올라가요. 사진 인증도 함께 보여요. 기록을 지우면 피드에서도 지워져요.</p></div><label class="sw"><input type="checkbox" id="g-autoex" aria-label="운동 자동 공유"><i></i></label></div>
      <h3 style="margin-top:14px">오늘 내 운동</h3><div id="g-myex"></div><hr><div id="g-wfeed"></div></div>
     <div data-p="events" hidden>
      <form id="g-ev" style="margin-top:14px"><div class="row"><label class="lab" for="ev-title">일정 이름</label><input class="field" id="ev-title" maxlength="40" required placeholder="예: 토요일 하체 같이 하기"></div>
       <div class="g2"><div><label class="lab" for="ev-date">날짜</label><input class="field" id="ev-date" type="date" required></div><div><label class="lab" for="ev-time">시간</label><input class="field" id="ev-time" type="time" required value="19:00"></div></div>
       <div class="row" style="margin-top:12px"><label class="lab" for="ev-place">장소</label><input class="field" id="ev-place" maxlength="40" placeholder="예: 학교 체육관"></div>
       <button class="btn" type="submit">일정 만들기</button></form>
      <div id="g-events"></div></div>
    </div></div>`;
  $('ev-date').value = U.today(); $('ev-date').min = U.today();
  setPane(pane); listen(); paintAll();
}
function newView(n) {
  return `<div class="grid2">
   <form class="card" id="g-create"><h2>새 그룹 만들기</h2><p class="note" style="margin:6px 0 14px">만들면 6자리 초대 코드가 생겨요.</p>
    <div class="row"><label class="lab" for="gc-name">그룹 이름</label><input class="field" id="gc-name" maxlength="30" required placeholder="예: 3반 헬창들"></div>
    <button class="btn" type="submit" ${n >= 20 ? 'disabled' : ''}>그룹 만들기</button></form>
   <form class="card" id="g-join"><h2>초대 코드로 참여</h2><p class="note" style="margin:6px 0 14px">친구에게 받은 코드를 입력하세요.</p>
    <div class="row"><label class="lab" for="gj-code">초대 코드</label><input class="field" id="gj-code" maxlength="6" required placeholder="ABC234" autocomplete="off" style="text-transform:uppercase;font:24px var(--num);letter-spacing:.2em"></div>
    <button class="btn" type="submit" ${n >= 20 ? 'disabled' : ''}>참여하기</button></form></div>
   <p class="small">그룹원에게는 닉네임, 오늘 출석, 이번 달 lb, 연속 일수, 티어만 보여요. 키·체중은 공유되지 않아요. 식단은 직접 공유한 것만 올라가요.</p>`;
}
function setPane(p) {
  pane = p;
  root.querySelectorAll('#g-pane button').forEach(b => b.setAttribute('aria-pressed', b.dataset.pane === p));
  root.querySelectorAll('[data-p]').forEach(d => d.hidden = d.dataset.p !== p);
  if (p === 'chat') scrollMsgs(true);
}
function paintAll() { paintHead(); paintBoard(); paintMsgs(); paintFeed(); paintWFeed(); paintEvents(); }

// ---------- 실시간 구독 ----------
function listen() {
  stop(); firstSnap.clear();
  const { F, db } = ctx, g = F.doc(db, 'groups', gid);
  const err = e => { console.warn(e); G.err = e.code === 'permission-denied' ? 'removed' : 'error'; paintHead(); };
  unsub.push(F.onSnapshot(g, s => {
    G.group = s.exists() ? s.data() : null; G.err = s.exists() ? null : 'deleted'; paintHead(); paintMsgs(); paintFeed(); paintWFeed();
    if (G.group?.ownerUid === me().uid && !banUnsub) banUnsub = F.onSnapshot(F.collection(g, 'bans'), b => { G.bans = b.docs.map(d => ({ uid: d.id, ...d.data() })); paintBoard(); }, () => {});
  }, err));
  unsub.push(F.onSnapshot(F.collection(g, 'members'), s => { G.members = s.docs.map(d => ({ uid: d.id, ...d.data() })); paintBoard(); paintHead(); }, err));
  unsub.push(F.onSnapshot(F.query(F.collection(g, 'messages'), F.orderBy('createdAt', 'desc'), F.limit(80)), s => {
    G.messages = s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })).reverse(); paintMsgs();
    onNew('msg', s, d => `${d.name}: ${d.text || '사진을 보냈어요'}`); }, err));
  unsub.push(F.onSnapshot(F.query(F.collection(g, 'feed'), F.orderBy('createdAt', 'desc'), F.limit(40)), s => {
    G.feed = s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })); paintFeed();
    onNew('feed', s, d => `${d.name}님이 ${d.mealName} 식단을 공유했어요`); }, err));
  unsub.push(F.onSnapshot(F.query(F.collection(g, 'wfeed'), F.orderBy('createdAt', 'desc'), F.limit(50)), s => {
    G.wfeed = s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })); paintWFeed();
    onNew('wfeed', s, d => `${d.name}님이 ${d.exName} 운동을 완료했어요 · +30lb`); }, err));
  unsub.push(F.onSnapshot(F.query(F.collection(g, 'events'), F.where('date', '>=', U.today()), F.orderBy('date'), F.limit(30)), s => {
    G.events = s.docs.map(d => ({ id: d.id, ...d.data() })); paintEvents(); }, err));
}

// ---------- 그리기 ----------
const curGroup = () => groups().find(g => g.id === gid);
function paintHead() {
  const el = $('g-head'); if (!el) return;
  const g = curGroup();
  if (G.err === 'deleted' || G.err === 'removed') {
    el.innerHTML = `<div class="gerr" style="flex:1">${G.err === 'deleted' ? '이 그룹은 삭제되었어요.' : '이 그룹에서 나왔거나 관리자가 내보냈어요.'}<div class="btns" style="justify-content:center"><button class="btn ghost" type="button" data-gforget="1">목록에서 지우기</button></div></div>`;
    ['g-board', 'g-msgs', 'g-feed', 'g-events', 'g-mymeals', 'g-wfeed', 'g-myex'].forEach(id => { const x = $(id); if (x) x.innerHTML = ''; });
    return;
  }
  const owner = G.group?.ownerUid === me().uid;
  el.innerHTML = `<div><h2>${esc(G.group?.name || g?.name || '그룹')}</h2><p class="note">멤버 ${G.members.length}명 · ${owner ? '내가 관리자예요' : '관리자 ' + esc(G.members.find(m => m.uid === G.group?.ownerUid)?.name || '')}</p></div>
   <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><span class="code" aria-label="초대 코드">${esc(G.group?.code || g?.code || '')}</span>
   <button class="btn ghost sm" type="button" data-ginvite="1">초대 문구 복사</button>
   <button class="btn ghost sm" type="button" data-gleave="1">${owner ? '그룹 삭제' : '나가기'}</button></div>`;
}
function stale(m) {
  const t = U.today(), y = U.addDays(t, -1), mk = U.monthKey(t);
  return { lb: m.monthKey === mk ? m.monthLb || 0 : 0, today: m.todayDate === t ? m.todayCount || 0 : 0,
    streak: m.todayDate === t || m.todayDate === y ? m.streak || 0 : 0, tier: m.monthKey === mk ? m.tierIdx || 0 : 0 };
}
function paintBoard() {
  const el = $('g-board'); if (!el || G.err) return;
  const owner = G.group?.ownerUid === me().uid;
  const rows = G.members.map(m => ({ m, s: stale(m) })).sort((a, b) => b.s.lb - a.s.lb || b.s.streak - a.s.streak);
  if (!rows.length) { el.innerHTML = '<p class="sub">아직 멤버가 없어요.</p>'; return; }
  el.innerHTML = rows.map(({ m, s }, i) => {
    const mine = m.uid === me().uid;
    return `<div class="brow${mine ? ' me' : ''}"><span class="rk">${i + 1}</span>
     <div><strong>${esc(m.name || '근냥이')}${mine ? ' (나)' : ''}</strong>${m.uid === G.group?.ownerUid ? ' <span class="soon" style="border-style:solid">관리자</span>' : ''}<small><span class="on-d${s.today ? '' : ' off-d'}"></span>${s.today ? `오늘 ${s.today}개 · ${s.today * 30}lb` : '오늘 미출석'} · 연속 ${s.streak}일${m.verified ? ` · 인증 ${m.verified}회` : ''}</small></div>
     <div class="rt"><span class="lbv">${s.lb}<small style="font-size:12px;color:#888"> LB</small></span><span class="badge minib t${s.tier}"><span>${U.TIER_EN[s.tier]}</span></span>
     ${!mine ? `<button type="button" class="btn ghost sm" data-gpoke="${esc(m.uid)}" title="${esc(m.name)}님에게 재촉 알림 보내기" aria-label="${esc(m.name)}님 콕 찌르기">콕<span class="lg"> 찌르기</span></button>` : ''}
     ${owner && !mine ? `<button type="button" class="x" data-gkick="${esc(m.uid)}" aria-label="${esc(m.name)} 추방"><svg class="ico"><use href="#i-x"/></svg></button>` : ''}</div></div>`;
  }).join('') + (owner && G.bans.length ? `<h3 style="font-size:14px;margin:16px 0 6px">추방한 멤버</h3>${G.bans.map(b => `<div class="feedi"><div class="i"><strong>${esc(b.name || '이름 없음')}</strong><small>다시 참여할 수 없어요</small></div><button class="btn ghost sm" type="button" data-gunban="${esc(b.uid)}">추방 해제</button></div>`).join('')}` : '')
    + `<p class="small" style="margin-top:10px">티어 배지는 전체 사용자 순위 기준이에요. "콕 찌르기"를 누르면 친구에게 운동하라는 알림이 가요(같은 친구는 30분에 한 번).${owner ? ' 관리자는 멤버 추방, 모든 채팅·식단 피드·일정 삭제를 할 수 있어요.' : ''}</p>`;
}
let nearBottom = true;
function scrollMsgs(force) { const el = $('g-msgs'); if (el && (force || nearBottom)) el.scrollTop = el.scrollHeight; }
function paintMsgs() {
  const el = $('g-msgs'); if (!el || G.err) return;
  nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  el.innerHTML = G.messages.length ? G.messages.map(m => {
    const mine = m.uid === me().uid, can = mine || G.group?.ownerUid === me().uid;
    return `<div class="msg${mine ? ' mine' : ''}"><div class="who">${mine ? '' : esc(m.name) + ' · '}${fmtTime(m.createdAt)}${can ? ` <button type="button" class="del" data-gdelmsg="${esc(m.id)}">삭제</button>` : ''}</div>
      ${m.text ? `<div class="bub">${esc(m.text)}</div>` : ''}${m.img ? `<img src="${esc(m.img)}" alt="${esc(m.name)}님이 보낸 사진">` : ''}</div>`;
  }).join('') : '<div class="empty" style="margin:auto">첫 메시지를 보내 보세요!</div>';
  scrollMsgs();
}
function paintFeed() {
  const my = $('g-mymeals'), el = $('g-feed'); if (!el || G.err) return;
  const shared = new Set(G.feed.filter(f => f.uid === me().uid).map(f => f.mealId)), owner = G.group?.ownerUid === me().uid;
  const auto = $('g-auto'); if (auto && document.activeElement !== auto) auto.checked = IC.get().ui?.autoShare !== false;
  const meals = IC.get().meals.filter(m => m.date === U.today());
  my.innerHTML = meals.length ? meals.map(m => `<div class="feedi">${m.thumb ? `<img src="${esc(m.thumb)}" alt="">` : ''}<div class="i"><strong>${esc(m.name)} · ${Number(m.grams)}g</strong><small>${U.PERIODS[m.period] || '기타'} · ${Math.round(m.kcal)} kcal</small></div>
    <button class="btn ${shared.has(m.id) ? 'ghost' : ''} sm" type="button" data-gshare="${esc(m.id)}" ${shared.has(m.id) ? 'disabled' : ''}>${shared.has(m.id) ? '공유됨' : '공유'}</button></div>`).join('')
    : '<p class="sub">오늘 기록한 식단이 없어요. 식단 탭에서 먼저 기록하세요.</p>';
  el.innerHTML = '<h3 style="margin-bottom:6px">그룹 식단 피드</h3>' + (G.feed.length ? G.feed.map(f => `<div class="feedi">${f.thumb ? `<img src="${esc(f.thumb)}" alt="${esc(f.mealName)} 사진">` : ''}<div class="i"><strong>${esc(f.name)} · ${esc(f.mealName)} ${Number(f.grams)}g</strong><small>${fmtDay(f.date)} ${U.PERIODS[f.period] || ''} · ${Math.round(f.kcal)} kcal · ${fmtTime(f.createdAt)}</small></div>
    ${f.uid === me().uid || owner ? `<button type="button" class="x" data-gdelfeed="${esc(f.id)}" aria-label="피드에서 삭제"><svg class="ico"><use href="#i-x"/></svg></button>` : ''}</div>`).join('') : '<p class="sub">아직 공유된 식단이 없어요.</p>');
}
function paintWFeed() {
  const my = $('g-myex'), el = $('g-wfeed'); if (!el || G.err || !me()) return;
  const shared = new Set(G.wfeed.filter(f => f.uid === me().uid).map(f => f.recId)), owner = G.group?.ownerUid === me().uid;
  const auto = $('g-autoex'); if (auto && document.activeElement !== auto) auto.checked = IC.get().ui?.autoShareEx !== false;
  const recs = IC.get().records.filter(r => r.date === U.today() && r.id);
  my.innerHTML = recs.length ? recs.map(r => `<div class="feedi">${r.thumb ? `<img src="${esc(r.thumb)}" alt="">` : ''}<div class="i"><strong>${esc(r.name)} · +30lb</strong><small>${SRC[r.source] || '자유 운동'}${r.verified ? ' · 인증됨' : ''}</small></div>
    <button class="btn ${shared.has(r.id) ? 'ghost' : ''} sm" type="button" data-gshareex="${esc(r.id)}" ${shared.has(r.id) ? 'disabled' : ''}>${shared.has(r.id) ? '공유됨' : '공유'}</button></div>`).join('')
    : '<p class="sub">오늘 기록한 운동이 없어요. 홈이나 운동 탭에서 먼저 기록하세요.</p>';
  // 같은 사람·같은 날짜끼리 묶어서 보여 줌
  const days = [];
  for (const f of G.wfeed) { const k = f.uid + '|' + f.date, last = days[days.length - 1]; if (last && last.k === k) last.items.push(f); else days.push({ k, items: [f] }); }
  el.innerHTML = '<h3 style="margin-bottom:6px">그룹 운동 피드</h3>' + (days.length ? days.map(({ items }) => {
    const f0 = items[0], pic = items.find(f => f.thumb);
    return `<div class="feedi" style="align-items:flex-start">${pic ? `<img src="${esc(pic.thumb)}" alt="${esc(f0.name)}님의 운동 인증 사진">` : ''}<div class="i"><strong>${esc(f0.name)} · ${items.length}개 운동 · +${items.length * 30}lb</strong><small>${fmtDay(f0.date)} · ${fmtTime(f0.createdAt)}</small>
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">${items.map(f => `<span class="chip" style="display:inline-flex;align-items:center;gap:4px;border:1px solid var(--line);border-radius:999px;padding:3px 6px 3px 10px;font-size:12.5px">${esc(f.exName)}${f.verified ? ' ✓' : ''}${f.uid === me().uid || owner ? `<button type="button" class="x" style="width:20px;height:20px" data-gdelwfeed="${esc(f.id)}" aria-label="${esc(f.exName)} 피드에서 삭제"><svg class="ico"><use href="#i-x"/></svg></button>` : ''}</span>`).join('')}</div></div></div>`;
  }).join('') : '<p class="sub">아직 공유된 운동이 없어요.</p>');
}
function paintEvents() {
  const el = $('g-events'); if (!el || G.err) return;
  const owner = G.group?.ownerUid === me().uid, names = Object.fromEntries(G.members.map(m => [m.uid, m.name]));
  el.innerHTML = G.events.length ? G.events.map(e => {
    const v = e.votes || {}, mine = v[me().uid], cnt = k => Object.values(v).filter(x => x === k).length;
    const yes = Object.entries(v).filter(([, x]) => x === 'yes').map(([u]) => names[u] || '알 수 없음');
    return `<div class="ev"><div style="display:flex;justify-content:space-between;gap:10px"><div><h4>${esc(e.title)}</h4><p>${fmtDay(e.date)} ${esc(e.time)}${e.place ? ' · ' + esc(e.place) : ''} · ${esc(e.creatorName || '')} 제안</p></div>
      ${e.createdBy === me().uid || owner ? `<button type="button" class="x" data-gdelev="${esc(e.id)}" aria-label="일정 삭제"><svg class="ico"><use href="#i-x"/></svg></button>` : ''}</div>
      <div class="votes">${Object.entries(VOTE).map(([k, l]) => `<button type="button" data-gvote="${esc(e.id)}" data-v="${k}" aria-pressed="${mine === k}">${l} ${cnt(k)}</button>`).join('')}</div>
      ${yes.length ? `<p class="small" style="margin-top:8px">참여: ${yes.map(esc).join(', ')}</p>` : ''}</div>`;
  }).join('') : '<p class="sub" style="margin-top:14px">다가오는 일정이 없어요.</p>';
}

// ---------- 동작 ----------
const busy = (b, on) => { if (b) b.disabled = on; };
async function createGroup(name) {
  const { F, db } = ctx, uid = me().uid;
  let code = '';
  for (let i = 0; i < 6; i++) {
    code = Array.from(crypto.getRandomValues(new Uint8Array(6)), x => CODE_CH[x % CODE_CH.length]).join('');
    if (!(await F.getDoc(F.doc(db, 'groupCodes', code))).exists()) break;
    code = '';
  }
  if (!code) throw new Error('코드를 만들지 못했어요');
  const gref = F.doc(F.collection(db, 'groups')), b = F.writeBatch(db), ts = F.serverTimestamp();
  b.set(gref, { name, code, ownerUid: uid, createdAt: ts });
  b.set(F.doc(db, 'groupCodes', code), { gid: gref.id, name, createdAt: ts });
  b.set(F.doc(gref, 'members', uid), { ...IC.calc.memberStats(IC.get()), code, joinedAt: ts, updatedAt: ts });
  await b.commit();
  return { id: gref.id, name, code };
}
async function joinGroup(code) {
  const { F, db } = ctx, uid = me().uid;
  const c = await F.getDoc(F.doc(db, 'groupCodes', code));
  if (!c.exists()) throw new Error('없는 초대 코드예요');
  const { gid: id, name } = c.data();
  try { if ((await F.getDoc(F.doc(db, 'groups', id, 'bans', uid))).exists()) throw new Error('관리자가 추방해서 이 그룹에 참여할 수 없어요'); } catch (e) { if (!e.code) throw e; }
  const ts = F.serverTimestamp();
  await F.setDoc(F.doc(db, 'groups', id, 'members', uid), { ...IC.calc.memberStats(IC.get()), code, joinedAt: ts, updatedAt: ts });
  return { id, name, code };
}
function addLocal(g) { gid = g.id; IC.mutate(s => { s.groups = [...(s.groups || []).filter(x => x.id !== g.id), g]; }); }
function removeLocal(id) { gid = null; IC.mutate(s => { s.groups = (s.groups || []).filter(x => x.id !== id); }); }

root.addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, btn = f.querySelector('[type=submit]');
  if (!me()) return;
  try {
    busy(btn, true);
    if (f.id === 'g-create') { const name = $('gc-name').value.trim(); if (!name) return; const g = await createGroup(name); addLocal(g); IC.toast(`'${name}' 그룹을 만들었어요. 초대 코드: ${g.code}`); }
    else if (f.id === 'g-join') {
      const code = $('gj-code').value.trim().toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(code)) return IC.toast('초대 코드는 6자리예요');
      if (groups().some(g => g.code === code)) return IC.toast('이미 참여한 그룹이에요');
      const g = await joinGroup(code); addLocal(g); IC.toast(`'${g.name}' 그룹에 참여했어요!`);
    }
    else if (f.id === 'g-chat') {
      const text = $('g-text').value.trim(), file = $('g-img').files?.[0];
      if (!text && !file) return;
      let img = '';
      if (file) { img = await U.thumb(file, 560); if (img.length > 115000) img = await U.thumb(file, 360); if (img.length > 115000) return IC.toast('사진이 너무 커요'); }
      const { F, db } = ctx, d = { uid: me().uid, name: myName(), text: text.slice(0, 500), createdAt: F.serverTimestamp() };
      if (img) d.img = img;
      $('g-text').value = ''; $('g-img').value = ''; $('g-imgname').textContent = '';
      const ref = await F.addDoc(F.collection(db, 'groups', gid, 'messages'), d); scrollMsgs(true);
      tell({ gid, kind: 'msg', ids: [ref.id] });
    }
    else if (f.id === 'g-ev') {
      const { F, db } = ctx, title = $('ev-title').value.trim(), date = $('ev-date').value, time = $('ev-time').value, place = $('ev-place').value.trim();
      if (!title || !date || !time) return;
      if (date < U.today()) return IC.toast('지난 날짜는 고를 수 없어요');
      await F.addDoc(F.collection(db, 'groups', gid, 'events'), { title, date, time, place, createdBy: me().uid, creatorName: myName(), votes: { [me().uid]: 'yes' }, createdAt: F.serverTimestamp() });
      f.reset(); $('ev-date').value = U.today(); $('ev-time').value = '19:00'; IC.toast('일정을 만들었어요');
    }
  } catch (err) { console.warn(err); IC.toast(err.message && !err.code ? err.message : '처리하지 못했어요 (' + (err.code || '오류') + ')'); }
  finally { busy(btn, false); }
});
root.addEventListener('change', e => {
  if (e.target.id === 'g-auto') { const on = e.target.checked; IC.mutate(s => { s.ui.autoShare = on; }); IC.toast(on ? '식단 자동 공유를 켰어요. 오늘 식단부터 그룹 피드에 올라가요' : '식단 자동 공유를 껐어요'); return; }
  if (e.target.id === 'g-autoex') { const on = e.target.checked; IC.mutate(s => { s.ui.autoShareEx = on; }); IC.toast(on ? '운동 자동 공유를 켰어요. 오늘 운동부터 그룹 피드에 올라가요' : '운동 자동 공유를 껐어요'); return; }
  if (e.target.id === 'g-img') $('g-imgname').textContent = e.target.files?.[0] ? '사진 선택됨: ' + e.target.files[0].name + ' — 보내기를 누르세요' : ''; });
root.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b || !me()) return;
  const d = b.dataset, { F, db } = ctx;
  try {
    if (d.gsel) { if (d.gsel !== gid) { gid = d.gsel; paint(); } return; }
    if (d.pane) return setPane(d.pane);
    if (d.ginvite) {
      const t = `근냥이짐 그룹 '${G.group?.name || ''}'에 들어와! 초대 코드: ${G.group?.code || ''}\n${location.origin}${location.pathname}`;
      try { await navigator.clipboard.writeText(t); IC.toast('초대 문구를 복사했어요'); } catch { IC.toast('코드: ' + (G.group?.code || '')); }
      return;
    }
    if (d.gleave) {
      const owner = G.group?.ownerUid === me().uid, g = curGroup();
      if (owner) {
        if (!await IC.ask('그룹 삭제', `'${G.group?.name}' 그룹을 삭제할까요? 모든 멤버가 더 이상 이 그룹을 볼 수 없어요.`, '삭제')) return;
        const bt = F.writeBatch(db); bt.delete(F.doc(db, 'groupCodes', G.group.code)); bt.delete(F.doc(db, 'groups', gid, 'members', me().uid)); bt.delete(F.doc(db, 'groups', gid)); await bt.commit();
      } else {
        if (!await IC.ask('그룹 나가기', `'${g?.name}' 그룹에서 나갈까요? 초대 코드로 다시 들어올 수 있어요.`, '나가기')) return;
        await F.deleteDoc(F.doc(db, 'groups', gid, 'members', me().uid));
      }
      stop(); removeLocal(g?.id || gid); IC.toast(owner ? '그룹을 삭제했어요' : '그룹에서 나왔어요'); return;
    }
    if (d.gforget) { try { await F.deleteDoc(F.doc(db, 'groups', gid, 'members', me().uid)); } catch {} stop(); removeLocal(gid); return; }
    if (d.gkick) {
      const m = G.members.find(x => x.uid === d.gkick);
      if (!await IC.ask('멤버 추방', `${m?.name || '이 멤버'}님을 그룹에서 추방할까요? 추방 해제 전까지 초대 코드로 다시 들어올 수 없어요.`, '추방')) return;
      const bt = F.writeBatch(db);
      bt.set(F.doc(db, 'groups', gid, 'bans', d.gkick), { name: String(m?.name || '').slice(0, 20), createdAt: F.serverTimestamp() });
      bt.delete(F.doc(db, 'groups', gid, 'members', d.gkick));
      await bt.commit(); IC.toast(`${m?.name || '멤버'}님을 추방했어요`); return;
    }
    if (d.gunban) { await F.deleteDoc(F.doc(db, 'groups', gid, 'bans', d.gunban)); IC.toast('추방을 해제했어요. 이제 초대 코드로 다시 들어올 수 있어요'); return; }
    if (d.gdelmsg) { const m = G.messages.find(x => x.id === d.gdelmsg); if (m && m.uid !== me().uid && !await IC.ask('채팅 삭제', `${m.name}님의 메시지를 삭제할까요?`, '삭제')) return; await F.deleteDoc(F.doc(db, 'groups', gid, 'messages', d.gdelmsg)); return; }
    if (d.gdelfeed) { const f = G.feed.find(x => x.id === d.gdelfeed); if (f && f.uid !== me().uid && !await IC.ask('피드 삭제', `${f.name}님의 식단 공유를 삭제할까요?`, '삭제')) return; await F.deleteDoc(F.doc(db, 'groups', gid, 'feed', d.gdelfeed)); return; }
    if (d.gpoke) {
      const m = G.members.find(x => x.uid === d.gpoke), nm = m?.name || '친구';
      if (!cloud().notifyEvent) return IC.toast('알림 서버에 연결할 수 없어요');
      busy(b, true);
      try { await cloud().notifyEvent({ gid, kind: 'poke', to: d.gpoke }); IC.toast(`${nm}님을 콕 찔렀어요!`); }
      catch (err) { IC.toast(err.status === 429 ? `${nm}님은 ${err.wait || 30}분 뒤에 다시 찌를 수 있어요` : err.status === 403 ? '같은 그룹 멤버만 찌를 수 있어요' : '알림 서버에 연결하지 못했어요. 잠시 뒤 다시 해 주세요'); }
      finally { busy(b, false); }
      return;
    }
    if (d.gdelwfeed) { const f = G.wfeed.find(x => x.id === d.gdelwfeed); if (f && f.uid !== me().uid && !await IC.ask('피드 삭제', `${f.name}님의 운동 공유를 삭제할까요?`, '삭제')) return; await F.deleteDoc(F.doc(db, 'groups', gid, 'wfeed', d.gdelwfeed)); return; }
    if (d.gshareex) {
      const r = IC.get().records.find(x => x.id === d.gshareex); if (!r) return;
      busy(b, true);
      await F.setDoc(F.doc(db, 'groups', gid, 'wfeed', me().uid + '_' + String(r.id).slice(0, 100)), exDoc(F, r, me().uid, myName()));
      const sh = loadShx(); (sh[gid] = sh[gid] || {})[String(r.id)] = r.verified ? 'v' : 1; saveShx(sh);
      tell({ gid, kind: 'ex', ids: [me().uid + '_' + String(r.id).slice(0, 100)] });
      IC.toast('그룹 운동 피드에 공유했어요'); return;
    }
    if (d.gdelev) { if (await IC.ask('일정 삭제', '이 일정을 지울까요?', '삭제')) await F.deleteDoc(F.doc(db, 'groups', gid, 'events', d.gdelev)); return; }
    if (d.gvote) { const ev = G.events.find(x => x.id === d.gvote), cur = ev?.votes?.[me().uid]; await F.updateDoc(F.doc(db, 'groups', gid, 'events', d.gvote), { ['votes.' + me().uid]: cur === d.v ? F.deleteField() : d.v }); return; }
    if (d.gshare) {
      const m = IC.get().meals.find(x => x.id === d.gshare); if (!m) return;
      busy(b, true);
      await F.setDoc(F.doc(db, 'groups', gid, 'feed', me().uid + '_' + String(m.id).slice(0, 100)), feedDoc(F, m, me().uid, myName()));
      const sh = loadSh(); (sh[gid] = sh[gid] || {})[String(m.id)] = 1; saveSh(sh);
      tell({ gid, kind: 'meal', ids: [me().uid + '_' + String(m.id).slice(0, 100)] });
      IC.toast('그룹 피드에 공유했어요'); return;
    }
  } catch (err) { console.warn(err); IC.toast('처리하지 못했어요 (' + (err.code || '오류') + ')'); busy(b, false); }
});

// index.html이 다시 그릴 때마다 불러요. 그룹 목록·로그인 상태가 바뀐 경우에만 새로 그려요(채팅 입력이 지워지지 않게).
window.IronCatGroups = {
  feedDoc, exDoc,
  refresh() {
    const key = JSON.stringify([cloud().status, me()?.uid, groups(), gid]);
    if (key !== lastKey) paint(); else if (gid !== 'new' && me()) { paintFeed(); paintWFeed(); }
    watchPokes();
  }
};
window.addEventListener('ironcat-auth', () => { ctx = cloud().ctx; paint(); watchPokes(); });
ctx = cloud().ctx; paint(); watchPokes();
