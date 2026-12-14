import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInAnonymously, GoogleAuthProvider,
  signInWithPopup, signInWithRedirect, getRedirectResult,
  signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, setDoc, deleteDoc, getDocs, getDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  CUSTOM_FIREBASE_CONFIG, DEFAULT_LAYER_ORDER, state, hooks,
  showToast, setSyncStatus, touchRecentRoom, normalizeLayerOrder,
  setSelectionIds, canEnterRoom, markRoomUnlocked, isGoogleLoggedIn
} from "./state.js";

let db = null, auth = null, fbOnline = false;
let unsubItems = null, unsubMeta = null, unsubRegistry = null;

const localKey = (rid = state.roomId) => `fantasymap_v9_${rid}`;
const registryLocalKey = 'fantasymap_v9_registry';

export function saveLocal() {
  try {
    localStorage.setItem(localKey(), JSON.stringify({
      items: state.items,
      baseImages: state.baseImages,
      layerOrder: state.layerOrder,
      metersPerPx: state.metersPerPx || 1,
      roadOverpasses: Array.isArray(state.roadOverpasses) ? state.roadOverpasses : []
    }));
  } catch (e) {}
}

export function loadLocal() {
  try {
    const raw = localStorage.getItem(localKey()); if (!raw) return;
    const data = JSON.parse(raw);
    if (data.items) state.items = data.items;
    if (Array.isArray(data.baseImages)) state.baseImages = data.baseImages;
    if (Array.isArray(data.layerOrder)) state.layerOrder = normalizeLayerOrder(data.layerOrder);
    if (typeof data.metersPerPx === 'number' && isFinite(data.metersPerPx) && data.metersPerPx > 0) {
      state.metersPerPx = data.metersPerPx;
    }
    state.roadOverpasses = Array.isArray(data.roadOverpasses) ? data.roadOverpasses : [];
  } catch (e) {}
}

function saveRegistryLocal() { try { localStorage.setItem(registryLocalKey, JSON.stringify(state.mapRegistry)); } catch (e) {} }
function loadRegistryLocal() { try { const raw = localStorage.getItem(registryLocalKey); if (raw) state.mapRegistry = { ...state.mapRegistry, ...JSON.parse(raw) }; } catch (e) {} }

function applyAuthUser(user) {
  if (user) {
    state.myUid = user.uid;
    state.authUser = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || '',
      photoURL: user.photoURL || '',
      isAnonymous: !!user.isAnonymous
    };
  } else {
    state.authUser = null;
    state.myUid = state.localUid;
  }
  hooks.updateAuthUI?.();
  hooks.updateCurrentMapHeader?.();
  hooks.renderMapRegistryList?.();
  hooks.renderScaleControlsUI?.();
  hooks.updateEditLockUI?.();
  if (isGoogleLoggedIn()) {
    document.getElementById('roomLockModal')?.classList.add('hidden');
  }
}

export async function signInWithGoogle() {
  if (!auth) { showToast('Firebase接続後にログインしてください'); return; }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(auth, provider);
    if (cred?.user) {
      applyAuthUser(cred.user);
      showToast(`${cred.user.displayName || cred.user.email} でログインしました`);
    }
  } catch (err) {
    const code = err?.code || '';
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      showToast('Googleログイン画面へ移動します...');
      try { await signInWithRedirect(auth, provider); } catch (e2) { showToast('Googleログインに失敗しました'); }
    } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      // ユーザーによるキャンセル
    } else if (code === 'auth/unauthorized-domain') {
      showToast('Firebase設定の「承認済みドメイン」にこのURLを追加してください', 5000);
    } else {
      showToast(`ログインエラー: ${code || err?.message || 'unknown'}`, 4500);
    }
  }
}

export async function signOutGoogle() {
  if (!auth) return;
  try {
    await signOut(auth);
    const cred = await signInAnonymously(auth);
    applyAuthUser(cred?.user || null);
    showToast('ログアウトしました（匿名モードに切替）');
  } catch (err) {
    showToast('ログアウトに失敗しました');
  }
}

