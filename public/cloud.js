// 근냥이짐 클라우드 동기화 — Firebase Auth(Google) + Cloud Firestore
// 구조: users/{uid} (프로필·루틴·알림·설정), users/{uid}/records/{날짜_종목}, users/{uid}/meals/{id}
// 운동 기록 문서 ID를 "날짜_종목명"으로 만들어 같은 날 같은 운동이 두 번 적립되지 않게 합니다.
// 사진 썸네일은 이 기기에만 남고 서버로 보내지 않습니다.

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/';
const PUSH_API = (window.IRONCAT_PUSH_API || '/.netlify/functions').replace(/\/$/, '');
const cfg = window.IRONCAT_FIREBASE || {};
const IC = window.IronCat;
const $ = id => document.getElementById(id);
const ui = { state: $('ac-state'), login: $('ac-login'), logout: $('ac-logout'), ob: $('ob-google'), push: $('push-on'), pushNote: $('push-note') };
// 다른 모듈(groups.js)과 공유하는 상태
window.IronCatCloud = { status: 'loading', ctx: null, changed() {}, pushPrefs() {}, pushTest() {} };
const announce = () => { try { window.dispatchEvent(new Event('ironcat-auth')); } catch {} };
const setStatus = st => { window.IronCatCloud.status = st; announce(); };

function show(text, { login = false, logout = false, enabled = true } = {}) {
  if (ui.state) ui.state.textContent = text;
  if (ui.login) { ui.login.hidden = !login; ui.login.disabled = !enabled; }
  if (ui.logout) ui.logout.hidden = !logout;
  if (ui.ob) ui.ob.hidden = !(login && enabled);
}

