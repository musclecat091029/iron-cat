// 근냥이짐 그룹 — 초대 코드, 현황판, 채팅, 식단 피드, 공동 일정
// Firestore: groups/{gid} · groupCodes/{CODE} · groups/{gid}/members|messages|feed|events
const IC = window.IronCat, U = IC.util, esc = U.esc;
const $ = id => document.getElementById(id);
const root = $('grp');
const CODE_CH = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const VOTE = { yes: '참여', maybe: '미정', no: '불참' };

let ctx = null, gid = null, pane = 'chat', unsub = [], lastKey = '';
let G = { group: null, members: [], messages: [], feed: [], events: [], err: null };

const cloud = () => window.IronCatCloud || {};
const groups = () => IC.get().groups || [];
const me = () => ctx?.user;
const myName = () => String(IC.get().profile.name || '근냥이').slice(0, 20);
const fmtDay = s => { const d = U.parse(s); return `${d.getMonth() + 1}/${d.getDate()} (${U.DN[d.getDay()]})`; };
const fmtTime = ts => { const d = ts?.toDate ? ts.toDate() : null; if (!d) return ''; const t = U.iso(d) === U.today() ? '' : `${d.getMonth() + 1}/${d.getDate()} `; return t + d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }); };

function stop() { unsub.forEach(f => { try { f(); } catch {} }); unsub = []; G = { group: null, members: [], messages: [], feed: [], events: [], err: null }; }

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
     <div class="seg" id="g-pane" role="tablist"><button type="button" data-pane="chat">채팅</button><button type="button" data-pane="feed">식단 피드</button><button type="button" data-pane="events">운동 일정</button></div>
     <div data-p="chat"><div class="msgs" id="g-msgs"></div>
      <form class="chatf" id="g-chat"><label class="icon-btn" for="g-img" title="사진 보내기" style="cursor:pointer"><svg class="ico"><use href="#i-up"/></svg></label><input id="g-img" type="file" accept="image/*" hidden>
      <input class="field" id="g-text" maxlength="500" autocomplete="off" placeholder="메시지 보내기"><button class="btn" type="submit">보내기</button></form>
      <p class="small" id="g-imgname" style="margin-top:6px"></p></div>
     <div data-p="feed" hidden><h3 style="margin-top:14px">오늘 내 식단 공유하기</h3><div id="g-mymeals"></div><hr><div id="g-feed"></div></div>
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
function paintAll() { paintHead(); paintBoard(); paintMsgs(); paintFeed(); paintEvents(); }

// ---------- 실시간 구독 ----------
function listen() {
  stop();
  const { F, db } = ctx, g = F.doc(db, 'groups', gid);
  const err = e => { console.warn(e); G.err = e.code === 'permission-denied' ? 'removed' : 'error'; paintHead(); };
  unsub.push(F.onSnapshot(g, s => { G.group = s.exists() ? s.data() : null; G.err = s.exists() ? null : 'deleted'; paintHead(); }, err));
  unsub.push(F.onSnapshot(F.collection(g, 'members'), s => { G.members = s.docs.map(d => ({ uid: d.id, ...d.data() })); paintBoard(); paintHead(); }, err));
  unsub.push(F.onSnapshot(F.query(F.collection(g, 'messages'), F.orderBy('createdAt', 'desc'), F.limit(80)), s => {
    G.messages = s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })).reverse(); paintMsgs(); }, err));
  unsub.push(F.onSnapshot(F.query(F.collection(g, 'feed'), F.orderBy('createdAt', 'desc'), F.limit(40)), s => {
    G.feed = s.docs.map(d => ({ id: d.id, ...d.data({ serverTimestamps: 'estimate' }) })); paintFeed(); }, err));
  unsub.push(F.onSnapshot(F.query(F.collection(g, 'events'), F.where('date', '>=', U.today()), F.orderBy('date'), F.limit(30)), s => {
    G.events = s.docs.map(d => ({ id: d.id, ...d.data() })); paintEvents(); }, err));
}