export async function initFirebase() {
  loadRegistryLocal();
  if (!CUSTOM_FIREBASE_CONFIG) { setSyncStatus('bg-slate-400', 'ローカル保存モード'); tryOpenRoom(state.roomId); return; }
  try {
    const app = initializeApp(CUSTOM_FIREBASE_CONFIG);
    auth = getAuth(app); db = getFirestore(app);

    // モバイル等のリダイレクトログイン完了を受け取る
    try {
      const redir = await getRedirectResult(auth);
      if (redir?.user) {
        applyAuthUser(redir.user);
        showToast(`${redir.user.displayName || redir.user.email} でログインしました`);
      }
    } catch (e) {}

    // すでにGoogleログイン済みセッションがあるか待ってから、未認証なら匿名ログイン
    await new Promise(resolve => {
      let resolved = false;
      onAuthStateChanged(auth, async user => {
        if (user) {
          applyAuthUser(user);
          if (!resolved) { resolved = true; resolve(); }
        } else {
          try {
            const cred = await signInAnonymously(auth);
            applyAuthUser(cred?.user || null);
          } catch (e) {
            applyAuthUser(null);
          }
          if (!resolved) { resolved = true; resolve(); }
        }
      });
    });

    fbOnline = true;
    setSyncStatus('bg-emerald-400', `オンライン同期中（エリアID: ${state.roomId}）`);
    subscribeRegistry(); tryOpenRoom(state.roomId);
  } catch (err) {
    fbOnline = false;
    setSyncStatus('bg-rose-500', `認証エラー: ${err?.code || err?.message || 'unknown'}`);
    tryOpenRoom(state.roomId);
  }
}

export function canEditCurrentRoom() {
  const entry = state.mapRegistry[state.roomId];
  if (!entry || !entry.isPrivate) return true;
  if (isGoogleLoggedIn()) return true;
  return canEnterRoom(entry);
}

function guardEditPermission() {
  if (canEditCurrentRoom()) return true;
  const entry = state.mapRegistry[state.roomId];
  if (entry) hooks.openRoomLockModal?.(entry);
  showToast('🔒 閲覧専用モードです。Googleログインするか、編集パスワードを入力してください');
  return false;
}

export function tryOpenRoom(roomId) {
  subscribeRoom(roomId);
}

function subscribeRegistry() {
  if (unsubRegistry) unsubRegistry();
  if (!fbOnline || !db) return;
  unsubRegistry = onSnapshot(collection(db, 'rooms_index'), snap => {
    const next = { 'nanriku-main': { id: 'nanriku-main', title: '南陸・メイン', desc: '初期エリア', createdAt: 0, isPrivate: false, roomPwd: '', ownerUid: '' } };
    snap.forEach(d => { next[d.id] = { id: d.id, ...d.data() }; });
    state.mapRegistry = next; saveRegistryLocal(); hooks.updateCurrentMapHeader(); hooks.renderMapRegistryList();
    hooks.updateEditLockUI?.();
  }, err => { setSyncStatus('bg-rose-500', `同期エラー: ${err?.code || 'permission-denied'}`); });
}

export function registerMapEntry(entry) {
  state.mapRegistry[entry.id] = entry; saveRegistryLocal(); hooks.updateCurrentMapHeader(); hooks.renderMapRegistryList();
  if (fbOnline && db) setDoc(doc(db, 'rooms_index', entry.id), entry, { merge: true }).catch(() => {});
}

export function deleteMapEntry(id) {
  if (id === 'nanriku-main') { showToast('メインエリアは削除できません'); return; }
  delete state.mapRegistry[id]; saveRegistryLocal();
  if (fbOnline && db) deleteDoc(doc(db, 'rooms_index', id)).catch(() => {});
  if (state.roomId === id) subscribeRoom('nanriku-main');
  hooks.renderMapRegistryList(); showToast('エリアを一覧から削除しました');
}