// ---------- 데이터 정리 (규칙과 같은 모양으로) ----------
const canon = v => Array.isArray(v) ? v.map(canon)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v;
const sj = v => JSON.stringify(canon(v));
const normName = s => String(s ?? '').trim().toLowerCase();
const recKey = r => `${r.date}_${encodeURIComponent(normName(r.name)).slice(0, 400)}`;
const safeId = id => typeof id === 'string' && id && id.length <= 100 && !id.includes('/') && !/^__.*__$/.test(id) && id !== '.' && id !== '..';
const num = (v, lo, hi, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const PERIODS = ['breakfast', 'lunch', 'dinner', 'snack'];

function cleanRec(r) {
  const o = { name: String(r.name ?? '').trim().slice(0, 40), date: String(r.date), source: ['routine', 'free', 'proof'].includes(r.source) ? r.source : 'free' };
  if (r.id) o.id = String(r.id).slice(0, 100);
  if (r.routineId) o.routineId = String(r.routineId).slice(0, 100);
  if (r.photoName) o.photoName = String(r.photoName).slice(0, 200);
  if (r.verified !== undefined) o.verified = !!r.verified;
  if (r.createdAt !== undefined) o.createdAt = num(r.createdAt, 0, 1e13);
  return o;
}
function cleanMeal(m) {
  const o = { id: String(m.id), date: String(m.date), name: String(m.name ?? '음식').trim().slice(0, 60) || '음식',
    grams: num(m.grams, 0.1, 10000, 100), kcal: num(m.kcal, 0, 100000), carbs: num(m.carbs, 0, 100000),
    protein: num(m.protein, 0, 100000), fat: num(m.fat, 0, 100000) };
  if (PERIODS.includes(m.period)) o.period = m.period;
  if (m.photoName) o.photoName = String(m.photoName).slice(0, 200);
  if (m.custom !== undefined) o.custom = !!m.custom;
  if (m.createdAt !== undefined) o.createdAt = num(m.createdAt, 0, 1e13);
  return o;
}
function userDoc(s) {
  const p = s.profile || {};
  const h = Number(p.height);
  return {
    schema: 1,
    profile: { name: String(p.name || '근냥이').trim().slice(0, 20) || '근냥이', height: h >= 50 && h <= 260 ? h : null,
      weight: num(p.weight, 10, 500, 65), onboarded: p.onboarded !== false },
    routines: (Array.isArray(s.routines) ? s.routines : []).filter(r => r && r.id && r.name).slice(0, 100)
      .map(r => ({ id: String(r.id).slice(0, 100), name: String(r.name).slice(0, 40), days: (r.days || []).map(Number).filter(d => d >= 0 && d <= 6) })),
    alarms: s.alarms || {}, ui: s.ui || {}, pacer: s.pacer || {}, nag: s.nag || {},
    groups: (Array.isArray(s.groups) ? s.groups : []).filter(g => g && g.id).slice(0, 20)
      .map(g => ({ id: String(g.id).slice(0, 40), name: String(g.name || '그룹').slice(0, 30), code: String(g.code || '').slice(0, 6) }))
  };
}
function fromUserDoc(d, L) {
  return { ...L,
    profile: d.profile ? { ...L.profile, ...d.profile, height: d.profile.height ?? '' } : L.profile,
    routines: d.routines ?? L.routines, alarms: d.alarms ?? L.alarms, ui: d.ui ?? L.ui, pacer: d.pacer ?? L.pacer,
    nag: d.nag ?? L.nag, groups: d.groups ?? L.groups };
}
// 사진·기록 시각처럼 기기에만 있는 값은 클라우드 데이터로 덮어써도 유지
const withThumbs = (items, local) => {
  const t = new Map(local.map(x => [x.id, x]));
  return items.map(x => { const l = t.get(x.id); if (!l) return x; const o = { ...x }; if (l.thumb) o.thumb = l.thumb; if (l.createdAt && !o.createdAt) o.createdAt = l.createdAt; return o; });
};
const byTime = (a, b) => (a.createdAt || 0) - (b.createdAt || 0);

// ---------- 시작 ----------
if (!IC || !ui.state) {
  // index.html이 없으면 아무것도 하지 않음
} else if (window.top !== window.self) {
  show('미리보기 화면 안에서는 로그인할 수 없어요. 배포한 주소에서 열어 주세요.', { login: true, enabled: false }); setStatus('framed');
} else if (!cfg.apiKey || !cfg.appId || !cfg.projectId) {
  show('firebase-config.js에 Firebase 설정값을 넣으면 로그인이 켜져요.', { login: true, enabled: false }); setStatus('unconfigured');
} else {
  start().catch(e => { console.error(e); show('Firebase를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.', { login: true, enabled: false }); setStatus('offline'); });
}

async function start() {
  show('Firebase 연결 중…', { login: true, enabled: false });
  const [{ initializeApp }, A, F] = await Promise.all([
    import(SDK + 'firebase-app.js'), import(SDK + 'firebase-auth.js'), import(SDK + 'firebase-firestore.js')]);
  const app = initializeApp(cfg);
  const auth = A.getAuth(app);
  auth.languageCode = 'ko';
  const db = F.getFirestore(app);
  const provider = new A.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  let user = null, ready = false, pushing = false, dirty = false, skipped = false, pushT = null, unsub = [];
  let cloudUser = null, cloudRec = new Map(), cloudMeal = new Map();
  const uref = () => F.doc(db, 'users', user.uid);

  async function login() {
    try { await A.signInWithPopup(auth, provider); }
    catch (e) {
      if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) return A.signInWithRedirect(auth, provider);
      if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) return;
      if (e.code === 'auth/unauthorized-domain') return IC.toast('이 주소가 Firebase "승인된 도메인"에 없어요');
      IC.toast('로그인에 실패했어요 (' + (e.code || e.message) + ')');
    }
  }
  ui.login.onclick = login;
  if (ui.ob) ui.ob.onclick = login;
  ui.logout.onclick = async () => {
    if (!await IC.ask('로그아웃', '로그아웃해도 이 기기의 기록은 남아요. 다시 로그인하면 이어서 동기화돼요.', '로그아웃')) return;
    try { if (IC.get().push?.on) await disablePush(true); } catch {}
    await A.signOut(auth);
  };
  A.getRedirectResult(auth).catch(e => e?.code && IC.toast('로그인에 실패했어요 (' + e.code + ')'));

  const setCloud = (rs, ms) => {
    cloudRec = new Map(rs.docs.map(d => [d.id, sj(cleanRec(d.data()))]));
    cloudMeal = new Map(ms.docs.map(d => [d.id, sj(cleanMeal(d.data()))]));
  };
  const sameSet = (cloud, local, keyOf, clean) => {
    if (cloud.size !== local.length) return false;
    return local.every(x => { const c = clean(x); return cloud.get(keyOf(c)) === sj(c); });
  };

  async function onLogin(u) {
    user = u; ready = false;
    show(`${u.email} 계정 기록을 불러오는 중…`, { logout: true });
    try {
      const ref = uref();
      const [us, rs, ms] = await Promise.all([F.getDoc(ref), F.getDocs(F.collection(ref, 'records')), F.getDocs(F.collection(ref, 'meals'))]);
      setCloud(rs, ms);
      cloudUser = us.exists() ? sj(userDoc(us.data())) : null;
      const cRec = rs.docs.map(d => cleanRec(d.data())).sort(byTime), cMeal = ms.docs.map(d => cleanMeal(d.data())).sort(byTime);
      const L = IC.get(), prev = L.sync;
      const newRecs = L.records.filter(r => !cloudRec.has(recKey(r))), newMeals = L.meals.filter(m => !cloudMeal.has(String(m.id)));
      const cloudHas = us.exists() || rs.size || ms.size;
      let next;
      if (!cloudHas) {
        // 처음 쓰는 계정: 이 기기 데이터를 그대로 계정에 올림
        next = { ...L };
        if (!L.profile.onboarded && u.displayName) { const n = $('ob-name'); if (n && !n.value) n.value = u.displayName.slice(0, 20); }
        if (L.records.length || L.meals.length) IC.toast(`이 기기 기록(운동 ${L.records.length}개·식단 ${L.meals.length}개)을 계정에 올릴게요`);
      } else {
        const base = fromUserDoc(us.exists() ? us.data() : {}, L);
        base.records = withThumbs(cRec, L.records);
        base.meals = withThumbs(cMeal, L.meals);
        if (prev?.uid === u.uid) {
          // 같은 계정: 계정 기록 기준 + 마지막 동기화 뒤 이 기기에서 오프라인으로 추가한 것
          const since = prev.at || 0;
          base.records.push(...newRecs.filter(r => (r.createdAt || 0) > since));
          base.meals.push(...newMeals.filter(m => (m.createdAt || 0) > since));
        } else if (newRecs.length || newMeals.length) {
          try { localStorage.setItem('ironcat_local_backup_' + Date.now(), JSON.stringify(L)); } catch {}
          const merge = await IC.ask('기록 합치기',
            `이 기기에 계정에 없는 기록(운동 ${newRecs.length}개, 식단 ${newMeals.length}개)이 있어요. 계정 기록에 합칠까요? 합치지 않으면 계정 기록만 보여요. 이 기기 기록은 따로 백업해 뒀어요.`, '합치기');
          if (merge) { base.records.push(...newRecs); base.meals.push(...newMeals); }
        }
        next = base;
      }
      next.sync = { uid: u.uid, email: u.email || '', at: prev?.uid === u.uid ? prev.at || 0 : 0 };
      IC.set(next);
      ready = true;
      window.IronCatCloud.ctx = { user: u, F, db };
      setStatus('ready');
      await push();
      listen();
      checkPushServer();
      const dlg = $('dlg-onb');
      if (dlg?.open && IC.get().profile.onboarded) { dlg.close(); IC.toast('계정 기록을 불러왔어요'); }
    } catch (e) {
      console.error(e);
      show(e.code === 'permission-denied' ? '권한 오류: Firestore 보안 규칙을 배포했는지 확인해 주세요.' : '계정 기록을 불러오지 못했어요. 새로고침해 주세요.', { logout: true });
    }
  }

  function onLogout() {
    window.IronCatCloud.ctx = null; setStatus('signedout');
    socialCache = {}; pushPrefCache = null;
    pushUI('로그인 후 사용할 수 있어요.', false);
    unsub.forEach(f => f()); unsub = [];
    clearTimeout(pushT);
    user = null; ready = false; dirty = false; cloudUser = null; cloudRec.clear(); cloudMeal.clear();
    show('로그인하면 기록이 Google 계정에 저장되고 여러 기기에서 이어져요.', { login: true });
  }

  async function push() {
    if (!user || !ready) return;
    clearTimeout(pushT);
    if (pushing) { dirty = true; pushT = setTimeout(push, 400); return; }
    pushing = true; dirty = false;
    const S = IC.get(), ref = uref(), ops = [];
    const ud = userDoc(S), uj = sj(ud);
    if (uj !== cloudUser) ops.push({ t: 'set', r: ref, d: ud, ok: () => { cloudUser = uj; } });
    const rm = new Map(S.records.map(r => { const c = cleanRec(r); return [recKey(c), c]; }));
    for (const k of [...cloudRec.keys()]) if (!rm.has(k)) ops.push({ t: 'del', r: F.doc(ref, 'records', k), ok: () => cloudRec.delete(k) });
    for (const [k, c] of rm) { const j = sj(c); if (cloudRec.get(k) !== j) ops.push({ t: 'set', r: F.doc(ref, 'records', k), d: c, ok: () => cloudRec.set(k, j) }); }
    const mm = new Map(S.meals.filter(m => safeId(String(m.id))).map(m => { const c = cleanMeal(m); return [c.id, c]; }));
    for (const k of [...cloudMeal.keys()]) if (!mm.has(k)) ops.push({ t: 'del', r: F.doc(ref, 'meals', k), ok: () => cloudMeal.delete(k) });
    for (const [k, c] of mm) { const j = sj(c); if (cloudMeal.get(k) !== j) ops.push({ t: 'set', r: F.doc(ref, 'meals', k), d: c, ok: () => cloudMeal.set(k, j) }); }
    try {
      if (ops.length) show(`${user.email} · 저장 중…`, { logout: true });
      // 사용자 문서를 먼저 올리고, 기록은 400개씩 나눠 올림
      for (let i = 0; i < ops.length; i += 400) {
        const chunk = ops.slice(i, i + 400), b = F.writeBatch(db);
        for (const o of chunk) o.t === 'del' ? b.delete(o.r) : b.set(o.r, { ...o.d, updatedAt: F.serverTimestamp() });
        await b.commit();
        chunk.forEach(o => o.ok());
      }
      const now = IC.get();
      if (now.sync) { now.sync.at = Date.now(); IC.persist(); }
      show(`${user.email} 계정과 동기화됨`, { logout: true });
    } catch (e) {
      console.error(e);
      dirty = true;
      show(e.code === 'permission-denied' ? '저장 거부됨: 보안 규칙을 확인해 주세요.' : '오프라인이에요. 연결되면 다시 저장할게요.', { logout: true });
      pushT = setTimeout(push, 15000);
    } finally { pushing = false; }
    if (!dirty && skipped) { skipped = false; refresh(); }
    syncSocial().catch(e => console.warn('social', e));
  }

  // ---------- 순위 통계 · 그룹 멤버 카드 · 알림 설정 ----------
  let socialCache = {}, pushPrefCache = null, rankAt = 0;
  const monthNow = () => IC.util.today().slice(0, 7);
  async function syncSocial() {
    if (!user || !ready) return;
    const S = IC.get(), ms = IC.calc.memberStats(S), mk = monthNow();
    const stat = { name: ms.name, lb: ms.monthLb, verified: ms.verified };
    const sk = mk + sj(stat);
    let statChanged = false;
    if (socialCache.stat !== sk) {
      await F.setDoc(F.doc(db, 'stats', mk, 'users', user.uid), { ...stat, updatedAt: F.serverTimestamp() });
      socialCache.stat = sk; statChanged = true;
    }
    const mj = sj(ms);
    for (const g of S.groups || []) {
      if (socialCache['g_' + g.id] === mj) continue;
      try { await F.updateDoc(F.doc(db, 'groups', g.id, 'members', user.uid), { ...ms, updatedAt: F.serverTimestamp() }); socialCache['g_' + g.id] = mj; }
      catch (e) { socialCache['g_' + g.id] = mj; if (e.code !== 'not-found' && e.code !== 'permission-denied') console.warn(e); }
    }
    await syncFeed(S).catch(e => console.warn('feed', e));
    if (S.push?.on) await savePushPrefs();
    if (statChanged || Date.now() - rankAt > 5 * 60e3) await refreshRank();
  }
  // 식단 자동 공유: 오늘 기록한 식단을 내 그룹 피드에 올리고, 지운 식단은 피드에서도 지움
  const SHK = 'ironcat_shared';
  async function syncFeed(S) {
    const groups = S.groups || []; if (!groups.length) return;
    let map = {}; try { map = JSON.parse(localStorage.getItem(SHK)) || {}; } catch {}
    const on = S.ui?.autoShare !== false, today = IC.util.today(), uid = user.uid, name = String(S.profile.name || '근냥이').slice(0, 20);
    const ids = new Set(S.meals.map(m => String(m.id)));
    const fresh = S.meals.filter(m => m.date === today);
    const mk = window.IronCatGroups?.feedDoc;
    let changed = false, added = 0;
    const newIds = {};
    for (const g of groups) {
      const sh = map[g.id] || (map[g.id] = {});
      for (const mid of Object.keys(sh)) {
        if (ids.has(mid)) continue;
        try { await F.deleteDoc(F.doc(db, 'groups', g.id, 'feed', uid + '_' + mid.slice(0, 100))); } catch {}
        delete sh[mid]; changed = true;
      }
      if (!on || !mk) continue;
      for (const m of fresh) {
        const mid = String(m.id); if (sh[mid] || mid.includes('/')) continue;
        try { await F.setDoc(F.doc(db, 'groups', g.id, 'feed', uid + '_' + mid.slice(0, 100)), mk(F, m, uid, name)); added++; (newIds[g.id] = newIds[g.id] || []).push(uid + '_' + mid.slice(0, 100)); }
        catch (e) { if (e.code !== 'permission-denied') { console.warn(e); continue; } }
        sh[mid] = 1; changed = true;
      }
    }
    for (const k of Object.keys(map)) if (!groups.some(g => g.id === k)) { delete map[k]; changed = true; }
    if (changed) try { localStorage.setItem(SHK, JSON.stringify(map)); } catch {}
    tellFriends('meal', newIds);
    const exAdded = await syncExFeed(S, groups, uid, name).catch(e => { console.warn('wfeed', e); return 0; });
    if (added && exAdded) IC.toast('식단과 운동을 그룹 피드에 자동으로 공유했어요');
    else if (added) IC.toast(`식단을 그룹 피드에 자동으로 공유했어요`);
    else if (exAdded) IC.toast('운동을 그룹 피드에 자동으로 공유했어요');
  }
  // 운동 자동 공유: 오늘 운동 기록을 groups/{gid}/wfeed에 올림. 나중에 사진 인증을 더하면 피드도 고침
  const SHX = 'ironcat_shared_ex';
  async function syncExFeed(S, groups, uid, name) {
    let map = {}; try { map = JSON.parse(localStorage.getItem(SHX)) || {}; } catch {}
    const on = S.ui?.autoShareEx !== false, today = IC.util.today(), mk = window.IronCatGroups?.exDoc;
    const ids = new Set(S.records.filter(r => r.id).map(r => String(r.id)));
    const fresh = S.records.filter(r => r.date === today && r.id && !String(r.id).includes('/'));
    let changed = false, added = 0;
    const newIds = {};
    for (const g of groups) {
      const sh = map[g.id] || (map[g.id] = {});
      for (const rid of Object.keys(sh)) {
        if (ids.has(rid)) continue;
        try { await F.deleteDoc(F.doc(db, 'groups', g.id, 'wfeed', uid + '_' + rid.slice(0, 100))); } catch {}
        delete sh[rid]; changed = true;
      }
      if (!on || !mk) continue;
      for (const r of fresh) {
        const rid = String(r.id), ref = F.doc(db, 'groups', g.id, 'wfeed', uid + '_' + rid.slice(0, 100)), want = r.verified ? 'v' : 1;
        if (sh[rid] === want || sh[rid] === 'v') continue;
        try {
          if (sh[rid]) { const d = { verified: true }; if (r.thumb && r.thumb.length < 115000) d.thumb = r.thumb; await F.updateDoc(ref, d); }
          else { await F.setDoc(ref, mk(F, r, uid, name)); added++; (newIds[g.id] = newIds[g.id] || []).push(ref.id); }
        } catch (e) { if (e.code !== 'permission-denied' && e.code !== 'not-found') { console.warn(e); continue; } }
        sh[rid] = want; changed = true;
      }
    }
    for (const k of Object.keys(map)) if (!groups.some(g => g.id === k)) { delete map[k]; changed = true; }
    if (changed) try { localStorage.setItem(SHX, JSON.stringify(map)); } catch {}
    tellFriends('ex', newIds);
    return added;
  }
  // 새로 공유한 식단·운동을 친구들에게 알림 (실패해도 공유 자체는 그대로)
  function tellFriends(kind, byGroup) {
    for (const [gid, ids] of Object.entries(byGroup)) {
      for (let i = 0; i < ids.length; i += 10) window.IronCatCloud.notifyEvent({ gid, kind, ids: ids.slice(i, i + 10) }).catch(e => console.warn('notify', kind, e.message));
    }
  }
  async function refreshRank() {
    if (!user) return;
    rankAt = Date.now();
    const S = IC.get(), mk = monthNow(), lb = IC.calc.monthLbOf(S), col = F.collection(db, 'stats', mk, 'users');
    try {
      const [above, total, top] = await Promise.all([
        F.getCountFromServer(F.query(col, F.where('lb', '>', lb))),
        F.getCountFromServer(col),
        F.getDocs(F.query(col, F.orderBy('lb', 'desc'), F.limit(10)))]);
      const rank = { month: mk, rank: above.data().count + 1, total: Math.max(1, total.data().count), at: Date.now(),
        top: top.docs.filter(d => d.data().lb > 0).map(d => ({ uid: d.id, name: String(d.data().name || '익명').slice(0, 20), lb: d.data().lb })) };
      const L = IC.get();
      if (sj(L.rank || {}) !== sj(rank)) { L.rank = rank; IC.persist(); IC.render(); }
    } catch (e) { console.warn('rank', e); }
  }
  setInterval(() => { if (user && ready) refreshRank(); }, 5 * 60e3);

  // ---------- 백그라운드 웹 푸시 (Netlify 함수가 보냄) ----------
  let serverKey = null;
  const b64u = s => { const p = '='.repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, c => c.charCodeAt(0)); };
  const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && location.protocol === 'https:';
  function pushUI(note, enabled) {
    if (ui.pushNote) ui.pushNote.textContent = note;
    if (ui.push) { ui.push.disabled = !enabled; ui.push.checked = !!IC.get().push?.on; }
  }
  async function checkPushServer() {
    if (!pushSupported()) return pushUI('이 브라우저는 백그라운드 알림을 지원하지 않아요. (아이폰은 홈 화면에 추가한 앱에서만 돼요)', false);
    try {
      const r = await fetch(PUSH_API + '/push-key', { cache: 'no-store' });
      if (!r.ok) throw 0;
      serverKey = (await r.json()).publicKey;
      if (!serverKey) throw 0;
      // 알림은 기본으로 켜요: 이 기기에서 알림이 허용돼 있고 사용자가 직접 끈 적이 없으면 자동으로 켬
      const P = IC.get().push || {};
      if (user && !P.on && !P.off && Notification.permission === 'granted') {
        try { await enablePush(); } catch (e) { console.warn('auto push', e); }
      }
      pushUI(IC.get().push?.on ? '켜짐 · 앱을 닫아도 재촉·식단·친구 알림이 와요.' : '켜면 앱을 닫아도 재촉·식단·친구 알림이 와요.', true);
    } catch {
      pushUI('알림 서버가 아직 없어요. README의 "백그라운드 알림 켜기"를 따라 GitHub로 배포하면 켜져요.', false);
    }
  }
  async function enablePush() {
    if (!serverKey) throw new Error('no-server');
    if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') throw new Error('denied');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(serverKey) });
    const j = sub.toJSON(), ref = F.doc(db, 'pushSubs', user.uid), cur = await F.getDoc(ref);
    const subs = (cur.exists() ? cur.data().subs || [] : []).filter(x => x.endpoint !== j.endpoint).slice(-4);
    subs.push({ endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } });
    const S = IC.get();
    await F.setDoc(ref, { subs, ...prefPayload(S), updatedAt: F.serverTimestamp() }, { merge: true });
    S.push = { on: true, endpoint: j.endpoint }; IC.persist(); IC.render(); pushPrefCache = sj(prefPayload(S));
  }
  async function disablePush(silent) {
    const S = IC.get(), ep = S.push?.endpoint;
    try { const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch {}
    if (user && ep) {
      const ref = F.doc(db, 'pushSubs', user.uid), cur = await F.getDoc(ref);
      if (cur.exists()) await F.setDoc(ref, { subs: (cur.data().subs || []).filter(x => x.endpoint !== ep), updatedAt: F.serverTimestamp() }, { merge: true });
    }
    S.push = silent ? { on: false } : { on: false, off: true }; IC.persist(); if (!silent) IC.render();
  }
  const prefPayload = S => ({ tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul', alarms: S.alarms || {}, nag: S.nag || {} });
  async function savePushPrefs() {
    const S = IC.get(); if (!user || !S.push?.on) return;
    const pp = prefPayload(S), j = sj(pp);
    if (j === pushPrefCache) return;
    await F.setDoc(F.doc(db, 'pushSubs', user.uid), { ...pp, updatedAt: F.serverTimestamp() }, { merge: true });
    pushPrefCache = j;
  }
  if (ui.push) ui.push.onchange = async () => {
    const on = ui.push.checked; ui.push.disabled = true;
    try { if (on) { await enablePush(); IC.toast('앱을 닫아도 알림이 오도록 켰어요'); } else { await disablePush(); IC.toast('백그라운드 알림을 껐어요'); } }
    catch (e) { console.warn(e); IC.toast(e.message === 'denied' ? '알림 권한이 필요해요' : '백그라운드 알림을 켜지 못했어요'); }
    checkPushServer();
  };

  // 다른 기기에서 바뀐 내용을 반영
  function applyRecords(docs) {
    const L = IC.get();
    cloudRec = new Map(docs.map(d => [d.id, sj(cleanRec(d.data()))]));
    if (sameSet(cloudRec, L.records, recKey, cleanRec)) return;
    IC.set({ ...L, records: withThumbs(docs.map(d => cleanRec(d.data())).sort(byTime), L.records) });
  }
  function applyMeals(docs) {
    const L = IC.get();
    cloudMeal = new Map(docs.map(d => [d.id, sj(cleanMeal(d.data()))]));
    if (sameSet(cloudMeal, L.meals, m => m.id, cleanMeal)) return;
    IC.set({ ...L, meals: withThumbs(docs.map(d => cleanMeal(d.data())).sort(byTime), L.meals) });
  }
  function applyUser(data) {
    const L = IC.get(), j = sj(userDoc(data));
    cloudUser = j;
    if (j !== sj(userDoc(L))) IC.set(fromUserDoc(data, L));
  }
  const busy = () => dirty || pushing;
  function listen() {
    const ref = uref();
    unsub.push(F.onSnapshot(F.collection(ref, 'records'), s => { if (s.metadata.hasPendingWrites) return; if (busy()) { skipped = true; return; } applyRecords(s.docs); }));
    unsub.push(F.onSnapshot(F.collection(ref, 'meals'), s => { if (s.metadata.hasPendingWrites) return; if (busy()) { skipped = true; return; } applyMeals(s.docs); }));
    unsub.push(F.onSnapshot(ref, d => { if (d.metadata.hasPendingWrites || !d.exists()) return; if (busy()) { skipped = true; return; } applyUser(d.data()); }));
  }
  async function refresh() {
    if (!user) return;
    const ref = uref();
    const [us, rs, ms] = await Promise.all([F.getDoc(ref), F.getDocs(F.collection(ref, 'records')), F.getDocs(F.collection(ref, 'meals'))]);
    if (busy()) { skipped = true; return; }
    if (us.exists()) applyUser(us.data());
    applyRecords(rs.docs); applyMeals(ms.docs);
  }

  Object.assign(window.IronCatCloud, {
    get user() { return user; },
    changed() { if (!user) return; dirty = true; clearTimeout(pushT); pushT = setTimeout(push, 800); },
    pushPrefs() { savePushPrefs().catch(e => console.warn(e)); },
    autoPush: () => checkPushServer(),
    // 친구 알림: 서버가 그룹 멤버들에게 바로 보내요. body = { gid, kind, to?, ids? }
    async notifyEvent(body) {
      if (!user) throw new Error('login');
      const t = await user.getIdToken();
      const r = await fetch(PUSH_API + '/notify-event', { method: 'POST', headers: { authorization: 'Bearer ' + t, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      let j = {}; try { j = await r.json(); } catch {}
      if (!r.ok) { const e = new Error(j.error || 'server'); e.status = r.status; e.wait = j.wait; throw e; }
      return j;
    },
    async pushTest() {
      if (!user || !IC.get().push?.on) return;
      try { const t = await user.getIdToken(); await fetch(PUSH_API + '/push-test', { method: 'POST', headers: { authorization: 'Bearer ' + t } }); } catch {}
    },
    refreshRank: () => refreshRank()
  });
  window.addEventListener('online', () => { if (user && dirty) push(); });
  A.onAuthStateChanged(auth, u => u ? onLogin(u) : onLogout());
}
