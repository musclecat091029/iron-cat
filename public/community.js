// 근냥이짐 공용 사전 — 사용자들이 올린 음식(100g당 영양값)과 운동 이름을 모두가 같이 써요.
// Firestore: foods/{이름키}, exercises/{이름키}. 같은 이름은 한 번만 저장되고 사용 횟수(count)만 올라가요.
// 읽기 비용을 아끼려고 이 기기에 캐시해 두고, 그 뒤에는 바뀐 것만 받아와요.
const IC = window.IronCat;
const KEY = 'ironcat_community', USED = 'ironcat_community_used';
const FULL_EVERY = 7 * 24 * 3600e3, POLL = 60 * 60e3;

const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
let cache = load(KEY, { foods: {}, ex: {}, at: 0, fullAt: 0 });
let used = load(USED, {});
let ctx = null, syncing = false;

export const keyOf = name => encodeURIComponent(String(name).trim().toLowerCase().replace(/\s+/g, ' ')).slice(0, 180);
const num = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round((Number(v) || 0) * 10) / 10));
const ms = t => t?.toMillis ? t.toMillis() : (typeof t === 'number' ? t : 0);

function changed() { try { IC.refreshCommunity?.(); } catch (e) { console.warn(e); } }

async function sync(force) {
  if (!ctx || syncing) return;
  syncing = true;
  const { F, db } = ctx;
  try {
    const full = force || !cache.fullAt || Date.now() - cache.fullAt > FULL_EVERY;
    const since = Math.max(0, (cache.at || 0) - 120e3);
    const q = col => full
      ? F.query(F.collection(db, col), F.orderBy('count', 'desc'), F.limit(500))
      : F.query(F.collection(db, col), F.where('updatedAt', '>', F.Timestamp.fromMillis(since)));
    const [fs, es] = await Promise.all([F.getDocs(q('foods')), F.getDocs(q('exercises'))]);
    if (full) { cache.foods = {}; cache.ex = {}; cache.fullAt = Date.now(); }
    for (const d of fs.docs) { const x = d.data(); cache.foods[d.id] = { name: x.name, kcal: x.kcal, carbs: x.carbs, protein: x.protein, fat: x.fat, count: x.count || 1, mine: x.by === ctx.user.uid }; }
    for (const d of es.docs) { const x = d.data(); cache.ex[d.id] = { name: x.name, count: x.count || 1, mine: x.by === ctx.user.uid }; }
    cache.at = Date.now();
    store(KEY, cache);
    changed();
  } catch (e) { console.warn('community sync', e); }
  finally { syncing = false; }
}

async function bump(col, id) {
  if (!ctx || used[col + ':' + id]) return;
  const { F, db } = ctx;
  try {
    await F.updateDoc(F.doc(db, col, id), { count: F.increment(1), updatedAt: F.serverTimestamp() });
    used[col + ':' + id] = 1; store(USED, used);
    const c = (col === 'foods' ? cache.foods : cache.ex)[id]; if (c) { c.count++; store(KEY, cache); }
  } catch (e) { if (e.code !== 'not-found') console.warn(e); }
}

// 새 음식 올리기 (100g당 값). 이미 있는 이름이면 사용 횟수만 올려요.
async function addFood(f) {
  if (!ctx || !f?.name) return;
  const { F, db } = ctx, id = keyOf(f.name);
  if (!id) return;
  const ref = F.doc(db, 'foods', id);
  try {
    const cur = await F.getDoc(ref);
    if (cur.exists()) return bump('foods', id);
    const d = { name: String(f.name).trim().slice(0, 30), kcal: num(f.kcal, 0, 900), carbs: num(f.carbs, 0, 100), protein: num(f.protein, 0, 100), fat: num(f.fat, 0, 100),
      by: ctx.user.uid, count: 1, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() };
    await F.setDoc(ref, d);
    used['foods:' + id] = 1; store(USED, used);
    cache.foods[id] = { name: d.name, kcal: d.kcal, carbs: d.carbs, protein: d.protein, fat: d.fat, count: 1, mine: true };
    store(KEY, cache); changed();
    IC.toast(`'${d.name}'을(를) 공용 음식 사전에 올렸어요. 다른 사람도 쓸 수 있어요`);
  } catch (e) { console.warn('addFood', e); }
}
async function addExercise(name) {
  if (!ctx) return;
  const n = String(name || '').trim().slice(0, 40), id = keyOf(n);
  if (!n || !id) return;
  if (cache.ex[id]) return bump('exercises', id);
  const { F, db } = ctx, ref = F.doc(db, 'exercises', id);
  try {
    const cur = await F.getDoc(ref);
    if (cur.exists()) return bump('exercises', id);
    await F.setDoc(ref, { name: n, by: ctx.user.uid, count: 1, createdAt: F.serverTimestamp(), updatedAt: F.serverTimestamp() });
    used['exercises:' + id] = 1; store(USED, used);
    cache.ex[id] = { name: n, count: 1, mine: true }; store(KEY, cache); changed();
  } catch (e) { console.warn('addExercise', e); }
}
async function removeFood(id) {
  if (!ctx) return;
  const { F, db } = ctx;
  await F.deleteDoc(F.doc(db, 'foods', id));
  delete cache.foods[id]; store(KEY, cache); changed();
}

window.IronCatCommunity = {
  get foods() { return cache.foods; },
  get exercises() { return cache.ex; },
  get signedIn() { return !!ctx; },
  keyOf, addFood, addExercise, removeFood,
  useFood: id => bump('foods', id),
  sync: () => sync(true)
};

function onAuth() {
  ctx = window.IronCatCloud?.ctx || null;
  if (ctx) sync(); else changed();
}
window.addEventListener('ironcat-auth', onAuth);
setInterval(() => { if (ctx && document.visibilityState === 'visible') sync(); }, POLL);
onAuth();
changed();