export async function migrateMapId(oldId, newEntry) {
  const newId = newEntry.id;
  if (oldId === newId) { registerMapEntry(newEntry); return; }
  try { const rawLocal = localStorage.getItem(localKey(oldId)); if (rawLocal) localStorage.setItem(localKey(newId), rawLocal); } catch (e) {}
  if (fbOnline && db) {
    try {
      const itemsSnap = await getDocs(collection(db, 'rooms', oldId, 'items'));
      const jobs = [];
      itemsSnap.forEach(d => jobs.push(setDoc(doc(db, 'rooms', newId, 'items', d.id), d.data())));
      const metaSnap = await getDoc(doc(db, 'rooms', oldId, 'meta', 'config'));
      if (metaSnap.exists()) jobs.push(setDoc(doc(db, 'rooms', newId, 'meta', 'config'), metaSnap.data()));
      await Promise.all(jobs);
      await setDoc(doc(db, 'rooms_index', newId), newEntry, { merge: true });
      if (oldId !== 'nanriku-main') await deleteDoc(doc(db, 'rooms_index', oldId)).catch(() => {});
    } catch (e) {}
  }
  delete state.mapRegistry[oldId];
  state.mapRegistry[newId] = newEntry;
  saveRegistryLocal(); markRoomUnlocked(newId);
  if (state.roomId === oldId) subscribeRoom(newId);
  else { hooks.updateCurrentMapHeader(); hooks.renderMapRegistryList(); }
}

export function subscribeRoom(roomId) {
  if (unsubItems) unsubItems();
  if (unsubMeta) unsubMeta();
  state.roomId = roomId; touchRecentRoom(roomId);
  state.items = {}; state.baseImages = []; state.layerOrder = [...DEFAULT_LAYER_ORDER];
  state.metersPerPx = 1; state.roadOverpasses = [];
  setSelectionIds([]); state.selectedBaseId = null;
  if (state.drawingPoints.length) hooks.cancelDrawing();
  if (!state.mapRegistry[roomId]) {
    registerMapEntry({
      id: roomId, title: roomId, desc: '', createdAt: Date.now(),
      isPrivate: false, roomPwd: '', ownerUid: state.myUid,
      ...(isGoogleLoggedIn() ? { ownerEmail: state.authUser.email, ownerName: state.authUser.displayName } : {})
    });
  }
  hooks.updateCurrentMapHeader(); hooks.updateSelectionBars();
  hooks.renderScaleHud?.(); hooks.renderScaleControlsUI?.();
  hooks.updateEditLockUI?.();

  if (!fbOnline || !db) {
    loadLocal(); hooks.applyLayerOrder(); hooks.renderLayerOrderUI();
    hooks.renderAll(); hooks.renderBaseImageList(); hooks.renderRightPanel();
    hooks.renderScaleHud?.(); hooks.renderScaleControlsUI?.();
    return;
  }

  setSyncStatus('bg-emerald-400', `オンライン同期中（エリアID: ${roomId}）`);
  unsubItems = onSnapshot(collection(db, 'rooms', roomId, 'items'), snap => {
    const next = {};
    snap.forEach(d => { next[d.id] = { id: d.id, ...d.data() }; });
    state.items = next; saveLocal();
    const stillValid = state.selectedIds.filter(id => !!state.items[id]);
    if (stillValid.length !== state.selectedIds.length) { setSelectionIds(stillValid); hooks.updateSelectionBars(); hooks.renderRightPanel(); }
    hooks.renderAll();
  }, err => { setSyncStatus('bg-rose-500', `読込エラー: ${err?.code || 'error'}`); loadLocal(); hooks.renderAll(); });

  unsubMeta = onSnapshot(doc(db, 'rooms', roomId, 'meta', 'config'), snap => {
    if (snap.exists()) {
      const d = snap.data();
      if (Array.isArray(d.baseImages)) state.baseImages = d.baseImages;
      if (Array.isArray(d.layerOrder)) state.layerOrder = normalizeLayerOrder(d.layerOrder);
      state.metersPerPx = (typeof d.metersPerPx === 'number' && isFinite(d.metersPerPx) && d.metersPerPx > 0) ? d.metersPerPx : 1;
      state.roadOverpasses = Array.isArray(d.roadOverpasses) ? d.roadOverpasses : [];
    } else { state.baseImages = []; state.layerOrder = [...DEFAULT_LAYER_ORDER]; state.metersPerPx = 1; state.roadOverpasses = []; }
    saveLocal();
    hooks.applyLayerOrder(); hooks.renderLayerOrderUI(); hooks.renderBaseImages(); hooks.renderBaseImageList();
    hooks.renderAll?.();
    hooks.renderScaleHud?.(); hooks.renderScaleControlsUI?.();
  });
}