// ---------- 그리기 ----------
const curGroup = () => groups().find(g => g.id === gid);
function paintHead() {
  const el = $('g-head'); if (!el) return;
  const g = curGroup();
  if (G.err === 'deleted' || G.err === 'removed') {
    el.innerHTML = `<div class="gerr" style="flex:1">${G.err === 'deleted' ? '이 그룹은 삭제되었어요.' : '이 그룹에서 나가졌어요.'}<div class="btns" style="justify-content:center"><button class="btn ghost" type="button" data-gforget="1">목록에서 지우기</button></div></div>`;
    ['g-board', 'g-msgs', 'g-feed', 'g-events', 'g-mymeals'].forEach(id => { const x = $(id); if (x) x.innerHTML = ''; });
    return;
  }
  const owner = G.group?.ownerUid === me().uid;
  el.innerHTML = `<div><h2>${esc(G.group?.name || g?.name || '그룹')}</h2><p class="note">멤버 ${G.members.length}명${owner ? ' · 내가 만든 그룹' : ''}</p></div>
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
     <div><strong>${esc(m.name || '근냥이')}${mine ? ' (나)' : ''}</strong><small><span class="on-d${s.today ? '' : ' off-d'}"></span>${s.today ? `오늘 ${s.today}개 · ${s.today * 30}lb` : '오늘 미출석'} · 연속 ${s.streak}일${m.verified ? ` · 인증 ${m.verified}회` : ''}</small></div>
     <div class="rt"><span class="lbv">${s.lb}<small style="font-size:12px;color:#888"> LB</small></span><span class="badge minib t${s.tier}"><span>${U.TIER_EN[s.tier]}</span></span>
     ${owner && !mine ? `<button type="button" class="x" data-gkick="${esc(m.uid)}" aria-label="${esc(m.name)} 내보내기"><svg class="ico"><use href="#i-x"/></svg></button>` : ''}</div></div>`;
  }).join('') + '<p class="small" style="margin-top:10px">티어 배지는 전체 사용자 순위 기준이에요.</p>';
}
let nearBottom = true;
function scrollMsgs(force) { const el = $('g-msgs'); if (el && (force || nearBottom)) el.scrollTop = el.scrollHeight; }
function paintMsgs() {
  const el = $('g-msgs'); if (!el || G.err) return;
  nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  el.innerHTML = G.messages.length ? G.messages.map(m => {
    const mine = m.uid === me().uid;
    return `<div class="msg${mine ? ' mine' : ''}"><div class="who">${mine ? '' : esc(m.name) + ' · '}${fmtTime(m.createdAt)}${mine ? ` <button type="button" class="del" data-gdelmsg="${esc(m.id)}">삭제</button>` : ''}</div>
      ${m.text ? `<div class="bub">${esc(m.text)}</div>` : ''}${m.img ? `<img src="${esc(m.img)}" alt="${esc(m.name)}님이 보낸 사진">` : ''}</div>`;
  }).join('') : '<div class="empty" style="margin:auto">첫 메시지를 보내 보세요!</div>';
  scrollMsgs();
}
function paintFeed() {
  const my = $('g-mymeals'), el = $('g-feed'); if (!el || G.err) return;
  const shared = new Set(G.feed.filter(f => f.uid === me().uid).map(f => f.mealId));
  const meals = IC.get().meals.filter(m => m.date === U.today());
  my.innerHTML = meals.length ? meals.map(m => `<div class="feedi">${m.thumb ? `<img src="${esc(m.thumb)}" alt="">` : ''}<div class="i"><strong>${esc(m.name)} · ${Number(m.grams)}g</strong><small>${U.PERIODS[m.period] || '기타'} · ${Math.round(m.kcal)} kcal</small></div>
    <button class="btn ${shared.has(m.id) ? 'ghost' : ''} sm" type="button" data-gshare="${esc(m.id)}" ${shared.has(m.id) ? 'disabled' : ''}>${shared.has(m.id) ? '공유됨' : '공유'}</button></div>`).join('')
    : '<p class="sub">오늘 기록한 식단이 없어요. 식단 탭에서 먼저 기록하세요.</p>';
  el.innerHTML = '<h3 style="margin-bottom:6px">그룹 식단 피드</h3>' + (G.feed.length ? G.feed.map(f => `<div class="feedi">${f.thumb ? `<img src="${esc(f.thumb)}" alt="${esc(f.mealName)} 사진">` : ''}<div class="i"><strong>${esc(f.name)} · ${esc(f.mealName)} ${Number(f.grams)}g</strong><small>${fmtDay(f.date)} ${U.PERIODS[f.period] || ''} · ${Math.round(f.kcal)} kcal · ${fmtTime(f.createdAt)}</small></div>
    ${f.uid === me().uid ? `<button type="button" class="x" data-gdelfeed="${esc(f.id)}" aria-label="공유 취소"><svg class="ico"><use href="#i-x"/></svg></button>` : ''}</div>`).join('') : '<p class="sub">아직 공유된 식단이 없어요.</p>');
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
      await F.addDoc(F.collection(db, 'groups', gid, 'messages'), d); scrollMsgs(true);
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
root.addEventListener('change', e => { if (e.target.id === 'g-img') $('g-imgname').textContent = e.target.files?.[0] ? '사진 선택됨: ' + e.target.files[0].name + ' — 보내기를 누르세요' : ''; });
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
    if (d.gkick) { const m = G.members.find(x => x.uid === d.gkick); if (await IC.ask('멤버 내보내기', `${m?.name || '이 멤버'}님을 그룹에서 내보낼까요?`, '내보내기')) await F.deleteDoc(F.doc(db, 'groups', gid, 'members', d.gkick)); return; }
    if (d.gdelmsg) { await F.deleteDoc(F.doc(db, 'groups', gid, 'messages', d.gdelmsg)); return; }
    if (d.gdelfeed) { await F.deleteDoc(F.doc(db, 'groups', gid, 'feed', d.gdelfeed)); return; }
    if (d.gdelev) { if (await IC.ask('일정 삭제', '이 일정을 지울까요?', '삭제')) await F.deleteDoc(F.doc(db, 'groups', gid, 'events', d.gdelev)); return; }
    if (d.gvote) { const ev = G.events.find(x => x.id === d.gvote), cur = ev?.votes?.[me().uid]; await F.updateDoc(F.doc(db, 'groups', gid, 'events', d.gvote), { ['votes.' + me().uid]: cur === d.v ? F.deleteField() : d.v }); return; }
    if (d.gshare) {
      const m = IC.get().meals.find(x => x.id === d.gshare); if (!m) return;
      busy(b, true);
      const doc = { uid: me().uid, name: myName(), mealId: String(m.id).slice(0, 100), mealName: String(m.name).slice(0, 60), grams: Math.min(10000, Math.max(0.1, Number(m.grams) || 100)), kcal: Math.min(100000, Math.max(0, Number(m.kcal) || 0)), date: m.date, createdAt: F.serverTimestamp() };
      if (m.period && U.PERIODS[m.period]) doc.period = m.period;
      if (m.thumb && m.thumb.length < 115000) doc.thumb = m.thumb;
      await F.addDoc(F.collection(db, 'groups', gid, 'feed'), doc); IC.toast('그룹 피드에 공유했어요'); return;
    }
  } catch (err) { console.warn(err); IC.toast('처리하지 못했어요 (' + (err.code || '오류') + ')'); busy(b, false); }
});

// index.html이 다시 그릴 때마다 불러요. 그룹 목록·로그인 상태가 바뀐 경우에만 새로 그려요(채팅 입력이 지워지지 않게).
window.IronCatGroups = {
  refresh() {
    const key = JSON.stringify([cloud().status, me()?.uid, groups(), gid]);
    if (key !== lastKey) paint(); else if (gid !== 'new' && me()) paintFeed();
  }
};
window.addEventListener('ironcat-auth', () => { ctx = cloud().ctx; paint(); });
ctx = cloud().ctx; paint();