export function saveItem(item) {
  if (!guardEditPermission()) { hooks.renderAll(); return; }
  state.items[item.id] = item; saveLocal(); hooks.renderAll();
  if (fbOnline && db) {
    setDoc(doc(db, 'rooms', state.roomId, 'items', item.id), item).catch(err => {
      const msg = String(err?.message || err?.code || 'error');
      setSyncStatus('bg-rose-500', `書込エラー: ${err?.code || 'error'}`);
      if (msg.includes('exceeds') || msg.includes('1048576') || err?.code === 'invalid-argument') {
        showToast('⚠️ データが大きすぎてサーバーに保存できませんでした（画像を軽くしてお試しください）', 5000);
      }
    });
  }
}

export async function saveItemsBatch(items) {
  if (!guardEditPermission()) { hooks.renderAll(); return; }
  items.forEach(it => state.items[it.id] = it);
  saveLocal(); hooks.renderAll();
  if (fbOnline && db) await Promise.all(items.map(it => setDoc(doc(db, 'rooms', state.roomId, 'items', it.id), it).catch(() => {})));
}

export function deleteItem(id) {
  if (!guardEditPermission()) return;
  delete state.items[id];
  setSelectionIds(state.selectedIds.filter(x => x !== id));
  saveLocal(); hooks.updateSelectionBars(); hooks.renderAll(); hooks.renderRightPanel();
  if (fbOnline && db) deleteDoc(doc(db, 'rooms', state.roomId, 'items', id)).catch(() => {});
}

export async function deleteItemsBatch(ids) {
  if (!guardEditPermission()) return;
  ids.forEach(id => delete state.items[id]);
  setSelectionIds(state.selectedIds.filter(x => !ids.includes(x)));
  saveLocal(); hooks.updateSelectionBars(); hooks.renderAll(); hooks.renderRightPanel();
  if (fbOnline && db) await Promise.all(ids.map(id => deleteDoc(doc(db, 'rooms', state.roomId, 'items', id)).catch(() => {})));
}

export function saveMeta() {
  if (!guardEditPermission()) return;
  saveLocal();
  if (fbOnline && db) {
    setDoc(
      doc(db, 'rooms', state.roomId, 'meta', 'config'),
      { baseImages: state.baseImages, layerOrder: state.layerOrder, metersPerPx: state.metersPerPx || 1, roadOverpasses: Array.isArray(state.roadOverpasses) ? state.roadOverpasses : [] },
      { merge: true }
    ).catch(err => {
      const msg = String(err?.message || err?.code || 'error');
      if (msg.includes('exceeds') || msg.includes('1048576') || err?.code === 'invalid-argument') {
        showToast('⚠️ 下絵の合計サイズが大きすぎてサーバーに保存できませんでした（「画像」ツールから下地にする方式をおすすめします）', 5500);
      }
    });
  }
}

export function loadSample() {
  [
    { id:'smp_ter1', sample:true, type:'terrain', terrainType:'plain', curved:true, lod:'wide', points:[{x:-120,y:-80},{x:220,y:-100},{x:280,y:160},{x:-80,y:190}], rings:[[{x:-120,y:-80},{x:220,y:-100},{x:280,y:160},{x:-80,y:190}]] },
    { id:'smp_riv1', sample:true, type:'river', name:'河川', color:'#7cc7ed', width:8, curved:true, showLabel:true, labelSize:11, labelPosPct:50, lod:'wide', points:[{x:-150,y:-140},{x:40,y:-20},{x:160,y:110},{x:320,y:240}] },
    { id:'smp_road1', sample:true, type:'road', name:'道路', roadType:'expressway', color:'#2da46e', borderColor:'#166534', width:7, curved:true, showLabel:false, lod:'wide', points:[{x:-100,y:120},{x:120,y:80},{x:380,y:90}] },
    { id:'smp_rail1', sample:true, type:'rail', name:'路線', railStyleId:'jnr', color:'#1e293b', width:5, jnr:true, doubleLine:false, tramTriple:false, dash:'', curved:true, showLabel:true, labelSize:11, labelPosPct:65, lod:'wide', points:[{x:-110,y:30},{x:60,y:10},{x:220,y:40},{x:430,y:10}] },
    { id:'smp_st1', sample:true, type:'station', name:'駅', style:'box', major:true, color:'#1e293b', vertical:false, rotate:0, fontId:'hiragino_kaku', fontWeight:600, fontSize:11, badges:[{code:'JC01',shape:'square',color:'#0284c7'},{code:'M12',shape:'circle',color:'#dc2626'}], lod:'wide', x:60, y:10 },
    { id:'smp_sym1', sample:true, type:'symbol', symbolId:'map_pin', name:'市役所', labelPos:'right', color:'#ea4335', size:1.2, fontSize:13, rotate:0, fontId:'hiragino_kaku', fontWeight:600, lod:'mid', x:95, y:-25 },
    { id:'smp_txt1', sample:true, type:'text', text:'地名', size:14, color:'#334155', bold:true, italic:false, halo:true, haloColor:'#ffffff', haloWidth:4, spacing:4, rotate:0, align:'center', boxWidth:0, fontId:'hiragino_kaku', lod:'wide', x:180, y:135 }
  ].forEach(saveItem);
  showToast('サンプルを読み込みました');
}

export function exportJson() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({
    roomId: state.roomId,
    items: state.items,
    baseImages: state.baseImages,
    layerOrder: state.layerOrder,
    metersPerPx: state.metersPerPx || 1,
    roadOverpasses: Array.isArray(state.roadOverpasses) ? state.roadOverpasses : []
  }, null, 2)], { type: 'application/json' }));
  a.download = `${state.roomId}_backup.json`; a.click();
}

export function importJsonFile(file) {
  if (!file) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const data = JSON.parse(r.result);
      if (data.items) Object.values(data.items).forEach(saveItem);
      if (Array.isArray(data.baseImages)) state.baseImages = data.baseImages;
      if (Array.isArray(data.layerOrder)) state.layerOrder = normalizeLayerOrder(data.layerOrder);
      if (typeof data.metersPerPx === 'number' && isFinite(data.metersPerPx) && data.metersPerPx > 0) {
        state.metersPerPx = data.metersPerPx;
      }
      if (Array.isArray(data.roadOverpasses)) state.roadOverpasses = data.roadOverpasses;
      saveMeta(); hooks.applyLayerOrder(); hooks.renderLayerOrderUI(); hooks.renderBaseImages(); hooks.renderBaseImageList();
      hooks.renderScaleHud?.(); hooks.renderScaleControlsUI?.();
      showToast('復元しました');
    } catch (e) { showToast('読み込み失敗'); }
  };
  r.readAsText(file);
}
