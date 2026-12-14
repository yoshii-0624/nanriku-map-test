import { SYMBOL_CATS, SYMBOLS, TERRAIN_TYPES, FONT_OPTIONS } from "./symbols.js";
import {
  LAYER_LABELS, RAIL_STYLES, ROAD_PRESETS, SHAPE_TYPES, state, runtime, dom, hooks,
  uid, esc, round1, showToast, isItemSelected, setSelectionIds, selectWithGroupAwareness,
  getGroupBadgeMap, canRegroupSelection, toArraySafe,
  detectRailStyleId, getRailStylePatch, getDefaultTextBoxWidth, getEffectiveTextBoxWidth,
  isRoomOwner, isGoogleLoggedIn, canClaimRoomOwnership, markRoomUnlocked, normalizeHex,
  getStationBadges, getItemDisplayTitle, getAllCategories, clientToWorld,
  saveUnitMode, saveScaleHud, pxToMeters, metersToPx, formatMeters, formatDistance,
  calcPathLengthPx, pickNiceScaleMeters, isPolygonType, createSvg, isItemHidden
} from "./state.js";
import { mergeOverlappingTerrains, createShapePoints, getEffectiveHandles } from "./geometry.js";
import {
  tryOpenRoom, registerMapEntry, deleteMapEntry, migrateMapId, subscribeRoom,
  saveItem, saveItemsBatch, deleteItem, deleteItemsBatch, saveMeta,
  loadSample, exportJson, importJsonFile, signInWithGoogle, signOutGoogle,
  canEditCurrentRoom
} from "./storage.js";
import {
  updateViewport, updateLodVisibility, applyLayerOrder,
  renderAll, renderBaseImages, renderDraftLayer, exportMapImage, renderScaleHud,
  renderRoads, renderOverpassesAndPins, findRoadIntersections, findOverpassAt,
  findAllCrossingsForItem, normalizeTunnels, scheduleDragRender, sampleRoadPolyline
} from "./render.js";
import { initAIAssistant } from "./aiAssistant.js?v=5";

const isLiteMode = () => !!window.__MAP_LITE_MODE__;

// ==================== 履歴（Undo / Redo） ====================
const MAX_HISTORY = 40;
let historyDebounceTimer = null;
let historyPendingBefore = null;

export function updateHistoryButtons() {
  const uBtn = document.getElementById('undoBtn');
  const rBtn = document.getElementById('redoBtn');
  if (uBtn) uBtn.disabled = state.undoStack.length === 0;
  if (rBtn) rBtn.disabled = state.redoStack.length === 0;
}

export function pushHistorySnapshot(snapshotStr) {
  if (!snapshotStr) return;
  if (state.undoStack.length && state.undoStack[state.undoStack.length - 1] === snapshotStr) return;
  state.undoStack.push(snapshotStr);
  if (state.undoStack.length > MAX_HISTORY) state.undoStack.shift();
  state.redoStack = [];
  updateHistoryButtons();
}

export function recordHistory() {
  hooks.maybeRunDailyAutoBackup?.(false);
  if (historyDebounceTimer) {
    clearTimeout(historyDebounceTimer);
    historyDebounceTimer = null;
    if (historyPendingBefore) {
      pushHistorySnapshot(historyPendingBefore);
      historyPendingBefore = null;
      return;
    }
  }
  pushHistorySnapshot(JSON.stringify(state.items));
}

function recordHistoryDebounced() {
  if (!historyPendingBefore) historyPendingBefore = JSON.stringify(state.items);
  clearTimeout(historyDebounceTimer);
  historyDebounceTimer = setTimeout(() => {
    if (historyPendingBefore) {
      pushHistorySnapshot(historyPendingBefore);
      historyPendingBefore = null;
    }
    historyDebounceTimer = null;
  }, 600);
}

function applyHistorySnapshot(snapshotStr) {
  let nextItems;
  try { nextItems = JSON.parse(snapshotStr) || {}; } catch (e) { return; }
  const curItems = state.items;
  const toDelete = [];
  const toSave = [];

  for (const id of Object.keys(curItems)) {
    if (!nextItems[id]) toDelete.push(id);
  }
  for (const [id, it] of Object.entries(nextItems)) {
    if (!curItems[id] || JSON.stringify(curItems[id]) !== JSON.stringify(it)) {
      toSave.push(it);
    }
  }

  if (toDelete.length) deleteItemsBatch(toDelete);
  if (toSave.length) saveItemsBatch(toSave);
  setSelectionIds(state.selectedIds.filter(id => !!nextItems[id]));
  updateSelectionBars(); renderAll(); renderRightPanel(); renderObjectListModal();
}

export function undoHistory() {
  if (historyDebounceTimer && historyPendingBefore) {
    clearTimeout(historyDebounceTimer);
    historyDebounceTimer = null;
    pushHistorySnapshot(historyPendingBefore);
    historyPendingBefore = null;
  }
  if (!state.undoStack.length) { showToast('これ以上戻せません'); return; }
  const currentSnap = JSON.stringify(state.items);
  const prevSnap = state.undoStack.pop();
  state.redoStack.push(currentSnap);
  if (state.redoStack.length > MAX_HISTORY) state.redoStack.shift();
  applyHistorySnapshot(prevSnap);
  updateHistoryButtons();
  showToast('元に戻しました');
}

export function redoHistory() {
  if (!state.redoStack.length) { showToast('これ以上進められません'); return; }
  const currentSnap = JSON.stringify(state.items);
  const nextSnap = state.redoStack.pop();
  state.undoStack.push(currentSnap);
  if (state.undoStack.length > MAX_HISTORY) state.undoStack.shift();
  applyHistorySnapshot(nextSnap);
  updateHistoryButtons();
  showToast('やり直しました');
}

// ==================== 地図内検索＆新規マップ起動 ====================
export function openSearchModal() {
  const modal = document.getElementById('searchModal');
  const input = document.getElementById('mapSearchInput');
  if (!modal || !input) return;
  modal.classList.remove('hidden');
  renderSearchResults();
  setTimeout(() => { input.focus(); input.select(); }, 30);
}

function renderSearchResults() {
  const box = document.getElementById('mapSearchResults');
  const input = document.getElementById('mapSearchInput');
  if (!box || !input) return;
  const kw = input.value.trim().toLowerCase();
  const list = Object.values(state.items).filter(it => {
    const title = getItemDisplayTitle(it).toLowerCase();
    const typeLabel = (LAYER_LABELS[it.type] || it.type).toLowerCase();
    if (!kw) return true;
    return title.includes(kw) || typeLabel.includes(kw);
  }).sort((a, b) => getItemDisplayTitle(a).localeCompare(getItemDisplayTitle(b), 'ja'));

  box.innerHTML = '';
  if (!list.length) {
    box.innerHTML = `<div class="text-center text-slate-400 py-8">一致するオブジェクトが見つかりません</div>`;
    return;
  }
  const frag = document.createDocumentFragment();
  list.slice(0, 80).forEach(it => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-indigo-50 hover:border-indigo-300 text-left transition';
    btn.innerHTML = `
      <div class="flex items-center gap-2 min-w-0">
        <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9px] font-bold shrink-0">${(LAYER_LABELS[it.type] || it.type).slice(0, 3)}</span>
        <span class="font-semibold text-slate-800 truncate">${esc(getItemDisplayTitle(it))}</span>
      </div>
      <span class="text-[10px] font-bold text-indigo-600 shrink-0">移動 →</span>`;
    btn.onclick = () => {
      document.getElementById('searchModal')?.classList.add('hidden');
      hooks.centerOnItem?.(it.id);
      showToast(`「${getItemDisplayTitle(it)}」へ移動しました`);
    };
    frag.appendChild(btn);
  });
  box.appendChild(frag);
}

export function openNewMapModal() {
  renderMapRegistryList();
  document.getElementById('mapListModal')?.classList.remove('hidden');
  setTimeout(() => {
    const inp = document.getElementById('newMapTitleInput');
    if (inp) { inp.scrollIntoView({ block: 'center' }); inp.focus(); }
  }, 50);
}

// ==================== スマホ下パネル ====================
export function applyMobilePanelHeight() {
  if (!dom.rightPanelEl) return;
  if (window.innerWidth >= 768) {
    dom.rightPanelEl.style.height = '';
    dom.rightPanelEl.style.minHeight = '';
    renderScaleHud();
    return;
  }
  dom.rightPanelEl.style.transition = 'height 150ms ease';
  dom.rightPanelEl.style.height = runtime.mobilePanelExpanded ? '62vh' : '14vh';
  dom.rightPanelEl.style.minHeight = runtime.mobilePanelExpanded ? '' : '96px';
  const expBtn = document.getElementById('expandRightPanelBtn');
  if (expBtn) expBtn.textContent = runtime.mobilePanelExpanded ? '▼ 小さく' : '▲ 広げる';
  renderScaleHud();
  setTimeout(renderScaleHud, 170);
}

export function openMobilePanel() {
  runtime.mobilePanelExpanded = false;
  dom.rightPanelEl.classList.remove('hidden'); dom.rightPanelEl.classList.add('flex');
  document.getElementById('toggleRightPanelBtn')?.classList.add('hidden');
  applyMobilePanelHeight();
}

export function closeMobilePanel() {
  runtime.mobilePanelExpanded = false;
  dom.rightPanelEl.classList.add('hidden'); dom.rightPanelEl.classList.remove('flex');
  document.getElementById('toggleRightPanelBtn')?.classList.remove('hidden');
  renderScaleHud();
  setTimeout(renderScaleHud, 60);
}

// ==================== ヘッダー・公開／パスワード表示 ====================
export function updateCurrentMapHeader() {
  const entry = state.mapRegistry[state.roomId];
  const titleEl = document.getElementById('currentMapTitle');
  if (titleEl) titleEl.textContent = entry?.title || state.roomId;
  document.getElementById('currentMapLockBadge')?.classList.toggle('hidden', !entry?.isPrivate);
  try { const u = new URL(location.href); u.searchParams.set('map', state.roomId); history.replaceState(null, '', u.toString()); } catch (e) {}
  renderOwnerAccessUI();
}

export function updateAuthUI() {
  const btn = document.getElementById('googleAuthBtn');
  const avatar = document.getElementById('googleAuthAvatar');
  const label = document.getElementById('googleAuthLabel');
  if (!btn || !avatar || !label) return;
  if (isGoogleLoggedIn()) {
    const u = state.authUser;
    label.textContent = u.displayName || (u.email ? u.email.split('@')[0] : 'ログイン中');
    btn.className = 'inline-flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 border border-emerald-400 text-[10px] sm:text-[11px] font-bold text-white max-w-[36px] sm:max-w-[150px]';
    btn.title = `${u.displayName || ''} (${u.email || ''}) でログイン中・タップでログアウト`;
    if (u.photoURL) {
      avatar.innerHTML = `<img src="${esc(u.photoURL)}" alt="" class="w-full h-full object-cover" referrerpolicy="no-referrer" />`;
    } else {
      avatar.textContent = (u.displayName || u.email || 'G').slice(0, 1).toUpperCase();
    }
  } else {
    label.textContent = 'ログイン';
    btn.className = 'inline-flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-slate-600 text-[10px] sm:text-[11px] font-bold text-slate-100 max-w-[36px] sm:max-w-[150px]';
    btn.title = 'Googleアカウントでログイン（スマホ・PC間で作成者権限を引き継ぎ）';
    avatar.textContent = 'G';
  }
  renderOwnerAccessUI();
  renderScaleControlsUI();
}

function renderOwnerAccessUI() {
  const entry = state.mapRegistry[state.roomId];
  const badge = document.getElementById('ownerBadge');
  if (badge && entry) {
    badge.textContent = entry.isPrivate ? '🔒 編集ロック' : '誰でも編集可';
    badge.className = entry.isPrivate
      ? 'text-[10px] px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 font-bold'
      : 'text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 font-semibold';
    const toggle = document.getElementById('ownerPrivateToggle');
    const pwdIn = document.getElementById('ownerPwdInput');
    const pwdBox = document.getElementById('ownerPwdBox');
    if (toggle) toggle.checked = !!entry.isPrivate;
    if (pwdIn) pwdIn.value = entry.roomPwd || '';
    if (pwdBox) pwdBox.style.display = entry.isPrivate ? '' : 'none';
  }
  const ownerNameEl = document.getElementById('ownerNameDisplay');
  const claimBtn = document.getElementById('claimOwnerBtn');
  if (ownerNameEl && entry) {
    if (entry.ownerEmail) {
      const mine = isRoomOwner(entry);
      ownerNameEl.textContent = `${entry.ownerName || entry.ownerEmail}${mine ? '（あなた）' : ''}`;
    } else {
      ownerNameEl.textContent = '未登録（Googleログインで作成者登録可）';
    }
  }
  if (claimBtn) {
    claimBtn.classList.toggle('hidden', !canClaimRoomOwnership(entry));
  }
}

export function updateUnitUI() {
  const isM = state.unitMode !== 'px';
  const lbl = document.getElementById('unitToggleLabel');
  if (lbl) lbl.textContent = isM ? '単位: m' : '単位: px';
  const tBtn = document.getElementById('unitToggleBtn');
  if (tBtn) {
    tBtn.className = isM
      ? 'px-2 h-7 sm:h-8 rounded-lg bg-indigo-50 border border-indigo-300 text-indigo-800 hover:bg-indigo-100 text-[10px] sm:text-[11px] font-bold flex items-center'
      : 'px-2 h-7 sm:h-8 rounded-lg bg-slate-100 border border-slate-300 text-slate-700 hover:bg-slate-200 text-[10px] sm:text-[11px] font-bold flex items-center';
  }
  const mBtn = document.getElementById('panelUnitMBtn');
  const pBtn = document.getElementById('panelUnitPxBtn');
  if (mBtn && pBtn) {
    mBtn.className = `py-1.5 rounded-lg border text-[11px] font-bold ${isM ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`;
    pBtn.className = `py-1.5 rounded-lg border text-[11px] font-bold ${!isM ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`;
  }
  renderScaleHud();
  updateDrawingBanner();
  renderRightPanel();
}

export function renderScaleControlsUI() {
  const entry = state.mapRegistry[state.roomId];
  const mpp = Number(state.metersPerPx) || 1;
  const owner = isRoomOwner(entry);

  const mppBadge = document.getElementById('areaMppBadge');
  if (mppBadge) mppBadge.textContent = `1px = ${mpp}m`;

  const tag = document.getElementById('areaMppOwnerTag');
  if (tag) {
    tag.textContent = owner ? (entry?.ownerEmail ? '👑 作成者（変更可）' : '変更可能') : '🔒 作成者のみ';
    tag.className = owner
      ? 'text-[9px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold'
      : 'text-[9px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold';
  }

  const mppIn = document.getElementById('areaMppInput');
  const applyBtn = document.getElementById('areaMppApplyBtn');
  const lockedMsg = document.getElementById('areaMppLockedMsg');
  if (mppIn) { mppIn.value = mpp; mppIn.disabled = !owner; }
  if (applyBtn) applyBtn.disabled = !owner;
  if (lockedMsg) lockedMsg.classList.toggle('hidden', owner);

  document.querySelectorAll('.mpp-preset-btn').forEach(b => {
    const val = Number(b.dataset.mpp);
    const active = Math.abs(val - mpp) < 0.001;
    b.disabled = !owner;
    b.className = `mpp-preset-btn py-1 rounded border text-[10px] font-bold transition ${
      active ? 'bg-sky-600 text-white border-sky-600' : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-sky-50'
    } ${!owner ? 'opacity-50 cursor-not-allowed' : ''}`;
  });

  const hudToggle = document.getElementById('scaleHudToggle');
  const hudMode = document.getElementById('scaleHudMode');
  const fixedBox = document.getElementById('scaleHudFixedBox');
  const fixedPresets = document.getElementById('scaleHudFixedPresets');
  const fixedIn = document.getElementById('scaleHudFixedInput');
  if (hudToggle) hudToggle.checked = state.scaleHud?.visible !== false;
  if (hudMode) hudMode.value = state.scaleHud?.mode === 'fixed' ? 'fixed' : 'auto';
  const isFixed = state.scaleHud?.mode === 'fixed';
  if (fixedBox) fixedBox.classList.toggle('hidden', !isFixed);
  if (fixedPresets) fixedPresets.classList.toggle('hidden', !isFixed);
  if (fixedIn) fixedIn.value = state.scaleHud?.fixedMeters || 100;
}

function addScaleBarObject() {
  const r = dom.svgEl?.getBoundingClientRect?.() || { width: 800, height: 600 };
  const centerX = round1((-state.panX + r.width / 2) / state.zoom);
  const centerY = round1((-state.panY + r.height / 2) / state.zoom);
  const mpp = Number(state.metersPerPx) || 1;
  const initMeters = state.scaleHud?.mode === 'fixed'
    ? Math.max(1, Number(state.scaleHud.fixedMeters) || 100)
    : pickNiceScaleMeters(110, state.zoom, mpp);

  recordHistory();
  const maxZ = Object.values(state.items)
    .filter(x => x.type === 'symbol')
    .reduce((m, x) => Math.max(m, x.zIndex || 0), -1);

  const item = {
    id: uid('scl'),
    type: 'symbol',
    isScaleBar: true,
    symbolId: 'dot',
    name: `縮尺バー（${formatMeters(initMeters)}）`,
    scaleMeters: initMeters,
    divisions: 4,
    barStyle: 'striped',
    color: '#1e293b',
    fontSize: 11,
    barHeight: 7,
    showBg: true,
    rotate: 0,
    x: centerX,
    y: centerY,
    lod: 'wide',
    zIndex: maxZ + 1
  };
  state.items[item.id] = item;
  saveItem(item);
  state.tool = 'select';
  setSelectionIds([item.id]);
  syncCanvasPointerMode();
  updateSelectionBars();
  renderAll();
  renderRightPanel();
  renderObjectListModal();
  document.getElementById('tabPropsBtn')?.click();
  if (window.innerWidth < 768) openMobilePanel();
  showToast(`縮尺バー（${formatMeters(initMeters)}）を地図上に配置しました`);
}

export function openRoomLockModal(entry) {
  if (!entry) return;
  state.pendingLockRoomId = entry.id;
  document.getElementById('roomLockTitle').textContent = `編集パスワード：${entry.title || entry.id}`;
  document.getElementById('roomLockDesc').textContent = entry.desc
    ? `メモ: ${entry.desc}（閲覧・移動はそのままできます）`
    : 'このエリアは編集パスワードで保護されています。閲覧・移動はそのままできますが、編集するにはパスワードを入力してください。';
  document.getElementById('roomLockPwdInput').value = '';
  document.getElementById('roomLockError').classList.add('hidden');
  document.getElementById('roomLockModal').classList.remove('hidden');
  setTimeout(() => document.getElementById('roomLockPwdInput').focus(), 50);
}

export function requireEditUnlocked() {
  if (canEditCurrentRoom()) return true;
  const entry = state.mapRegistry[state.roomId];
  if (entry) openRoomLockModal(entry);
  return false;
}

export function updateEditLockUI() {
  const locked = !canEditCurrentRoom();
  const banner = document.getElementById('viewOnlyBanner');
  if (banner) banner.classList.toggle('hidden', !locked);

  document.querySelectorAll('.tool-btn').forEach(btn => {
    const isPan = btn.dataset.tool === 'pan';
    btn.classList.toggle('opacity-55', locked && !isPan);
  });

  if (locked) {
    if (state.drawingPoints.length) hooks.cancelDrawing?.();
    if (state.selectedIds.length) setSelectionIds([]);
    if (state.tool !== 'pan') {
      hooks.setTool?.('pan');
    }
    syncCanvasPointerMode();
    updateSelectionBars();
  }
}

// ==================== エリア一覧＆編集モーダル ====================
function openEditMapModal(m) {
  state.editingMapId = m.id;
  document.getElementById('editMapTitleInput').value = m.title || m.id;
  document.getElementById('editMapDescInput').value = m.desc || '';
  const idIn = document.getElementById('editMapIdInput');
  idIn.value = m.id; idIn.disabled = (m.id === 'nanriku-main');
  document.getElementById('editMapModal').classList.remove('hidden');
}

export function renderMapRegistryList() {
  const box = document.getElementById('mapRegistryList'); if (!box) return;
  const entries = Object.values(state.mapRegistry).sort((a, b) => {
    const ra = state.recentOpened[a.id] || 0, rb = state.recentOpened[b.id] || 0;
    if (rb !== ra) return rb - ra;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
  box.innerHTML = '';
  entries.forEach(m => {
    const isCurrent = m.id === state.roomId, owner = isRoomOwner(m);
    const card = document.createElement('div');
    card.className = `p-2.5 rounded-xl border flex items-center justify-between gap-2 ${isCurrent ? 'bg-indigo-50 border-indigo-400' : 'bg-white border-slate-200 hover:bg-slate-50'}`;
    card.innerHTML = `
      <div class="min-w-0 flex-1 cursor-pointer open-area-btn">
        <div class="flex items-center gap-1.5 flex-wrap">
          ${m.isPrivate ? '<span class="px-1 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-bold shrink-0">🔒 編集ロック</span>' : ''}
          <span class="font-bold text-slate-800 truncate">${esc(m.title || m.id)}</span>
          ${isCurrent ? '<span class="px-1.5 py-0.5 rounded bg-indigo-600 text-white text-[9px] font-bold shrink-0">表示中</span>' : ''}
        </div>
        <div class="text-[11px] text-slate-500 truncate mt-0.5">${m.desc ? esc(m.desc) : '<span class="text-slate-300">メモなし</span>'}</div>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <button class="edit-area-btn px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-semibold">編集</button>
        <button class="copy-area-url px-1.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-semibold">URL</button>
        ${!isCurrent ? '<button class="open-area-btn px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold">開く</button>' : ''}
        ${owner && m.id !== 'nanriku-main' ? '<button class="del-area-btn px-1.5 py-1 rounded-lg text-rose-600 hover:bg-rose-50 text-[10px] font-bold">削除</button>' : ''}
      </div>`;
    card.querySelectorAll('.open-area-btn').forEach(el => el.onclick = () => {
      document.getElementById('mapListModal').classList.add('hidden');
      state.undoStack = []; state.redoStack = []; updateHistoryButtons();
      tryOpenRoom(m.id);
    });
    card.querySelector('.edit-area-btn').onclick = () => openEditMapModal(m);
    card.querySelector('.copy-area-url').onclick = () => copyShareUrl(m.id, m.title || m.id);
    const delBtn = card.querySelector('.del-area-btn');
    if (delBtn) delBtn.onclick = () => { if (confirm(`エリア「${m.title || m.id}」を一覧から削除しますか？`)) deleteMapEntry(m.id); };
    box.appendChild(card);
  });
}

function copyShareUrl(roomId, title) {
  const u = new URL(location.href); u.searchParams.set('map', roomId);
  navigator.clipboard?.writeText(u.toString()).then(() => showToast(`「${title}」の招待URLをコピーしました`)).catch(() => prompt('このURLを仲間に共有してください：', u.toString()));
}

// ==================== 選択中バー＆グループ化・クリップボード・複製 ====================
export function updateSelectionBars() {
  const vBar = document.getElementById('vertexEditBar');
  const pBar = document.getElementById('pointMoveBar');
  const mBar = document.getElementById('multiSelectBar');
  const sel = state.items[state.selectedId];

  if (state.tool === 'select' && state.selectedIds.length >= 2) {
    vBar.classList.add('hidden'); pBar.classList.add('hidden'); mBar.classList.remove('hidden');
    document.getElementById('multiSelectCount').textContent = `${state.selectedIds.length}個選択中`;
    const mMoveBtn = document.getElementById('multiMoveToggleBtn');
    mMoveBtn.textContent = state.multiMoveUnlocked ? 'まとめて移動: ON' : 'まとめて移動: OFF';
    mMoveBtn.className = state.multiMoveUnlocked
      ? 'shrink-0 whitespace-nowrap px-2 py-1 rounded-lg bg-sky-600 text-white font-bold text-[11px] shadow transition'
      : 'shrink-0 whitespace-nowrap px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] transition';
    document.getElementById('ungroupBtn')?.classList.toggle('hidden', !state.selectedIds.some(id => !!state.items[id]?.groupId));
    document.getElementById('regroupBtn')?.classList.toggle('hidden', !canRegroupSelection());
    return;
  }
  mBar.classList.add('hidden');

  const selPts = sel ? toArraySafe(sel.points) : [];
  const isLineEditable = state.tool === 'select' && sel && selPts.length >= 2;
  if (isLineEditable) {
    if (!sel.curved && state.vertexMode === 'curve') state.vertexMode = sel.type === 'shape' ? 'shift' : 'move';
    vBar.classList.remove('hidden');

    const isShape = sel.type === 'shape';
    const cls = (active, activeCls, ord = '') => `${ord} shrink-0 whitespace-nowrap px-2 py-1 rounded-lg font-bold text-[11px] transition ${active ? activeCls : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`;

    const shiftBtn = document.getElementById('vModeShiftBtn');
    const moveBtn = document.getElementById('vModeMoveBtn');
    const curveBtn = document.getElementById('vModeCurveBtn');

    shiftBtn.textContent = isShape ? '図形の移動' : '全体を移動';
    shiftBtn.className = cls(state.vertexMode === 'shift', 'bg-sky-600 text-white shadow', isShape ? 'order-1' : 'order-3');
    moveBtn.className  = cls(state.vertexMode === 'move',  'bg-indigo-600 text-white shadow', isShape ? 'order-2' : 'order-1');
    if (curveBtn) {
      curveBtn.style.display = (sel.curved || isShape) ? '' : 'none';
      curveBtn.className = cls(state.vertexMode === 'curve', 'bg-orange-500 text-white shadow', isShape ? 'order-3' : 'order-2');
    }
    document.getElementById('vModeAddBtn').className = cls(state.vertexMode === 'add',    'bg-emerald-600 text-white shadow', 'order-4');
    document.getElementById('vModeDelBtn').className = cls(state.vertexMode === 'delete', 'bg-rose-600 text-white shadow',    'order-5');

    const actBox = document.getElementById('vertexSelectedActions');
    if ((state.vertexMode === 'move' || state.vertexMode === 'curve') && state.selectedVertexIdx !== null && selPts[state.selectedVertexIdx]) {
      actBox.classList.remove('hidden');
      const pt = selPts[state.selectedVertexIdx], isSmooth = pt.smooth !== false, smBtn = document.getElementById('vToggleSmoothBtn');
      const showCurveBtns = state.vertexMode === 'curve' && sel.curved;
      smBtn.style.display = showCurveBtns ? '' : 'none';
      smBtn.textContent = isSmooth ? '連動: ON' : '片側折れ';
      smBtn.className = isSmooth ? 'shrink-0 whitespace-nowrap px-2 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[10px] font-bold' : 'shrink-0 whitespace-nowrap px-2 py-1 rounded-lg bg-slate-200 border border-slate-400 text-slate-800 text-[10px] font-bold';
      document.getElementById('vResetHandleBtn').style.display = showCurveBtns ? '' : 'none';
    } else actBox.classList.add('hidden');
  } else vBar.classList.add('hidden');

  const isPointSel = state.tool === 'select' && sel && ['station', 'symbol', 'text', 'image'].includes(sel.type);
  if (isPointSel) {
    pBar.classList.remove('hidden');
    const btn = document.getElementById('pointMoveToggleBtn');
    btn.textContent = state.pointMoveUnlocked ? '移動ON（画面をドラッグで移動）' : '位置固定中（タップで移動ON）';
    btn.className = state.pointMoveUnlocked ? 'shrink-0 whitespace-nowrap px-2.5 py-1 rounded-lg bg-sky-600 text-white font-bold text-[11px] shadow transition' : 'shrink-0 whitespace-nowrap px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] transition';
  } else pBar.classList.add('hidden');
}

export function updateDrawingBanner() {
  const b = document.getElementById('drawingBanner');
  if (!b) return;
  if (!state.drawingPoints.length) { b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  const min = (state.tool === 'terrain' || state.tool === 'shape') ? 3 : 2;
  const lenPx = calcPathLengthPx(state.drawingPoints, false);
  const lenTxt = state.drawingPoints.length >= 2 ? `・延長 ${formatDistance(lenPx)}` : '';
  document.getElementById('drawingGuideText').textContent = `頂点: ${state.drawingPoints.length}（最小${min}点${lenTxt}）`;
}

export function openVertexChoiceModal(item, nearIdx, insertSegIdx, insertPt) {
  runtime.pendingChoice = { item, nearIdx, insertSegIdx, insertPt };
  document.getElementById('vertexChoiceModal').classList.remove('hidden');
}

export function closeChoiceModal() {
  document.getElementById('vertexChoiceModal')?.classList.add('hidden');
  runtime.pendingChoice = null;
}

export function groupSelectedItems() {
  if (state.selectedIds.length < 2) { showToast('2個以上選択してからグループ化してください'); return; }
  recordHistory();
  const gid = uid('grp');
  const updated = state.selectedIds.map(id => ({ ...state.items[id], groupId: gid }));
  state.lastGroupMembers = [...state.selectedIds];
  saveItemsBatch(updated); updateSelectionBars(); renderRightPanel(); renderObjectListModal();
  const badge = getGroupBadgeMap()[gid]?.label || 'G';
  showToast(`${updated.length}個をグループ（${badge}）にしました`);
}

export function ungroupSelectedItems() {
  const targets = state.selectedIds.map(id => state.items[id]).filter(it => it && it.groupId);
  if (!targets.length) return;
  recordHistory();
  const gids = [...new Set(targets.map(it => it.groupId))];
  const allMembers = Object.values(state.items).filter(it => gids.includes(it.groupId));
  state.lastGroupMembers = allMembers.map(it => it.id);
  const updated = allMembers.map(it => { const copy = { ...it }; delete copy.groupId; return copy; });
  saveItemsBatch(updated); updateSelectionBars(); renderRightPanel(); renderObjectListModal();
  showToast('グループを解除しました（「再グループ」で戻せます）');
}

export function regroupSelectedItems() {
  const alive = (state.lastGroupMembers || []).filter(id => !!state.items[id]);
  if (alive.length < 2) { showToast('再グループ化できる対象がありません'); return; }
  recordHistory();
  const gid = uid('grp');
  const updated = alive.map(id => ({ ...state.items[id], groupId: gid }));
  setSelectionIds(alive);
  saveItemsBatch(updated); updateSelectionBars(); renderRightPanel(); renderObjectListModal();
  const badge = getGroupBadgeMap()[gid]?.label || 'G';
  showToast(`${updated.length}個を再グループ化（${badge}）しました`);
}

function buildOffsetClones(sourceItems, offset) {
  const gidMap = {};
  return sourceItems.map(orig => {
    const copy = JSON.parse(JSON.stringify(orig));
    copy.id = uid(orig.type.slice(0, 3));
    if (copy.groupId) {
      if (!gidMap[copy.groupId]) gidMap[copy.groupId] = uid('grp');
      copy.groupId = gidMap[copy.groupId];
    }
    const pts = toArraySafe(copy.points);
    if (pts.length >= 2) {
      copy.points = pts.map(p => ({ ...p, x: round1(p.x + offset), y: round1(p.y + offset) }));
      const rings = toArraySafe(copy.rings).map(toArraySafe).filter(r => r.length >= 3);
      if (rings.length >= 2) {
        copy.rings = rings.map(r => r.map(p => ({ ...p, x: round1(p.x + offset), y: round1(p.y + offset) })));
      } else if (copy.type === 'terrain') {
        delete copy.rings;
      }
    } else if (typeof copy.x === 'number' && typeof copy.y === 'number') {
      copy.x = round1(copy.x + offset);
      copy.y = round1(copy.y + offset);
    }
    return copy;
  });
}

export function duplicateSelectedItems() {
  const targets = state.selectedIds.map(id => state.items[id]).filter(Boolean);
  if (!targets.length) { showToast('複製するオブジェクトを選択してください'); return; }
  recordHistory();
  const offset = Math.max(12, Math.round(28 / state.zoom));
  const clones = buildOffsetClones(targets, offset);
  clones.forEach(c => { state.items[c.id] = c; });
  setSelectionIds(clones.map(c => c.id));
  saveItemsBatch(clones);
  updateSelectionBars(); renderRightPanel(); renderObjectListModal();
  showToast(`${clones.length}個を複製しました`);
}

let clipboardItems = [];
let pasteCount = 0;

export function copySelectedItems() {
  const targets = state.selectedIds.map(id => state.items[id]).filter(Boolean);
  if (!targets.length) return;
  clipboardItems = targets.map(it => JSON.parse(JSON.stringify(it)));
  pasteCount = 0;
  showToast(`${clipboardItems.length}個をコピーしました（Ctrl+Vで貼り付け）`);
}

export function cutSelectedItems() {
  const targets = state.selectedIds.map(id => state.items[id]).filter(Boolean);
  if (!targets.length) return;
  clipboardItems = targets.map(it => JSON.parse(JSON.stringify(it)));
  pasteCount = -1; // 最初の貼り付けは元の位置に近くなるよう0オフセット
  recordHistory();
  deleteItemsBatch(targets.map(it => it.id));
  showToast(`${clipboardItems.length}個を切り取りました（Ctrl+Vで貼り付け）`);
}

export function pasteClipboardItems() {
  if (!clipboardItems.length) { showToast('コピーされているオブジェクトがありません'); return; }
  recordHistory();
  pasteCount += 1;
  const offset = pasteCount === 0 ? 0 : Math.max(12, Math.round(28 / state.zoom)) * pasteCount;
  const clones = buildOffsetClones(clipboardItems, offset);
  clones.forEach(c => { state.items[c.id] = c; });
  state.tool = 'select';
  setSelectionIds(clones.map(c => c.id));
  saveItemsBatch(clones);
  updateSelectionBars(); renderRightPanel(); renderObjectListModal();
  showToast(`${clones.length}個を貼り付けました`);
}

// Firestore の 1ドキュメント上限（1MB）を超えないよう画像を自動リサイズ・圧縮する
function compressImageForSync(imgObj, rawDataUrl, fileType = '', maxBytes = 680000) {
  const isSvg = fileType === 'image/svg+xml' || String(rawDataUrl).startsWith('data:image/svg+xml');
  const w = imgObj.naturalWidth || 600;
  const h = imgObj.naturalHeight || 400;
  if (isSvg || String(rawDataUrl).length <= maxBytes) {
    return { dataUrl: rawDataUrl, w, h, compressed: false };
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return { dataUrl: rawDataUrl, w, h, compressed: false };

  let curW = w, curH = h;
  const maxDim = 1800;
  if (Math.max(curW, curH) > maxDim) {
    const r = maxDim / Math.max(curW, curH);
    curW = Math.max(1, Math.round(curW * r));
    curH = Math.max(1, Math.round(curH * r));
  }

  let outUrl = rawDataUrl;
  const mimeCandidates = fileType === 'image/png' ? ['image/webp', 'image/jpeg'] : ['image/jpeg', 'image/webp'];
  for (let pass = 0; pass < 4; pass++) {
    canvas.width = curW;
    canvas.height = curH;
    ctx.clearRect(0, 0, curW, curH);
    if (mimeCandidates[0] === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, curW, curH);
    }
    ctx.drawImage(imgObj, 0, 0, curW, curH);
    for (const q of [0.85, 0.72, 0.58, 0.45]) {
      const candidate = canvas.toDataURL(mimeCandidates[0], q);
      if (candidate && candidate.length <= maxBytes) {
        outUrl = candidate;
        canvas.width = 0; canvas.height = 0;
        return { dataUrl: outUrl, w: curW, h: curH, compressed: true };
      }
      outUrl = candidate;
    }
    curW = Math.max(300, Math.round(curW * 0.72));
    curH = Math.max(300, Math.round(curH * 0.72));
  }
  canvas.width = 0; canvas.height = 0;
  return { dataUrl: outUrl, w: curW, h: curH, compressed: true };
}

function addImageObjectsFromFiles(files) {
  const r = dom.svgEl.getBoundingClientRect();
  const centerX = round1((-state.panX + r.width / 2) / state.zoom);
  const centerY = round1((-state.panY + r.height / 2) / state.zoom);

  Array.from(files).forEach((file, idx) => {
    const reader = new FileReader();
    reader.onload = () => {
      const imgObj = new Image();
      imgObj.onload = () => {
        const res = compressImageForSync(imgObj, reader.result, file.type, 680000);
        if (res.dataUrl.length > 920000) {
          showToast('⚠️ 画像サイズが大きすぎるため保存できません。もう少し軽い画像をお試しください', 4500);
          return;
        }
        recordHistory();
        const w = res.w, h = res.h;
        const initScale = w > 500 ? Math.max(15, Math.round((400 / w) * 100)) : 100;
        const item = {
          id: uid('img'), type: 'image',
          name: file.name.replace(/\.[^.]+$/, '') || '画像',
          dataUrl: res.dataUrl,
          x: round1(centerX + idx * 24), y: round1(centerY + idx * 24),
          w, h, scale: initScale, opacity: 100, saturate: 100, rotate: 0, lod: 'wide', isBase: false
        };
        saveItem(item);
        state.tool = 'select';
        setSelectionIds([item.id]);
        updateSelectionBars(); renderAll(); renderRightPanel(); renderObjectListModal();
        showToast(res.compressed
          ? `画像「${item.name}」を軽量化して追加しました（共有保存対応）`
          : `画像「${item.name}」をオブジェクトとして追加しました`);
      };
      imgObj.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ==================== 複数選択の手動一括種別変換＆分類設定 ====================
function convertSelectedItemsBatch(nextType, nextCategory = null) {
  const targets = state.selectedIds.map(id => state.items[id]).filter(Boolean);
  if (!targets.length) return;
  recordHistory();
  const updated = [];

  targets.forEach(orig => {
    const it = JSON.parse(JSON.stringify(orig));
    if (nextCategory !== null) it.category = nextCategory.trim();

    if (nextType && nextType !== 'keep' && nextType !== it.type) {
      const pts = toArraySafe(it.points);
      const hasLinePts = pts.length >= 2;
      const hasPolyPts = pts.length >= 3;
      const origColor = it.fillColor || it.color || '#1e293b';
      const origWidth = it.width || it.strokeWidth || 4;

      if (nextType === 'rail' && hasLinePts) {
        it.type = 'rail';
        it.railStyleId = it.railStyleId || 'solid';
        it.color = origColor;
        it.width = Math.min(16, Math.max(1, origWidth));
        it.jnr = false; it.doubleLine = false; it.tramTriple = false;
        it.dash = it.dash || '';
        it.name = it.name || it.category || '路線';
      } else if (nextType === 'road' && hasLinePts) {
        it.type = 'road';
        it.roadType = it.roadType || 'local';
        it.color = origColor;
        it.borderColor = it.borderColor || '#475569';
        it.width = Math.min(20, Math.max(1, origWidth));
        it.name = it.name || it.category || '道路';
      } else if (nextType === 'river' && hasLinePts) {
        it.type = 'river';
        it.color = origColor;
        it.width = Math.min(40, Math.max(1, origWidth));
        it.name = it.name || it.category || '河川';
      } else if (nextType === 'boundary' && hasLinePts) {
        it.type = 'boundary';
        it.color = origColor;
        it.width = Math.min(12, Math.max(0.5, origWidth));
        it.dash = it.dash || '';
        it.name = it.name || it.category || '境界線';
      } else if (nextType === 'terrain' && hasPolyPts) {
        it.type = 'terrain';
        it.terrainType = it.terrainType || 'plain';
        delete it.rings;
      } else if (nextType === 'shape' && hasPolyPts) {
        it.type = 'shape';
        it.shapeType = it.shapeType || 'free';
        it.fillColor = it.fillColor || origColor;
        it.fillOpacity = it.fillOpacity ?? 70;
        it.color = it.color || origColor;
        it.strokeWidth = it.strokeWidth ?? 2;
        it.strokeJoin = it.strokeJoin || 'round';
      } else if ((nextType === 'station' || nextType === 'text') && (typeof it.x === 'number' || hasLinePts)) {
        const cx = typeof it.x === 'number' ? it.x : round1(pts.reduce((s, p) => s + p.x, 0) / pts.length);
        const cy = typeof it.y === 'number' ? it.y : round1(pts.reduce((s, p) => s + p.y, 0) / pts.length);
        const txt = it.text || it.name || '名称';
        delete it.points; delete it.rings;
        it.x = cx; it.y = cy;
        if (nextType === 'station') {
          it.type = 'station'; it.name = txt; it.style = it.style || 'circle';
          it.labelPos = it.labelPos || 'right'; it.major = true; it.color = origColor;
          it.fontSize = it.fontSize || 11; it.badges = it.badges || [];
        } else {
          it.type = 'text'; it.text = txt; it.size = it.size || it.fontSize || 14;
          it.color = origColor; it.bold = true; it.halo = true;
        }
      }
    }
    updated.push(it);
  });

  saveItemsBatch(updated);
  updateSelectionBars(); renderAll(); renderRightPanel(); renderObjectListModal();
  showToast(`${updated.length}個の種別・分類を更新しました`);
}

// ==================== オブジェクト一覧パネル（右端ドック・分類フォルダ＆複数G対応） ====================
let objListFolded = false;
function applyObjectListFold() {
  const drawer = document.getElementById('objectListDrawer');
  const arrow = document.getElementById('objListFoldArrow');
  if (drawer) drawer.classList.toggle('hidden', objListFolded);
  if (arrow) arrow.textContent = objListFolded ? '◀' : '▶';
}

const collapsedFolders = {};
let liteObjLimit = 50;

function renderObjectListModal() {
  const body = document.getElementById('objectListBody');
  if (!body) return;

  // 分類プルダウンを最新化
  const catSel = document.getElementById('objFilterCat');
  const prevCat = catSel ? catSel.value : 'all';
  const cats = getAllCategories();
  if (catSel) {
    catSel.innerHTML = `<option value="all">分類: すべて</option><option value="__uncat__">未分類のみ</option>` +
      cats.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    catSel.value = (prevCat === 'all' || prevCat === '__uncat__' || cats.includes(prevCat)) ? prevCat : 'all';
  }

  const filterType = document.getElementById('objFilterType').value;
  const filterCat = catSel ? catSel.value : 'all';
  const kw = document.getElementById('objSearchInput').value.trim().toLowerCase();

  const list = Object.values(state.items).filter(it => {
    if (filterType !== 'all' && it.type !== filterType) return false;
    const catKey = (it.category || '').trim() || '__uncat__';
    if (filterCat !== 'all' && catKey !== filterCat) return false;
    if (kw) {
      const title = getItemDisplayTitle(it).toLowerCase();
      const catStr = (it.category || '').toLowerCase();
      if (!title.includes(kw) && !catStr.includes(kw)) return false;
    }
    return true;
  }).sort((a, b) => {
    const rank = it => (it.type === 'image' && it.isBase) ? -1 : state.layerOrder.indexOf(it.type);
    const rd = rank(b) - rank(a);
    if (rd !== 0) return rd;
    return (b.zIndex || 0) - (a.zIndex || 0);
  });

  const gMap = getGroupBadgeMap();
  const hasGroup = state.selectedIds.some(id => !!state.items[id]?.groupId);
  document.getElementById('objListSelInfo').textContent = `${state.selectedIds.length}個選択中`;
  document.getElementById('objListUngroupBtn')?.classList.toggle('hidden', !hasGroup);
  document.getElementById('objListRegroupBtn')?.classList.toggle('hidden', !canRegroupSelection());

  body.innerHTML = '';
  if (!list.length) { body.innerHTML = `<div class="text-center text-slate-400 py-8">該当するオブジェクトがありません</div>`; return; }

  // 会社・分類ごとのフォルダにグループ化
  const folders = {};
  list.forEach(it => {
    const key = (it.category || '').trim() || '__uncat__';
    if (!folders[key]) folders[key] = [];
    folders[key].push(it);
  });
  const folderKeys = Object.keys(folders).sort((a, b) => {
    if (a === '__uncat__') return 1;
    if (b === '__uncat__') return -1;
    return a.localeCompare(b, 'ja');
  });

  const lite = isLiteMode();
  let renderedCount = 0;
  let totalVisibleCount = 0;
  folderKeys.forEach(k => { if (!collapsedFolders[k]) totalVisibleCount += folders[k].length; });

  const frag = document.createDocumentFragment();
  folderKeys.forEach(key => {
    const members = folders[key];
    const label = key === '__uncat__' ? '未分類' : key;
    const isHidden = !!state.hiddenCategories[key];
    const isCollapsed = !!collapsedFolders[key];
    if (lite && renderedCount >= liteObjLimit) return;

    const header = document.createElement('div');
    header.className = 'flex items-center justify-between gap-1 px-2 py-1 mt-1 rounded-lg bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-700';
    header.innerHTML = `
      <button type="button" class="fld-toggle flex items-center gap-1 min-w-0 flex-1 text-left">
        <span class="text-[9px]">${isCollapsed ? '▶' : '▼'}</span>
        <span class="truncate">${esc(label)}</span>
        <span class="text-slate-400 font-normal">(${members.length})</span>
      </button>
      <div class="flex items-center gap-1 shrink-0">
        <button type="button" class="fld-sel px-1.5 py-0.5 rounded bg-indigo-100 hover:bg-indigo-200 text-indigo-800 text-[9px] font-bold">まとめて選択</button>
        <button type="button" class="fld-vis px-1.5 py-0.5 rounded ${isHidden ? 'bg-slate-300 text-slate-600' : 'bg-white border border-slate-300 text-slate-700'} text-[10px]" title="この分類の表示切替">${isHidden ? '🙈' : '👁'}</button>
      </div>`;

    header.querySelector('.fld-toggle').onclick = () => {
      collapsedFolders[key] = !collapsedFolders[key];
      renderObjectListModal();
    };
    header.querySelector('.fld-sel').onclick = () => {
      state.tool = 'select';
      setSelectionIds(members.map(m => m.id));
      updateSelectionBars(); renderAll(); renderRightPanel(); renderObjectListModal();
      showToast(`「${label}」の${members.length}個を選択しました`);
    };
    header.querySelector('.fld-vis').onclick = () => {
      state.hiddenCategories[key] = !state.hiddenCategories[key];
      renderAll(); renderObjectListModal();
    };
    frag.appendChild(header);

    if (isCollapsed) return;

    for (const it of members) {
      if (lite && renderedCount >= liteObjLimit) break;
      renderedCount++;
      const checked = isItemSelected(it.id);
      const curName = it.type === 'text' ? (it.text || '') : (it.name || '');
      const ph = getItemDisplayTitle(it);
      const gInfo = it.groupId ? gMap[it.groupId] : null;
      const row = document.createElement('div');
      row.className = `flex items-center gap-1 px-1.5 py-1 ml-1.5 rounded-lg border ${checked ? 'bg-indigo-50 border-indigo-400' : 'bg-white border-slate-200'} ${isHidden ? 'opacity-50' : ''}`;
      if (lite) {
        row.innerHTML = `
          <input type="checkbox" class="obj-list-cb accent-indigo-600 shrink-0" ${checked ? 'checked' : ''}/>
          <span class="px-1 py-0.5 rounded ${it.type === 'image' && it.isBase ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'} text-[9px] font-bold shrink-0">${it.type === 'image' && it.isBase ? '下地' : (LAYER_LABELS[it.type] || it.type).slice(0, 2)}</span>
          <span class="flex-1 min-w-0 truncate font-semibold text-slate-800 text-[11px] py-0.5">${esc(curName || ph)}</span>
          ${gInfo ? `<span class="px-1 py-0.5 rounded ${gInfo.cls} text-[8px] font-bold shrink-0">${gInfo.label}</span>` : ''}
          <button type="button" class="obj-focus-btn px-1.5 py-0.5 rounded bg-slate-100 hover:bg-indigo-100 text-[10px] font-semibold shrink-0">選択</button>`;
      } else {
        row.innerHTML = `
          <input type="checkbox" class="obj-list-cb accent-indigo-600 shrink-0" ${checked ? 'checked' : ''}/>
          <span class="px-1 py-0.5 rounded ${it.type === 'image' && it.isBase ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'} text-[9px] font-bold shrink-0">${it.type === 'image' && it.isBase ? '下地' : (LAYER_LABELS[it.type] || it.type).slice(0, 2)}</span>
          <div class="flex items-center gap-0.5 flex-1 min-w-0 bg-slate-50/70 focus-within:bg-white border border-slate-200 focus-within:border-indigo-400 rounded px-1">
            <span class="text-[10px] shrink-0 opacity-70" title="タップして名前を変更">✏️</span>
            <input type="text" class="obj-name-input w-full min-w-0 bg-transparent py-0.5 font-semibold text-slate-800 text-[11px] focus:outline-none" value="${esc(curName)}" placeholder="${esc(ph)}"/>
          </div>
          ${gInfo ? `<span class="px-1 py-0.5 rounded ${gInfo.cls} text-[8px] font-bold shrink-0">${gInfo.label}</span>` : ''}
          <button type="button" class="obj-focus-btn px-1.5 py-0.5 rounded bg-slate-100 hover:bg-indigo-100 text-[10px] font-semibold shrink-0">選択</button>`;
      }

      row.querySelector('.obj-list-cb').onchange = () => {
        state.tool = 'select'; selectWithGroupAwareness(it.id, true);
        updateSelectionBars(); renderAll(); renderRightPanel(); renderObjectListModal();
      };
      const nameInp = row.querySelector('.obj-name-input');
      if (nameInp) {
        nameInp.onchange = e => {
          const val = e.target.value, latest = state.items[it.id];
          if (!latest) return;
          recordHistory();
          if (latest.type === 'text') saveItem({ ...latest, text: val });
          else saveItem({ ...latest, name: val });
          if (state.selectedId === it.id) renderRightPanel();
        };
      }
      row.querySelector('.obj-focus-btn').onclick = () => {
        state.tool = 'select'; selectWithGroupAwareness(it.id, false);
        updateSelectionBars(); renderAll(); renderRightPanel(); renderObjectListModal();
      };
      frag.appendChild(row);
    }
  });
  if (lite && renderedCount < totalVisibleCount) {
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'w-full mt-2 py-2 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-300 text-indigo-800 font-bold text-[11px]';
    moreBtn.textContent = `さらに50件を表示（残り ${totalVisibleCount - renderedCount} 件）`;
    moreBtn.onclick = () => { liteObjLimit += 50; renderObjectListModal(); };
    frag.appendChild(moreBtn);
  }
  body.appendChild(frag);
}

// ==================== レイヤー順・下絵リスト ====================
let layerOrderContainer = null;
export function renderLayerOrderUI() {
  if (!layerOrderContainer) {
    const firstToggle = document.querySelector('.layer-toggle');
    if (!firstToggle) return;
    const grid = firstToggle.closest('.grid'); if (!grid) return;
    const gridToggle = document.getElementById('gridToggle'), gridLabel = gridToggle ? gridToggle.closest('label') : null;
    layerOrderContainer = document.createElement('div');
    layerOrderContainer.className = 'space-y-1';
    grid.parentNode.insertBefore(layerOrderContainer, grid);
    if (gridLabel) {
      gridLabel.className = 'flex items-center gap-2 p-2 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer mt-1.5';
      grid.parentNode.insertBefore(gridLabel, grid);
    }
    grid.remove();
  }
  const topToBottom = [...state.layerOrder].reverse();
  layerOrderContainer.innerHTML = `<div class="text-[10px] text-slate-400 mb-1">▲で手前（上）へ／▼で奥（下）へ移動</div>`;
  topToBottom.forEach((id, dispIdx) => {
    const row = document.createElement('div');
    row.className = 'flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200';
    row.innerHTML = `
      <label class="flex items-center gap-1.5 flex-1 min-w-0 cursor-pointer">
        <input type="checkbox" class="dyn-layer-toggle accent-indigo-600" data-layer="${id}" ${state.layers[id] ? 'checked' : ''}/>
        <span class="truncate font-medium ${id === 'baseimage' ? 'text-indigo-700 font-bold' : 'text-slate-700'}">${LAYER_LABELS[id] || id}</span>
      </label>
      <div class="flex items-center gap-0.5 shrink-0">
        <button type="button" class="lyr-up px-1.5 py-0.5 rounded bg-white border border-slate-200 hover:bg-indigo-50 text-[10px] font-bold ${dispIdx === 0 ? 'opacity-30 pointer-events-none' : ''}">▲</button>
        <button type="button" class="lyr-dn px-1.5 py-0.5 rounded bg-white border border-slate-200 hover:bg-indigo-50 text-[10px] font-bold ${dispIdx === topToBottom.length - 1 ? 'opacity-30 pointer-events-none' : ''}">▼</button>
      </div>`;
    row.querySelector('.dyn-layer-toggle').onchange = e => { state.layers[id] = e.target.checked; renderAll(); };
    row.querySelector('.lyr-up').onclick = () => {
      const idx = state.layerOrder.indexOf(id);
      if (idx < state.layerOrder.length - 1) { [state.layerOrder[idx], state.layerOrder[idx + 1]] = [state.layerOrder[idx + 1], state.layerOrder[idx]]; applyLayerOrder(); renderLayerOrderUI(); saveMeta(); }
    };
    row.querySelector('.lyr-dn').onclick = () => {
      const idx = state.layerOrder.indexOf(id);
      if (idx > 0) { [state.layerOrder[idx], state.layerOrder[idx - 1]] = [state.layerOrder[idx - 1], state.layerOrder[idx]]; applyLayerOrder(); renderLayerOrderUI(); saveMeta(); }
    };
    layerOrderContainer.appendChild(row);
  });
}

export function renderBaseImageList() {
  const list = document.getElementById('baseImageList'); if (!list) return;
  list.innerHTML = '';
  state.baseImages.forEach((img, idx) => {
    const row = document.createElement('div');
    row.className = `flex items-center gap-1 p-1.5 rounded-lg border text-[11px] ${img.id===state.selectedBaseId?'bg-indigo-50 border-indigo-400 font-bold':'bg-white border-slate-200'}`;
    row.innerHTML = `<input type="checkbox" ${img.visible?'checked':''} class="base-vis accent-indigo-600"/><span class="flex-1 truncate cursor-pointer base-sel">${esc(img.name)}</span><button class="base-up px-1">▲</button><button class="base-dn px-1">▼</button><button class="base-del px-1 text-rose-600">✕</button>`;
    row.querySelector('.base-vis').onchange = e => { img.visible = e.target.checked; renderBaseImages(); saveMeta(); };
    row.querySelector('.base-sel').onclick = () => { state.selectedBaseId = img.id; renderBaseImageList(); syncBaseEditorInputs(); };
    row.querySelector('.base-up').onclick = () => { if (idx > 0) { [state.baseImages[idx-1], state.baseImages[idx]] = [state.baseImages[idx], state.baseImages[idx-1]]; renderBaseImages(); renderBaseImageList(); saveMeta(); } };
    row.querySelector('.base-dn').onclick = () => { if (idx < state.baseImages.length - 1) { [state.baseImages[idx+1], state.baseImages[idx]] = [state.baseImages[idx], state.baseImages[idx+1]]; renderBaseImages(); renderBaseImageList(); saveMeta(); } };
    row.querySelector('.base-del').onclick = () => { state.baseImages.splice(idx, 1); if (state.selectedBaseId === img.id) state.selectedBaseId = state.baseImages[0]?.id || null; renderBaseImages(); renderBaseImageList(); syncBaseEditorInputs(); saveMeta(); };
    list.appendChild(row);
  });
  syncBaseEditorInputs();
}

export function syncBaseEditorInputs() {
  const ed = document.getElementById('selectedBaseEditor'), img = state.baseImages.find(b => b.id === state.selectedBaseId);
  if (!ed) return;
  if (!img) { ed.classList.add('hidden'); return; }
  ed.classList.remove('hidden'); document.getElementById('selBaseName').textContent = img.name;
  document.getElementById('baseScaleSlider').value = img.scale; document.getElementById('baseScaleVal').textContent = `${img.scale}%`;
  document.getElementById('baseXInput').value = img.x; document.getElementById('baseYInput').value = img.y;
  document.getElementById('baseOpacitySlider').value = img.opacity; document.getElementById('baseOpacityVal').textContent = `${img.opacity}%`;
  document.getElementById('baseSaturateSlider').value = img.saturate; document.getElementById('baseSaturateVal').textContent = `${img.saturate}%`;
}

// ==================== 共通フォーム部品 ====================
function renderColorControl(id, label, value) {
  const hex = normalizeHex(value) || '#1e293b';
  return `
    <div class="block">
      <span class="text-slate-500 text-[11px]">${label}</span>
      <div class="flex items-center gap-1 mt-0.5">
        <input id="${id}" type="color" value="${hex}" class="w-8 h-8 rounded border border-slate-300 cursor-pointer shrink-0 p-0.5 bg-white"/>
        <input id="${id}_hex" type="text" value="${hex.toUpperCase()}" maxlength="7" spellcheck="false" class="w-full min-w-0 px-1.5 py-1 border border-slate-300 rounded-lg font-mono text-[11px] bg-white uppercase"/>
        <button type="button" id="${id}_drop" title="スポイトで色を取得" class="w-8 h-8 rounded-lg border border-slate-300 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-400 flex items-center justify-center shrink-0 text-slate-600">
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 5l-3-3-3 3 3 3 3-3z"/><path d="M14 7L4 17v3h3L17 10"/><path d="M11 4l9 9"/></svg>
        </button>
      </div>
    </div>`;
}

function bindColorControl(id, onChange) {
  const picker = document.getElementById(id), hexIn = document.getElementById(`${id}_hex`), dropBtn = document.getElementById(`${id}_drop`);
  if (!picker || !hexIn || !dropBtn) return;
  const apply = (val) => { const norm = normalizeHex(val); if (!norm) return; picker.value = norm; hexIn.value = norm.toUpperCase(); onChange(norm); };
  picker.oninput = e => apply(e.target.value);
  hexIn.onchange = e => { const norm = normalizeHex(e.target.value); if (norm) apply(norm); else hexIn.value = picker.value.toUpperCase(); };
  dropBtn.onclick = async () => {
    if ('EyeDropper' in window) {
      try { const res = await new window.EyeDropper().open(); if (res?.sRGBHex) { apply(res.sRGBHex); showToast(`色 ${res.sRGBHex.toUpperCase()} を取得しました`); } return; } catch (e) { return; }
    }
    state.eyedropperCallback = (hex) => { apply(hex); state.eyedropperCallback = null; syncCanvasPointerMode(); showToast(`色 ${hex.toUpperCase()} をコピーしました`); };
    syncCanvasPointerMode();
    if (window.innerWidth < 768) closeMobilePanel();
    showToast('地図上の線・駅・文字をタップして色を吸い取ってください', 3500);
  };
}

export function pickColorFromItem(it) {
  if (!it) return null;
  if (it.type === 'shape' && it.fillColor) return normalizeHex(it.fillColor);
  if (it.color) return normalizeHex(it.color);
  if (it.type === 'terrain') return normalizeHex((TERRAIN_TYPES[it.terrainType] || TERRAIN_TYPES.plain).color);
  return null;
}

function renderRangeNumber(id, label, value, min, max, step = 1, unit = 'px', inputMax = max) {
  const numVal = Number(value ?? min), sliderVal = Math.max(min, Math.min(max, numVal));
  return `
    <div class="block">
      <div class="flex items-center justify-between gap-1 text-slate-500 text-[11px]">
        <span>${label}</span>
        <div class="flex items-center gap-0.5">
          <input id="${id}_num" type="number" min="${min}" max="${inputMax}" step="${step}" value="${numVal}" class="w-16 px-1.5 py-0.5 border border-slate-300 rounded text-right font-mono text-[11px] bg-white text-slate-800"/>
          <span class="text-[10px] text-slate-400">${unit}</span>
        </div>
      </div>
      <input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${sliderVal}" class="w-full mt-1 accent-indigo-600"/>
    </div>`;
}

function bindRangeNumber(id, min, max, step, onChange, inputMax = max) {
  const rangeEl = document.getElementById(id), numEl = document.getElementById(`${id}_num`);
  if (!rangeEl || !numEl) return;
  const dec = step < 0.1 ? 2 : (step < 1 ? 1 : 0);
  const mult = 10 ** dec;
  const roundStep = v => Math.round(v * mult) / mult;
  rangeEl.oninput = e => { const v = roundStep(+e.target.value); numEl.value = v; onChange(v); };
  numEl.oninput = e => {
    if (e.target.value === '' || e.target.value === '-') return;
    const raw = +e.target.value; if (isNaN(raw)) return;
    const v = roundStep(Math.max(min, Math.min(inputMax, raw)));
    rangeEl.value = Math.max(min, Math.min(max, v)); onChange(v);
  };
  numEl.onblur = () => {
    const raw = +numEl.value, v = isNaN(raw) ? min : roundStep(Math.max(min, Math.min(inputMax, raw)));
    numEl.value = v; rangeEl.value = Math.max(min, Math.min(max, v)); onChange(v);
  };
}

function getMetricScale() {
  return state.unitMode !== 'px' ? (Number(state.metersPerPx) || 1) : 1;
}
function getMetricUnit() {
  return state.unitMode !== 'px' ? 'm' : 'px';
}
function pxToUnitDisp(pxVal, digits = 2) {
  const m = 10 ** digits;
  return Math.round(Number(pxVal || 0) * getMetricScale() * m) / m;
}
function unitDispToPx(dispVal) {
  const sc = getMetricScale();
  return Math.round((Number(dispVal || 0) / (sc > 0 ? sc : 1)) * 100) / 100;
}
function getMetricStep(stepPx) {
  const raw = stepPx * getMetricScale();
  if (raw < 0.1) return 0.05;
  if (raw < 1) return Math.round(raw * 10) / 10;
  return Math.round(raw * 10) / 10;
}
function renderMetricRange(id, label, pxVal, minPx, maxPx, stepPx = 1, inputMaxPx = maxPx, showRangeInLabel = false) {
  const sc = getMetricScale();
  const unit = getMetricUnit();
  const dMin = Math.round(minPx * sc * 100) / 100;
  const dMax = Math.round(maxPx * sc * 100) / 100;
  const dInMax = Math.round(inputMaxPx * sc * 100) / 100;
  const dStep = getMetricStep(stepPx);
  const dVal = pxToUnitDisp(pxVal, dStep < 0.1 ? 2 : (dStep < 1 ? 1 : 0));
  const fullLabel = showRangeInLabel ? `${label}（${dMin}〜${dMax}${unit}）` : label;
  return renderRangeNumber(id, fullLabel, dVal, dMin, dMax, dStep, unit, dInMax);
}
function bindMetricRange(id, minPx, maxPx, stepPx, onChangePx, inputMaxPx = maxPx) {
  const sc = getMetricScale();
  const dMin = Math.round(minPx * sc * 100) / 100;
  const dMax = Math.round(maxPx * sc * 100) / 100;
  const dInMax = Math.round(inputMaxPx * sc * 100) / 100;
  const dStep = getMetricStep(stepPx);
  bindRangeNumber(id, dMin, dMax, dStep, dispV => {
    const px = Math.max(minPx, Math.min(inputMaxPx, unitDispToPx(dispV)));
    onChangePx(px);
  }, dInMax);
}

function moveZOrder(it, dir) {
  if (!it) return;
  const same = Object.values(state.items)
    .filter(x => x.type === it.type && (it.type !== 'image' || !!x.isBase === !!it.isBase))
    .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
  const idx = same.findIndex(x => x.id === it.id);
  if (idx === -1 || same.length < 2) return;
  recordHistory();
  const [target] = same.splice(idx, 1);
  if (dir === 'front') same.push(target);
  else if (dir === 'back') same.unshift(target);
  else if (dir === 'forward') same.splice(Math.min(same.length, idx + 1), 0, target);
  else if (dir === 'backward') same.splice(Math.max(0, idx - 1), 0, target);
  const updated = same.map((item, i) => ({ ...item, zIndex: i }));
  updated.forEach(u => { state.items[u.id] = u; });
  saveItemsBatch(updated);
  renderAll();
  renderObjectListModal();
  renderRightPanel();
  showToast(`${{ front: '最前面', forward: '1つ前面', backward: '1つ背面', back: '最背面' }[dir]}へ移動しました`);
}

function renderZOrderButtons() {
  return `
    <div class="block pt-1">
      <span class="text-slate-500 text-[11px]">重なり順（同じレイヤー内）</span>
      <div class="grid grid-cols-4 gap-1 mt-0.5">
        <button type="button" id="zFrontBtn" class="py-1 rounded border bg-slate-50 hover:bg-indigo-50 text-[10px] font-bold">最前面</button>
        <button type="button" id="zForwardBtn" class="py-1 rounded border bg-slate-50 hover:bg-indigo-50 text-[10px] font-bold">前面へ</button>
        <button type="button" id="zBackwardBtn" class="py-1 rounded border bg-slate-50 hover:bg-indigo-50 text-[10px] font-bold">背面へ</button>
        <button type="button" id="zBackBtn" class="py-1 rounded border bg-slate-50 hover:bg-indigo-50 text-[10px] font-bold">最背面</button>
      </div>
    </div>`;
}

function renderLodSelect(id, val = 'wide') {
  return `<label class="block"><span class="text-slate-500 text-[11px]">ズーム表示ランク</span><select id="${id}" class="w-full mt-0.5 px-2 py-1 border rounded-lg bg-white text-[11px]"><option value="wide" ${val==='wide'?'selected':''}>広域（常に表示）</option><option value="mid" ${val==='mid'?'selected':''}>中域（70%以上で表示）</option><option value="detail" ${val==='detail'?'selected':''}>詳細（140%以上で表示）</option></select></label>`;
}

function renderLineLabelSection(prefix, obj) {
  const unit = getMetricUnit();
  const curDisp = pxToUnitDisp(obj.labelSize || 11, 1);
  return `
    <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
      <label class="flex items-center gap-2 cursor-pointer font-semibold text-slate-700"><input id="${prefix}_showLabel" type="checkbox" ${obj.showLabel?'checked':''} class="accent-indigo-600"/><span>線沿いに名称を表示</span></label>
      <div id="${prefix}_lblBox" class="${obj.showLabel?'':'hidden'} grid grid-cols-2 gap-1.5 pt-1">
        <label class="block"><span class="text-slate-500 text-[10px]">文字サイズ (<span id="${prefix}_ls_v">${curDisp}</span>${unit})</span><input id="${prefix}_labelSize" type="range" min="6" max="36" step="0.5" value="${obj.labelSize||11}" class="w-full accent-indigo-600"/></label>
        <label class="block"><span class="text-slate-500 text-[10px]">位置 (<span id="${prefix}_lp_v">${obj.labelPosPct||50}</span>%)</span><input id="${prefix}_labelPosPct" type="range" min="10" max="90" value="${obj.labelPosPct||50}" class="w-full accent-indigo-600"/></label>
      </div>
    </div>`;
}

function bindLineLabelSection(prefix, obj, onPatch) {
  const cb = document.getElementById(`${prefix}_showLabel`), box = document.getElementById(`${prefix}_lblBox`);
  const sz = document.getElementById(`${prefix}_labelSize`), pos = document.getElementById(`${prefix}_labelPosPct`);
  if (!cb) return;
  cb.onchange = e => { const v = e.target.checked; box.classList.toggle('hidden', !v); onPatch({ showLabel: v }); };
  sz.oninput = e => { const v = +e.target.value; document.getElementById(`${prefix}_ls_v`).textContent = pxToUnitDisp(v, 1); onPatch({ labelSize: v }); };
  pos.oninput = e => { const v = +e.target.value; document.getElementById(`${prefix}_lp_v`).textContent = v; onPatch({ labelPosPct: v }); };
}

function renderFontSelect(id, currentFontId) {
  return `<select id="${id}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg bg-white text-[11px]">${FONT_OPTIONS.map(f => `<option value="${f.id}" ${currentFontId===f.id?'selected':''}>${esc(f.label)}</option>`).join('')}</select>`;
}
const EXTRA_RAIL_STYLES = [
  { id: 'private_mapple_double', label: '私鉄（マップル風・細二重線）', jnr: false, doubleLine: true, tramTriple: false, sleepers: false, dash: '', color: '#1e293b', width: 3.2 },
  { id: 'private_mapple_sleeper', label: '私鉄（マップル風・ケバ線／枕木付）', jnr: false, doubleLine: false, tramTriple: false, sleepers: true, dash: '', color: '#1e293b', width: 2.2 },
  { id: 'subway_pink_alt', label: '地下鉄（マップル風・ピンク交互）', jnr: true, doubleLine: false, tramTriple: false, sleepers: false, dash: '', color: '#db2777', width: 3.8 },
  { id: 'subway_blue_alt', label: '地下鉄（マップル風・水色交互）', jnr: true, doubleLine: false, tramTriple: false, sleepers: false, dash: '', color: '#0284c7', width: 3.8 },
  { id: 'subway_solid_red', label: '地下鉄・詳細図（赤・実線）', jnr: false, doubleLine: false, tramTriple: false, sleepers: false, dash: '', color: '#dc2626', width: 3.2 },
  { id: 'subway_solid_magenta', label: '地下鉄・詳細図（赤紫・実線）', jnr: false, doubleLine: false, tramTriple: false, sleepers: false, dash: '', color: '#a21caf', width: 3.2 }
];

function getAllRailStyles() {
  const baseIds = new Set(RAIL_STYLES.map(s => s.id));
  return [...RAIL_STYLES, ...EXTRA_RAIL_STYLES.filter(s => !baseIds.has(s.id))];
}

function detectRailStyleIdEx(obj) {
  if (obj?.railStyleId && EXTRA_RAIL_STYLES.some(s => s.id === obj.railStyleId)) {
    return obj.railStyleId;
  }
  if (obj?.sleepers) return 'private_mapple_sleeper';
  return detectRailStyleId(obj);
}

function getRailStylePatchEx(styleId, isDraft = false) {
  const extra = EXTRA_RAIL_STYLES.find(s => s.id === styleId);
  if (extra) {
    return {
      railStyleId: extra.id,
      jnr: extra.jnr,
      doubleLine: extra.doubleLine,
      tramTriple: extra.tramTriple,
      sleepers: extra.sleepers,
      dash: extra.dash,
      color: extra.color,
      width: extra.width
    };
  }
  return { ...getRailStylePatch(styleId, isDraft), sleepers: false };
}

function renderRailStyleSelect(id, currentStyleId) {
  const all = getAllRailStyles();
  return `<label class="block"><span class="text-slate-500 text-[11px]">線路の表示種類</span><select id="${id}" class="w-full mt-0.5 px-2 py-1.5 border border-indigo-300 rounded-lg bg-white text-[11px] font-semibold">${all.map(s => `<option value="${s.id}" ${currentStyleId===s.id?'selected':''}>${esc(s.label)}</option>`).join('')}</select></label>`;
}
const EXTRA_ROAD_PRESETS = [
  { id: 'ramp_exp', label: '高速ランプ（1車線・IC用）', roadType: 'ramp', color: '#2da46e', borderColor: '#166534', width: 3.6, lod: 'wide', oneWay: true },
  { id: 'ramp_urban', label: '都市高速・首都高ランプ（1車線）', roadType: 'ramp', color: '#0284c7', borderColor: '#075985', width: 3.4, lod: 'wide', oneWay: true },
  { id: 'local_1lane', label: '一般道・細道（1車線）', roadType: 'local_1lane', color: '#ffffff', borderColor: '#64748b', width: 2.8, lod: 'detail', oneWay: false },
  { id: 'max_mapple_exp', label: 'MAXマップル・高速道路（青緑）', roadType: 'expressway', color: '#288578', borderColor: '#134e4a', width: 7, lod: 'wide', oneWay: false },
  { id: 'max_mapple_nat', label: 'MAXマップル・国道（赤えんじ）', roadType: 'national', color: '#c83748', borderColor: '#5c1922', width: 5.5, lod: 'wide', oneWay: false },
  { id: 'max_mapple_pref', label: 'MAXマップル・主要地方道（黄）', roadType: 'prefectural', color: '#f6d34a', borderColor: '#64748b', width: 4.5, lod: 'mid', oneWay: false },
  { id: 'max_mapple_local', label: 'MAXマップル・一般道（白）', roadType: 'local', color: '#ffffff', borderColor: '#64748b', width: 3.4, lod: 'detail', oneWay: false }
];

function getAllRoadPresets() {
  const baseIds = new Set(ROAD_PRESETS.map(r => r.id));
  return [...ROAD_PRESETS, ...EXTRA_ROAD_PRESETS.filter(r => !baseIds.has(r.id))];
}

function detectRoadPresetId(obj) {
  if (obj?.roadPresetId) return obj.roadPresetId;
  if (obj?.roadType === 'ramp') {
    return normalizeHex(obj.color) === '#0284c7' ? 'ramp_urban' : 'ramp_exp';
  }
  if (obj?.roadType === 'local_1lane') return 'local_1lane';
  return obj?.roadType || 'expressway';
}

function getRoadKindTag(it) {
  if (!it) return '線';
  if (it.type === 'rail') return '鉄道';
  if (it.type === 'river') return '河川・水路';
  if (it.roadType === 'expressway') return '高速道路';
  if (it.roadType === 'ramp') return 'ICランプ(1車線)';
  if (it.roadType === 'national') return '国道';
  if (it.roadType === 'prefectural') return '県道・主要道';
  if (it.roadType === 'local_1lane') return '1車線細道';
  return '一般道';
}

function renderCrossingsSection(it) {
  if (isLiteMode()) return '';
  const crossings = findAllCrossingsForItem(it.id);
  const crossListHtml = crossings.length
    ? crossings.map((c, ci) => {
        const isOvp = !!c.overpass;
        let statusTxt = '平面交差';
        if (isOvp) {
          const br = c.overpass.bridge ? '・橋' : '';
          const un = c.overpass.underpass ? '・地下' : '';
          statusTxt = c.overpass.topId === it.id
            ? `⬆️ 上${br}${un}`
            : `⬇️ 下（${esc(getItemDisplayTitle(c.roadB))}が上${br}）`;
        }
        return `<button type="button" class="s-road-cross-btn w-full flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg border ${isOvp ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-white border-slate-200 text-slate-700'} hover:border-indigo-400 text-[10px] text-left" data-ci="${ci}">
          <span class="truncate font-semibold">× ${esc(getItemDisplayTitle(c.roadB))} <span class="text-slate-400 font-normal">(${getRoadKindTag(c.roadB)})</span></span>
          <span class="shrink-0 font-bold ${isOvp ? 'text-emerald-700' : 'text-indigo-600'}">${statusTxt}</span>
        </button>`;
      }).join('')
    : '<div class="text-[10px] text-slate-400">他の道路・鉄道・河川との交差はありません</div>';

  const showBatch = crossings.length > 0 && (it.type === 'rail' || it.roadType === 'expressway' || it.roadType === 'ramp');
  return `
    <div class="p-2 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-1.5">
      <div class="flex items-center justify-between gap-1">
        <span class="text-[11px] font-bold text-indigo-900">🌉 立体交差・橋（${crossings.length}件）</span>
        <span class="text-[9px] text-indigo-700">地図上の「＋ / ⇅ / 橋」でも変更可</span>
      </div>
      <div class="space-y-1 max-h-32 overflow-y-auto">${crossListHtml}</div>
      ${showBatch ? `<button type="button" id="s_itemAllOverpassBtn" class="w-full py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px]">⚡ 交差点をすべて上（高架・川は橋）にする</button>` : ''}
    </div>`;
}

function bindCrossingsSection(it) {
  if (isLiteMode()) return;
  const crossings = findAllCrossingsForItem(it.id);
  document.querySelectorAll('.s-road-cross-btn').forEach(btn => {
    btn.onclick = () => {
      const c = crossings[+btn.dataset.ci];
      if (c) openCrossingModal(c.roadA.id, c.roadB.id, c.x, c.y);
    };
  });
  const batchBtn = document.getElementById('s_itemAllOverpassBtn');
  if (batchBtn) batchBtn.onclick = () => applyAllOverpassesForExpressway(it.id);
}

function renderTunnelSection(it) {
  if (isLiteMode()) return '';
  const pts = toArraySafe(it.points);
  const n = pts.length;
  const tunnels = normalizeTunnels(it);
  const listHtml = tunnels.length
    ? tunnels.map((t, idx) => `
        <div class="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-white border border-slate-200 text-[10px]">
          <span class="font-bold text-slate-800">頂点 ${t.from + 1} → ${t.to + 1} <span class="ml-1 px-1.5 py-0.5 rounded ${t.kind === 'underpass' ? 'bg-sky-100 text-sky-800' : 'bg-slate-200 text-slate-700'} text-[9px]">${t.kind === 'underpass' ? 'アンダーパス' : 'トンネル'}</span></span>
          <button type="button" class="s-tun-del px-1.5 py-0.5 rounded text-rose-600 hover:bg-rose-50 font-bold" data-ti="${idx}">✕</button>
        </div>`).join('')
    : '<div class="text-[10px] text-slate-400">区間は未設定です（地図上の頂点番号 1, 2, 3… を参照）</div>';

  const fromOpts = n >= 2 ? Array.from({ length: n - 1 }, (_, i) => `<option value="${i}">頂点 ${i + 1}</option>`).join('') : '';
  const toOpts = n >= 2 ? Array.from({ length: n - 1 }, (_, i) => `<option value="${i + 1}" ${i === 0 ? 'selected' : ''}>頂点 ${i + 2}</option>`).join('') : '';

  return `
    <div class="p-2 rounded-xl bg-slate-100/80 border border-slate-300 space-y-1.5">
      <div class="flex items-center justify-between gap-1">
        <span class="text-[11px] font-bold text-slate-800">🕳️ トンネル・アンダーパス（頂点間）</span>
        <span class="text-[9px] text-slate-500">頂点数: ${n}</span>
      </div>
      <div class="space-y-1 max-h-28 overflow-y-auto">${listHtml}</div>
      ${n >= 2 ? `
        <div class="pt-1 border-t border-slate-200 space-y-1.5">
          <div class="grid grid-cols-2 gap-1.5">
            <label class="block"><span class="text-[9px] text-slate-500">開始頂点</span><select id="s_tun_from" class="w-full px-1.5 py-1 border border-slate-300 rounded-lg bg-white text-[10px] font-semibold">${fromOpts}</select></label>
            <label class="block"><span class="text-[9px] text-slate-500">終了頂点</span><select id="s_tun_to" class="w-full px-1.5 py-1 border border-slate-300 rounded-lg bg-white text-[10px] font-semibold">${toOpts}</select></label>
          </div>
          <div class="flex gap-1.5">
            <select id="s_tun_kind" class="flex-1 min-w-0 px-1.5 py-1 border border-slate-300 rounded-lg bg-white text-[10px] font-semibold">
              <option value="tunnel">トンネル（坑口 ）（ 付）</option>
              <option value="underpass">アンダーパス（地下道 ][ 付）</option>
            </select>
            <button type="button" id="s_tun_add" class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold text-[10px] shrink-0">＋ 追加</button>
          </div>
        </div>` : '<div class="text-[10px] text-slate-400">頂点が2点以上必要です</div>'}
    </div>`;
}

function bindTunnelSection(it, patch) {
  if (isLiteMode()) return;
  const cur = state.items[it.id];
  if (!cur) return;
  const fromEl = document.getElementById('s_tun_from');
  const toEl = document.getElementById('s_tun_to');
  if (fromEl && toEl) {
    fromEl.onchange = () => {
      const f = +fromEl.value;
      if (+toEl.value <= f) toEl.value = String(f + 1);
    };
  }
  const addBtn = document.getElementById('s_tun_add');
  if (addBtn && fromEl && toEl) {
    addBtn.onclick = () => {
      if (!requireEditUnlocked()) return;
      const f = +fromEl.value, to = +toEl.value;
      if (f >= to) { showToast('終了頂点は開始頂点より後を選んでください'); return; }
      const kind = document.getElementById('s_tun_kind')?.value === 'underpass' ? 'underpass' : 'tunnel';
      const next = [...normalizeTunnels(state.items[it.id])];
      const dup = next.findIndex(x => x.from === f && x.to === to);
      if (dup >= 0) next[dup] = { from: f, to, kind };
      else next.push({ from: f, to, kind });
      recordHistory();
      saveItem({ ...state.items[it.id], tunnels: next });
      renderRightPanel();
      showToast(`頂点 ${f + 1}〜${to + 1} を${kind === 'underpass' ? 'アンダーパス' : 'トンネル'}に設定しました`);
    };
  }
  document.querySelectorAll('.s-tun-del').forEach(btn => {
    btn.onclick = () => {
      if (!requireEditUnlocked()) return;
      const idx = +btn.dataset.ti;
      const next = [...normalizeTunnels(state.items[it.id])];
      next.splice(idx, 1);
      recordHistory();
      saveItem({ ...state.items[it.id], tunnels: next });
      renderRightPanel();
      showToast('区間を削除しました');
    };
  });
}

function renderRoadTypeSelect(id, currentPresetId) {
  const all = getAllRoadPresets();
  return `<label class="block"><span class="text-slate-500 text-[11px]">道路の種類（プリセット）</span><select id="${id}" class="w-full mt-0.5 px-2 py-1.5 border border-indigo-300 rounded-lg bg-white text-[11px] font-semibold">${all.map(r => `<option value="${r.id}" ${currentPresetId===r.id?'selected':''}>${esc(r.label)}</option>`).join('')}</select></label>`;
}
function renderShapeTypeSelect(id, currentType) {
  return `<label class="block"><span class="text-slate-500 text-[11px]">図形の種類</span><select id="${id}" class="w-full mt-0.5 px-2 py-1.5 border border-indigo-300 rounded-lg bg-white text-[11px] font-semibold">${SHAPE_TYPES.map(s => `<option value="${s.id}" ${currentType===s.id?'selected':''}>${esc(s.label)}</option>`).join('')}</select></label>`;
}

function renderSymbolPicker(currentId, btnClass) {
  const filtered = state.symbolCat === 'すべて' ? SYMBOLS : SYMBOLS.filter(s => s.cat === state.symbolCat);
  return `
    <div class="space-y-1.5">
      <div class="flex flex-wrap gap-1">${SYMBOL_CATS.map(c => `<button type="button" class="sym-cat-btn px-1.5 py-0.5 rounded text-[10px] font-semibold border ${state.symbolCat===c?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50 text-slate-600 border-slate-200'}" data-cat="${c}">${c}</button>`).join('')}</div>
      <div class="grid grid-cols-4 gap-1 max-h-36 overflow-y-auto p-1 bg-slate-50 rounded-lg border border-slate-200">
        ${filtered.map(s => `<button type="button" class="symbol-card ${btnClass} ${currentId===s.id?'active':''} flex flex-col items-center justify-center p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50" data-sym-id="${s.id}" title="${s.name}"><svg class="w-5 h-5" viewBox="${s.viewBox || '-10 -10 20 20'}">${s.svg}</svg><span class="text-[9px] truncate w-full text-center mt-0.5">${s.name}</span></button>`).join('')}
      </div>
    </div>`;
}

function renderBadgeListEditor(prefix, badges) {
  return `
    <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
      <div class="flex items-center justify-between"><span class="text-[11px] font-bold text-slate-700">駅ナンバリング（複数可）</span><button type="button" id="${prefix}_addBadge" class="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold">＋ 追加</button></div>
      <div class="space-y-1">${badges.map((b, i) => `
        <div class="flex items-center gap-1">
          <input type="text" data-idx="${i}" class="${prefix}-b-code w-16 px-1.5 py-1 border rounded bg-white font-mono text-[11px]" value="${esc(b.code||'')}" placeholder="JC01"/>
          <select data-idx="${i}" class="${prefix}-b-shape px-1 py-1 border rounded bg-white text-[10px]"><option value="square" ${b.shape!=='circle'?'selected':''}>四角</option><option value="circle" ${b.shape==='circle'?'selected':''}>丸</option></select>
          <input type="color" data-idx="${i}" class="${prefix}-b-color w-7 h-7 rounded border p-0.5 bg-white" value="${normalizeHex(b.color)||'#0284c7'}"/>
          <button type="button" data-idx="${i}" class="${prefix}-b-del px-1.5 py-1 text-rose-600 font-bold text-[11px]">✕</button>
        </div>`).join('')}</div>
    </div>`;
}

function bindBadgeListEditor(prefix, badges, onUpdate) {
  const addBtn = document.getElementById(`${prefix}_addBadge`);
  if (addBtn) addBtn.onclick = () => { badges.push({ code: 'JC01', shape: 'square', color: '#0284c7' }); onUpdate(badges, true); };
  document.querySelectorAll(`.${prefix}-b-code`).forEach(el => el.oninput = e => { badges[+e.target.dataset.idx].code = e.target.value; onUpdate(badges, false); });
  document.querySelectorAll(`.${prefix}-b-shape`).forEach(el => el.onchange = e => { badges[+e.target.dataset.idx].shape = e.target.value; onUpdate(badges, false); });
  document.querySelectorAll(`.${prefix}-b-color`).forEach(el => el.oninput = e => { badges[+e.target.dataset.idx].color = e.target.value; onUpdate(badges, false); });
  document.querySelectorAll(`.${prefix}-b-del`).forEach(el => el.onclick = e => { badges.splice(+e.target.dataset.idx, 1); onUpdate(badges, true); });
}

function renderTextControls(prefix, obj, isSelected = false) {
  const align = obj.align || 'center', boxW = getEffectiveTextBoxWidth(obj);
  return `
    <label class="block"><span class="text-slate-500">文字内容</span><input id="${prefix}_text" value="${esc(obj.text)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    <label class="block"><span class="text-slate-500">フォント（Adobe Fonts）</span>${renderFontSelect(`${prefix}_fontId`, obj.fontId)}</label>
    ${renderColorControl(`${prefix}_color`, '文字色', obj.color || '#1e293b')}
    ${renderMetricRange(`${prefix}_size`, '文字サイズ', obj.size || 16, 6, 160, 1, 300)}
    <div class="grid grid-cols-4 gap-1">
      <button id="${prefix}_bold" class="py-1.5 rounded border font-bold text-[10px] ${obj.bold?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">B 太字</button>
      <button id="${prefix}_italic" class="py-1.5 rounded border italic text-[10px] ${obj.italic?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">I 斜体</button>
      <button id="${prefix}_vertical" class="py-1.5 rounded border font-semibold text-[10px] ${obj.vertical?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">縦書き</button>
      <button id="${prefix}_halo" class="py-1.5 rounded border text-[10px] ${obj.halo!==false?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">ふちON</button>
    </div>
    <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-2 ${obj.halo===false?'opacity-50':''}">
      ${renderColorControl(`${prefix}_haloColor`, 'ふちの色', obj.haloColor || '#ffffff')}
      ${renderMetricRange(`${prefix}_haloWidth`, 'ふちの太さ', obj.haloWidth ?? 4, 0, 20, 0.5, 40)}
    </div>
    <div class="block">
      <span class="text-slate-500 text-[11px]">文字揃え・均等割付</span>
      <div class="grid grid-cols-4 gap-1 mt-0.5">${[['left','左揃え'],['center','中央'],['right','右揃え'],['justify','均等割付']].map(([a, lbl]) => `<button type="button" class="${prefix}-txt-align py-1.5 rounded border text-[10px] font-bold ${align===a?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50 text-slate-700'}" data-a="${a}">${lbl}</button>`).join('')}</div>
    </div>
    ${renderMetricRange(`${prefix}_boxWidth`, '文字枠の幅（緑■ドラッグ可）', boxW, 20, 800, 1, 2000)}
    ${renderMetricRange(`${prefix}_spacing`, '字間（均等割付以外）', obj.spacing || 0, -10, 100, 0.5, 200)}
    ${renderRangeNumber(`${prefix}_rotate`, '回転角度', obj.rotate || 0, -180, 180, 1, '°', 360)}
    ${renderLodSelect(`${prefix}_lod`, obj.lod || 'wide')}
    ${isSelected ? '<div class="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1">文字枠左右の <b>緑の■</b> をドラッグすると幅や均等割付の間隔を直接変えられます。</div>' : ''}`;
}

function bindTextControls(prefix, obj, onPatch, onRerender) {
  const byId = id => document.getElementById(id);
  byId(`${prefix}_text`).oninput = e => onPatch({ text: e.target.value });
  byId(`${prefix}_fontId`).onchange = e => onPatch({ fontId: e.target.value });
  bindColorControl(`${prefix}_color`, c => onPatch({ color: c }));
  bindMetricRange(`${prefix}_size`, 6, 160, 1, v => onPatch({ size: v }), 300);
  byId(`${prefix}_bold`).onclick = () => { onPatch({ bold: !obj.bold }); onRerender(); };
  byId(`${prefix}_italic`).onclick = () => { onPatch({ italic: !obj.italic }); onRerender(); };
  byId(`${prefix}_vertical`).onclick = () => { onPatch({ vertical: !obj.vertical }); onRerender(); };
  byId(`${prefix}_halo`).onclick = () => { onPatch({ halo: obj.halo === false }); onRerender(); };
  bindColorControl(`${prefix}_haloColor`, c => onPatch({ haloColor: c }));
  bindMetricRange(`${prefix}_haloWidth`, 0, 20, 0.5, v => onPatch({ haloWidth: v }), 40);
  document.querySelectorAll(`.${prefix}-txt-align`).forEach(b => b.onclick = () => {
    const nextAlign = b.dataset.a, p = { align: nextAlign };
    if ((nextAlign === 'justify' || nextAlign === 'left' || nextAlign === 'right') && !obj.boxWidth) p.boxWidth = getDefaultTextBoxWidth(obj);
    onPatch(p); onRerender();
  });
  bindMetricRange(`${prefix}_boxWidth`, 20, 800, 1, v => onPatch({ boxWidth: v }), 2000);
  bindMetricRange(`${prefix}_spacing`, -10, 100, 0.5, v => onPatch({ spacing: v }), 200);
  bindRangeNumber(`${prefix}_rotate`, -180, 180, 1, v => onPatch({ rotate: v }), 360);
}

// ==================== 描画ツール時の既存オブジェクト貫通（誤選択防止） ====================
function ensurePassThroughStyle() {
  if (document.getElementById('toolPassThroughStyle')) return;
  const st = document.createElement('style');
  st.id = 'toolPassThroughStyle';
  st.textContent = `
    svg.tool-pass-through [data-id],
    svg.tool-pass-through [data-item-id],
    svg.tool-pass-through [data-shape-id],
    svg.tool-pass-through #layer-terrain,
    svg.tool-pass-through #layer-river,
    svg.tool-pass-through #layer-image,
    svg.tool-pass-through #layer-base-obj,
    svg.tool-pass-through #layer-shape,
    svg.tool-pass-through #layer-boundary,
    svg.tool-pass-through #layer-road,
    svg.tool-pass-through #layer-rail,
    svg.tool-pass-through #layer-station,
    svg.tool-pass-through #layer-symbol,
    svg.tool-pass-through #layer-text {
      pointer-events: none !important;
    }
    svg.tool-pass-through #layer-crossing-pins,
    svg.tool-pass-through .road-crossing-pin,
    svg.tool-pass-through .road-crossing-pin *,
    svg.tool-pass-through #layer-road-assist .road-block-poly {
      pointer-events: all !important;
    }
  `;
  document.head.appendChild(st);
}

let returnToolAfterLongPress = null;

export function syncCanvasPointerMode() {
  ensurePassThroughStyle();
  if (!dom.svgEl) return;
  const shouldPassThrough = state.tool !== 'select' && !state.eyedropperCallback;
  dom.svgEl.classList.toggle('tool-pass-through', shouldPassThrough);
}


// ==================== 道路区画（町名・丁目エリア）＆路面電車（併用軌道）アシスト ====================
const AREA_PASTEL_PALETTE = [
  { name: '薄桃', fill: '#fbcfe8', label: '#9f1239' },
  { name: '薄水', fill: '#bae6fd', label: '#075985' },
  { name: '薄黄', fill: '#fef08a', label: '#854d0e' },
  { name: '薄緑', fill: '#bbf7d0', label: '#166534' },
  { name: '薄紫', fill: '#e9d5ff', label: '#6b21a8' },
  { name: '薄橙', fill: '#fed7aa', label: '#9a3412' }
];

const blockMode = {
  active: false,
  rank: 'town', // 'town'（住所・町名） | 'chome'（丁目）
  name: '',
  fillColor: '#fbcfe8',
  labelColor: '#9f1239',
  opacity: 32,
  labelSize: 15,
  autoBoundary: true,
  includeRiver: true,
  includeRail: false,
  includeBoundary: false,
  blocks: [],
  selectedIndices: new Set()
};

const tramMode = {
  active: false,
  target: 'rail', // 'rail'（路面電車） | 'boundary'（住所界・丁目界）
  wholeRoad: false,
  segments: [], // [{ roadId, pts }]
  anchor: null  // { roadId, dist, x, y, poly }
};

function isBoundaryAboveRoad() {
  const bIdx = state.layerOrder.indexOf('boundary');
  const rIdx = state.layerOrder.indexOf('road');
  return bIdx >= 0 && rIdx >= 0 && bIdx > rIdx;
}

function setBoundaryAboveRoad(above = true, silent = false) {
  const bIdx = state.layerOrder.indexOf('boundary');
  const rIdx = state.layerOrder.indexOf('road');
  if (bIdx < 0 || rIdx < 0) return;
  if (above && bIdx < rIdx) {
    state.layerOrder.splice(bIdx, 1);
    const newRIdx = state.layerOrder.indexOf('road');
    state.layerOrder.splice(newRIdx + 1, 0, 'boundary');
    applyLayerOrder(); renderLayerOrderUI(); saveMeta();
    if (!silent) showToast('境界線を道路より手前（上）に移動しました（タッチで選択しやすくなります）');
  } else if (!above && bIdx > rIdx) {
    state.layerOrder.splice(bIdx, 1);
    const newRIdx = state.layerOrder.indexOf('road');
    state.layerOrder.splice(newRIdx, 0, 'boundary');
    applyLayerOrder(); renderLayerOrderUI(); saveMeta();
    if (!silent) showToast('境界線を道路より奥（下）に戻しました');
  }
}

function getRoadAssistLayer() {
  if (!dom.viewportEl) return null;
  let g = document.getElementById('layer-road-assist');
  if (!g) {
    const draftEl = document.getElementById('layer-draft');
    g = createSvg('g', { id: 'layer-road-assist' });
    dom.viewportEl.insertBefore(g, draftEl || null);
  }
  return g;
}

function clearRoadAssistOverlay() {
  const g = document.getElementById('layer-road-assist');
  if (g) g.innerHTML = '';
}

function exitRoadAssistModes(silent = true) {
  const wasActive = blockMode.active || tramMode.active;
  blockMode.active = false;
  blockMode.blocks = [];
  blockMode.selectedIndices.clear();
  tramMode.active = false;
  tramMode.segments = [];
  tramMode.anchor = null;
  clearRoadAssistOverlay();
  if (wasActive && !silent) renderRightPanel();
}

function simplifyPolylinePts(pts, eps = 1.5) {
  if (!Array.isArray(pts) || pts.length <= 2) return pts || [];
  const perpDist = (p, a, b) => {
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-8) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
  };
  const dp = (arr) => {
    if (arr.length <= 2) return arr;
    let maxD = -1, idx = 0;
    const a = arr[0], b = arr[arr.length - 1];
    for (let i = 1; i < arr.length - 1; i++) {
      const d = perpDist(arr[i], a, b);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > eps) {
      const l = dp(arr.slice(0, idx + 1));
      const r = dp(arr.slice(idx));
      return [...l.slice(0, -1), ...r];
    }
    return [a, b];
  };
  return dp(pts).map(p => ({ x: round1(p.x), y: round1(p.y) }));
}

function segIntersectStrict(a, b, c, d) {
  const dx1 = b.x - a.x, dy1 = b.y - a.y;
  const dx2 = d.x - c.x, dy2 = d.y - c.y;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-6) return null;
  const t = ((c.x - a.x) * dy2 - (c.y - a.y) * dx2) / denom;
  const u = ((c.x - a.x) * dy1 - (c.y - a.y) * dx1) / denom;
  if (t < -1e-4 || t > 1 + 1e-4 || u < -1e-4 || u > 1 + 1e-4) return null;
  const tc = Math.max(0, Math.min(1, t)), uc = Math.max(0, Math.min(1, u));
  return { t: tc, u: uc, x: a.x + tc * dx1, y: a.y + tc * dy1 };
}

function projectPointToSeg(p, a, b) {
  const vx = b.x - a.x, vy = b.y - a.y;
  const l2 = vx * vx + vy * vy;
  if (l2 < 1e-8) return { x: a.x, y: a.y, t: 0, dist: Math.hypot(p.x - a.x, p.y - a.y) };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2));
  const x = a.x + t * vx, y = a.y + t * vy;
  return { x, y, t, dist: Math.hypot(p.x - x, p.y - y) };
}

// 道路（＋河川・鉄道・境界線）のネットワークから最小閉領域（街区ポリゴン）を自動抽出
function computeRoadBlocks() {
  const types = new Set(['road']);
  if (blockMode.includeRiver) types.add('river');
  if (blockMode.includeRail) types.add('rail');
  if (blockMode.includeBoundary) types.add('boundary');

  const polylines = [];
  Object.values(state.items).forEach(it => {
    if (!it || !types.has(it.type) || isItemHidden(it) || !state.layers[it.type]) return;
    const poly = sampleRoadPolyline(it, 5);
    if (poly.length >= 2) polylines.push(poly);
  });
  if (!polylines.length) { blockMode.blocks = []; return; }

  // 1. 線分リスト化＋T字の微小隙間（10px以内）を自動接続
  const segs = [];
  polylines.forEach((poly, pIdx) => {
    for (let i = 0; i < poly.length - 1; i++) {
      const a = poly[i], b = poly[i + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) > 0.5) segs.push({ a, b, pIdx });
    }
  });

  const extraSegs = [];
  polylines.forEach((poly, pIdx) => {
    [poly[0], poly[poly.length - 1]].forEach(ep => {
      let best = null, bestD = 12;
      for (const s of segs) {
        if (s.pIdx === pIdx) continue;
        const pr = projectPointToSeg(ep, s.a, s.b);
        if (pr.dist > 0.4 && pr.dist < bestD) { bestD = pr.dist; best = pr; }
      }
      if (best) extraSegs.push({ a: ep, b: { x: best.x, y: best.y }, pIdx: -1 });
    });
  });
  extraSegs.forEach(s => segs.push(s));

  // 2. すべての線分交点で分割
  const splits = segs.map(() => [0, 1]);
  const nSeg = segs.length;
  for (let i = 0; i < nSeg; i++) {
    const s1 = segs[i];
    const min1x = Math.min(s1.a.x, s1.b.x) - 1, max1x = Math.max(s1.a.x, s1.b.x) + 1;
    const min1y = Math.min(s1.a.y, s1.b.y) - 1, max1y = Math.max(s1.a.y, s1.b.y) + 1;
    for (let j = i + 1; j < nSeg; j++) {
      const s2 = segs[j];
      if (max1x < Math.min(s2.a.x, s2.b.x) - 1 || min1x > Math.max(s2.a.x, s2.b.x) + 1) continue;
      if (max1y < Math.min(s2.a.y, s2.b.y) - 1 || min1y > Math.max(s2.a.y, s2.b.y) + 1) continue;
      const hit = segIntersectStrict(s1.a, s1.b, s2.a, s2.b);
      if (hit) {
        if (hit.t > 1e-3 && hit.t < 1 - 1e-3) splits[i].push(hit.t);
        if (hit.u > 1e-3 && hit.u < 1 - 1e-3) splits[j].push(hit.u);
      }
    }
  }

  // 3. 近接頂点クラスタリング（6px以内を同一ノードに統合）
  const nodes = [];
  const SNAP_R = 6;
  const getNodeId = (x, y) => {
    for (let i = 0; i < nodes.length; i++) {
      if (Math.hypot(nodes[i].x - x, nodes[i].y - y) <= SNAP_R) return i;
    }
    nodes.push({ x: round1(x), y: round1(y) });
    return nodes.length - 1;
  };

  const edgeSet = new Set();
  const adj = new Map();
  const addUndirectedEdge = (u, v) => {
    if (u === v) return;
    const key = u < v ? `${u}_${v}` : `${v}_${u}`;
    if (edgeSet.has(key)) return;
    edgeSet.add(key);
    if (!adj.has(u)) adj.set(u, new Set());
    if (!adj.has(v)) adj.set(v, new Set());
    adj.get(u).add(v);
    adj.get(v).add(u);
  };

  for (let i = 0; i < nSeg; i++) {
    const s = segs[i];
    const ts = splits[i].sort((a, b) => a - b);
    let prevNode = getNodeId(s.a.x, s.a.y);
    for (let k = 1; k < ts.length; k++) {
      if (ts[k] - ts[k - 1] < 1e-4) continue;
      const t = ts[k];
      const nx = s.a.x + (s.b.x - s.a.x) * t;
      const ny = s.a.y + (s.b.y - s.a.y) * t;
      const curNode = getNodeId(nx, ny);
      addUndirectedEdge(prevNode, curNode);
      prevNode = curNode;
    }
  }

  // 4. 行き止まり（次数1のひげ線）を反復除去
  const queue = [];
  adj.forEach((nbrs, u) => { if (nbrs.size <= 1) queue.push(u); });
  while (queue.length) {
    const u = queue.shift();
    const nbrs = adj.get(u);
    if (!nbrs || nbrs.size > 1) continue;
    for (const v of [...nbrs]) {
      nbrs.delete(v);
      const vn = adj.get(v);
      if (vn) {
        vn.delete(u);
        if (vn.size === 1) queue.push(v);
      }
    }
    adj.delete(u);
  }

  // 5. 各ノードで隣接ノードを角度昇順にソートし、半辺の最小閉ループ（街区）を抽出
  const sortedAdj = new Map();
  adj.forEach((nbrs, u) => {
    if (nbrs.size < 2) return;
    const nu = nodes[u];
    const arr = [...nbrs].sort((a, b) => {
      const angA = Math.atan2(nodes[a].y - nu.y, nodes[a].x - nu.x);
      const angB = Math.atan2(nodes[b].y - nu.y, nodes[b].x - nu.x);
      return angA - angB;
    });
    sortedAdj.set(u, arr);
  });

  const visitedHalf = new Set();
  const rawFaces = [];
  sortedAdj.forEach((nbrs, startU) => {
    nbrs.forEach(startV => {
      const hKey = `${startU}->${startV}`;
      if (visitedHalf.has(hKey)) return;
      const ring = [];
      let u = startU, v = startV, guard = 0;
      while (guard++ < 400) {
        const k = `${u}->${v}`;
        if (visitedHalf.has(k)) break;
        visitedHalf.add(k);
        ring.push(u);
        const vNbrs = sortedAdj.get(v);
        if (!vNbrs || vNbrs.length < 2) { ring.length = 0; break; }
        const backIdx = vNbrs.indexOf(u);
        if (backIdx === -1) { ring.length = 0; break; }
        const nextW = vNbrs[(backIdx - 1 + vNbrs.length) % vNbrs.length];
        u = v; v = nextW;
        if (u === startU && v === startV) break;
      }
      if (ring.length >= 3 && u === startU && v === startV) {
        const pts = ring.map(id => ({ x: nodes[id].x, y: nodes[id].y }));
        let area2 = 0, cx = 0, cy = 0;
        for (let i = 0; i < pts.length; i++) {
          const p0 = pts[i], p1 = pts[(i + 1) % pts.length];
          const cr = p0.x * p1.y - p1.x * p0.y;
          area2 += cr;
          cx += (p0.x + p1.x) * cr;
          cy += (p0.y + p1.y) * cr;
        }
        const signedArea = area2 / 2;
        if (signedArea > 120) {
          rawFaces.push({
            pts: simplifyPolylinePts(pts, 1.0),
            area: signedArea,
            cx: round1(cx / (3 * area2)),
            cy: round1(cy / (3 * area2))
          });
        }
      }
    });
  });

  blockMode.blocks = rawFaces.filter(f => f.pts.length >= 3);
  blockMode.selectedIndices.clear();
}

function renderRoadBlocksOverlay() {
  const g = getRoadAssistLayer();
  if (!g) return;
  g.innerHTML = '';
  if (!blockMode.active) return;

  const z = Math.max(0.15, state.zoom || 1);
  blockMode.blocks.forEach((blk, idx) => {
    const isSel = blockMode.selectedIndices.has(idx);
    const d = blk.pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ') + ' Z';
    const path = createSvg('path', {
      d,
      class: 'road-block-poly',
      'data-block-idx': idx,
      fill: isSel ? blockMode.fillColor : 'rgba(99, 102, 241, 0.08)',
      'fill-opacity': isSel ? Math.max(0.28, (blockMode.opacity || 32) / 100 + 0.15) : 1,
      stroke: isSel ? (blockMode.rank === 'town' ? '#e11d48' : '#ec4899') : '#6366f1',
      'stroke-width': (isSel ? 3 : 1.6) / z,
      'stroke-dasharray': isSel ? '' : `${5 / z} ${4 / z}`,
      style: 'cursor:pointer;pointer-events:all;'
    });
    g.appendChild(path);

    if (isSel) {
      const badge = createSvg('text', {
        x: blk.cx, y: blk.cy, 'text-anchor': 'middle', 'dominant-baseline': 'central',
        'font-size': 12 / z, 'font-weight': 800,
        fill: blockMode.labelColor || '#9f1239',
        class: 'map-halo-sm', 'pointer-events': 'none'
      });
      badge.textContent = blockMode.name.trim() || (blockMode.rank === 'town' ? '町名' : '丁目');
      g.appendChild(badge);
    }
  });
}

function incrementChomeName(name) {
  const s = (name || '').trim();
  if (!s) return '';
  return s.replace(/(\d+)(丁目)?$/, (_, num, suf) => `${Number(num) + 1}${suf || ''}`);
}

function confirmRoadBlockArea() {
  if (!requireEditUnlocked()) return;
  const indices = [...blockMode.selectedIndices].filter(i => blockMode.blocks[i]);
  if (!indices.length) { showToast('地図上の道路で囲まれた区画をクリックして選んでください'); return; }

  // 複数区画を turf.union で1つの外周ポリゴンに統合（失敗時は個別ポリゴン）
  const resultPolys = [];
  const selectedPolys = indices.map(i => blockMode.blocks[i].pts);

  if (selectedPolys.length === 1) {
    resultPolys.push(selectedPolys[0]);
  } else if (window.turf && typeof window.turf.polygon === 'function') {
    try {
      const toFeat = pts => {
        const ring = pts.map(p => [p.x, p.y]);
        ring.push([pts[0].x, pts[0].y]);
        return window.turf.polygon([ring]);
      };
      const feats = selectedPolys.map(toFeat);
      let merged = null;
      if (typeof window.turf.union === 'function') {
        try {
          merged = window.turf.union(window.turf.featureCollection(feats));
        } catch (_) {
          merged = feats[0];
          for (let i = 1; i < feats.length; i++) merged = window.turf.union(merged, feats[i]);
        }
      }
      const geom = merged?.geometry;
      if (geom?.type === 'Polygon' && geom.coordinates?.[0]?.length >= 4) {
        const ring = geom.coordinates[0].slice(0, -1).map(([x, y]) => ({ x: round1(x), y: round1(y) }));
        resultPolys.push(simplifyPolylinePts(ring, 1.0));
      } else if (geom?.type === 'MultiPolygon') {
        geom.coordinates.forEach(poly => {
          if (poly?.[0]?.length >= 4) {
            const ring = poly[0].slice(0, -1).map(([x, y]) => ({ x: round1(x), y: round1(y) }));
            resultPolys.push(simplifyPolylinePts(ring, 1.0));
          }
        });
      }
    } catch (e) {}
    if (!resultPolys.length) selectedPolys.forEach(p => resultPolys.push(p));
  } else {
    selectedPolys.forEach(p => resultPolys.push(p));
  }

  recordHistory();
  const isTown = blockMode.rank === 'town';
  const areaName = blockMode.name.trim() || (isTown ? '〇〇町' : '1丁目');
  const maxTerZ = Object.values(state.items).filter(x => x.type === 'terrain').reduce((m, x) => Math.max(m, x.zIndex || 0), -1);
  const maxBndZ = Object.values(state.items).filter(x => x.type === 'boundary').reduce((m, x) => Math.max(m, x.zIndex || 0), -1);
  const created = [];

  resultPolys.forEach((pts, idx) => {
    if (pts.length < 3) return;
    const terItem = {
      id: uid('ter'),
      type: 'terrain',
      terrainType: 'plain',
      districtRank: blockMode.rank,
      customFill: blockMode.fillColor,
      customStroke: 'none',
      customOpacity: blockMode.opacity,
      name: idx === 0 ? areaName : '',
      labelSize: blockMode.labelSize || (isTown ? 15 : 12),
      labelColor: blockMode.labelColor || (isTown ? '#9f1239' : '#be185d'),
      category: isTown ? '町名エリア' : '丁目エリア',
      curved: false,
      lod: isTown ? 'wide' : 'mid',
      zIndex: maxTerZ + 1 + idx,
      points: pts
    };
    created.push(terItem);

    if (blockMode.autoBoundary) {
      const closedPts = [...pts, { x: pts[0].x, y: pts[0].y }];
      const bndItem = {
        id: uid('bnd'),
        type: 'boundary',
        boundaryRank: blockMode.rank,
        name: `${areaName}${isTown ? '（住所界）' : '（丁目界）'}`,
        category: isTown ? '住所・町名界' : '丁目界',
        color: isTown ? '#e11d48' : '#f472b6',
        width: isTown ? 3.0 : 1.6,
        dash: isTown ? '10 4 2 4' : '4 4',
        doubleLine: false,
        curved: false,
        showLabel: false,
        labelSize: 10,
        labelPosPct: 50,
        lod: isTown ? 'wide' : 'mid',
        zIndex: maxBndZ + 1 + idx,
        points: closedPts
      };
      created.push(bndItem);
    }
  });

  if (!created.length) return;
  created.forEach(c => { state.items[c.id] = c; });
  saveItemsBatch(created);
  if (blockMode.autoBoundary && !isBoundaryAboveRoad()) setBoundaryAboveRoad(true, true);
  blockMode.selectedIndices.clear();
  if (!isTown && blockMode.name.trim()) {
    blockMode.name = incrementChomeName(blockMode.name);
  }
  renderAll();
  renderRoadBlocksOverlay();
  renderRightPanel();
  renderObjectListModal();
  showToast(`「${areaName}」のエリア${blockMode.autoBoundary ? '＋境界線' : ''}を作成しました！続けて次の区画も選べます`, 3200);
}

// ==================== 路面電車（併用区間）道路トレース ====================
function getPolylineCumDist(poly) {
  const cum = [0];
  for (let i = 1; i < poly.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(poly[i].x - poly[i - 1].x, poly[i].y - poly[i - 1].y));
  }
  return cum;
}

function projectPointToPolyline(pt, poly) {
  const cum = getPolylineCumDist(poly);
  let best = null, bestD = Infinity;
  for (let i = 0; i < poly.length - 1; i++) {
    const pr = projectPointToSeg(pt, poly[i], poly[i + 1]);
    if (pr.dist < bestD) {
      bestD = pr.dist;
      const segLen = cum[i + 1] - cum[i];
      best = { x: pr.x, y: pr.y, dist: pr.dist, distAlong: cum[i] + segLen * pr.t, poly, cum };
    }
  }
  return best;
}

function slicePolylineByDist(poly, dStart, dEnd) {
  const cum = getPolylineCumDist(poly);
  const reverse = dStart > dEnd;
  const d0 = Math.min(dStart, dEnd);
  const d1 = Math.max(dStart, dEnd);
  const out = [];

  const pointAt = (d) => {
    if (d <= 0) return { x: poly[0].x, y: poly[0].y };
    const total = cum[cum.length - 1];
    if (d >= total) return { x: poly[poly.length - 1].x, y: poly[poly.length - 1].y };
    for (let i = 0; i < poly.length - 1; i++) {
      if (d >= cum[i] && d <= cum[i + 1]) {
        const len = cum[i + 1] - cum[i];
        const t = len > 1e-6 ? (d - cum[i]) / len : 0;
        return {
          x: round1(poly[i].x + (poly[i + 1].x - poly[i].x) * t),
          y: round1(poly[i].y + (poly[i + 1].y - poly[i].y) * t)
        };
      }
    }
    return { x: poly[poly.length - 1].x, y: poly[poly.length - 1].y };
  };

  out.push(pointAt(d0));
  for (let i = 1; i < poly.length - 1; i++) {
    if (cum[i] > d0 + 0.5 && cum[i] < d1 - 0.5) {
      out.push({ x: round1(poly[i].x), y: round1(poly[i].y) });
    }
  }
  out.push(pointAt(d1));
  return reverse ? out.reverse() : out;
}

function findNearestRoadHit(worldPt, maxDistPx = 28) {
  const z = Math.max(0.15, state.zoom || 1);
  const limit = maxDistPx / z;
  let best = null, bestD = limit;
  Object.values(state.items).forEach(it => {
    if (!it || it.type !== 'road' || isItemHidden(it) || !state.layers.road) return;
    const poly = sampleRoadPolyline(it, 8);
    if (poly.length < 2) return;
    const pr = projectPointToPolyline(worldPt, poly);
    if (pr && pr.dist < bestD) {
      bestD = pr.dist;
      best = { roadId: it.id, road: it, ...pr };
    }
  });
  return best;
}

function findBestJunctionBetweenRoads(roadA, polyA, roadB, polyB, refPt) {
  const hits = findRoadIntersections(roadA, roadB);
  if (hits.length) {
    let bestH = hits[0], bestD = Infinity;
    for (const h of hits) {
      const d = Math.hypot(h.x - refPt.x, h.y - refPt.y);
      if (d < bestD) { bestD = d; bestH = h; }
    }
    const pA = projectPointToPolyline(bestH, polyA);
    const pB = projectPointToPolyline(bestH, polyB);
    return { distA: pA.distAlong, distB: pB.distAlong, pt: bestH };
  }
  // 交点がない（T字で僅かに離れている等）場合は最接近点ペアを使う
  let bestDist = Infinity, bestPair = null;
  for (const a of polyA) {
    const prB = projectPointToPolyline(a, polyB);
    if (prB && prB.dist < bestDist) {
      bestDist = prB.dist;
      const prA = projectPointToPolyline(a, polyA);
      bestPair = { distA: prA.distAlong, distB: prB.distAlong, pt: { x: prB.x, y: prB.y } };
    }
  }
  return bestPair;
}

function handleTramRoadClick(worldPt) {
  const hit = findNearestRoadHit(worldPt, 30);
  if (!hit) { showToast('道路の上をクリックしてください'); return; }

  if (tramMode.wholeRoad) {
    let pts = hit.poly.map(p => ({ x: round1(p.x), y: round1(p.y) }));
    if (tramMode.segments.length) {
      const prevPts = tramMode.segments[tramMode.segments.length - 1].pts;
      const prevEnd = prevPts[prevPts.length - 1];
      const dHead = Math.hypot(pts[0].x - prevEnd.x, pts[0].y - prevEnd.y);
      const dTail = Math.hypot(pts[pts.length - 1].x - prevEnd.x, pts[pts.length - 1].y - prevEnd.y);
      if (dTail < dHead) pts = pts.reverse();
    }
    tramMode.segments.push({ roadId: hit.roadId, pts });
    const endPt = pts[pts.length - 1];
    const prEnd = projectPointToPolyline(endPt, hit.poly);
    tramMode.anchor = { roadId: hit.roadId, distAlong: prEnd.distAlong, x: endPt.x, y: endPt.y, poly: hit.poly };
    renderTramAssistOverlay();
    renderRightPanel();
    return;
  }

  // 区間指定モード（1点目＝始点、2点目以降＝道路に沿って切り出し・延長）
  if (!tramMode.anchor) {
    tramMode.anchor = { roadId: hit.roadId, distAlong: hit.distAlong, x: round1(hit.x), y: round1(hit.y), poly: hit.poly };
    renderTramAssistOverlay();
    renderRightPanel();
    showToast('始点を設定しました。同じ道路の終点、または接続する別の道路をクリックしてください');
    return;
  }

  if (tramMode.anchor.roadId === hit.roadId) {
    if (Math.abs(hit.distAlong - tramMode.anchor.distAlong) < 4) {
      showToast('もう少し離れた位置をクリックしてください');
      return;
    }
    const pts = slicePolylineByDist(hit.poly, tramMode.anchor.distAlong, hit.distAlong);
    tramMode.segments.push({ roadId: hit.roadId, pts });
    tramMode.anchor = { roadId: hit.roadId, distAlong: hit.distAlong, x: round1(hit.x), y: round1(hit.y), poly: hit.poly };
  } else {
    const prevRoad = state.items[tramMode.anchor.roadId];
    const junc = prevRoad ? findBestJunctionBetweenRoads(prevRoad, tramMode.anchor.poly, hit.road, hit.poly, tramMode.anchor) : null;
    if (junc) {
      const seg1 = slicePolylineByDist(tramMode.anchor.poly, tramMode.anchor.distAlong, junc.distA);
      const seg2 = slicePolylineByDist(hit.poly, junc.distB, hit.distAlong);
      const merged = [...seg1, ...seg2.slice(1)];
      tramMode.segments.push({ roadId: hit.roadId, pts: merged });
      tramMode.anchor = { roadId: hit.roadId, distAlong: hit.distAlong, x: round1(hit.x), y: round1(hit.y), poly: hit.poly };
    } else {
      tramMode.anchor = { roadId: hit.roadId, distAlong: hit.distAlong, x: round1(hit.x), y: round1(hit.y), poly: hit.poly };
      showToast('直前の道路と離れていたため、新しい始点に切り替えました');
    }
  }
  renderTramAssistOverlay();
  renderRightPanel();
}

function getTramMergedPoints() {
  const all = [];
  tramMode.segments.forEach(seg => {
    seg.pts.forEach(p => {
      const last = all[all.length - 1];
      if (!last || Math.hypot(last.x - p.x, last.y - p.y) > 1.2) {
        all.push({ x: round1(p.x), y: round1(p.y) });
      }
    });
  });
  return simplifyPolylinePts(all, 1.4);
}

function renderTramAssistOverlay() {
  const g = getRoadAssistLayer();
  if (!g) return;
  g.innerHTML = '';
  if (!tramMode.active) return;

  const z = Math.max(0.15, state.zoom || 1);
  const pts = getTramMergedPoints();
  if (pts.length >= 2) {
    const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
    g.appendChild(createSvg('path', {
      d, fill: 'none', stroke: '#ffffff', 'stroke-width': 9 / z, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', opacity: 0.9, 'pointer-events': 'none'
    }));
    g.appendChild(createSvg('path', {
      d, fill: 'none', stroke: '#ec4899', 'stroke-width': 5 / z, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': `${8 / z} ${4 / z}`, 'pointer-events': 'none'
    }));
    g.appendChild(createSvg('circle', {
      cx: pts[0].x, cy: pts[0].y, r: 7 / z, fill: '#10b981', stroke: '#ffffff', 'stroke-width': 2 / z, 'pointer-events': 'none'
    }));
  }
  if (tramMode.anchor) {
    g.appendChild(createSvg('circle', {
      cx: tramMode.anchor.x, cy: tramMode.anchor.y, r: 7.5 / z,
      fill: pts.length >= 2 ? '#f97316' : '#10b981',
      stroke: '#ffffff', 'stroke-width': 2.2 / z, 'pointer-events': 'none'
    }));
  }
}

function confirmTramOnRoad() {
  if (!requireEditUnlocked()) return;
  const pts = getTramMergedPoints();
  const isBnd = tramMode.target === 'boundary';
  if (pts.length < 2) {
    showToast(isBnd ? '道路上で2点以上を選んで境界線区間を指定してください' : '道路上で2点以上を選んで併用区間を指定してください');
    return;
  }

  recordHistory();
  if (isBnd) {
    const d = state.draft.boundary;
    const rank = d.boundaryRank || 'town';
    const maxZ = Object.values(state.items).filter(x => x.type === 'boundary').reduce((m, x) => Math.max(m, x.zIndex || 0), -1);
    const item = {
      id: uid('bnd'),
      type: 'boundary',
      boundaryRank: rank,
      name: d.name || (rank === 'chome' ? '丁目界' : '住所界'),
      category: rank === 'town' ? '住所・町名界' : (rank === 'chome' ? '丁目界' : ''),
      color: d.color || (rank === 'chome' ? '#f472b6' : '#e11d48'),
      width: d.width ?? (rank === 'chome' ? 1.6 : 3.0),
      dash: d.dash !== undefined ? d.dash : (rank === 'chome' ? '4 4' : '10 4 2 4'),
      doubleLine: !!d.doubleLine,
      curved: false,
      showLabel: !!d.showLabel,
      labelSize: d.labelSize || 11,
      labelPosPct: d.labelPosPct || 50,
      lod: d.lod || (rank === 'chome' ? 'mid' : 'wide'),
      zIndex: maxZ + 1,
      points: pts
    };
    state.items[item.id] = item;
    saveItem(item);
    if (!isBoundaryAboveRoad()) setBoundaryAboveRoad(true, true);
    tramMode.segments = [];
    tramMode.anchor = null;
    renderAll();
    renderTramAssistOverlay();
    renderRightPanel();
    renderObjectListModal();
    showToast(`道路に沿った境界線「${item.name}」を作成しました！（道路より手前に表示中）`, 3200);
  } else {
    const d = state.draft.rail;
    const maxZ = Object.values(state.items).filter(x => x.type === 'rail').reduce((m, x) => Math.max(m, x.zIndex || 0), -1);
    const item = {
      id: uid('rai'),
      type: 'rail',
      name: d.name || '路面電車',
      railStyleId: detectRailStyleIdEx(d),
      color: d.color || '#1e293b',
      width: d.width ?? 3.5,
      jnr: !!d.jnr,
      doubleLine: !!d.doubleLine,
      tramTriple: !!d.tramTriple,
      sleepers: !!d.sleepers,
      dash: d.dash || '',
      curved: false,
      showLabel: !!d.showLabel,
      labelSize: d.labelSize || 11,
      labelPosPct: d.labelPosPct || 50,
      lod: d.lod || 'wide',
      zIndex: maxZ + 1,
      points: pts
    };
    state.items[item.id] = item;
    saveItem(item);
    tramMode.segments = [];
    tramMode.anchor = null;
    renderAll();
    renderTramAssistOverlay();
    renderRightPanel();
    renderObjectListModal();
    showToast(`道路に沿った併用軌道「${item.name}」を作成しました！`, 3000);
  }
}

function renderBlockModePanelHTML() {
  const isTown = blockMode.rank === 'town';
  return `
    <div class="p-2.5 rounded-xl bg-rose-50 border-2 border-rose-300 space-y-2.5">
      <div class="flex items-center justify-between gap-1">
        <span class="font-bold text-rose-950 text-[12px]">🏘️ 道路で区切ってエリア作成</span>
        <button type="button" id="bm_exitBtn" class="px-2 py-0.5 rounded bg-white border border-rose-300 text-rose-800 font-bold text-[10px] hover:bg-rose-100">終了</button>
      </div>
      <div class="text-[10px] text-rose-900 bg-white/80 rounded-lg p-1.5 border border-rose-200 leading-relaxed">
        検出された区画：<b>${blockMode.blocks.length}個</b>（選択中：<b>${blockMode.selectedIndices.size}個</b>）<br>
        ${blockMode.blocks.length ? '地図上の点線区画をタップして選択（複数タップで合体）→「確定」で作成できます。' : '道路で囲まれた閉領域がありません。下の区切り対象を追加するか道路を繋げてください。'}
      </div>

      <div class="grid grid-cols-2 gap-1">
        <button type="button" id="bm_rankTown" class="py-1.5 rounded-lg border text-[11px] font-bold ${isTown ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-slate-700 border-slate-300'}">住所・町名（上）</button>
        <button type="button" id="bm_rankChome" class="py-1.5 rounded-lg border text-[11px] font-bold ${!isTown ? 'bg-pink-500 text-white border-pink-500' : 'bg-white text-slate-700 border-slate-300'}">丁目（下側）</button>
      </div>

      <label class="block">
        <span class="text-slate-600 text-[10px] font-semibold">${isTown ? '町名・住所名（例：港南台）' : '丁目名（例：港南台1丁目／確定後に自動で2丁目へ）'}</span>
        <input id="bm_name" type="text" value="${esc(blockMode.name)}" placeholder="${isTown ? '例: 港南台' : '例: 港南台1丁目'}" class="w-full mt-0.5 px-2 py-1.5 border border-slate-300 rounded-lg bg-white text-xs font-semibold"/>
      </label>

      <div class="space-y-1">
        <span class="text-slate-600 text-[10px] font-semibold">薄い塗り色（ワンタップ）</span>
        <div class="grid grid-cols-6 gap-1">
          ${AREA_PASTEL_PALETTE.map((p, i) => `<button type="button" class="bm-col-btn h-7 rounded-lg border-2 ${normalizeHex(blockMode.fillColor) === p.fill ? 'border-slate-900 scale-105' : 'border-white shadow-xs'}" data-pi="${i}" style="background:${p.fill}" title="${p.name}"></button>`).join('')}
        </div>
        <div class="flex items-center gap-2 pt-0.5">
          <input id="bm_color" type="color" value="${normalizeHex(blockMode.fillColor) || '#fbcfe8'}" class="w-7 h-7 rounded border border-slate-300 p-0.5 bg-white shrink-0"/>
          <div class="flex-1">
            <div class="flex justify-between text-[10px] text-slate-600"><span>色の濃さ</span><span id="bm_op_v">${blockMode.opacity}%</span></div>
            <input id="bm_opacity" type="range" min="10" max="75" step="2" value="${blockMode.opacity}" class="w-full accent-rose-600"/>
          </div>
        </div>
      </div>

      <label class="flex items-center gap-1.5 p-1.5 rounded-lg bg-white border border-rose-200 cursor-pointer text-[11px] font-semibold text-slate-700">
        <input id="bm_autoBnd" type="checkbox" ${blockMode.autoBoundary ? 'checked' : ''} class="accent-rose-600"/>
        <span>外周に${isTown ? '住所界（上）' : '丁目界（下側）'}も自動で引く</span>
      </label>

      <div class="p-1.5 rounded-lg bg-white/80 border border-slate-200 space-y-1">
        <div class="text-[10px] font-bold text-slate-500">区切りに使う線（道路は常時ON）</div>
        <div class="flex flex-wrap gap-2 text-[10px] font-semibold text-slate-700">
          <label class="flex items-center gap-1 cursor-pointer"><input id="bm_incRiver" type="checkbox" ${blockMode.includeRiver ? 'checked' : ''} class="accent-indigo-600"/><span>河川</span></label>
          <label class="flex items-center gap-1 cursor-pointer"><input id="bm_incRail" type="checkbox" ${blockMode.includeRail ? 'checked' : ''} class="accent-indigo-600"/><span>鉄道</span></label>
          <label class="flex items-center gap-1 cursor-pointer"><input id="bm_incBnd" type="checkbox" ${blockMode.includeBoundary ? 'checked' : ''} class="accent-indigo-600"/><span>境界線</span></label>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-1.5 pt-0.5">
        <button type="button" id="bm_clearSelBtn" class="py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-[11px]">選択クリア</button>
        <button type="button" id="bm_confirmBtn" class="py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] shadow">エリアを確定 (${blockMode.selectedIndices.size})</button>
      </div>
    </div>`;
}

function bindBlockModePanelEvents() {
  const byId = id => document.getElementById(id);
  byId('bm_exitBtn').onclick = () => exitRoadAssistModes(false);
  byId('bm_rankTown').onclick = () => {
    blockMode.rank = 'town';
    blockMode.labelSize = 15;
    renderRoadBlocksOverlay(); renderRightPanel();
  };
  byId('bm_rankChome').onclick = () => {
    blockMode.rank = 'chome';
    blockMode.labelSize = 12;
    renderRoadBlocksOverlay(); renderRightPanel();
  };
  byId('bm_name').oninput = e => { blockMode.name = e.target.value; renderRoadBlocksOverlay(); };
  document.querySelectorAll('.bm-col-btn').forEach(b => {
    b.onclick = () => {
      const p = AREA_PASTEL_PALETTE[+b.dataset.pi];
      if (!p) return;
      blockMode.fillColor = p.fill;
      blockMode.labelColor = p.label;
      renderRoadBlocksOverlay(); renderRightPanel();
    };
  });
  byId('bm_color').oninput = e => { blockMode.fillColor = e.target.value; renderRoadBlocksOverlay(); };
  byId('bm_opacity').oninput = e => {
    blockMode.opacity = +e.target.value;
    const v = byId('bm_op_v'); if (v) v.textContent = `${blockMode.opacity}%`;
    renderRoadBlocksOverlay();
  };
  byId('bm_autoBnd').onchange = e => { blockMode.autoBoundary = e.target.checked; };
  const recompute = () => { computeRoadBlocks(); renderRoadBlocksOverlay(); renderRightPanel(); };
  byId('bm_incRiver').onchange = e => { blockMode.includeRiver = e.target.checked; recompute(); };
  byId('bm_incRail').onchange = e => { blockMode.includeRail = e.target.checked; recompute(); };
  byId('bm_incBnd').onchange = e => { blockMode.includeBoundary = e.target.checked; recompute(); };
  byId('bm_clearSelBtn').onclick = () => { blockMode.selectedIndices.clear(); renderRoadBlocksOverlay(); renderRightPanel(); };
  byId('bm_confirmBtn').onclick = confirmRoadBlockArea;
}

function renderTramModePanelHTML() {
  const pts = getTramMergedPoints();
  const isBnd = tramMode.target === 'boundary';
  const isTramStyle = !!state.draft.rail?.tramTriple;
  const themeBg = isBnd ? 'bg-rose-50 border-rose-300' : 'bg-fuchsia-50 border-fuchsia-300';
  const themeTxt = isBnd ? 'text-rose-950' : 'text-fuchsia-950';
  const themeSub = isBnd ? 'text-rose-900 border-rose-200' : 'text-fuchsia-900 border-fuchsia-200';
  const themeBtn = isBnd ? 'bg-rose-600 hover:bg-rose-500' : 'bg-fuchsia-600 hover:bg-fuchsia-500';
  return `
    <div class="p-2.5 rounded-xl ${themeBg} border-2 space-y-2">
      <div class="flex items-center justify-between gap-1">
        <span class="font-bold ${themeTxt} text-[12px]">${isBnd ? '📏 道路に沿って境界線を引く' : '🚋 道路に沿って併用軌道を引く'}</span>
        <button type="button" id="tm_exitBtn" class="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700 font-bold text-[10px] hover:bg-slate-100">終了 (Del)</button>
      </div>
      <div class="text-[10px] ${themeSub} bg-white/80 rounded-lg p-1.5 border leading-relaxed">
        ${tramMode.wholeRoad
          ? `道路をクリックすると<b>1本まるごと</b>${isBnd ? '境界線' : '併用軌道'}に追加されます。`
          : (!tramMode.anchor
            ? '① 道路上の<b>始点</b>をクリックしてください。'
            : '② 同じ道路の<b>終点</b>、または交差する<b>別の道路</b>をクリックすると自動で繋がります。')}
      </div>
      <label class="flex items-center gap-1.5 p-1.5 rounded-lg bg-white border border-slate-200 cursor-pointer text-[11px] font-semibold text-slate-700">
        <input id="tm_wholeRoad" type="checkbox" ${tramMode.wholeRoad ? 'checked' : ''} class="accent-indigo-600"/>
        <span>クリックした道路を1本まるごと選ぶ</span>
      </label>
      ${(!isBnd && !isTramStyle) ? `<button type="button" id="tm_setTramStyleBtn" class="w-full py-1 rounded-lg bg-white border border-fuchsia-300 hover:bg-fuchsia-100 text-fuchsia-900 font-bold text-[10px]">✨ 路面電車（3本線）スタイルに切り替える</button>` : ''}
      <div class="grid grid-cols-3 gap-1">
        <button type="button" id="tm_undoBtn" class="py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-[10px]">1つ戻す</button>
        <button type="button" id="tm_clearBtn" class="py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-bold text-[10px]">クリア</button>
        <button type="button" id="tm_confirmBtn" class="py-1.5 rounded-lg ${themeBtn} text-white font-bold text-[10px] shadow">確定 (${tramMode.segments.length})</button>
      </div>
      <div class="text-[9px] text-slate-500">※確定すると下の「${isBnd ? '住所界・丁目界・色・太さ' : '路線名・色・太さ・スタイル'}」設定で作成されます（点数: ${pts.length}）。</div>
    </div>`;
}

function bindTramModePanelEvents() {
  const byId = id => document.getElementById(id);
  byId('tm_exitBtn').onclick = () => exitRoadAssistModes(false);
  byId('tm_wholeRoad').onchange = e => { tramMode.wholeRoad = e.target.checked; renderRightPanel(); };
  if (byId('tm_setTramStyleBtn')) {
    byId('tm_setTramStyleBtn').onclick = () => {
      Object.assign(state.draft.rail, { railStyleId: 'tram_triple', jnr: false, doubleLine: false, tramTriple: true, sleepers: false, dash: '', width: 3.2 });
      renderRightPanel();
      showToast('路面電車（3本線）スタイルに切り替えました');
    };
  }
  byId('tm_undoBtn').onclick = () => {
    if (tramMode.segments.length) {
      tramMode.segments.pop();
      if (tramMode.segments.length) {
        const lastSeg = tramMode.segments[tramMode.segments.length - 1];
        const r = state.items[lastSeg.roadId];
        const poly = r ? sampleRoadPolyline(r, 8) : lastSeg.pts;
        const endPt = lastSeg.pts[lastSeg.pts.length - 1];
        const pr = projectPointToPolyline(endPt, poly);
        tramMode.anchor = { roadId: lastSeg.roadId, distAlong: pr ? pr.distAlong : 0, x: endPt.x, y: endPt.y, poly };
      } else {
        tramMode.anchor = null;
      }
    } else {
      tramMode.anchor = null;
    }
    renderTramAssistOverlay(); renderRightPanel();
  };
  byId('tm_clearBtn').onclick = () => {
    tramMode.segments = []; tramMode.anchor = null;
    renderTramAssistOverlay(); renderRightPanel();
  };
  byId('tm_confirmBtn').onclick = confirmTramOnRoad;
}

// ==================== 右（スマホ下）プロパティパネル ====================
export function renderRightPanel() {
  syncCanvasPointerMode();
  const panel = document.getElementById('panelProps');
  if (!panel) return;
  if (state.tool === 'image') {
    const baseImgs = Object.values(state.items)
      .filter(it => it.type === 'image' && it.isBase)
      .sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));
    const normalImgs = Object.values(state.items)
      .filter(it => it.type === 'image' && !it.isBase)
      .sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));
    const legacyBases = state.baseImages || [];

    const renderImgCard = (it, idx, total) => `
      <div class="p-2 rounded-lg border ${it.isBase ? 'bg-amber-50/70 border-amber-300' : 'bg-white border-slate-200'} space-y-1.5">
        <div class="flex items-center justify-between gap-1">
          <span class="font-bold text-slate-800 truncate flex-1">${esc(it.name || '画像')}</span>
          <div class="flex items-center gap-0.5 shrink-0">
            <button type="button" class="img-z-up px-1.5 py-0.5 rounded bg-white border border-slate-200 hover:bg-indigo-50 text-[10px] font-bold ${idx === 0 ? 'opacity-30 pointer-events-none' : ''}" data-id="${it.id}" title="手前（上）へ">▲</button>
            <button type="button" class="img-z-dn px-1.5 py-0.5 rounded bg-white border border-slate-200 hover:bg-indigo-50 text-[10px] font-bold ${idx === total - 1 ? 'opacity-30 pointer-events-none' : ''}" data-id="${it.id}" title="奥（下）へ">▼</button>
            <button type="button" class="img-sel-btn px-2 py-0.5 rounded bg-indigo-100 hover:bg-indigo-200 text-indigo-800 text-[10px] font-bold" data-id="${it.id}">編集</button>
            <button type="button" class="img-del-btn px-1.5 py-0.5 rounded text-rose-600 hover:bg-rose-50 text-[10px] font-bold" data-id="${it.id}">削除</button>
          </div>
        </div>
        <label class="flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold ${it.isBase ? 'text-amber-900' : 'text-slate-600'}">
          <input type="checkbox" class="img-base-cb accent-amber-600" data-id="${it.id}" ${it.isBase ? 'checked' : ''} />
          <span>下地にする（一番下に配置）</span>
        </label>
      </div>`;

    panel.innerHTML = `
      <div class="space-y-3">
        <div class="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
          <div class="font-bold text-emerald-900">画像挿入・下地管理</div>
          <label for="objImageInput2" class="block w-full text-center py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer shadow-xs">
            ＋ 画像を追加する
          </label>
          <p class="text-[10px] text-emerald-800 leading-relaxed">
            「下地」ONで最背面へ移動。▲で手前（前）／▼で奥（後ろ）へ並び替えできます。
          </p>
        </div>

        <div class="space-y-1.5">
          <div class="text-[11px] font-bold text-amber-800">下地の画像（${baseImgs.length}枚・上が手前）</div>
          ${baseImgs.length ? baseImgs.map((it, i) => renderImgCard(it, i, baseImgs.length)).join('') : '<div class="text-center text-slate-400 py-2 text-[11px]">下地はまだありません</div>'}
        </div>

        <div class="space-y-1.5 pt-2 border-t border-slate-200">
          <div class="text-[11px] font-bold text-slate-600">通常の画像（${normalImgs.length}枚・上が手前）</div>
          ${normalImgs.length ? normalImgs.map((it, i) => renderImgCard(it, i, normalImgs.length)).join('') : '<div class="text-center text-slate-400 py-2 text-[11px]">通常の画像はありません</div>'}
        </div>

        ${legacyBases.length ? `
          <div class="space-y-1.5 pt-2 border-t border-slate-200">
            <div class="text-[11px] font-bold text-amber-800">アプデ前の下地（${legacyBases.length}枚）</div>
            ${legacyBases.map((b, idx) => `
              <div class="p-2 rounded-lg border border-amber-300 bg-amber-50/60 space-y-1.5">
                <div class="flex items-center justify-between gap-1">
                  <label class="flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer">
                    <input type="checkbox" class="legacy-base-vis accent-amber-600" data-idx="${idx}" ${b.visible !== false ? 'checked' : ''} />
                    <span class="font-bold text-slate-800 truncate">${esc(b.name || '旧下地')}</span>
                  </label>
                  <button type="button" class="legacy-base-del px-1.5 py-0.5 rounded text-rose-600 hover:bg-rose-50 text-[10px] font-bold shrink-0" data-idx="${idx}">削除</button>
                </div>
                <button type="button" class="legacy-base-migrate w-full py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-bold" data-idx="${idx}">
                  ↑ 新しい下地欄へ移動する
                </button>
              </div>
            `).join('')}
          </div>
        ` : ''}
      </div>`;

    panel.querySelectorAll('.img-z-up').forEach(b => {
      b.onclick = () => { const target = state.items[b.dataset.id]; if (target) moveZOrder(target, 'forward'); };
    });
    panel.querySelectorAll('.img-z-dn').forEach(b => {
      b.onclick = () => { const target = state.items[b.dataset.id]; if (target) moveZOrder(target, 'backward'); };
    });
    panel.querySelectorAll('.img-base-cb').forEach(cb => {
      cb.onchange = e => {
        const target = state.items[cb.dataset.id];
        if (!target) return;
        recordHistory();
        const nextIsBase = e.target.checked;
        const maxZ = Object.values(state.items)
          .filter(x => x.type === 'image' && !!x.isBase === nextIsBase)
          .reduce((m, x) => Math.max(m, x.zIndex || 0), -1);
        const updated = { ...target, isBase: nextIsBase, zIndex: maxZ + 1 };
        state.items[updated.id] = updated;
        saveItem(updated);
        renderAll();
        renderRightPanel();
        renderObjectListModal();
        showToast(nextIsBase ? '下地（最背面）へ移動しました' : '通常の画像レイヤーに戻しました');
      };
    });
    panel.querySelectorAll('.img-sel-btn').forEach(b => {
      b.onclick = () => {
        state.tool = 'select';
        setSelectionIds([b.dataset.id]);
        updateSelectionBars(); renderAll(); renderRightPanel();
      };
    });
    panel.querySelectorAll('.img-del-btn').forEach(b => {
      b.onclick = () => {
        const target = state.items[b.dataset.id];
        if (target && confirm(`「${target.name || '画像'}」を削除しますか？`)) {
          recordHistory();
          deleteItem(target.id);
          renderRightPanel();
          renderObjectListModal();
        }
      };
    });
    panel.querySelectorAll('.legacy-base-vis').forEach(cb => {
      cb.onchange = e => {
        const b = state.baseImages[+cb.dataset.idx];
        if (!b) return;
        b.visible = e.target.checked;
        renderBaseImages(); renderBaseImageList(); saveMeta();
      };
    });
    panel.querySelectorAll('.legacy-base-del').forEach(btn => {
      btn.onclick = () => {
        const idx = +btn.dataset.idx, b = state.baseImages[idx];
        if (!b || !confirm(`旧下地「${b.name || '下地'}」を削除しますか？`)) return;
        state.baseImages.splice(idx, 1);
        if (state.selectedBaseId === b.id) state.selectedBaseId = state.baseImages[0]?.id || null;
        renderBaseImages(); renderBaseImageList(); syncBaseEditorInputs(); saveMeta(); renderRightPanel();
        showToast('旧下地を削除しました');
      };
    });
    panel.querySelectorAll('.legacy-base-migrate').forEach(btn => {
      btn.onclick = () => {
        const idx = +btn.dataset.idx, b = state.baseImages[idx];
        if (!b) return;
        recordHistory();
        const w = b.w || 1000, h = b.h || 700, sc = b.scale ?? 100;
        const item = {
          id: uid('img'), type: 'image',
          name: b.name || '下地',
          dataUrl: b.dataUrl,
          x: round1((b.x || 0) + (w * sc / 100) / 2),
          y: round1((b.y || 0) + (h * sc / 100) / 2),
          w, h, scale: sc, opacity: b.opacity ?? 80, saturate: b.saturate ?? 100,
          rotate: 0, lod: 'wide', isBase: true
        };
        saveItem(item);
        state.baseImages.splice(idx, 1);
        if (state.selectedBaseId === b.id) state.selectedBaseId = state.baseImages[0]?.id || null;
        renderBaseImages(); renderBaseImageList(); syncBaseEditorInputs(); saveMeta();
        renderAll(); renderRightPanel(); renderObjectListModal();
        showToast(`「${item.name}」を新しい下地欄へ移動しました`);
      };
    });
    return;
  }

  if (state.tool === 'select' && state.selectedIds.length >= 2) {
    const hasGroup = state.selectedIds.some(id => !!state.items[id]?.groupId);
    const canRegroup = canRegroupSelection();
    const cats = getAllCategories();
    panel.innerHTML = `
      <div class="p-3 rounded-xl bg-indigo-50 border border-indigo-200 space-y-2.5">
        <div class="font-bold text-indigo-900">${state.selectedIds.length}個のオブジェクトを選択中</div>
        ${isLiteMode() ? '' : `
        <div class="p-2 rounded-lg bg-white border border-indigo-200 space-y-1.5">
          <div class="text-[11px] font-bold text-slate-700">まとめて種別変換・分類フォルダ設定</div>
          <select id="pBatchTypeSel" class="w-full px-2 py-1 border border-slate-300 rounded-lg bg-white text-[11px]">
            <option value="keep">種別はそのまま</option>
            <option value="rail">鉄道へ変換（元の色維持）</option>
            <option value="road">道路へ変換（元の色維持）</option>
            <option value="river">河川へ変換（元の色維持）</option>
            <option value="boundary">境界線へ変換（元の色維持）</option>
            <option value="terrain">地形へ変換</option>
            <option value="shape">図形へ変換（元の色維持）</option>
            <option value="station">駅へ変換</option>
            <option value="text">文字へ変換</option>
          </select>
          <input id="pBatchCatInput" list="batchCatList" type="text" placeholder="会社・分類フォルダ名（例: 〇〇電鉄）" class="w-full px-2 py-1 border border-slate-300 rounded-lg bg-white text-[11px]" />
          <datalist id="batchCatList">${cats.map(c => `<option value="${esc(c)}"></option>`).join('')}</datalist>
          <button id="pBatchApplyBtn" type="button" class="w-full py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold text-[11px]">選択中にまとめて適用</button>
        </div>`}
        <div class="grid grid-cols-2 gap-1.5">
          <button id="pGroupBtn" class="py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold">グループ化</button>
          <button id="pUngroupBtn" class="py-2 rounded-lg ${hasGroup?'bg-amber-500 hover:bg-amber-400 text-white':'bg-slate-200 text-slate-400 pointer-events-none'} font-bold">グループ解除</button>
        </div>
        ${canRegroup ? '<button id="pRegroupBtn" class="w-full py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-bold">直前の組み合わせを再グループ化</button>' : ''}
        <button id="pMultiDupBtn" class="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold">選択中をまとめて複製</button>
        <button id="pMultiMoveBtn" class="w-full py-2 rounded-lg ${state.multiMoveUnlocked?'bg-sky-600 text-white':'bg-white border border-slate-300 text-slate-700'} font-bold">
          ${state.multiMoveUnlocked ? 'まとめて移動: ON（ドラッグで移動）' : 'まとめて移動をONにする'}
        </button>
        <button id="pMultiDelBtn" class="w-full py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold">選択中を一括撤去</button>
      </div>`;
    const batchApplyBtn = document.getElementById('pBatchApplyBtn');
    if (batchApplyBtn) batchApplyBtn.onclick = () => {
      const nextType = document.getElementById('pBatchTypeSel').value;
      const catVal = document.getElementById('pBatchCatInput').value;
      convertSelectedItemsBatch(nextType, catVal.trim() !== '' ? catVal : null);
    };
    document.getElementById('pGroupBtn').onclick = groupSelectedItems;
    document.getElementById('pUngroupBtn').onclick = ungroupSelectedItems;
    if (canRegroup) document.getElementById('pRegroupBtn').onclick = regroupSelectedItems;
    document.getElementById('pMultiDupBtn').onclick = duplicateSelectedItems;
    document.getElementById('pMultiMoveBtn').onclick = () => { state.multiMoveUnlocked = !state.multiMoveUnlocked; updateSelectionBars(); renderAll(); renderRightPanel(); };
    document.getElementById('pMultiDelBtn').onclick = () => {
      if (confirm(`${state.selectedIds.length}個のオブジェクトを撤去しますか？`)) {
        recordHistory();
        deleteItemsBatch([...state.selectedIds]);
      }
    };
    return;
  }

  const sel = state.items[state.selectedId];
  if (state.tool === 'select' && sel) { panel.innerHTML = renderSelectedEditorHTML(sel); bindSelectedEditorEvents(sel); return; }
  if (state.tool === 'select' || state.tool === 'pan') {
    const canRegroup = canRegroupSelection();
    panel.innerHTML = `
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-slate-600">
        <div class="font-bold text-slate-800">ショートカット・操作ガイド</div>
        <ul class="list-disc pl-4 space-y-1 text-[11px]">
          <li><b>複数選択・グループ化</b>：Ctrl+クリックで複数選択 → Ctrl+G（解除: Ctrl+Shift+G）</li>
          <li><b>描画の中止</b>：線を引いている途中で Delete キーを押すと即座に中止できます</li>
          <li><b>コピー・切り取り・貼付</b>：Ctrl+C / Ctrl+X / Ctrl+V（別エリアへの貼付も可）</li>
          <li><b>元に戻す・やり直す</b>：Ctrl+Z / Ctrl+Y（上部の ↩ / ↪ ボタン）</li>
          <li><b>検索・保存・新規</b>：Ctrl+F（地図内検索）、Ctrl+S（JSON保存）、Alt+N（新規地図）</li>
          <li><b>図形ツール</b>：タップで「図形の移動」、2番目の「頂点の移動」で自由に変形できます</li>
        </ul>
        ${canRegroup ? '<button id="guideRegroupBtn" class="w-full py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-bold text-[11px]">直前に解除したグループを再グループ化</button>' : ''}
      </div>`;
    if (canRegroup) document.getElementById('guideRegroupBtn').onclick = regroupSelectedItems;
    return;
  }
  panel.innerHTML = renderDraftEditorHTML(state.tool);
  bindDraftEditorEvents(state.tool);
}

function renderDraftEditorHTML(tool) {
  const d = state.draft[tool];
  if (tool === 'rail') return `
    <div class="font-bold text-slate-800">鉄道・路面電車・バス路線</div>
    ${isLiteMode() ? '' : `
    ${(tramMode.active && tramMode.target === 'rail') ? renderTramModePanelHTML() : `
      <button type="button" id="d_startTramModeBtn" class="w-full py-2 px-2.5 rounded-xl bg-fuchsia-600 hover:bg-fuchsia-500 text-white font-bold text-[11px] shadow-xs flex items-center justify-center gap-1.5">
        <span>🚋</span><span>道路に沿って併用軌道を引く（路面電車）</span>
      </button>`}
    <button type="button" id="d_toggleCrossingsBtn" class="w-full py-1.5 px-2.5 rounded-xl border text-[11px] font-bold transition ${state.showAllRoadCrossings ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'}">
      🌉 立体交差・橋ピン表示: ${state.showAllRoadCrossings ? 'ON（交差点をタップして設定）' : 'OFF（タップで全交差点表示）'}
    </button>`}
    ${renderRailStyleSelect('d_railStyle', detectRailStyleIdEx(d))}
    <label class="block"><span class="text-slate-500">路線名</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('d_color', '路線カラー', d.color)}
    ${renderMetricRange('d_width', '太さ', d.width, 0.1, 16, 0.1, 16, true)}
    ${renderLineLabelSection('d', d)}
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-2 p-1.5 rounded-lg bg-slate-50 border"><input id="d_curved" type="checkbox" ${d.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;

  if (tool === 'station') return `
    <div class="font-bold text-slate-800">駅・ナンバリングを配置</div>
    <label class="block"><span class="text-slate-500">駅名</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderBadgeListEditor('d', d.badges)}
    <label class="block"><span class="text-slate-500">フォント（Adobe Fonts）</span>${renderFontSelect('d_fontId', d.fontId)}</label>
    ${renderMetricRange('d_st_fs', '大きさ', d.fontSize||11, 6, 48, 1, 96)}
    <div class="grid grid-cols-3 gap-1">${['box','circle','square'].map(s => `<button class="st-style py-1.5 rounded border ${d.style===s?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-s="${s}">${{box:'長方形枠',circle:'●＋文字',square:'□＋文字'}[s]}</button>`).join('')}</div>
    <div class="grid grid-cols-2 gap-1.5"><button id="d_st_horiz" class="py-1 rounded border font-semibold ${!d.vertical?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">横書き</button><button id="d_st_vert" class="py-1 rounded border font-semibold ${d.vertical?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">縦書き</button></div>
    ${renderRangeNumber('d_st_rot', '角度', d.rotate||0, -90, 90, 1, '°', 180)}
    <div class="grid grid-cols-4 gap-1">${['right','left','top','bottom'].map(p => `<button class="st-pos py-1 rounded border ${d.labelPos===p?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-p="${p}">${{right:'右',left:'左',top:'上',bottom:'下'}[p]}</button>`).join('')}</div>
    ${renderColorControl('d_color', '駅色', d.color)}
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-1.5"><input id="d_major" type="checkbox" ${d.major?'checked':''} class="accent-indigo-600"/><span>主要駅</span></label>`;

  if (tool === 'road') return `
    <div class="font-bold text-slate-800">道路・高速・ランプを引く</div>
    ${isLiteMode() ? '' : `
    <div class="grid grid-cols-1 gap-1.5">
      <button type="button" id="d_openIcPresetBtn" class="w-full py-2 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] shadow-xs flex items-center justify-center gap-1.5">
        <span>🛣️</span><span>ICプリセットを配置（トランペット・ハーフ等）</span>
      </button>
      <button type="button" id="d_toggleCrossingsBtn" class="w-full py-1.5 px-2.5 rounded-xl border text-[11px] font-bold transition ${state.showAllRoadCrossings ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'}">
        🌉 立体交差ピン表示: ${state.showAllRoadCrossings ? 'ON（交差点をタップして設定）' : 'OFF（タップで全交差点表示）'}
      </button>
    </div>`}
    ${renderRoadTypeSelect('d_roadType', detectRoadPresetId(d))}
    <label class="block"><span class="text-slate-500">道路名</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('d_color', '中身の色', d.color)}
    ${renderColorControl('d_border', '縁の色', d.borderColor)}
    ${renderMetricRange('d_width', '太さ', d.width, 0.1, 20, 0.1, 20, true)}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border cursor-pointer"><input id="d_oneWay" type="checkbox" ${d.oneWay?'checked':''} class="accent-indigo-600"/><span>一方通行の矢印を表示（片方向ランプ用）</span></label>
    ${renderLineLabelSection('d', d)}
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_curved" type="checkbox" ${d.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;

  if (tool === 'symbol') {
    const isSign = SYMBOLS.find(s => s.id === d.symbolId)?.isSign;
    return `
      <div class="font-bold text-slate-800">地図記号・バス停・標識</div>
      ${renderSymbolPicker(d.symbolId, 'draft-sym-btn')}
      <label class="block"><span class="text-slate-500">${isSign ? '路線番号（標識の中央に表示）' : '施設名・バス停名'}</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
      ${!isSign ? `<label class="block"><span class="text-slate-500">フォント（Adobe Fonts）</span>${renderFontSelect('d_fontId', d.fontId)}</label><div class="grid grid-cols-4 gap-1">${['right','left','top','bottom'].map(p => `<button class="sym-pos py-1 rounded border ${d.labelPos===p?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-p="${p}">${{right:'右',left:'左',top:'上',bottom:'下'}[p]}</button>`).join('')}</div>` : ''}
      ${renderColorControl('d_color', '色', d.color)}
      <div class="grid grid-cols-2 gap-2">
        <label class="block"><span class="text-slate-500">サイズ (<span id="d_size_v">${Math.round(d.size*100)}</span>%)</span><input id="d_size" type="range" min="0.5" max="3" step="0.1" value="${d.size}" class="w-full mt-1 accent-indigo-600"/></label>
        <label class="block"><span class="text-slate-500">向き (<span id="d_rot_v">${d.rotate||0}</span>°)</span><input id="d_rotate" type="range" min="-180" max="180" value="${d.rotate||0}" class="w-full mt-1 accent-indigo-600"/></label>
      </div>
      ${!isSign ? `<label class="block"><span class="text-slate-500">文字サイズ (<span id="d_fs_v">${pxToUnitDisp(d.fontSize, 1)}</span>${getMetricUnit()})</span><input id="d_fontSize" type="range" min="6" max="48" step="0.5" value="${d.fontSize}" class="w-full mt-1 accent-indigo-600"/></label>` : ''}
      ${!isSign ? `
        <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-semibold text-slate-600">文字のふち設定</span>
            <button type="button" id="d_sym_halo" class="px-2 py-0.5 rounded border text-[10px] font-bold ${d.halo!==false?'bg-indigo-600 text-white border-indigo-600':'bg-white text-slate-600'}">${d.halo!==false?'ふちON':'ふちOFF'}</button>
          </div>
          <div class="${d.halo===false?'opacity-50':''} space-y-2">
            ${renderColorControl('d_sym_haloColor', 'ふちの色', d.haloColor || '#ffffff')}
            ${renderMetricRange('d_sym_haloWidth', 'ふちの太さ', d.haloWidth ?? 3, 0, 20, 0.5, 40)}
          </div>
        </div>` : ''}
      ${renderLodSelect('d_lod', d.lod)}`;
  }

  if (tool === 'text') return `<div class="font-bold text-slate-800">文字を配置</div>${renderTextControls('d', d, false)}`;

  if (tool === 'shape') return `
    <div class="font-bold text-slate-800">図形を配置（頂点変形・追加可）</div>
    ${renderShapeTypeSelect('d_shapeType', d.shapeType || 'rect')}
    <label class="block"><span class="text-slate-500">図形の名前</span><input id="d_name" value="${esc(d.name || '図形')}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${d.shapeType !== 'free' ? `
      <div class="grid grid-cols-2 gap-2">
        ${renderMetricRange('d_sizeW', '初期幅', d.sizeW || 100, 20, 400, 5, 1000)}
        ${renderMetricRange('d_sizeH', '初期高さ', d.sizeH || 70, 20, 400, 5, 1000)}
      </div>` : '<p class="text-[10px] text-indigo-700 bg-indigo-50 p-1.5 rounded-lg border border-indigo-200">地図上を3点以上タップし「確定」で自由な多角形を作成します。</p>'}
    ${renderColorControl('d_fillColor', '塗りつぶし色', d.fillColor || '#93c5fd')}
    ${renderRangeNumber('d_fillOpacity', '塗りの不透明度', d.fillOpacity ?? 60, 0, 100, 5, '%', 100)}
    ${renderColorControl('d_color', '枠線の色', d.color || '#2563eb')}
    ${renderMetricRange('d_strokeWidth', '枠線の太さ', d.strokeWidth ?? 2, 0, 16, 0.1, 30)}
    <div class="grid grid-cols-2 gap-1.5">
      <button type="button" id="d_join_round" class="py-1.5 rounded border font-semibold text-[11px] ${(d.strokeJoin||'round')==='round'?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">丸縁（角丸）</button>
      <button type="button" id="d_join_miter" class="py-1.5 rounded border font-semibold text-[11px] ${d.strokeJoin==='miter'?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">角張り（直角）</button>
    </div>
    <select id="d_dash" class="w-full px-2 py-1.5 border rounded-lg bg-white text-[11px]">
      <option value="" ${!d.dash?'selected':''}>実線枠</option><option value="8 5" ${d.dash==='8 5'?'selected':''}>破線枠</option><option value="3 4" ${d.dash==='3 4'?'selected':''}>点線枠</option>
    </select>
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-2 p-1.5 rounded-lg bg-slate-50 border"><input id="d_curved" type="checkbox" ${d.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線（ベジェ）</span></label>`;

  if (tool === 'boundary') return `
    <div class="font-bold text-slate-800">境界線・住所界・丁目界</div>
    ${isLiteMode() ? `
      <button type="button" id="d_bndAboveRoadBtn" class="w-full py-1.5 px-2 rounded-lg border text-[10px] font-bold transition ${isBoundaryAboveRoad() ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'}">
        ${isBoundaryAboveRoad() ? '✅ 境界線は道路より手前（タッチ選択OK）' : '⬆️ 境界線を道路より手前へ移動（選択しやすくする）'}
      </button>` : (blockMode.active ? renderBlockModePanelHTML() : (tramMode.active && tramMode.target === 'boundary' ? renderTramModePanelHTML() : `
      <div class="space-y-1.5">
        <button type="button" id="d_startBndTraceBtn" class="w-full py-2 px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[11px] shadow-xs flex items-center justify-center gap-1.5">
          <span>📏</span><span>道路に沿って境界線を引く（住所界・丁目界）</span>
        </button>
        <button type="button" id="d_startBlockModeBtn" class="w-full py-2 px-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] shadow-xs flex items-center justify-center gap-1.5">
          <span>🏘️</span><span>道路で区切って町名・丁目エリアを作成</span>
        </button>
        <button type="button" id="d_bndAboveRoadBtn" class="w-full py-1.5 px-2 rounded-lg border text-[10px] font-bold transition ${isBoundaryAboveRoad() ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'}">
          ${isBoundaryAboveRoad() ? '✅ 境界線は道路より手前（タッチ選択OK）' : '⬆️ 境界線を道路より手前へ移動（選択しやすくする）'}
        </button>
      </div>`))}
    <div class="grid grid-cols-2 gap-1">
      <button class="bnd-preset py-1.5 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-900 text-[10px] font-bold" data-p="town">住所・町名界（上・優先）</button>
      <button class="bnd-preset py-1.5 rounded-lg border border-pink-200 bg-pink-50 hover:bg-pink-100 text-pink-800 text-[10px] font-bold" data-p="chome">丁目界（下側・細）</button>
    </div>
    <div class="grid grid-cols-3 gap-1">
      <button class="bnd-preset py-1 rounded border bg-slate-50 text-[10px] font-semibold" data-p="admin">行政界</button>
      <button class="bnd-preset py-1 rounded border bg-amber-50 text-amber-900 text-[10px] font-semibold" data-p="contour_m">等高線(主)</button>
      <button class="bnd-preset py-1 rounded border bg-amber-100 text-amber-950 text-[10px] font-semibold" data-p="contour_i">計曲線+標高</button>
    </div>
    <label class="block">
      <span class="text-slate-500 text-[11px]">重なり順（住所界が常に丁目界の上）</span>
      <select id="d_bndRank" class="w-full mt-0.5 px-2 py-1 border border-rose-300 rounded-lg bg-white text-[11px] font-semibold">
        <option value="town" ${d.boundaryRank==='town'?'selected':''}>住所・町名界（優先・上側）</option>
        <option value="chome" ${d.boundaryRank==='chome'?'selected':''}>丁目界（下側に入る）</option>
        <option value="normal" ${(!d.boundaryRank || d.boundaryRank==='normal')?'selected':''}>通常（行政界・等高線など）</option>
      </select>
    </label>
    <label class="block"><span class="text-slate-500">名称・標高数値</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('d_color', '線の色', d.color)}
    ${renderMetricRange('d_width', '太さ', d.width, 0.1, 12, 0.1, 12, true)}
    <select id="d_dash" class="w-full px-2 py-1.5 border rounded-lg bg-white"><option value="" ${d.dash===''?'selected':''}>実線</option><option value="8 5" ${d.dash==='8 5'?'selected':''}>破線</option><option value="8 4 2 4" ${d.dash==='8 4 2 4'?'selected':''}>一点鎖線</option><option value="12 4 2 4 2 4" ${d.dash==='12 4 2 4 2 4'?'selected':''}>二点鎖線</option></select>
    ${renderLineLabelSection('d', d)}
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_double" type="checkbox" ${d.doubleLine?'checked':''} class="accent-indigo-600"/><span>二重線</span></label>
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_curved" type="checkbox" ${d.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;

  if (tool === 'terrain') return `
    <div class="font-bold text-slate-800">地形ポリゴン・町名エリア</div>
    ${isLiteMode() ? '' : (blockMode.active ? renderBlockModePanelHTML() : `
      <button type="button" id="d_startBlockModeBtn" class="w-full py-2 px-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-[11px] shadow-xs flex items-center justify-center gap-1.5">
        <span>🏘️</span><span>道路で区切って町名・丁目エリアを作成</span>
      </button>`)}
    <div class="space-y-1">${Object.entries(TERRAIN_TYPES).map(([k, v]) => `<button class="ter-type w-full flex items-center gap-2 p-1.5 rounded-lg border ${d.terrainType===k?'border-indigo-600 bg-indigo-50 font-bold':'border-slate-200 bg-white'}" data-t="${k}"><span class="w-4 h-4 rounded border" style="background:${v.color};border-color:${v.stroke}"></span><span>${v.name}</span></button>`).join('')}</div>
    <label class="block"><span class="text-slate-500">エリア名・町名（任意）</span><input id="d_name" value="${esc(d.name||'')}" placeholder="例: 中央一丁目" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_curved" type="checkbox" ${d.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線（ベジェ）</span></label>
    ${isLiteMode() ? '' : `<label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_merge" type="checkbox" ${d.autoMerge?'checked':''} class="accent-indigo-600"/><span>重なる同種地形を自動合体</span></label>`}`;

  if (tool === 'river') return `
    <div class="font-bold text-slate-800">河川・水路を引く</div>
    ${isLiteMode() ? '' : `
    <button type="button" id="d_toggleCrossingsBtn" class="w-full py-1.5 px-2.5 rounded-xl border text-[11px] font-bold transition ${state.showAllRoadCrossings ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100'}">
      🌉 立体交差・橋ピン表示: ${state.showAllRoadCrossings ? 'ON（交差点をタップして設定）' : 'OFF（タップで全交差点表示）'}
    </button>`}
    <label class="block"><span class="text-slate-500">河川名</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('d_color', '川の色', d.color)}
    ${renderMetricRange('d_width', '川幅', d.width, 0.5, 40, 0.5, 60)}
    ${renderLineLabelSection('d', d)}
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_curved" type="checkbox" ${d.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;
  return '';
}

function bindDraftEditorEvents(tool) {
  const d = state.draft[tool], byId = id => document.getElementById(id);
  if (byId('d_lod')) byId('d_lod').onchange = e => d.lod = e.target.value;
  if (byId('d_toggleCrossingsBtn')) byId('d_toggleCrossingsBtn').onclick = () => {
    state.showAllRoadCrossings = !state.showAllRoadCrossings;
    renderOverpassesAndPins(); renderRightPanel();
    if (state.showAllRoadCrossings) showToast('交差点の「＋」「⇅」「橋」をタップして立体交差・橋を設定できます');
  };
  bindLineLabelSection('d', d, p => Object.assign(d, p));
  if (tool === 'rail') {
    if (tramMode.active) bindTramModePanelEvents();
    if (byId('d_startTramModeBtn')) {
      byId('d_startTramModeBtn').onclick = () => {
        if (!requireEditUnlocked()) return;
        exitRoadAssistModes(true);
        if (state.drawingPoints.length) hooks.cancelDrawing?.();
        tramMode.active = true;
        tramMode.target = 'rail';
        renderTramAssistOverlay();
        renderRightPanel();
        showToast('道路の上をクリックして路面電車の併用区間を指定してください', 3200);
      };
    }
    byId('d_railStyle').onchange = e => { Object.assign(d, getRailStylePatchEx(e.target.value, true)); renderRightPanel(); };
    byId('d_name').oninput = e => d.name = e.target.value;
    bindColorControl('d_color', c => d.color = c);
    bindMetricRange('d_width', 0.1, 16, 0.1, v => d.width = v, 16);
    byId('d_curved').onchange = e => d.curved = e.target.checked;
  } else if (tool === 'station') {
    byId('d_name').oninput = e => d.name = e.target.value;
    bindBadgeListEditor('d', d.badges, (list, rerender) => { d.badges = list; if (rerender) renderRightPanel(); });
    byId('d_fontId').onchange = e => d.fontId = e.target.value;
    bindMetricRange('d_st_fs', 6, 48, 1, v => d.fontSize = v, 96);
    document.querySelectorAll('.st-style').forEach(b => b.onclick = () => { d.style = b.dataset.s; renderRightPanel(); });
    byId('d_st_horiz').onclick = () => { d.vertical = false; renderRightPanel(); };
    byId('d_st_vert').onclick = () => { d.vertical = true; renderRightPanel(); };
    bindRangeNumber('d_st_rot', -90, 90, 1, v => d.rotate = v, 180);
    document.querySelectorAll('.st-pos').forEach(b => b.onclick = () => { d.labelPos = b.dataset.p; renderRightPanel(); });
    bindColorControl('d_color', c => d.color = c);
    byId('d_major').onchange = e => d.major = e.target.checked;
  } else if (tool === 'road') {
    if (byId('d_openIcPresetBtn')) byId('d_openIcPresetBtn').onclick = () => { if (requireEditUnlocked()) openIcPresetModal(); };

    byId('d_roadType').onchange = e => {
      const p = getAllRoadPresets().find(r => r.id === e.target.value);
      if (p) {
        Object.assign(d, {
          roadPresetId: p.id, roadType: p.roadType, color: p.color,
          borderColor: p.borderColor, width: p.width, lod: p.lod,
          oneWay: !!p.oneWay
        });
        renderRightPanel();
      }
    };
    byId('d_name').oninput = e => d.name = e.target.value;
    bindColorControl('d_color', c => d.color = c);
    bindColorControl('d_border', c => d.borderColor = c);
    bindMetricRange('d_width', 0.1, 20, 0.1, v => d.width = v, 20);
    if (byId('d_oneWay')) byId('d_oneWay').onchange = e => d.oneWay = e.target.checked;
    byId('d_curved').onchange = e => d.curved = e.target.checked;
  } else if (tool === 'symbol') {
    document.querySelectorAll('.sym-cat-btn').forEach(b => b.onclick = () => { state.symbolCat = b.dataset.cat; renderRightPanel(); });
    document.querySelectorAll('.draft-sym-btn').forEach(b => b.onclick = () => {
      d.symbolId = b.dataset.symId;
      if (d.symbolId === 'bus_stop' || d.symbolId === 'bus_pole') { d.color = '#ec4899'; d.name = 'バス停'; }
      else if (d.symbolId === 'express_ic') d.color = '#16a34a';
      else if (d.symbolId === 'route_onigiri' || d.symbolId === 'route_hexa') { d.color = '#1d4ed8'; d.name = '1'; }
      else if (d.symbolId === 'route_exp') { d.color = '#15803d'; d.name = 'E1'; }
      renderRightPanel();
    });
    byId('d_name').oninput = e => d.name = e.target.value;
    if (byId('d_fontId')) byId('d_fontId').onchange = e => d.fontId = e.target.value;
    document.querySelectorAll('.sym-pos').forEach(b => b.onclick = () => { d.labelPos = b.dataset.p; renderRightPanel(); });
    bindColorControl('d_color', c => d.color = c);
    byId('d_size').oninput = e => { d.size = +e.target.value; byId('d_size_v').textContent = Math.round(d.size * 100); };
    byId('d_rotate').oninput = e => { d.rotate = +e.target.value; byId('d_rot_v').textContent = d.rotate; };
    if (byId('d_fontSize')) byId('d_fontSize').oninput = e => { d.fontSize = +e.target.value; byId('d_fs_v').textContent = pxToUnitDisp(d.fontSize, 1); };
    if (byId('d_sym_halo')) {
      byId('d_sym_halo').onclick = () => { d.halo = d.halo === false; renderRightPanel(); };
      bindColorControl('d_sym_haloColor', c => d.haloColor = c);
      bindMetricRange('d_sym_haloWidth', 0, 20, 0.5, v => d.haloWidth = v, 40);
    }
  } else if (tool === 'text') bindTextControls('d', d, p => Object.assign(d, p), renderRightPanel);
  else if (tool === 'shape') {
    const curvedShapes = ['circle', 'semicircle', 'crescent', 'heart'];
    byId('d_shapeType').onchange = e => { d.shapeType = e.target.value; d.curved = curvedShapes.includes(d.shapeType); renderRightPanel(); };
    byId('d_name').oninput = e => d.name = e.target.value;
    bindMetricRange('d_sizeW', 20, 400, 5, v => d.sizeW = v, 1000);
    bindMetricRange('d_sizeH', 20, 400, 5, v => d.sizeH = v, 1000);
    bindColorControl('d_fillColor', c => d.fillColor = c);
    bindRangeNumber('d_fillOpacity', 0, 100, 5, v => d.fillOpacity = v, 100);
    bindColorControl('d_color', c => d.color = c);
    bindMetricRange('d_strokeWidth', 0, 16, 0.1, v => d.strokeWidth = v, 30);
    byId('d_join_round').onclick = () => { d.strokeJoin = 'round'; renderRightPanel(); };
    byId('d_join_miter').onclick = () => { d.strokeJoin = 'miter'; renderRightPanel(); };
    byId('d_dash').onchange = e => d.dash = e.target.value;
    byId('d_curved').onchange = e => d.curved = e.target.checked;
  } else if (tool === 'boundary') {
    if (blockMode.active) bindBlockModePanelEvents();
    if (tramMode.active && tramMode.target === 'boundary') bindTramModePanelEvents();
    if (byId('d_startBndTraceBtn')) {
      byId('d_startBndTraceBtn').onclick = () => {
        if (!requireEditUnlocked()) return;
        exitRoadAssistModes(true);
        if (state.drawingPoints.length) hooks.cancelDrawing?.();
        tramMode.active = true;
        tramMode.target = 'boundary';
        renderTramAssistOverlay();
        renderRightPanel();
        showToast('道路の上をクリックして境界線（住所界・丁目界）の区間を指定してください', 3200);
      };
    }
    if (byId('d_bndAboveRoadBtn')) {
      byId('d_bndAboveRoadBtn').onclick = () => {
        setBoundaryAboveRoad(!isBoundaryAboveRoad(), false);
        renderRightPanel();
      };
    }
    if (byId('d_startBlockModeBtn')) {
      byId('d_startBlockModeBtn').onclick = () => {
        if (!requireEditUnlocked()) return;
        exitRoadAssistModes(true);
        if (state.drawingPoints.length) hooks.cancelDrawing?.();
        blockMode.active = true;
        computeRoadBlocks();
        renderRoadBlocksOverlay();
        renderRightPanel();
        showToast(blockMode.blocks.length ? `${blockMode.blocks.length}個の区画を検出しました。タップして選んでください` : '道路で囲まれた区画が見つかりませんでした', 3200);
      };
    }
    if (byId('d_bndRank')) byId('d_bndRank').onchange = e => d.boundaryRank = e.target.value;
    document.querySelectorAll('.bnd-preset').forEach(b => b.onclick = () => {
      const m = {
        town:{name:'住所界',boundaryRank:'town',color:'#e11d48',width:3.0,dash:'10 4 2 4',doubleLine:false,curved:false,showLabel:false,lod:'wide'},
        chome:{name:'丁目界',boundaryRank:'chome',color:'#f472b6',width:1.6,dash:'4 4',doubleLine:false,curved:false,showLabel:false,lod:'mid'},
        admin:{name:'境界線',boundaryRank:'normal',color:'#94a3b8',width:2.5,dash:'8 4 2 4',doubleLine:false,curved:true,showLabel:false,lod:'mid'},
        contour_m:{name:'等高線',boundaryRank:'normal',color:'#b08354',width:1,dash:'',doubleLine:false,curved:true,showLabel:false,lod:'detail'},
        contour_i:{name:'100',boundaryRank:'normal',color:'#8c5e35',width:2,dash:'',doubleLine:false,curved:true,showLabel:true,labelSize:9.5,labelPosPct:50,lod:'mid'}
      };
      Object.assign(d, m[b.dataset.p]); renderRightPanel();
    });
    byId('d_name').oninput = e => d.name = e.target.value;
    bindColorControl('d_color', c => d.color = c);
    bindMetricRange('d_width', 0.1, 12, 0.1, v => d.width = v, 12);
    byId('d_dash').onchange = e => d.dash = e.target.value;
    byId('d_double').onchange = e => d.doubleLine = e.target.checked;
    byId('d_curved').onchange = e => d.curved = e.target.checked;
  } else if (tool === 'terrain') {
    if (blockMode.active) bindBlockModePanelEvents();
    if (byId('d_startBlockModeBtn')) {
      byId('d_startBlockModeBtn').onclick = () => {
        if (!requireEditUnlocked()) return;
        exitRoadAssistModes(true);
        if (state.drawingPoints.length) hooks.cancelDrawing?.();
        blockMode.active = true;
        computeRoadBlocks();
        renderRoadBlocksOverlay();
        renderRightPanel();
        showToast(blockMode.blocks.length ? `${blockMode.blocks.length}個の区画を検出しました。タップして選んでください` : '道路で囲まれた区画が見つかりませんでした', 3200);
      };
    }
    document.querySelectorAll('.ter-type').forEach(b => b.onclick = () => { d.terrainType = b.dataset.t; renderRightPanel(); });
    byId('d_name').oninput = e => d.name = e.target.value;
    byId('d_curved').onchange = e => d.curved = e.target.checked;
    if (byId('d_merge')) byId('d_merge').onchange = e => d.autoMerge = e.target.checked;
  } else if (tool === 'river') {
    byId('d_name').oninput = e => d.name = e.target.value;
    bindColorControl('d_color', c => d.color = c);
    bindMetricRange('d_width', 0.5, 40, 0.5, v => d.width = v, 60);
    byId('d_curved').onchange = e => d.curved = e.target.checked;
  }
}

function renderSelectedEditorHTML(it) {
  let body = '';
  if (it.type === 'rail') body = `
    ${renderCrossingsSection(it)}
    ${renderTunnelSection(it)}
    ${renderRailStyleSelect('s_railStyle', detectRailStyleIdEx(it))}
    <label class="block"><span class="text-slate-500">路線名</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('s_color', '路線カラー', it.color||'#1e293b')}
    ${renderMetricRange('s_width', '太さ', it.width ?? 5, 0.1, 16, 0.1, 16, true)}
    ${renderLineLabelSection('s', it)}
    ${renderLodSelect('s_lod', it.lod||'wide')}
    <label class="flex items-center gap-2 p-1.5 rounded-lg bg-slate-50 border"><input id="s_curved" type="checkbox" ${it.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;
  else if (it.type === 'station') body = `
    <label class="block"><span class="text-slate-500">駅名</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderBadgeListEditor('s', getStationBadges(it))}
    <label class="block"><span class="text-slate-500">フォント（Adobe Fonts）</span>${renderFontSelect('s_fontId', it.fontId)}</label>
    ${renderMetricRange('s_st_fs', '大きさ', it.fontSize||11, 6, 48, 1, 96)}
    <div class="grid grid-cols-3 gap-1">${['box','circle','square'].map(s => `<button class="s-st-style py-1.5 rounded border ${it.style===s?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-s="${s}">${{box:'長方形枠',circle:'●＋文字',square:'□＋文字'}[s]}</button>`).join('')}</div>
    <div class="grid grid-cols-2 gap-1.5"><button id="s_st_horiz" class="py-1 rounded border font-semibold ${!it.vertical?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">横書き</button><button id="s_st_vert" class="py-1 rounded border font-semibold ${it.vertical?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">縦書き</button></div>
    ${renderRangeNumber('s_st_rot', '角度', it.rotate||0, -90, 90, 1, '°', 180)}
    <div class="grid grid-cols-4 gap-1">${['right','left','top','bottom'].map(p => `<button class="s-st-pos py-1 rounded border ${(it.labelPos||'right')===p?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-p="${p}">${{right:'右',left:'左',top:'上',bottom:'下'}[p]}</button>`).join('')}</div>
    ${renderColorControl('s_color', '駅色', it.color||'#1e293b')}
    ${renderLodSelect('s_lod', it.lod||'wide')}
    <label class="flex items-center gap-1.5"><input id="s_major" type="checkbox" ${it.major?'checked':''} class="accent-indigo-600"/><span>主要駅</span></label>`;
  else if (it.type === 'road') {
    body = `
    ${renderCrossingsSection(it)}
    ${renderTunnelSection(it)}
    ${renderRoadTypeSelect('s_roadType', detectRoadPresetId(it))}
    <label class="block"><span class="text-slate-500">道路名</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('s_color', '中身の色', it.color||'#f59e0b')}
    ${renderColorControl('s_border', '縁の色', it.borderColor||'#334155')}
    ${renderMetricRange('s_width', '太さ', it.width ?? 6, 0.1, 20, 0.1, 20, true)}
    <div class="flex items-center justify-between gap-1.5 p-2 rounded-lg bg-slate-50 border">
      <label class="flex items-center gap-1.5 cursor-pointer font-semibold text-slate-700"><input id="s_oneWay" type="checkbox" ${it.oneWay?'checked':''} class="accent-indigo-600"/><span>一方通行の矢印</span></label>
      <button type="button" id="s_reverseRoadBtn" class="px-2 py-0.5 rounded bg-white border border-slate-300 hover:bg-indigo-50 text-[10px] font-bold text-slate-700">⇄ 向き反転</button>
    </div>
    ${renderLineLabelSection('s', it)}
    ${renderLodSelect('s_lod', it.lod||'wide')}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="s_curved" type="checkbox" ${it.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;
  }
  else if (it.type === 'symbol' && it.isScaleBar) {
    const sbMeters = Math.max(0.5, Number(it.scaleMeters) || 100);
    const sbPx = round1(metersToPx(sbMeters));
    body = `
      <div class="p-2 rounded-lg bg-sky-50 border border-sky-200 text-[11px] text-sky-900 space-y-1">
        <div class="font-bold">📏 縮尺バー（オブジェクト）</div>
        <div class="text-[10px] text-sky-700">現在のエリア基準（1px = ${state.metersPerPx || 1}m）での幅：<b>${sbPx}px</b></div>
      </div>
      <label class="block"><span class="text-slate-500">名称（一覧表示用）</span><input id="s_name" value="${esc(it.name || '')}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
      <div class="space-y-1">
        <span class="text-slate-500 text-[11px]">縮尺の幅（メートル）</span>
        <div class="flex flex-wrap gap-1">
          ${[10, 20, 50, 100, 200, 500, 1000, 2000, 5000].map(m => `<button type="button" class="s-sb-preset px-2 py-1 rounded border text-[10px] font-bold ${Math.abs(sbMeters - m) < 0.01 ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-indigo-50'}" data-m="${m}">${formatMeters(m)}</button>`).join('')}
        </div>
        ${renderRangeNumber('s_sb_meters', 'カスタム幅（m）', sbMeters, 1, 10000, 1, 'm', 500000)}
      </div>
      <label class="block">
        <span class="text-slate-500 text-[11px]">デザイン</span>
        <select id="s_sb_style" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg bg-white text-[11px] font-semibold">
          <option value="striped" ${(it.barStyle || 'striped') === 'striped' ? 'selected' : ''}>白黒交互（地図帳・まっぷる風）</option>
          <option value="simple" ${it.barStyle === 'simple' ? 'selected' : ''}>シンプル線（コの字）</option>
          <option value="solid" ${it.barStyle === 'solid' ? 'selected' : ''}>単色太バー</option>
        </select>
      </label>
      <div class="grid grid-cols-2 gap-2">
        <label class="block">
          <span class="text-slate-500 text-[11px]">目盛り分割数</span>
          <select id="s_sb_divs" class="w-full mt-0.5 px-2 py-1 border rounded-lg bg-white text-[11px]">
            ${[1, 2, 4, 5].map(d => `<option value="${d}" ${(it.divisions || 4) == d ? 'selected' : ''}>${d}分割</option>`).join('')}
          </select>
        </label>
        <label class="flex items-center gap-1.5 mt-4 cursor-pointer text-[11px] font-semibold text-slate-700">
          <input id="s_sb_bg" type="checkbox" ${it.showBg !== false ? 'checked' : ''} class="accent-indigo-600"/>
          <span>白背景カード</span>
        </label>
      </div>
      ${renderColorControl('s_color', 'バー・文字の色', it.color || '#1e293b')}
      <div class="grid grid-cols-2 gap-2">
        ${renderMetricRange('s_sb_fs', '文字サイズ', it.fontSize || 11, 6, 48, 1, 120)}
        ${renderMetricRange('s_sb_bh', 'バーの高さ', it.barHeight || 7, 3, 30, 1, 80)}
      </div>
      ${renderRangeNumber('s_sb_rot', '回転角度', it.rotate || 0, -180, 180, 1, '°', 360)}
      <div class="grid grid-cols-2 gap-1.5">
        <label class="block"><span class="text-[10px] text-slate-500">X座標 (${getMetricUnit()})</span><input id="s_sb_x" type="number" step="0.5" value="${pxToUnitDisp(it.x || 0, 1)}" class="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono"/></label>
        <label class="block"><span class="text-[10px] text-slate-500">Y座標 (${getMetricUnit()})</span><input id="s_sb_y" type="number" step="0.5" value="${pxToUnitDisp(it.y || 0, 1)}" class="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono"/></label>
      </div>
      ${renderLodSelect('s_lod', it.lod || 'wide')}`;
  } else if (it.type === 'symbol') {
    const isSign = SYMBOLS.find(s => s.id === it.symbolId)?.isSign;
    body = `
      ${renderSymbolPicker(it.symbolId, 'sel-sym-btn')}
      <label class="block"><span class="text-slate-500">${isSign ? '路線番号（標識の中央に表示）' : '施設名・バス停名'}</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
      ${!isSign ? `<label class="block"><span class="text-slate-500">フォント（Adobe Fonts）</span>${renderFontSelect('s_fontId', it.fontId)}</label><div class="grid grid-cols-4 gap-1">${['right','left','top','bottom'].map(p => `<button class="s-sym-pos py-1 rounded border ${(it.labelPos||'right')===p?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-p="${p}">${{right:'右',left:'左',top:'上',bottom:'下'}[p]}</button>`).join('')}</div>` : ''}
      ${renderColorControl('s_color', '色', it.color||'#1e293b')}
      <div class="grid grid-cols-2 gap-2">
        <label class="block"><span class="text-slate-500">サイズ (<span id="s_size_v">${Math.round((it.size||1)*100)}</span>%)</span><input id="s_size" type="range" min="0.5" max="3" step="0.1" value="${it.size||1}" class="w-full mt-1 accent-indigo-600"/></label>
        <label class="block"><span class="text-slate-500">向き (<span id="s_rot_v">${it.rotate||0}</span>°)</span><input id="s_rotate" type="range" min="-180" max="180" value="${it.rotate||0}" class="w-full mt-1 accent-indigo-600"/></label>
      </div>
      ${!isSign ? `<label class="block"><span class="text-slate-500">文字サイズ (<span id="s_fs_v">${pxToUnitDisp(it.fontSize||12, 1)}</span>${getMetricUnit()})</span><input id="s_fontSize" type="range" min="6" max="48" step="0.5" value="${it.fontSize||12}" class="w-full mt-1 accent-indigo-600"/></label>` : ''}
      ${!isSign ? `
        <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-semibold text-slate-600">文字のふち設定</span>
            <button type="button" id="s_sym_halo" class="px-2 py-0.5 rounded border text-[10px] font-bold ${it.halo!==false?'bg-indigo-600 text-white border-indigo-600':'bg-white text-slate-600'}">${it.halo!==false?'ふちON':'ふちOFF'}</button>
          </div>
          <div class="${it.halo===false?'opacity-50':''} space-y-2">
            ${renderColorControl('s_sym_haloColor', 'ふちの色', it.haloColor || '#ffffff')}
            ${renderMetricRange('s_sym_haloWidth', 'ふちの太さ', it.haloWidth ?? 3, 0, 20, 0.5, 40)}
          </div>
        </div>` : ''}
      ${renderLodSelect('s_lod', it.lod||'mid')}`;
  } else if (it.type === 'text') body = renderTextControls('s', it, true);
  else if (it.type === 'shape') {
    const shpPts = toArraySafe(it.points).filter(p => p && isFinite(p.x) && isFinite(p.y));
    const shpXs = shpPts.map(p => p.x), shpYs = shpPts.map(p => p.y);
    const curWPx = shpPts.length >= 2 ? Math.max(1, Math.round(Math.max(...shpXs) - Math.min(...shpXs))) : (it.sizeW || 100);
    const curHPx = shpPts.length >= 2 ? Math.max(1, Math.round(Math.max(...shpYs) - Math.min(...shpYs))) : (it.sizeH || 70);
    const isM = state.unitMode !== 'px';
    const unitLbl = isM ? 'm' : 'px';
    const mpp = Number(state.metersPerPx) || 1;
    const dispW = isM ? round1(curWPx * mpp) : curWPx;
    const dispH = isM ? round1(curHPx * mpp) : curHPx;
    const maxSlider = isM ? Math.max(600, Math.round(600 * mpp)) : 600;
    const maxInput = isM ? Math.max(3000, Math.round(3000 * mpp)) : 3000;
    body = `
    ${renderShapeTypeSelect('s_shapeType', it.shapeType || 'rect')}
    <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
      ${renderRangeNumber('s_shpScale', '拡大・縮小（縦横比維持）', 100, 10, 500, 1, '%', 1000)}
      <div class="flex gap-1">
        <button type="button" id="s_shpScaleMinus" class="flex-1 py-1 bg-white hover:bg-slate-100 border border-slate-300 rounded font-semibold text-[11px]">-10%</button>
        <button type="button" id="s_shpScaleReset" class="flex-1 py-1 bg-white hover:bg-slate-100 border border-slate-300 rounded font-semibold text-[11px]">100%</button>
        <button type="button" id="s_shpScalePlus" class="flex-1 py-1 bg-white hover:bg-slate-100 border border-slate-300 rounded font-semibold text-[11px]">+10%</button>
      </div>
      <div class="grid grid-cols-2 gap-2 pt-1 border-t border-slate-200">
        ${renderRangeNumber('s_sizeW', '横の長さ（幅）', dispW, 1, maxSlider, isM && mpp < 1 ? 0.5 : 1, unitLbl, maxInput)}
        ${renderRangeNumber('s_sizeH', '縦の長さ（高さ）', dispH, 1, maxSlider, isM && mpp < 1 ? 0.5 : 1, unitLbl, maxInput)}
      </div>
      <label class="flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold text-slate-600">
        <input id="s_keepAspect" type="checkbox" class="accent-indigo-600"/>
        <span>幅・高さ変更時に縦横比を固定</span>
      </label>
    </div>
    <label class="block"><span class="text-slate-500">図形の名前（ダブルクリックでも入力可）</span><input id="s_name" value="${esc(it.name || '')}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
      <label class="flex items-center gap-2 cursor-pointer font-semibold text-slate-700"><input id="s_shp_showLabel" type="checkbox" ${it.showLabel?'checked':''} class="accent-indigo-600"/><span>図形の中央に名前を表示</span></label>
      <div id="s_shp_lblBox" class="${it.showLabel?'':'hidden'} pt-1">
        ${renderMetricRange('s_shp_labelSize', '文字サイズ', it.labelSize || 12, 8, 48, 1, 120)}
      </div>
    </div>
    ${renderColorControl('s_fillColor', '塗りつぶし色', it.fillColor || '#93c5fd')}
    ${renderRangeNumber('s_fillOpacity', '塗りの不透明度', it.fillOpacity ?? 60, 0, 100, 5, '%', 100)}
    ${renderColorControl('s_color', '枠線の色', it.color || '#2563eb')}
    ${renderMetricRange('s_strokeWidth', '枠線の太さ', it.strokeWidth ?? 2, 0, 16, 0.1, 30)}
    <div class="grid grid-cols-2 gap-1.5">
      <button type="button" id="s_join_round" class="py-1.5 rounded border font-semibold text-[11px] ${(it.strokeJoin||'round')==='round'?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">丸縁（角丸）</button>
      <button type="button" id="s_join_miter" class="py-1.5 rounded border font-semibold text-[11px] ${it.strokeJoin==='miter'?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">角張り（直角）</button>
    </div>
    <select id="s_dash" class="w-full px-2 py-1.5 border rounded-lg bg-white text-[11px]">
      <option value="" ${!it.dash?'selected':''}>実線枠</option><option value="8 5" ${it.dash==='8 5'?'selected':''}>破線枠</option><option value="3 4" ${it.dash==='3 4'?'selected':''}>点線枠</option>
    </select>
    ${renderLodSelect('s_lod', it.lod || 'wide')}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="s_curved" type="checkbox" ${it.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線（ベジェ）</span></label>`;
  }
  else if (it.type === 'image') body = `
    <label class="flex items-center gap-2 p-2 rounded-lg ${it.isBase ? 'bg-amber-50 border-amber-300 text-amber-900' : 'bg-slate-50 border-slate-200 text-slate-700'} border cursor-pointer font-bold">
      <input id="s_isBase" type="checkbox" ${it.isBase ? 'checked' : ''} class="accent-amber-600"/>
      <span>下地にする（地形・線路より下側に移動）</span>
    </label>
    <label class="block"><span class="text-slate-500">画像名</span><input id="s_name" value="${esc(it.name || '画像')}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderRangeNumber('s_imgScale', '拡大・縮小', it.scale ?? 100, 5, 500, 1, '%', 1000)}
    <div class="flex gap-1">
      <button type="button" id="s_imgScaleMinus" class="flex-1 py-1 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded font-semibold text-[11px]">-10%</button>
      <button type="button" id="s_imgScaleReset" class="flex-1 py-1 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded font-semibold text-[11px]">100%</button>
      <button type="button" id="s_imgScalePlus" class="flex-1 py-1 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded font-semibold text-[11px]">+10%</button>
    </div>
    <div class="grid grid-cols-2 gap-1.5">
      <label class="block"><span class="text-[10px] text-slate-500">X座標 (${getMetricUnit()})</span><input id="s_imgX" type="number" step="0.5" value="${pxToUnitDisp(it.x || 0, 1)}" class="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono"/></label>
      <label class="block"><span class="text-[10px] text-slate-500">Y座標 (${getMetricUnit()})</span><input id="s_imgY" type="number" step="0.5" value="${pxToUnitDisp(it.y || 0, 1)}" class="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono"/></label>
    </div>
    ${renderRangeNumber('s_imgRotate', '回転角度', it.rotate || 0, -180, 180, 1, '°', 360)}
    ${renderRangeNumber('s_imgOpacity', '透明度（不透明度）', it.opacity ?? 100, 5, 100, 1, '%', 100)}
    ${renderRangeNumber('s_imgSaturate', '彩度', it.saturate ?? 100, 0, 200, 1, '%', 300)}
    ${renderLodSelect('s_lod', it.lod || 'wide')}`;
  else if (it.type === 'boundary') body = `
    <div class="grid grid-cols-2 gap-1">
      <button type="button" class="s-bnd-preset py-1.5 rounded-lg border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-900 text-[10px] font-bold" data-p="town">住所・町名界（上）</button>
      <button type="button" class="s-bnd-preset py-1.5 rounded-lg border border-pink-200 bg-pink-50 hover:bg-pink-100 text-pink-800 text-[10px] font-bold" data-p="chome">丁目界（下側・細）</button>
    </div>
    <label class="block">
      <span class="text-slate-500 text-[11px]">重なり順（住所界が常に丁目界の上）</span>
      <select id="s_bndRank" class="w-full mt-0.5 px-2 py-1 border border-rose-300 rounded-lg bg-white text-[11px] font-semibold">
        <option value="town" ${it.boundaryRank==='town'?'selected':''}>住所・町名界（優先・上側）</option>
        <option value="chome" ${it.boundaryRank==='chome'?'selected':''}>丁目界（下側に入る）</option>
        <option value="normal" ${(!it.boundaryRank || it.boundaryRank==='normal')?'selected':''}>通常（行政界・等高線など）</option>
      </select>
    </label>
    <label class="block"><span class="text-slate-500">名称・標高数値</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('s_color', '線の色', it.color||'#94a3b8')}
    ${renderMetricRange('s_width', '太さ', it.width ?? 2.5, 0.1, 12, 0.1, 12, true)}
    <select id="s_dash" class="w-full px-2 py-1.5 border rounded-lg bg-white"><option value="" ${(it.dash||'')===''?'selected':''}>実線</option><option value="8 5" ${it.dash==='8 5'?'selected':''}>破線</option><option value="8 4 2 4" ${it.dash==='8 4 2 4'?'selected':''}>一点鎖線</option><option value="12 4 2 4 2 4" ${it.dash==='12 4 2 4 2 4'?'selected':''}>二点鎖線</option></select>
    ${renderLineLabelSection('s', it)}
    ${renderLodSelect('s_lod', it.lod||'mid')}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="s_double" type="checkbox" ${it.doubleLine?'checked':''} class="accent-indigo-600"/><span>二重線</span></label>
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="s_curved" type="checkbox" ${it.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;
  else if (it.type === 'terrain') body = `
    ${(it.customFill || it.districtRank) ? `
      <div class="p-2 rounded-xl bg-rose-50/70 border border-rose-200 space-y-2">
        <div class="text-[11px] font-bold text-rose-900">🏘️ 町名・丁目エリア設定</div>
        <select id="s_distRank" class="w-full px-2 py-1 border border-rose-300 rounded-lg bg-white text-[11px] font-semibold">
          <option value="town" ${it.districtRank==='town'?'selected':''}>町名エリア（住所）</option>
          <option value="chome" ${it.districtRank==='chome'?'selected':''}>丁目エリア</option>
          <option value="" ${!it.districtRank?'selected':''}>通常地形</option>
        </select>
        ${renderColorControl('s_customFill', '薄い塗り色', it.customFill || '#fbcfe8')}
        ${renderRangeNumber('s_customOpacity', '色の濃さ（不透明度）', it.customOpacity ?? 32, 5, 90, 2, '%', 100)}
        ${renderMetricRange('s_terLabelSize', '文字サイズ', it.labelSize || (it.districtRank==='town'?15:12), 8, 48, 1, 120)}
      </div>` : ''}
    <div class="space-y-1">${Object.entries(TERRAIN_TYPES).map(([k, v]) => `<button class="s-ter-type w-full flex items-center gap-2 p-1.5 rounded-lg border ${it.terrainType===k?'border-indigo-600 bg-indigo-50 font-bold':'border-slate-200 bg-white'}" data-t="${k}"><span class="w-4 h-4 rounded border" style="background:${v.color};border-color:${v.stroke}"></span><span>${v.name}</span></button>`).join('')}</div>
    <label class="block"><span class="text-slate-500">エリア名・町名</span><input id="s_name" value="${esc(it.name||'')}" placeholder="例: 中央一丁目" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderLodSelect('s_lod', it.lod||'wide')}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="s_curved" type="checkbox" ${it.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線（ベジェ）</span></label>
    ${isLiteMode() ? '' : '<button id="s_merge_btn" class="w-full py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold">重なる同種地形を合体</button>'}`;
  else if (it.type === 'river') body = `
    ${renderCrossingsSection(it)}
    <label class="block"><span class="text-slate-500">河川名</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('s_color', '川の色', it.color||'#7cc7ed')}
    ${renderMetricRange('s_width', '川幅', it.width ?? 6, 0.5, 40, 0.5, 60)}
    ${renderLineLabelSection('s', it)}
    ${renderLodSelect('s_lod', it.lod||'wide')}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="s_curved" type="checkbox" ${it.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;

  const cats = getAllCategories();
  const selPtsForLen = toArraySafe(it.points);
  let metricBadgeHTML = '';
  if (selPtsForLen.length >= 2) {
    const isClosedPoly = it.type === 'shape' || it.type === 'terrain';
    const lenPx = calcPathLengthPx(selPtsForLen, isClosedPoly);
    const lenM = formatMeters(pxToMeters(lenPx));
    const primaryLen = state.unitMode === 'px' ? `${round1(lenPx)}px` : lenM;
    const subLen = state.unitMode === 'px' ? `(${lenM})` : `(${round1(lenPx)}px)`;
    metricBadgeHTML = `<div class="px-2 py-1 rounded-lg bg-sky-50 border border-sky-200 text-[10px] text-sky-900 flex items-center justify-between">
      <span class="font-bold">${isClosedPoly ? '📏 外周長' : '📏 全長'}</span>
      <span class="font-mono font-bold">${primaryLen} <span class="text-sky-600 font-normal">${subLen}</span></span>
    </div>`;
  }
  return `
    ${returnToolAfterLongPress ? `
      <button id="returnPrevToolBtn" type="button" class="w-full py-1.5 px-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[11px] shadow-xs">
        ← ${esc(LAYER_LABELS[returnToolAfterLongPress] || returnToolAfterLongPress)}ツールに戻る
      </button>` : ''}
    <div class="flex items-center justify-between pb-1.5 border-b border-slate-200">
      <span class="font-bold text-indigo-700">選択中の編集</span>
      <button id="deselectBtn" class="text-[11px] text-slate-500 hover:text-slate-800">選択解除</button>
    </div>
    <label class="block">
      <span class="text-slate-500 text-[11px]">会社・分類フォルダ（任意）</span>
      <input id="s_category" list="selCatList" value="${esc(it.category || '')}" placeholder="例: JR / 〇〇電鉄 / 高速道路" class="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded-lg bg-white text-[11px]"/>
      <datalist id="selCatList">${cats.map(c => `<option value="${esc(c)}"></option>`).join('')}</datalist>
    </label>
    ${metricBadgeHTML}
    ${body}
    ${renderZOrderButtons()}
    <div class="pt-2 border-t border-slate-200 grid grid-cols-2 gap-1.5">
      <button id="duplicateSelectedBtn" class="py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold">複製する</button>
      <button id="deleteSelectedBtn" class="py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold">撤去する</button>
    </div>`;
}

function bindSelectedEditorEvents(it) {
  const patch = obj => {
    recordHistoryDebounced();
    saveItem({ ...state.items[it.id], ...obj });
    updateSelectionBars();
  };
  const byId = id => document.getElementById(id);
  if (byId('returnPrevToolBtn')) {
    byId('returnPrevToolBtn').onclick = () => {
      const prev = returnToolAfterLongPress;
      returnToolAfterLongPress = null;
      if (prev) {
        hooks.setTool(prev);
        syncCanvasPointerMode();
      }
    };
  }
  byId('deselectBtn').onclick = () => { returnToolAfterLongPress = null; setSelectionIds([]); updateSelectionBars(); renderAll(); renderRightPanel(); };
  byId('duplicateSelectedBtn').onclick = duplicateSelectedItems;
  byId('deleteSelectedBtn').onclick = () => { recordHistory(); deleteItem(it.id); };
  byId('zFrontBtn').onclick = () => moveZOrder(state.items[it.id], 'front');
  byId('zForwardBtn').onclick = () => moveZOrder(state.items[it.id], 'forward');
  byId('zBackwardBtn').onclick = () => moveZOrder(state.items[it.id], 'backward');
  byId('zBackBtn').onclick = () => moveZOrder(state.items[it.id], 'back');
  if (byId('s_category')) byId('s_category').onchange = e => { patch({ category: e.target.value.trim() }); renderObjectListModal(); };
  if (byId('s_lod')) byId('s_lod').onchange = e => patch({ lod: e.target.value });
  bindLineLabelSection('s', it, patch);

  if (it.type === 'rail') {
    bindCrossingsSection(it);
    bindTunnelSection(it, patch);
    byId('s_railStyle').onchange = e => { patch(getRailStylePatchEx(e.target.value, false)); renderRightPanel(); };
    byId('s_name').oninput = e => patch({ name: e.target.value });
    bindColorControl('s_color', c => patch({ color: c }));
    bindMetricRange('s_width', 0.1, 16, 0.1, v => patch({ width: v }), 16);
    byId('s_curved').onchange = e => patch({ curved: e.target.checked });
  } else if (it.type === 'station') {
    byId('s_name').oninput = e => patch({ name: e.target.value });
    bindBadgeListEditor('s', getStationBadges(it), (list, rerender) => { patch({ badges: list, code: '', badgeShape: 'none' }); if (rerender) renderRightPanel(); });
    byId('s_fontId').onchange = e => patch({ fontId: e.target.value });
    bindMetricRange('s_st_fs', 6, 48, 1, v => patch({ fontSize: v }), 96);
    document.querySelectorAll('.s-st-style').forEach(b => b.onclick = () => { patch({ style: b.dataset.s }); renderRightPanel(); });
    byId('s_st_horiz').onclick = () => { patch({ vertical: false }); renderRightPanel(); };
    byId('s_st_vert').onclick = () => { patch({ vertical: true }); renderRightPanel(); };
    bindRangeNumber('s_st_rot', -90, 90, 1, v => patch({ rotate: v }), 180);
    document.querySelectorAll('.s-st-pos').forEach(b => b.onclick = () => { patch({ labelPos: b.dataset.p }); renderRightPanel(); });
    bindColorControl('s_color', c => patch({ color: c }));
    byId('s_major').onchange = e => patch({ major: e.target.checked });
  } else if (it.type === 'road') {
    bindCrossingsSection(it);
    bindTunnelSection(it, patch);
    byId('s_roadType').onchange = e => {
      const p = getAllRoadPresets().find(r => r.id === e.target.value);
      if (p) {
        patch({
          roadPresetId: p.id, roadType: p.roadType, color: p.color,
          borderColor: p.borderColor, width: p.width, lod: p.lod,
          oneWay: !!p.oneWay
        });
        renderRightPanel();
      }
    };
    byId('s_name').oninput = e => patch({ name: e.target.value });
    bindColorControl('s_color', c => patch({ color: c }));
    bindColorControl('s_border', c => patch({ borderColor: c }));
    bindMetricRange('s_width', 0.1, 20, 0.1, v => patch({ width: v }), 20);
    if (byId('s_oneWay')) byId('s_oneWay').onchange = e => patch({ oneWay: e.target.checked });
    if (byId('s_reverseRoadBtn')) byId('s_reverseRoadBtn').onclick = () => {
      const cur = state.items[it.id];
      const pts = toArraySafe(cur?.points);
      if (pts.length < 2) return;
      recordHistory();
      const rev = [...pts].reverse().map(p => {
        const np = { ...p };
        const tmpIn = np.hIn;
        if (np.hOut) np.hIn = np.hOut; else delete np.hIn;
        if (tmpIn) np.hOut = tmpIn; else delete np.hOut;
        return np;
      });
      saveItem({ ...cur, points: rev });
      showToast('道路の向きを反転しました');
    };
    byId('s_curved').onchange = e => patch({ curved: e.target.checked });
  } else if (it.type === 'symbol' && it.isScaleBar) {
    byId('s_name').oninput = e => patch({ name: e.target.value });
    document.querySelectorAll('.s-sb-preset').forEach(b => {
      b.onclick = () => {
        const m = Number(b.dataset.m) || 100;
        patch({ scaleMeters: m, name: `縮尺バー（${formatMeters(m)}）` });
        renderRightPanel();
        renderObjectListModal();
      };
    });
    bindRangeNumber('s_sb_meters', 1, 10000, 1, v => {
      patch({ scaleMeters: v, name: `縮尺バー（${formatMeters(v)}）` });
    }, 500000);
    byId('s_sb_style').onchange = e => patch({ barStyle: e.target.value });
    byId('s_sb_divs').onchange = e => patch({ divisions: +e.target.value || 4 });
    byId('s_sb_bg').onchange = e => patch({ showBg: e.target.checked });
    bindColorControl('s_color', c => patch({ color: c }));
    bindMetricRange('s_sb_fs', 6, 48, 1, v => patch({ fontSize: v }), 120);
    bindMetricRange('s_sb_bh', 3, 30, 1, v => patch({ barHeight: v }), 80);
    bindRangeNumber('s_sb_rot', -180, 180, 1, v => patch({ rotate: v }), 360);
    byId('s_sb_x').oninput = e => patch({ x: unitDispToPx(+e.target.value || 0) });
    byId('s_sb_y').oninput = e => patch({ y: unitDispToPx(+e.target.value || 0) });
  } else if (it.type === 'symbol') {
    document.querySelectorAll('.sym-cat-btn').forEach(b => b.onclick = () => { state.symbolCat = b.dataset.cat; renderRightPanel(); });
    document.querySelectorAll('.sel-sym-btn').forEach(b => b.onclick = () => { patch({ symbolId: b.dataset.symId }); renderRightPanel(); });
    byId('s_name').oninput = e => patch({ name: e.target.value });
    if (byId('s_fontId')) byId('s_fontId').onchange = e => patch({ fontId: e.target.value });
    document.querySelectorAll('.s-sym-pos').forEach(b => b.onclick = () => { patch({ labelPos: b.dataset.p }); renderRightPanel(); });
    bindColorControl('s_color', c => patch({ color: c }));
    byId('s_size').oninput = e => { const v = +e.target.value; byId('s_size_v').textContent = Math.round(v * 100); patch({ size: v }); };
    byId('s_rotate').oninput = e => { const v = +e.target.value; byId('s_rot_v').textContent = v; patch({ rotate: v }); };
    if (byId('s_fontSize')) byId('s_fontSize').oninput = e => { const v = +e.target.value; byId('s_fs_v').textContent = pxToUnitDisp(v, 1); patch({ fontSize: v }); };
    if (byId('s_sym_halo')) {
      byId('s_sym_halo').onclick = () => { patch({ halo: state.items[it.id].halo === false }); renderRightPanel(); };
      bindColorControl('s_sym_haloColor', c => patch({ haloColor: c }));
      bindMetricRange('s_sym_haloWidth', 0, 20, 0.5, v => patch({ haloWidth: v }), 40);
    }
  } else if (it.type === 'text') bindTextControls('s', state.items[it.id], patch, renderRightPanel);
  else if (it.type === 'shape') {
    if (byId('s_shapeType')) {
      byId('s_shapeType').onchange = e => {
        const nextShape = e.target.value;
        const cur = state.items[it.id];
        if (!cur) return;
        if (nextShape === 'free') {
          patch({ shapeType: 'free' });
          return;
        }
        const pts = toArraySafe(cur.points).filter(p => p && isFinite(p.x) && isFinite(p.y));
        let cx = 0, cy = 0, w = cur.sizeW || 100, h = cur.sizeH || 70;
        if (pts.length >= 2) {
          const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
          const minX = Math.min(...xs), maxX = Math.max(...xs);
          const minY = Math.min(...ys), maxY = Math.max(...ys);
          cx = (minX + maxX) / 2;
          cy = (minY + maxY) / 2;
          w = Math.max(20, maxX - minX);
          h = Math.max(20, maxY - minY);
        }
        const { points, curved } = createShapePoints(nextShape, cx, cy, w, h);
        recordHistory();
        saveItem({ ...cur, shapeType: nextShape, points, curved });
        updateSelectionBars(); renderRightPanel();
        showToast('図形の形を変更しました');
      };
    }
    const getShapeBounds = (pts) => {
      const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
    };
    const scaleHandleXY = (h, p, cx, cy, rx, ry) => {
      if (!h) return h;
      const nh = { ...h };
      if (typeof nh.dx === 'number') nh.dx = round1(nh.dx * rx);
      if (typeof nh.dy === 'number') nh.dy = round1(nh.dy * ry);
      if (typeof nh.x === 'number' && typeof nh.y === 'number') {
        const isAbs = Math.hypot(p.x, p.y) > 50 && Math.hypot(nh.x - p.x, nh.y - p.y) < Math.hypot(nh.x, nh.y);
        nh.x = isAbs ? round1(cx + (nh.x - cx) * rx) : round1(nh.x * rx);
        nh.y = isAbs ? round1(cy + (nh.y - cy) * ry) : round1(nh.y * ry);
      }
      return nh;
    };
    const transformPts = (pts, cx, cy, rx, ry) => pts.map(p => ({
      ...p,
      x: round1(cx + (p.x - cx) * rx),
      y: round1(cy + (p.y - cy) * ry),
      ...(p.hIn ? { hIn: scaleHandleXY(p.hIn, p, cx, cy, rx, ry) } : {}),
      ...(p.hOut ? { hOut: scaleHandleXY(p.hOut, p, cx, cy, rx, ry) } : {})
    }));
    const syncRangeInputs = (id, val, min, max) => {
      const rEl = byId(id), nEl = byId(`${id}_num`);
      if (nEl) nEl.value = Math.round(val);
      if (rEl) rEl.value = Math.max(min, Math.min(max, Math.round(val)));
    };

    let basePts = JSON.parse(JSON.stringify(toArraySafe(it.points).filter(p => p && isFinite(p.x) && isFinite(p.y))));
    let baseB = basePts.length >= 2 ? getShapeBounds(basePts) : { cx: 0, cy: 0, w: it.sizeW || 100, h: it.sizeH || 70 };
    let curScalePct = 100;

    const isMUnit = state.unitMode !== 'px';
    const mppNow = Number(state.metersPerPx) || 1;
    const shpMaxSlider = isMUnit ? Math.max(600, Math.round(600 * mppNow)) : 600;
    const shpMaxInput = isMUnit ? Math.max(3000, Math.round(3000 * mppNow)) : 3000;
    const toDispLen = pxVal => isMUnit ? round1(pxVal * mppNow) : Math.round(pxVal);
    const toPxLen = dispVal => isMUnit ? metersToPx(dispVal) : dispVal;

    const applyUniformScale = (pct) => {
      if (basePts.length < 2) return;
      curScalePct = Math.max(10, Math.min(1000, Math.round(pct)));
      const ratio = curScalePct / 100;
      const nextPts = transformPts(basePts, baseB.cx, baseB.cy, ratio, ratio);
      const nextW = Math.max(1, Math.round(baseB.w * ratio));
      const nextH = Math.max(1, Math.round(baseB.h * ratio));
      syncRangeInputs('s_sizeW', toDispLen(nextW), 1, shpMaxSlider);
      syncRangeInputs('s_sizeH', toDispLen(nextH), 1, shpMaxSlider);
      patch({ points: nextPts, sizeW: nextW, sizeH: nextH });
    };

    bindRangeNumber('s_shpScale', 10, 500, 1, v => applyUniformScale(v), 1000);
    if (byId('s_shpScaleMinus')) byId('s_shpScaleMinus').onclick = () => {
      const next = Math.max(10, curScalePct - 10);
      syncRangeInputs('s_shpScale', next, 10, 500);
      applyUniformScale(next);
    };
    if (byId('s_shpScaleReset')) byId('s_shpScaleReset').onclick = () => {
      syncRangeInputs('s_shpScale', 100, 10, 500);
      applyUniformScale(100);
    };
    if (byId('s_shpScalePlus')) byId('s_shpScalePlus').onclick = () => {
      const next = Math.min(1000, curScalePct + 10);
      syncRangeInputs('s_shpScale', next, 10, 500);
      applyUniformScale(next);
    };

    const resizeShapeAxis = (axis, nextDispVal) => {
      const cur = state.items[it.id];
      if (!cur) return;
      const pts = toArraySafe(cur.points).filter(p => p && isFinite(p.x) && isFinite(p.y));
      if (pts.length < 2) return;
      const b = getShapeBounds(pts);
      const curSpan = axis === 'x' ? b.w : b.h;
      if (curSpan < 0.5) return;
      const nextPxVal = Math.max(1, toPxLen(nextDispVal));
      const ratio = nextPxVal / curSpan;
      const keepAspect = !!byId('s_keepAspect')?.checked;
      const rx = (axis === 'x' || keepAspect) ? ratio : 1;
      const ry = (axis === 'y' || keepAspect) ? ratio : 1;
      const nextPts = transformPts(pts, b.cx, b.cy, rx, ry);
      const nb = getShapeBounds(nextPts);
      const nextW = Math.max(1, Math.round(nb.w));
      const nextH = Math.max(1, Math.round(nb.h));
      if (keepAspect) {
        if (axis === 'x') syncRangeInputs('s_sizeH', toDispLen(nextH), 1, shpMaxSlider);
        else syncRangeInputs('s_sizeW', toDispLen(nextW), 1, shpMaxSlider);
      }
      basePts = JSON.parse(JSON.stringify(nextPts));
      baseB = nb;
      curScalePct = 100;
      syncRangeInputs('s_shpScale', 100, 10, 500);
      patch({ points: nextPts, sizeW: nextW, sizeH: nextH });
    };
    const shpStep = (isMUnit && mppNow < 1) ? 0.5 : 1;
    bindRangeNumber('s_sizeW', 1, shpMaxSlider, shpStep, v => resizeShapeAxis('x', v), shpMaxInput);
    bindRangeNumber('s_sizeH', 1, shpMaxSlider, shpStep, v => resizeShapeAxis('y', v), shpMaxInput);

    byId('s_name').oninput = e => patch({ name: e.target.value });
    byId('s_shp_showLabel').onchange = e => { const v = e.target.checked; byId('s_shp_lblBox').classList.toggle('hidden', !v); patch({ showLabel: v }); };
    bindMetricRange('s_shp_labelSize', 8, 48, 1, v => patch({ labelSize: v }), 120);
    bindColorControl('s_fillColor', c => patch({ fillColor: c }));
    bindRangeNumber('s_fillOpacity', 0, 100, 5, v => patch({ fillOpacity: v }), 100);
    bindColorControl('s_color', c => patch({ color: c }));
    bindMetricRange('s_strokeWidth', 0, 16, 0.1, v => patch({ strokeWidth: v }), 30);
    byId('s_join_round').onclick = () => { patch({ strokeJoin: 'round' }); renderRightPanel(); };
    byId('s_join_miter').onclick = () => { patch({ strokeJoin: 'miter' }); renderRightPanel(); };
    byId('s_dash').onchange = e => patch({ dash: e.target.value });
    byId('s_curved').onchange = e => patch({ curved: e.target.checked });
  } else if (it.type === 'image') {
    if (byId('s_isBase')) {
      byId('s_isBase').onchange = e => {
        recordHistory();
        const nextIsBase = e.target.checked;
        const maxZ = Object.values(state.items)
          .filter(x => x.type === 'image' && !!x.isBase === nextIsBase)
          .reduce((m, x) => Math.max(m, x.zIndex || 0), -1);
        const updated = { ...state.items[it.id], isBase: nextIsBase, zIndex: maxZ + 1 };
        state.items[updated.id] = updated;
        saveItem(updated);
        renderAll();
        renderRightPanel();
        renderObjectListModal();
        showToast(nextIsBase ? '下地（最背面）へ移動しました' : '通常の画像レイヤーに戻しました');
      };
    }
    byId('s_name').oninput = e => patch({ name: e.target.value });
    bindRangeNumber('s_imgScale', 5, 500, 1, v => patch({ scale: v }), 1000);
    byId('s_imgScaleMinus').onclick = () => { const v = Math.max(5, (state.items[it.id].scale ?? 100) - 10); patch({ scale: v }); renderRightPanel(); };
    byId('s_imgScaleReset').onclick = () => { patch({ scale: 100 }); renderRightPanel(); };
    byId('s_imgScalePlus').onclick = () => { const v = Math.min(1000, (state.items[it.id].scale ?? 100) + 10); patch({ scale: v }); renderRightPanel(); };
    byId('s_imgX').oninput = e => patch({ x: unitDispToPx(+e.target.value || 0) });
    byId('s_imgY').oninput = e => patch({ y: unitDispToPx(+e.target.value || 0) });
    bindRangeNumber('s_imgRotate', -180, 180, 1, v => patch({ rotate: v }), 360);
    bindRangeNumber('s_imgOpacity', 5, 100, 1, v => patch({ opacity: v }), 100);
    bindRangeNumber('s_imgSaturate', 0, 200, 1, v => patch({ saturate: v }), 300);
  } else if (it.type === 'boundary') {
    document.querySelectorAll('.s-bnd-preset').forEach(b => b.onclick = () => {
      const m = {
        town: { boundaryRank: 'town', color: '#e11d48', width: 3.0, dash: '10 4 2 4', lod: 'wide' },
        chome: { boundaryRank: 'chome', color: '#f472b6', width: 1.6, dash: '4 4', lod: 'mid' }
      };
      patch(m[b.dataset.p]);
      renderAll(); renderRightPanel();
    });
    if (byId('s_bndRank')) byId('s_bndRank').onchange = e => { patch({ boundaryRank: e.target.value }); renderAll(); };
    byId('s_name').oninput = e => patch({ name: e.target.value });
    bindColorControl('s_color', c => patch({ color: c }));
    bindMetricRange('s_width', 0.1, 12, 0.1, v => patch({ width: v }), 12);
    byId('s_dash').onchange = e => patch({ dash: e.target.value });
    byId('s_double').onchange = e => patch({ doubleLine: e.target.checked });
    byId('s_curved').onchange = e => patch({ curved: e.target.checked });
  } else if (it.type === 'terrain') {
    if (byId('s_distRank')) byId('s_distRank').onchange = e => { patch({ districtRank: e.target.value || '' }); renderAll(); };
    if (byId('s_customFill')) bindColorControl('s_customFill', c => patch({ customFill: c }));
    if (byId('s_customOpacity')) bindRangeNumber('s_customOpacity', 5, 90, 2, v => patch({ customOpacity: v }), 100);
    if (byId('s_terLabelSize')) bindMetricRange('s_terLabelSize', 8, 48, 1, v => patch({ labelSize: v }), 120);
    document.querySelectorAll('.s-ter-type').forEach(b => b.onclick = () => { patch({ terrainType: b.dataset.t, customFill: '', districtRank: '' }); renderRightPanel(); });
    byId('s_name').oninput = e => patch({ name: e.target.value });
    byId('s_curved').onchange = e => patch({ curved: e.target.checked });
    if (byId('s_merge_btn')) byId('s_merge_btn').onclick = () => mergeOverlappingTerrains(state.items[it.id]);
  } else if (it.type === 'river') {
    bindCrossingsSection(it);
    byId('s_name').oninput = e => patch({ name: e.target.value });
    bindColorControl('s_color', c => patch({ color: c }));
    bindMetricRange('s_width', 0.5, 40, 0.5, v => patch({ width: v }), 60);
    byId('s_curved').onchange = e => patch({ curved: e.target.checked });
  }
}


// ==================== 立体交差（交差点タップ）モーダル ====================
let activeCrossing = null;

function setOverpassChoice(topId, bottomId, x, y, bridge = false, underpass = false) {
  if (!requireEditUnlocked()) return;
  if (!Array.isArray(state.roadOverpasses)) state.roadOverpasses = [];
  state.roadOverpasses = state.roadOverpasses.filter(ov => {
    if (!ov) return false;
    const samePair = (ov.topId === topId && ov.bottomId === bottomId) || (ov.topId === bottomId && ov.bottomId === topId);
    if (!samePair) return true;
    return Math.hypot((ov.x || 0) - x, (ov.y || 0) - y) >= 100;
  });
  if (topId && bottomId) {
    state.roadOverpasses.push({
      id: uid('ovp'), topId, bottomId, x: round1(x), y: round1(y),
      bridge: !!bridge, underpass: !!underpass
    });
  }
  saveMeta();
  renderAll();
  renderRightPanel();
}

function clearOverpassChoice(idA, idB, x, y, ovId = null) {
  if (!requireEditUnlocked()) return;
  if (!Array.isArray(state.roadOverpasses)) state.roadOverpasses = [];
  state.roadOverpasses = state.roadOverpasses.filter(ov => {
    if (!ov) return false;
    if (ovId && ov.id === ovId) return false;
    const samePair = (ov.topId === idA && ov.bottomId === idB) || (ov.topId === idB && ov.bottomId === idA);
    if (!samePair) return true;
    return Math.hypot((ov.x || 0) - x, (ov.y || 0) - y) >= 120;
  });
  saveMeta();
  renderAll();
  renderRightPanel();
}

function applyAllOverpassesForExpressway(expId) {
  if (!requireEditUnlocked()) return;
  const exp = state.items[expId];
  if (!exp) return;
  const crossings = findAllCrossingsForItem(expId);
  let count = 0;
  if (!Array.isArray(state.roadOverpasses)) state.roadOverpasses = [];
  crossings.forEach(c => {
    if (exp.type === 'road' && c.roadB.roadType === 'expressway') return;
    if (exp.type === 'rail' && c.roadB.type === 'rail') return;
    state.roadOverpasses = state.roadOverpasses.filter(ov => {
      if (!ov) return false;
      const samePair = (ov.topId === expId && ov.bottomId === c.roadB.id) || (ov.topId === c.roadB.id && ov.bottomId === expId);
      if (!samePair) return true;
      return Math.hypot((ov.x || 0) - c.x, (ov.y || 0) - c.y) >= 100;
    });
    const isBridge = c.roadB.type === 'river';
    state.roadOverpasses.push({
      id: uid('ovp'), topId: expId, bottomId: c.roadB.id,
      x: round1(c.x), y: round1(c.y), bridge: isBridge, underpass: false
    });
    count++;
  });
  saveMeta();
  renderOverpassesAndPins();
  renderRightPanel();
  document.getElementById('crossingModal')?.classList.add('hidden');
  showToast(count > 0 ? `${count}箇所の交差点を立体交差（川は橋）にしました` : '対象の交差点はありません');
}

export function openCrossingModal(idA, idB, x, y) {
  const rA = state.items[idA], rB = state.items[idB];
  if (!rA || !rB) return;
  // 優先表示順：高速道路 > 鉄道 > 一般道 > 河川
  const rank = it => it.roadType === 'expressway' ? 4 : (it.type === 'rail' ? 3 : (it.type === 'road' ? 2 : 1));
  let first = rA, second = rB;
  if (rank(rB) > rank(rA)) { first = rB; second = rA; }

  const ov = findOverpassAt(first.id, second.id, x, y);
  activeCrossing = { idA: first.id, idB: second.id, x, y, ovId: ov?.id || null };

  const nameA = `${getItemDisplayTitle(first)}（${getRoadKindTag(first)}）`;
  const nameB = `${getItemDisplayTitle(second)}（${getRoadKindTag(second)}）`;

  const statusEl = document.getElementById('crossCurrentStatus');
  if (statusEl) {
    if (!ov) statusEl.textContent = '➕ 平面交差（通常）';
    else {
      const topName = ov.topId === first.id ? getItemDisplayTitle(first) : getItemDisplayTitle(second);
      const extras = [ov.bridge ? '橋表記' : '', ov.underpass ? 'アンダーパス' : ''].filter(Boolean).join('・');
      statusEl.textContent = `🌉 立体交差：${topName} が上${extras ? `（${extras}）` : ''}`;
    }
  }
  const infoA = document.getElementById('crossRoadAInfo');
  const infoB = document.getElementById('crossRoadBInfo');
  if (infoA) infoA.innerHTML = `<span class="inline-block w-2.5 h-2.5 rounded-full mr-1 align-middle border border-slate-400" style="background:${esc(first.color || '#f59e0b')}"></span>${esc(nameA)}`;
  if (infoB) infoB.innerHTML = `<span class="inline-block w-2.5 h-2.5 rounded-full mr-1 align-middle border border-slate-400" style="background:${esc(second.color || '#f59e0b')}"></span>${esc(nameB)}`;

  // 橋＆アンダーパストグルの初期状態（川との初設定時は橋をデフォルトONに）
  const bridgeCb = document.getElementById('crossBridgeToggle');
  const underCb = document.getElementById('crossUnderpassToggle');
  if (bridgeCb) bridgeCb.checked = ov ? !!ov.bridge : (first.type === 'river' || second.type === 'river');
  if (underCb) underCb.checked = ov ? !!ov.underpass : false;

  const lblA = document.getElementById('crossSetATopLabel');
  const lblB = document.getElementById('crossSetBTopLabel');
  if (lblA) lblA.textContent = `⬆️ ${nameA} を上にする`;
  if (lblB) lblB.textContent = `⬆️ ${nameB} を上にする`;

  const btnA = document.getElementById('crossSetATopBtn');
  const btnB = document.getElementById('crossSetBTopBtn');
  const btnFlat = document.getElementById('crossSetFlatBtn');
  const activeCls = 'border-emerald-500 bg-emerald-50 text-emerald-950';
  const idleCls = 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800';
  if (btnA) btnA.className = `w-full py-2.5 px-3 rounded-xl border-2 text-left font-bold flex items-center justify-between gap-2 transition ${ov && ov.topId === first.id ? activeCls : idleCls}`;
  if (btnB) btnB.className = `w-full py-2.5 px-3 rounded-xl border-2 text-left font-bold flex items-center justify-between gap-2 transition ${ov && ov.topId === second.id ? activeCls : idleCls}`;
  if (btnFlat) btnFlat.className = `w-full py-2 px-3 rounded-xl border text-left font-bold flex items-center justify-between gap-2 transition ${!ov ? 'border-indigo-400 bg-indigo-50 text-indigo-900' : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'}`;

  const batchBtn = document.getElementById('crossBatchExpresswayBtn');
  if (batchBtn) {
    const canBatch = it => it.type === 'rail' || it.roadType === 'expressway' || it.roadType === 'ramp';
    const targetLine = canBatch(first) ? first : (canBatch(second) ? second : null);
    if (targetLine) {
      batchBtn.classList.remove('hidden');
      batchBtn.textContent = `⚡ 「${getItemDisplayTitle(targetLine)}」の交差点をすべて上（川は橋）にする`;
      batchBtn.dataset.expId = targetLine.id;
    } else {
      batchBtn.classList.add('hidden');
    }
  }

  document.getElementById('crossingModal')?.classList.remove('hidden');
}

// ==================== インターチェンジ（IC）プリセット生成 ====================
const IC_THEMES = {
  exp:    { color: '#2da46e', borderColor: '#166534', presetId: 'ramp_exp' },
  urban:  { color: '#0284c7', borderColor: '#075985', presetId: 'ramp_urban' },
  bypass: { color: '#f59e0b', borderColor: '#92400e', presetId: 'ramp_exp' }
};

const icCfg = {
  type: 'trumpet',
  len: 220,
  spread: 120,
  rot: 0,
  rampW: 3.6,
  theme: 'exp',
  includeMain: true,
  flipX: false,
  flipY: false,
  oneWay: true
};

function transformIcPt(x, y, cx, cy, rotDeg, flipX, flipY) {
  let px = flipX ? -x : x;
  let py = flipY ? -y : y;
  const rad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  return {
    x: round1(cx + px * cos - py * sin),
    y: round1(cy + px * sin + py * cos)
  };
}

function buildIcGeometry(cfg, cx = 0, cy = 0) {
  const L = Math.max(80, Number(cfg.len) || 220);
  const H = Math.max(40, Number(cfg.spread) || 120);
  const halfL = L / 2;
  const th = IC_THEMES[cfg.theme] || IC_THEMES.exp;
  const rampW = Math.max(1.5, Number(cfg.rampW) || 3.6);
  const mainW = Math.max(5.5, round1(rampW * 1.95));
  const tr = (x, y) => transformIcPt(x, y, cx, cy, cfg.rot, cfg.flipX, cfg.flipY);

  const roads = [];
  const overpassPairs = []; // { topIdx, bottomIdx, x, y }

  let mainIdx = -1;
  if (cfg.includeMain) {
    mainIdx = roads.length;
    roads.push({
      role: 'main',
      name: '高速本線',
      roadType: 'expressway',
      roadPresetId: 'expressway',
      color: th.color,
      borderColor: th.borderColor,
      width: mainW,
      curved: false,
      oneWay: false,
      points: [tr(-halfL, 0), tr(0, 0), tr(halfL, 0)]
    });
  }

  if (cfg.type === 'trumpet') {
    // 1. 接続一般道（IC取付道路・下方向へ伸び、本線を跨ぐ/くぐる）
    const stemIdx = roads.length;
    roads.push({
      role: 'stem',
      name: 'IC接続道路',
      roadType: 'national',
      roadPresetId: 'national',
      color: '#f59e0b',
      borderColor: '#78350f',
      width: Math.max(4.5, round1(rampW * 1.35)),
      curved: true,
      oneWay: false,
      points: [tr(0, -H * 0.25), tr(0, H * 0.42), tr(0, H * 0.95)]
    });
    // 2. ループランプ（1車線・右上へ丸く回って本線へ合流）
    const loopIdx = roads.length;
    roads.push({
      role: 'ramp',
      name: 'ICループランプ',
      roadType: 'ramp',
      roadPresetId: th.presetId,
      color: th.color,
      borderColor: th.borderColor,
      width: rampW,
      curved: true,
      oneWay: cfg.oneWay,
      points: [
        tr(0, H * 0.42),
        tr(halfL * 0.48, H * 0.56),
        tr(halfL * 0.54, H * 0.16),
        tr(halfL * 0.26, -H * 0.22),
        tr(0, -H * 0.28),
        tr(-halfL * 0.32, -H * 0.12),
        tr(-halfL * 0.65, 0)
      ]
    });
    // 3. 左側ダイレクトランプ（1車線・本線左から接続道路へ）
    roads.push({
      role: 'ramp',
      name: 'ICランプ(西)',
      roadType: 'ramp',
      roadPresetId: th.presetId,
      color: th.color,
      borderColor: th.borderColor,
      width: rampW,
      curved: true,
      oneWay: cfg.oneWay,
      points: [
        tr(-halfL * 0.78, 0),
        tr(-halfL * 0.34, H * 0.14),
        tr(-halfL * 0.08, H * 0.38),
        tr(0, H * 0.62)
      ]
    });
    // 4. 右側ダイレクトランプ（1車線・接続道路から本線右へ）
    roads.push({
      role: 'ramp',
      name: 'ICランプ(東)',
      roadType: 'ramp',
      roadPresetId: th.presetId,
      color: th.color,
      borderColor: th.borderColor,
      width: rampW,
      curved: true,
      oneWay: cfg.oneWay,
      points: [
        tr(0, H * 0.62),
        tr(halfL * 0.14, H * 0.34),
        tr(halfL * 0.45, H * 0.12),
        tr(halfL * 0.82, 0)
      ]
    });

    if (mainIdx >= 0) {
      const ovPt1 = tr(0, 0);
      overpassPairs.push({ topIdx: mainIdx, bottomIdx: stemIdx, x: ovPt1.x, y: ovPt1.y });
      const ovPt2 = tr(halfL * 0.46, 0);
      overpassPairs.push({ topIdx: mainIdx, bottomIdx: loopIdx, x: ovPt2.x, y: ovPt2.y });
    }
  } else if (cfg.type === 'half_ramp') {
    // 首都高・ハーフランプ型（片方向出口＋片方向入口の2本・1車線）
    roads.push({
      role: 'ramp',
      name: '出口ランプ(1車線)',
      roadType: 'ramp',
      roadPresetId: th.presetId,
      color: th.color,
      borderColor: th.borderColor,
      width: rampW,
      curved: true,
      oneWay: cfg.oneWay,
      points: [
        tr(-halfL * 0.72, -mainW * 0.25),
        tr(-halfL * 0.25, -H * 0.14),
        tr(halfL * 0.18, -H * 0.52),
        tr(halfL * 0.52, -H * 0.72)
      ]
    });
    roads.push({
      role: 'ramp',
      name: '入口ランプ(1車線)',
      roadType: 'ramp',
      roadPresetId: th.presetId,
      color: th.color,
      borderColor: th.borderColor,
      width: rampW,
      curved: true,
      oneWay: cfg.oneWay,
      points: [
        tr(halfL * 0.52, H * 0.72),
        tr(halfL * 0.18, H * 0.52),
        tr(-halfL * 0.25, H * 0.14),
        tr(-halfL * 0.72, mainW * 0.25)
      ]
    });
  } else if (cfg.type === 'diamond') {
    // ダイヤモンド型IC（交差一般道＋4本の斜め1車線ランプ）
    const crossIdx = roads.length;
    roads.push({
      role: 'cross',
      name: '交差一般道',
      roadType: 'national',
      roadPresetId: 'national',
      color: '#f59e0b',
      borderColor: '#78350f',
      width: Math.max(4.5, round1(rampW * 1.4)),
      curved: false,
      oneWay: false,
      points: [tr(0, -H * 0.85), tr(0, 0), tr(0, H * 0.85)]
    });
    const quad = [
      { n: 'ランプ(北西)', pts: [tr(-halfL * 0.78, 0), tr(-halfL * 0.34, -H * 0.22), tr(0, -H * 0.52)] },
      { n: 'ランプ(北東)', pts: [tr(0, -H * 0.52), tr(halfL * 0.34, -H * 0.22), tr(halfL * 0.78, 0)] },
      { n: 'ランプ(南西)', pts: [tr(-halfL * 0.78, 0), tr(-halfL * 0.34, H * 0.22), tr(0, H * 0.52)] },
      { n: 'ランプ(南東)', pts: [tr(0, H * 0.52), tr(halfL * 0.34, H * 0.22), tr(halfL * 0.78, 0)] }
    ];
    quad.forEach(q => {
      roads.push({
        role: 'ramp',
        name: q.n,
        roadType: 'ramp',
        roadPresetId: th.presetId,
        color: th.color,
        borderColor: th.borderColor,
        width: rampW,
        curved: true,
        oneWay: cfg.oneWay,
        points: q.pts
      });
    });
    if (mainIdx >= 0) {
      const ovPt = tr(0, 0);
      overpassPairs.push({ topIdx: mainIdx, bottomIdx: crossIdx, x: ovPt.x, y: ovPt.y });
    }
  } else {
    // 片方向ランプ1本（首都高の単独入口・出口）
    roads.push({
      role: 'ramp',
      name: '片方向ランプ(1車線)',
      roadType: 'ramp',
      roadPresetId: th.presetId,
      color: th.color,
      borderColor: th.borderColor,
      width: rampW,
      curved: true,
      oneWay: cfg.oneWay,
      points: [
        tr(-halfL * 0.7, 0),
        tr(-halfL * 0.18, H * 0.12),
        tr(halfL * 0.22, H * 0.45),
        tr(halfL * 0.62, H * 0.72)
      ]
    });
  }

  return { roads, overpassPairs };
}

function renderIcPreview() {
  const svg = document.getElementById('icPreviewSvg');
  if (!svg) return;
  const { roads, overpassPairs } = buildIcGeometry(icCfg, 0, 0);
  const unit = getMetricUnit();
  const lenDisp = pxToUnitDisp(icCfg.len, 0);
  const sprDisp = pxToUnitDisp(icCfg.spread, 0);
  const wDisp = pxToUnitDisp(icCfg.rampW, 1);

  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setText('icLenVal', `${lenDisp}${unit}`);
  setText('icSpreadVal', `${sprDisp}${unit}`);
  setText('icRotVal', `${icCfg.rot}°`);
  setText('icRampWVal', `${wDisp}${unit}`);
  setText('icPreviewMeta', `長さ: ${lenDisp}${unit} / 幅: ${sprDisp}${unit} / 角度: ${icCfg.rot}° / ランプ: ${wDisp}${unit}`);

  // プレビュー用の簡易パス生成（曲線は二次/Catmull風）
  const toD = (pts, curved) => {
    if (!pts.length) return '';
    if (!curved || pts.length < 3) return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
    let d = `M${pts[0].x},${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      const c1x = round1(p1.x + (p2.x - p0.x) / 6), c1y = round1(p1.y + (p2.y - p0.y) / 6);
      const c2x = round1(p2.x - (p3.x - p1.x) / 6), c2y = round1(p2.y - (p3.y - p1.y) / 6);
      d += ` C${c1x},${c1y} ${c2x},${c2y} ${p2.x},${p2.y}`;
    }
    return d;
  };

  let allX = [], allY = [];
  roads.forEach(r => r.points.forEach(p => { allX.push(p.x); allY.push(p.y); }));
  const pad = 28;
  const minX = Math.min(-120, ...allX) - pad, maxX = Math.max(120, ...allX) + pad;
  const minY = Math.min(-80, ...allY) - pad, maxY = Math.max(80, ...allY) + pad;
  svg.setAttribute('viewBox', `${round1(minX)} ${round1(minY)} ${round1(maxX - minX)} ${round1(maxY - minY)}`);

  let borders = '', fills = '', ovps = '';
  roads.forEach(r => {
    const d = toD(r.points, r.curved);
    const bAdd = r.width < 2.5 ? 1.2 : 2.4;
    borders += `<path d="${d}" fill="none" stroke="${r.borderColor}" stroke-width="${r.width + bAdd}" stroke-linecap="round" stroke-linejoin="round"/>`;
    fills += `<path d="${d}" fill="none" stroke="${r.color}" stroke-width="${r.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
    if (r.roadType === 'expressway') {
      fills += `<path d="${d}" fill="none" stroke="#ffffff" stroke-width="1" stroke-dasharray="6 6" opacity="0.85"/>`;
    }
  });

  overpassPairs.forEach((op, idx) => {
    const top = roads[op.topIdx];
    if (!top) return;
    const d = toD(top.points, top.curved);
    const bAdd = top.width < 2.5 ? 1.2 : 2.4;
    ovps += `<clipPath id="ic_prev_cp_${idx}"><circle cx="${op.x}" cy="${op.y}" r="22"/></clipPath>`;
    ovps += `<g clip-path="url(#ic_prev_cp_${idx})">
      <path d="${d}" fill="none" stroke="${top.borderColor}" stroke-width="${top.width + bAdd}" stroke-linecap="round"/>
      <path d="${d}" fill="none" stroke="${top.color}" stroke-width="${top.width}" stroke-linecap="round"/>
      ${top.roadType === 'expressway' ? `<path d="${d}" fill="none" stroke="#ffffff" stroke-width="1" stroke-dasharray="6 6" opacity="0.85"/>` : ''}
    </g>`;
  });

  svg.innerHTML = `<g opacity="0.25"><line x1="-500" y1="0" x2="500" y2="0" stroke="#94a3b8" stroke-dasharray="4 4"/><line x1="0" y1="-500" x2="0" y2="500" stroke="#94a3b8" stroke-dasharray="4 4"/></g>${borders}${fills}${ovps}`;
}

function updateIcModalButtonsUI() {
  document.querySelectorAll('.ic-type-btn').forEach(b => {
    const act = b.dataset.ic === icCfg.type;
    b.className = `ic-type-btn py-2 px-2 rounded-xl border text-left transition ${act ? 'bg-emerald-50 border-emerald-500 text-emerald-950 ring-1 ring-emerald-400' : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'}`;
  });
  document.querySelectorAll('.ic-theme-btn').forEach(b => {
    const act = b.dataset.theme === icCfg.theme;
    b.className = `ic-theme-btn py-1 rounded-lg border text-[10px] font-bold transition ${act ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`;
  });
}

function openIcPresetModal() {
  updateIcModalButtonsUI();
  renderIcPreview();
  document.getElementById('icPresetModal')?.classList.remove('hidden');
}

function placeIcPresetOnMap() {
  if (!requireEditUnlocked()) return;
  const r = dom.svgEl?.getBoundingClientRect?.() || { width: 800, height: 600 };
  const cx = round1((-state.panX + r.width / 2) / state.zoom);
  const cy = round1((-state.panY + r.height / 2) / state.zoom);

  const icName = (document.getElementById('icNameInput')?.value || '').trim();
  const { roads, overpassPairs } = buildIcGeometry(icCfg, cx, cy);
  if (!roads.length) return;

  recordHistory();
  const maxZ = Object.values(state.items).filter(x => x.type === 'road').reduce((m, x) => Math.max(m, x.zIndex || 0), -1);
  const gid = roads.length >= 2 ? uid('grp') : null;

  const created = roads.map((spec, idx) => ({
    id: uid('roa'),
    type: 'road',
    name: icName ? `${icName} ${spec.name}` : spec.name,
    category: icName || 'インターチェンジ',
    roadType: spec.roadType,
    roadPresetId: spec.roadPresetId,
    color: spec.color,
    borderColor: spec.borderColor,
    width: spec.width,
    curved: spec.curved,
    oneWay: !!spec.oneWay,
    showLabel: false,
    labelSize: 11,
    labelPosPct: 50,
    lod: 'wide',
    zIndex: maxZ + 1 + idx,
    ...(gid ? { groupId: gid } : {}),
    points: spec.points
  }));

  created.forEach(c => { state.items[c.id] = c; });
  saveItemsBatch(created);

  if (overpassPairs.length) {
    if (!Array.isArray(state.roadOverpasses)) state.roadOverpasses = [];
    overpassPairs.forEach(op => {
      const topItem = created[op.topIdx], botItem = created[op.bottomIdx];
      if (topItem && botItem) {
        state.roadOverpasses.push({ id: uid('ovp'), topId: topItem.id, bottomId: botItem.id, x: op.x, y: op.y });
      }
    });
    saveMeta();
  }

  document.getElementById('icPresetModal')?.classList.add('hidden');
  state.tool = 'select';
  setSelectionIds(created.map(c => c.id));
  if (created.length >= 2) state.multiMoveUnlocked = true;
  syncCanvasPointerMode();
  updateSelectionBars();
  renderAll();
  renderRightPanel();
  renderObjectListModal();
  showToast(`ICプリセット（${created.length}本）を配置しました！ドラッグで位置合わせできます`, 3800);
}

// ==================== 全UIイベント初期登録 ====================
export function initUIEvents() {
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el[ev] = fn; };
  window.addEventListener('resize', applyMobilePanelHeight);

  if (isLiteMode()) {
    state.lodEnabled = true;
    state.draft.terrain.autoMerge = false;
    const lodEl = document.getElementById('lodToggle');
    if (lodEl) lodEl.checked = true;
  }
  on('switchModeBtn', 'onclick', () => {
    const target = isLiteMode() ? 'index.html' : 'lite.html';
    const u = new URL(target, location.href);
    if (state.roomId) u.searchParams.set('map', state.roomId);
    location.href = u.toString();
  });

  on('undoBtn', 'onclick', () => { if (requireEditUnlocked()) undoHistory(); });
  on('redoBtn', 'onclick', () => { if (requireEditUnlocked()) redoHistory(); });
  on('openSearchBtn', 'onclick', openSearchModal);
  on('closeSearchModalBtn', 'onclick', () => document.getElementById('searchModal')?.classList.add('hidden'));
  on('mapSearchInput', 'oninput', renderSearchResults);
  on('searchModal', 'onclick', e => { if (e.target.id === 'searchModal') e.target.classList.add('hidden'); });

  on('syncStatusBtn', 'onclick', () => showToast(state.syncDetail, 4000));
  on('vModeMoveBtn', 'onclick', () => { hooks.setVertexMode('move'); showToast('丸（○）をドラッグして頂点・端点を移動できます'); });
  on('vModeCurveBtn', 'onclick', () => {
    const sel = state.items[state.selectedId];
    if (sel && !sel.curved) {
      recordHistory();
      sel.curved = true;
      saveItem({ ...sel, curved: true });
      renderAll(); renderRightPanel();
    }
    hooks.setVertexMode('curve');
    showToast('オレンジの□で傾き調整（同じ図形・線の別頂点もそのまま連続調整できます）');
  });

  // 図形ダブルクリック（スマホはダブルタップ）でパワポ風テキスト入力
  const openShapeTextInput = (it, fallbackX, fallbackY) => {
    document.getElementById('shapeInlineTextInput')?.remove();
    const rect = dom.svgEl?.getBoundingClientRect();
    let left = fallbackX, top = fallbackY;
    const pts = toArraySafe(it.points).filter(p => p && isFinite(p.x) && isFinite(p.y));
    if (rect && pts.length >= 2) {
      const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      left = rect.left + cx * state.zoom + state.panX;
      top = rect.top + cy * state.zoom + state.panY;
    }
    const inp = document.createElement('input');
    inp.id = 'shapeInlineTextInput';
    inp.type = 'text';
    inp.value = it.name || '';
    inp.placeholder = '図形内の文字を入力...';
    inp.className = 'fixed z-50 px-2.5 py-1.5 rounded-lg border-2 border-indigo-500 bg-white/95 text-slate-900 font-bold text-xs shadow-xl focus:outline-none text-center';
    inp.style.width = '180px';
    inp.style.left = `${Math.max(12, Math.min(window.innerWidth - 192, left - 90))}px`;
    inp.style.top = `${Math.max(56, Math.min(window.innerHeight - 52, top - 18))}px`;
    document.body.appendChild(inp);
    inp.focus();
    inp.select();

    let done = false;
    const commit = (apply) => {
      if (done) return;
      done = true;
      const val = inp.value;
      inp.remove();
      if (!apply) return;
      const latest = state.items[it.id];
      if (!latest) return;
      recordHistory();
      saveItem({ ...latest, name: val, showLabel: val.trim() !== '' });
      renderAll(); renderRightPanel(); renderObjectListModal();
    };
    inp.onkeydown = ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); commit(true); }
      else if (ev.key === 'Escape') { ev.preventDefault(); commit(false); }
    };
    inp.onblur = () => commit(true);
  };

  const findShapeFromEvent = (e) => {
    const el = e.target?.closest?.('[data-shape-id], [data-id], [data-item-id]');
    const id = el?.getAttribute('data-shape-id') || el?.getAttribute('data-id') || el?.getAttribute('data-item-id')
      || (state.tool === 'select' ? state.selectedId : null);
    const it = id ? state.items[id] : null;
    return (it && it.type === 'shape') ? it : null;
  };

  if (dom.svgEl) {
    dom.svgEl.addEventListener('dblclick', e => {
      const shp = findShapeFromEvent(e);
      if (!shp) return;
      e.preventDefault(); e.stopPropagation();
      openShapeTextInput(shp, e.clientX, e.clientY);
    });
    let lastTapId = null, lastTapTime = 0;
    dom.svgEl.addEventListener('pointerup', e => {
      if (e.pointerType !== 'touch') return;
      const shp = findShapeFromEvent(e);
      if (!shp) { lastTapId = null; return; }
      const now = Date.now();
      if (lastTapId === shp.id && now - lastTapTime < 350) {
        lastTapId = null;
        openShapeTextInput(shp, e.clientX, e.clientY);
      } else {
        lastTapId = shp.id;
        lastTapTime = now;
      }
    });

    // 描画ツール中に既存オブジェクトを長押し（0.45秒）で一時的に選択モードへ切替
    let lpTimer = null;
    let lpStartX = 0, lpStartY = 0;
    let lpPointerId = null;
    let lpHandled = false;
    let lpDrawingLenBefore = 0;

    const clearLongPress = () => {
      if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
      lpPointerId = null;
    };

    const pickItemIdAtClientPoint = (cx, cy) => {
      const hadPass = dom.svgEl.classList.contains('tool-pass-through');
      if (hadPass) dom.svgEl.classList.remove('tool-pass-through');
      let foundId = null;
      try {
        const els = document.elementsFromPoint ? document.elementsFromPoint(cx, cy) : [document.elementFromPoint(cx, cy)];
        for (const el of els) {
          if (!el || !dom.svgEl.contains(el)) continue;
          const hit = el.closest?.('[data-shape-id], [data-item-id], [data-id]');
          const id = hit?.getAttribute('data-shape-id') || hit?.getAttribute('data-item-id') || hit?.getAttribute('data-id');
          if (id && state.items[id]) { foundId = id; break; }
        }
      } finally {
        if (hadPass) dom.svgEl.classList.add('tool-pass-through');
      }
      return foundId;
    };

    // 道路区画選択モード・路面電車トレースモードのクリック処理
    dom.svgEl.addEventListener('pointerdown', e => {
      if (!blockMode.active && !tramMode.active) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // Spaceパン中ならスルー
      if (dom.containerEl?.classList.contains('cursor-pan')) return;

      if (blockMode.active) {
        const blkEl = e.target?.closest?.('.road-block-poly');
        e.preventDefault();
        e.stopImmediatePropagation();
        if (blkEl) {
          const idx = +blkEl.getAttribute('data-block-idx');
          if (blockMode.selectedIndices.has(idx)) blockMode.selectedIndices.delete(idx);
          else blockMode.selectedIndices.add(idx);
          renderRoadBlocksOverlay();
          renderRightPanel();
        }
        return;
      }

      if (tramMode.active) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const w = clientToWorld(e.clientX, e.clientY);
        handleTramRoadClick(w);
        return;
      }
    }, true);

    dom.svgEl.addEventListener('pointerdown', e => {
      clearLongPress();
      lpHandled = false;
      if (blockMode.active || tramMode.active) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (['select', 'pan', 'image'].includes(state.tool) || state.eyedropperCallback) return;

      lpPointerId = e.pointerId;
      lpStartX = e.clientX;
      lpStartY = e.clientY;
      lpDrawingLenBefore = state.drawingPoints.length;

      lpTimer = setTimeout(() => {
        lpTimer = null;
        const foundId = pickItemIdAtClientPoint(lpStartX, lpStartY);
        if (!foundId) return;

        lpHandled = true;
        if (state.drawingPoints.length > lpDrawingLenBefore) {
          state.drawingPoints.length = lpDrawingLenBefore;
          updateDrawingBanner();
          renderDraftLayer();
        }
        const prevTool = state.tool;
        returnToolAfterLongPress = prevTool;
        hooks.setTool('select');
        selectWithGroupAwareness(foundId, false);
        syncCanvasPointerMode();
        updateSelectionBars();
        renderAll();
        renderRightPanel();
        renderObjectListModal();
        try { navigator.vibrate?.(25); } catch (_) {}
        const title = getItemDisplayTitle(state.items[foundId]);
        showToast(`長押しで「${title}」を選択しました（右パネルから${LAYER_LABELS[prevTool] || prevTool}に戻れます）`, 3200);
      }, 450);
    }, true);

    dom.svgEl.addEventListener('pointermove', e => {
      if (!lpTimer || e.pointerId !== lpPointerId) return;
      if (Math.hypot(e.clientX - lpStartX, e.clientY - lpStartY) > 8) clearLongPress();
    }, true);

    dom.svgEl.addEventListener('pointercancel', clearLongPress, true);

    dom.svgEl.addEventListener('pointerup', e => {
      clearLongPress();
      if (lpHandled) {
        e.preventDefault();
        e.stopImmediatePropagation();
        setTimeout(() => { lpHandled = false; }, 120);
      }
    }, true);

    dom.svgEl.addEventListener('click', e => {
      if (lpHandled) {
        e.preventDefault();
        e.stopImmediatePropagation();
        lpHandled = false;
      }
    }, true);

    dom.svgEl.addEventListener('contextmenu', e => {
      if (lpHandled || lpTimer) e.preventDefault();
    });
  }
  on('vModeShiftBtn', 'onclick', () => { hooks.setVertexMode('shift'); showToast('ドラッグして丸ごと移動できます'); });
  on('vModeAddBtn', 'onclick', () => { hooks.setVertexMode('add'); showToast('線の上をタップして頂点を追加'); });
  on('vModeDelBtn', 'onclick', () => { hooks.setVertexMode('delete'); showToast('消したい頂点をタップ'); });

  on('vertexDupBtn', 'onclick', duplicateSelectedItems);
  on('pointDupBtn', 'onclick', duplicateSelectedItems);
  on('multiDupBtn', 'onclick', duplicateSelectedItems);
  const deleteSingleSelected = () => {
    const sel = state.items[state.selectedId];
    if (!sel) return;
    recordHistory();
    deleteItem(sel.id);
    updateSelectionBars(); renderAll(); renderRightPanel(); renderObjectListModal();
    showToast('オブジェクトを削除しました');
  };
  on('pointDeleteBtn', 'onclick', deleteSingleSelected);
  on('vertexDeleteItemBtn', 'onclick', deleteSingleSelected);

  on('pointMoveToggleBtn', 'onclick', () => {
    state.pointMoveUnlocked = !state.pointMoveUnlocked; updateSelectionBars(); renderAll();
    showToast(state.pointMoveUnlocked ? '画面のどこをドラッグしても移動できます' : '位置を固定しました');
  });

  on('multiModeToggleBtn', 'onclick', () => hooks.toggleMultiSelectMode());
  on('multiMoveToggleBtn', 'onclick', () => {
    state.multiMoveUnlocked = !state.multiMoveUnlocked; updateSelectionBars(); renderAll(); renderRightPanel();
    showToast(state.multiMoveUnlocked ? '画面をドラッグしてまとめて移動できます' : 'まとめて移動をOFFにしました');
  });
  on('groupBtn', 'onclick', groupSelectedItems);
  on('ungroupBtn', 'onclick', ungroupSelectedItems);
  on('regroupBtn', 'onclick', regroupSelectedItems);
  on('multiDeleteBtn', 'onclick', () => {
    if (state.selectedIds.length && confirm(`${state.selectedIds.length}個のオブジェクトを撤去しますか？`)) {
      recordHistory();
      deleteItemsBatch([...state.selectedIds]);
    }
  });
  on('multiClearBtn', 'onclick', () => { setSelectionIds([]); updateSelectionBars(); renderAll(); renderRightPanel(); });

  on('vToggleSmoothBtn', 'onclick', () => {
    const sel = state.items[state.selectedId]; if (!sel || state.selectedVertexIdx === null) return;
    sel.points = toArraySafe(sel.points);
    const pt = sel.points[state.selectedVertexIdx]; if (!pt) return;
    recordHistory();
    pt.smooth = pt.smooth === false ? true : false;
    if (sel.type === 'terrain' && toArraySafe(sel.rings).length < 2) delete sel.rings;
    saveItem(sel); updateSelectionBars();
  });
  on('vResetHandleBtn', 'onclick', () => {
    const sel = state.items[state.selectedId]; if (!sel || state.selectedVertexIdx === null) return;
    sel.points = toArraySafe(sel.points);
    const pt = sel.points[state.selectedVertexIdx]; if (!pt) return;
    recordHistory();
    delete pt.hIn; delete pt.hOut; pt.smooth = true;
    if (sel.type === 'terrain' && toArraySafe(sel.rings).length < 2) delete sel.rings;
    saveItem(sel); updateSelectionBars();
  });
  on('vDeleteSelectedBtn', 'onclick', () => { if (state.selectedId && state.selectedVertexIdx !== null) hooks.removeVertex(state.selectedId, state.selectedVertexIdx); });

  on('choiceCancelBtn', 'onclick', closeChoiceModal);
  on('choiceAddVertexBtn', 'onclick', () => { if (runtime.pendingChoice) hooks.addVertexAt(runtime.pendingChoice.item, runtime.pendingChoice.insertSegIdx, runtime.pendingChoice.insertPt); closeChoiceModal(); });
  on('choiceDelVertexBtn', 'onclick', () => { if (runtime.pendingChoice) hooks.removeVertex(runtime.pendingChoice.item.id, runtime.pendingChoice.nearIdx); closeChoiceModal(); });
  on('choiceSelectVertexBtn', 'onclick', () => { if (runtime.pendingChoice) { state.vertexMode = 'curve'; state.selectedVertexIdx = runtime.pendingChoice.nearIdx; updateSelectionBars(); renderDraftLayer(); } closeChoiceModal(); });

  // オブジェクト一覧（右端ドック）
  const openObjectList = () => {
    liteObjLimit = 50;
    objListFolded = false;
    applyObjectListFold();
    renderObjectListModal();
    document.getElementById('objectListModal')?.classList.remove('hidden');
  };
  on('openObjectListTopBtn', 'onclick', openObjectList);
  on('openObjectListBtn', 'onclick', openObjectList);
  on('toggleObjectListFoldBtn', 'onclick', () => { objListFolded = !objListFolded; applyObjectListFold(); });
  on('closeObjectListBtn', 'onclick', () => document.getElementById('objectListModal')?.classList.add('hidden'));
  on('objListDoneBtn', 'onclick', () => document.getElementById('objectListModal')?.classList.add('hidden'));
  on('objFilterType', 'onchange', () => { liteObjLimit = 50; renderObjectListModal(); });
  on('objFilterCat', 'onchange', () => { liteObjLimit = 50; renderObjectListModal(); });
  on('objSearchInput', 'oninput', () => { liteObjLimit = 50; renderObjectListModal(); });
  on('objListDupBtn', 'onclick', duplicateSelectedItems);
  on('objListGroupBtn', 'onclick', () => { groupSelectedItems(); renderObjectListModal(); });
  on('objListUngroupBtn', 'onclick', () => { ungroupSelectedItems(); renderObjectListModal(); });
  on('objListRegroupBtn', 'onclick', () => { regroupSelectedItems(); renderObjectListModal(); });

  on('objImageInput', 'onchange', e => { if (e.target.files?.length) addImageObjectsFromFiles(e.target.files); e.target.value = ''; });
  on('objImageInput2', 'onchange', e => { if (e.target.files?.length) addImageObjectsFromFiles(e.target.files); e.target.value = ''; });

  const applyObjListZ = (dir) => {
    if (!state.selectedIds.length) { showToast('順序を変えたいオブジェクトを選択してください'); return; }
    state.selectedIds.forEach(id => { if (state.items[id]) moveZOrder(state.items[id], dir); });
    renderObjectListModal();
  };
  on('objZFrontBtn', 'onclick', () => applyObjListZ('front'));
  on('objZForwardBtn', 'onclick', () => applyObjListZ('forward'));
  on('objZBackwardBtn', 'onclick', () => applyObjListZ('backward'));
  on('objZBackBtn', 'onclick', () => applyObjListZ('back'));

  on('expQuality', 'oninput', e => { const el = document.getElementById('expQualityVal'); if (el) el.textContent = e.target.value; });
  on('exportImageBtn', 'onclick', exportMapImage);

  // パネル内の編集パスワード設定
  on('ownerPrivateToggle', 'onchange', e => {
    const entry = state.mapRegistry[state.roomId]; if (!entry) return;
    if (!requireEditUnlocked()) { e.target.checked = !!entry.isPrivate; return; }
    const isPriv = e.target.checked;
    if (isPriv && !entry.roomPwd) { document.getElementById('ownerPwdBox').style.display = ''; document.getElementById('ownerPwdInput').focus(); showToast('編集パスワードを入力して「保存」を押してください'); return; }
    registerMapEntry({ ...entry, isPrivate: isPriv });
    if (isPriv) markRoomUnlocked(entry.id);
    updateEditLockUI();
    showToast(isPriv ? '編集パスワード保護をONにしました（閲覧は全員OK）' : '編集パスワード保護を解除しました（誰でも編集可）');
  });
  on('ownerPwdSaveBtn', 'onclick', () => {
    const entry = state.mapRegistry[state.roomId]; if (!entry) return;
    if (!requireEditUnlocked()) return;
    const pwd = document.getElementById('ownerPwdInput').value.trim(), isPriv = document.getElementById('ownerPrivateToggle').checked;
    if (isPriv && !pwd) { showToast('編集パスワードを入力してください'); return; }
    registerMapEntry({ ...entry, isPrivate: isPriv, roomPwd: isPriv ? pwd : '' });
    if (isPriv) markRoomUnlocked(entry.id);
    updateEditLockUI();
    showToast('編集パスワード設定を保存しました');
  });

  // エリア設定編集モーダル
  on('editMapCancelBtn', 'onclick', () => { document.getElementById('editMapModal')?.classList.add('hidden'); state.editingMapId = null; });
  on('editMapSaveBtn', 'onclick', async () => {
    const oldId = state.editingMapId, orig = state.mapRegistry[oldId];
    if (!orig) return;
    const title = document.getElementById('editMapTitleInput').value.trim();
    if (!title) { showToast('エリア名を入力してください'); return; }
    const desc = document.getElementById('editMapDescInput').value.trim();
    const rawNewId = document.getElementById('editMapIdInput').value.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    const newId = oldId === 'nanriku-main' ? 'nanriku-main' : (rawNewId || oldId);
    if (newId !== oldId && state.mapRegistry[newId]) { showToast('そのIDはすでに別のエリアで使われています'); return; }

    const nextEntry = { ...orig, id: newId, title, desc };
    document.getElementById('editMapModal').classList.add('hidden');
    state.editingMapId = null;
    if (newId !== oldId) {
      showToast('IDを変更してデータを移行中...');
      await migrateMapId(oldId, nextEntry);
      showToast('エリア設定とIDを更新しました');
    } else {
      registerMapEntry(nextEntry);
      showToast('エリア設定を保存しました');
    }
  });

  // 左端「パスワード」ボタンのモーダル
  on('openMasterAdminBtn', 'onclick', () => {
    const m = state.mapRegistry[state.roomId];
    if (!m) return;
    if (!requireEditUnlocked()) return;
    document.getElementById('masterCurrentAreaName').textContent = m.title || m.id;
    document.getElementById('masterPrivateCheck').checked = !!m.isPrivate;
    document.getElementById('masterPwdInput').value = m.roomPwd || '';
    document.getElementById('masterPwdRow').style.display = m.isPrivate ? '' : 'none';
    document.getElementById('masterAdminModal').classList.remove('hidden');
  });
  on('masterAdminCloseBtn', 'onclick', () => document.getElementById('masterAdminModal')?.classList.add('hidden'));
  on('masterPrivateCheck', 'onchange', e => {
    document.getElementById('masterPwdRow').style.display = e.target.checked ? '' : 'none';
  });
  on('masterSaveAreaBtn', 'onclick', () => {
    const orig = state.mapRegistry[state.roomId];
    if (!orig) return;
    if (!requireEditUnlocked()) return;
    const isPrivate = document.getElementById('masterPrivateCheck').checked;
    const roomPwd = document.getElementById('masterPwdInput').value.trim();
    if (isPrivate && !roomPwd) { showToast('編集パスワードをかける場合はパスワードを入力してください'); return; }
    registerMapEntry({ ...orig, isPrivate, roomPwd: isPrivate ? roomPwd : '' });
    if (isPrivate) markRoomUnlocked(orig.id);
    document.getElementById('masterAdminModal').classList.add('hidden');
    updateEditLockUI();
    showToast(`「${orig.title || orig.id}」の編集パスワード設定を保存しました`);
  });

  // 編集パスワード入力モーダル（キャンセルしても閲覧のまま閉じられる）
  on('viewOnlyBanner', 'onclick', () => {
    const entry = state.mapRegistry[state.roomId];
    if (entry) openRoomLockModal(entry);
  });
  on('roomLockCancelBtn', 'onclick', () => {
    document.getElementById('roomLockModal')?.classList.add('hidden');
    state.pendingLockRoomId = null;
  });
  const submitRoomLockPwd = () => {
    const entry = state.mapRegistry[state.pendingLockRoomId || state.roomId]; if (!entry) return;
    if (document.getElementById('roomLockPwdInput').value === (entry.roomPwd || '')) {
      markRoomUnlocked(entry.id);
      document.getElementById('roomLockModal').classList.add('hidden');
      state.pendingLockRoomId = null;
      updateEditLockUI();
      hooks.setTool?.('select');
      syncCanvasPointerMode();
      renderOwnerAccessUI();
      renderRightPanel();
      showToast(`「${entry.title || entry.id}」の編集ロックを解除しました`);
    } else document.getElementById('roomLockError').classList.remove('hidden');
  };
  on('roomLockSubmitBtn', 'onclick', submitRoomLockPwd);
  on('roomLockPwdInput', 'onkeydown', e => { if (e.key === 'Enter') submitRoomLockPwd(); });
  on('newMapPrivateCheck', 'onchange', e => document.getElementById('newMapPwdInput')?.classList.toggle('hidden', !e.target.checked));

  on('openMapListBtn', 'onclick', () => { renderMapRegistryList(); document.getElementById('mapListModal').classList.remove('hidden'); });
  on('closeMapListBtn', 'onclick', () => document.getElementById('mapListModal').classList.add('hidden'));
  on('copyRoomUrlBtn', 'onclick', () => { const e = state.mapRegistry[state.roomId]; copyShareUrl(state.roomId, e?.title || state.roomId); });
  on('createNewMapBtn', 'onclick', () => {
    const title = document.getElementById('newMapTitleInput').value.trim(); if (!title) { showToast('エリア名を入力してください'); return; }
    const isPrivate = document.getElementById('newMapPrivateCheck').checked, roomPwd = document.getElementById('newMapPwdInput').value.trim();
    if (isPrivate && !roomPwd) { showToast('編集パスワードを入力してください'); return; }
    let rawId = document.getElementById('newMapIdInput').value.trim().replace(/[^a-zA-Z0-9_-]/g, '');
    if (!rawId) rawId = `area_${Date.now().toString(36)}`;
    registerMapEntry({
      id: rawId, title, desc: document.getElementById('newMapDescInput').value.trim(),
      createdAt: Date.now(), isPrivate, roomPwd: isPrivate ? roomPwd : '', ownerUid: state.myUid,
      ...(isGoogleLoggedIn() ? { ownerEmail: state.authUser.email, ownerName: state.authUser.displayName } : {})
    });
    markRoomUnlocked(rawId);
    document.getElementById('newMapTitleInput').value = ''; document.getElementById('newMapIdInput').value = ''; document.getElementById('newMapDescInput').value = '';
    document.getElementById('newMapPrivateCheck').checked = false; document.getElementById('newMapPwdInput').value = ''; document.getElementById('newMapPwdInput').classList.add('hidden');
    document.getElementById('mapListModal').classList.add('hidden');
    state.undoStack = []; state.redoStack = []; updateHistoryButtons();
    subscribeRoom(rawId); showToast(`新エリア「${title}」を作成しました`);
  });

  syncCanvasPointerMode();
  document.querySelectorAll('.tool-btn').forEach(b => b.onclick = () => {
    if (b.dataset.tool !== 'pan' && !requireEditUnlocked()) return;
    exitRoadAssistModes(true);
    returnToolAfterLongPress = null;
    hooks.setTool(b.dataset.tool);
    syncCanvasPointerMode();
    if (b.dataset.tool === 'image') {
      document.getElementById('tabPropsBtn')?.click();
      if (window.innerWidth < 768) openMobilePanel();
    }
  });
  on('undoVertexBtn', 'onclick', () => { state.drawingPoints.pop(); updateDrawingBanner(); renderDraftLayer(); });
  on('finishDrawBtn', 'onclick', () => hooks.finishDrawing());
  on('cancelDrawBtn', 'onclick', () => hooks.cancelDrawing());
  on('zoomInBtn', 'onclick', () => { state.zoom = Math.min(12, state.zoom * 1.25); updateViewport(); renderDraftLayer(); });
  on('zoomOutBtn', 'onclick', () => { state.zoom = Math.max(0.15, state.zoom / 1.25); updateViewport(); renderDraftLayer(); });
  on('resetViewBtn', 'onclick', () => { state.zoom = 1; state.panX = 200; state.panY = 180; updateViewport(); renderDraftLayer(); });

  // ズーム倍率（- 100% +）の数値部分を鉛筆付きで直接入力可能にする
  (() => {
    const zoomOutEl = document.getElementById('zoomOutBtn');
    const zoomInEl = document.getElementById('zoomInBtn');
    const zoomLabelEl = document.getElementById('zoomLabel')
      || (zoomOutEl && zoomOutEl.nextElementSibling !== zoomInEl ? zoomOutEl.nextElementSibling : null);
    if (!zoomLabelEl || zoomLabelEl.dataset.zoomEditable) return;
    zoomLabelEl.dataset.zoomEditable = '1';

    const wrap = document.createElement('button');
    wrap.type = 'button';
    wrap.id = 'zoomCustomEditBtn';
    wrap.title = 'タップして表示倍率（%）を直接入力';
    wrap.className = 'inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md hover:bg-indigo-50 border border-transparent hover:border-indigo-200 transition cursor-pointer';
    zoomLabelEl.parentNode.insertBefore(wrap, zoomLabelEl);

    const pencil = document.createElement('span');
    pencil.className = 'text-[10px] opacity-75 leading-none';
    pencil.textContent = '✏️';
    wrap.appendChild(pencil);
    wrap.appendChild(zoomLabelEl);

    wrap.onclick = () => {
      if (wrap.parentNode.querySelector('#zoomCustomInputWrap')) return;
      const inputWrap = document.createElement('span');
      inputWrap.id = 'zoomCustomInputWrap';
      inputWrap.className = 'inline-flex items-center gap-0.5 px-1 py-0.5 rounded-md bg-white border border-indigo-400 shadow-xs';
      const curPct = Math.round((state.zoom || 1) * 100);
      inputWrap.innerHTML = `
        <span class="text-[10px] opacity-75">✏️</span>
        <input id="zoomCustomInput" type="number" min="15" max="1200" step="1" value="${curPct}" class="w-12 text-center font-mono text-[11px] font-bold text-slate-800 bg-transparent focus:outline-none" />
        <span class="text-[10px] font-bold text-slate-500">%</span>`;
      wrap.classList.add('hidden');
      wrap.parentNode.insertBefore(inputWrap, wrap.nextSibling);

      const inp = inputWrap.querySelector('#zoomCustomInput');
      inp.focus();
      inp.select();

      let finished = false;
      const finish = (apply) => {
        if (finished) return;
        finished = true;
        const raw = parseFloat(inp.value);
        inputWrap.remove();
        wrap.classList.remove('hidden');
        if (!apply || !isFinite(raw)) return;
        const clampedPct = Math.max(15, Math.min(1200, Math.round(raw)));
        const prevZoom = state.zoom || 1;
        const nextZoom = clampedPct / 100;
        const rect = dom.svgEl?.getBoundingClientRect();
        if (rect) {
          const cx = rect.width / 2, cy = rect.height / 2;
          state.panX = cx - (cx - state.panX) * (nextZoom / prevZoom);
          state.panY = cy - (cy - state.panY) * (nextZoom / prevZoom);
        }
        state.zoom = nextZoom;
        updateViewport();
        renderDraftLayer();
      };
      inp.onkeydown = ev => {
        if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
        else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
      };
      inp.onblur = () => finish(true);
    };
  })();
  on('snapToggleBtn', 'onclick', () => hooks.toggleSnap());

  on('tabPropsBtn', 'onclick', () => {
    document.getElementById('panelProps').classList.remove('hidden'); document.getElementById('panelLayers').classList.add('hidden');
    document.getElementById('tabPropsBtn').className = 'flex-1 py-2 px-1 text-[11px] sm:text-xs font-bold text-indigo-700 border-b-2 border-indigo-600 bg-white truncate';
    document.getElementById('tabLayersBtn').className = 'flex-1 py-2 px-1 text-[11px] sm:text-xs font-semibold text-slate-500 hover:text-slate-700 truncate';
  });
  on('tabLayersBtn', 'onclick', () => {
    document.getElementById('panelLayers').classList.remove('hidden'); document.getElementById('panelProps').classList.add('hidden');
    document.getElementById('tabLayersBtn').className = 'flex-1 py-2 px-1 text-[11px] sm:text-xs font-bold text-indigo-700 border-b-2 border-indigo-600 bg-white truncate';
    document.getElementById('tabPropsBtn').className = 'flex-1 py-2 px-1 text-[11px] sm:text-xs font-semibold text-slate-500 hover:text-slate-700 truncate';
  });
  on('toggleRightPanelBtn', 'onclick', openMobilePanel);
  on('closeRightPanelBtn', 'onclick', closeMobilePanel);
  on('expandRightPanelBtn', 'onclick', () => { runtime.mobilePanelExpanded = !runtime.mobilePanelExpanded; applyMobilePanelHeight(); });

  on('gridToggle', 'onchange', e => document.getElementById('gridRect').style.display = e.target.checked ? '' : 'none');
  on('lodToggle', 'onchange', e => { state.lodEnabled = e.target.checked; updateLodVisibility(); });

  on('baseImageInput', 'onchange', e => {
    Array.from(e.target.files).forEach(file => {
      const reader = new FileReader();
      reader.onload = () => {
        const imgObj = new Image();
        imgObj.onload = () => {
          const res = compressImageForSync(imgObj, reader.result, file.type, 450000);
          const item = { id: uid('img'), name: file.name, dataUrl: res.dataUrl, x: -200, y: -150, scale: 100, opacity: 80, saturate: 100, visible: true, w: res.w || 1000, h: res.h || 700 };
          state.baseImages.push(item); state.selectedBaseId = item.id; renderBaseImages(); renderBaseImageList(); saveMeta();
          if (res.compressed) showToast(`下絵「${file.name}」を軽量化して保存しました`);
        };
        imgObj.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  });
  on('dragBaseImageToggle', 'onchange', e => { state.dragBaseMode = e.target.checked; renderBaseImages(); });
  const updateSelBase = fn => { const img = state.baseImages.find(b => b.id === state.selectedBaseId); if (!img) return; fn(img); renderBaseImages(); syncBaseEditorInputs(); saveMeta(); };
  on('baseScaleSlider', 'oninput', e => updateSelBase(i => i.scale = +e.target.value));
  on('baseScaleMinus', 'onclick', () => updateSelBase(i => i.scale = Math.max(10, i.scale - 10)));
  on('baseScaleReset', 'onclick', () => updateSelBase(i => i.scale = 100));
  on('baseScalePlus', 'onclick', () => updateSelBase(i => i.scale = Math.min(500, i.scale + 10)));
  on('baseXInput', 'oninput', e => updateSelBase(i => i.x = +e.target.value || 0));
  on('baseYInput', 'oninput', e => updateSelBase(i => i.y = +e.target.value || 0));
  on('baseOpacitySlider', 'oninput', e => updateSelBase(i => i.opacity = +e.target.value));
  on('baseSaturateSlider', 'oninput', e => updateSelBase(i => i.saturate = +e.target.value));

  on('loadSampleBtn', 'onclick', () => { if (!requireEditUnlocked()) return; recordHistory(); loadSample(); });
  on('loadSampleBtn2', 'onclick', () => { if (!requireEditUnlocked()) return; recordHistory(); loadSample(); });
  on('clearSampleBtn', 'onclick', () => {
    const ids = Object.values(state.items).filter(it => it.sample || it.id.startsWith('smp_')).map(it => it.id);
    if (!ids.length) { showToast('サンプルはありません'); return; }
    recordHistory();
    deleteItemsBatch(ids); showToast('サンプル消去完了');
  });
  const clearAllHandler = () => {
    if (!requireEditUnlocked()) return;
    const title = state.mapRegistry[state.roomId]?.title || state.roomId;
    if (confirm(`現在のエリア「${title}」の全オブジェクトのみ消去しますか？`)) {
      recordHistory();
      deleteItemsBatch(Object.keys(state.items));
      showToast(`「${title}」を全消去しました`);
    }
  };
  on('clearAllTopBtn', 'onclick', clearAllHandler);
  on('clearAllBtn2', 'onclick', clearAllHandler);
  on('exportJsonBtn', 'onclick', exportJson);
  on('exportJsonBtn2', 'onclick', exportJson);
  on('importJsonInput', 'onchange', e => { recordHistory(); importJsonFile(e.target.files[0]); e.target.value = ''; });
  on('importJsonInput2', 'onchange', e => { recordHistory(); importJsonFile(e.target.files[0]); e.target.value = ''; });

  // ==================== Googleログイン・作成者権限 ====================
  hooks.updateAuthUI = updateAuthUI;
  hooks.renderScaleHud = renderScaleHud;
  hooks.renderScaleControlsUI = renderScaleControlsUI;
  hooks.updateEditLockUI = updateEditLockUI;

  on('googleAuthBtn', 'onclick', () => {
    if (isGoogleLoggedIn()) {
      const u = state.authUser;
      if (confirm(`${u.displayName || u.email} でログイン中です。\nログアウトして匿名モードに戻りますか？`)) {
        signOutGoogle();
      }
    } else {
      signInWithGoogle();
    }
  });

  on('claimOwnerBtn', 'onclick', () => {
    const entry = state.mapRegistry[state.roomId];
    if (!canClaimRoomOwnership(entry)) return;
    if (!confirm(`あなたのGoogleアカウント（${state.authUser.displayName || state.authUser.email}）を、エリア「${entry.title || entry.id}」の作成者として登録しますか？\n（登録後はあなた以外のユーザーが縮尺基準を変更・削除できなくなります）`)) return;
    registerMapEntry({
      ...entry,
      ownerUid: state.authUser.uid,
      ownerEmail: state.authUser.email,
      ownerName: state.authUser.displayName || state.authUser.email
    });
    renderOwnerAccessUI();
    renderScaleControlsUI();
    showToast('このエリアの作成者として登録しました');
  });

  // ==================== 単位切替（px ⇄ m）＆縮尺バー設定 ====================
  const setUnitMode = (mode) => {
    saveUnitMode(mode);
    updateUnitUI();
    showToast(mode === 'px' ? '表示単位を ピクセル (px) に切り替えました' : `表示単位を メートル (1px=${state.metersPerPx || 1}m) に切り替えました`);
  };
  on('unitToggleBtn', 'onclick', () => setUnitMode(state.unitMode === 'px' ? 'm' : 'px'));
  on('panelUnitMBtn', 'onclick', () => setUnitMode('m'));
  on('panelUnitPxBtn', 'onclick', () => setUnitMode('px'));

  on('mapScaleHud', 'onclick', () => {
    document.getElementById('tabLayersBtn')?.click();
    if (window.innerWidth < 768) openMobilePanel();
    setTimeout(() => {
      document.getElementById('scaleSettingsSection')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
  });

  const applyAreaMetersPerPx = (val) => {
    const entry = state.mapRegistry[state.roomId];
    if (!isRoomOwner(entry)) {
      showToast('エリアの縮尺基準は作成者のみ変更できます');
      return;
    }
    const num = Math.max(0.1, Math.min(1000, Math.round(Number(val) * 10) / 10));
    if (!isFinite(num) || num <= 0) { showToast('0.1〜1000の数値を入力してください'); return; }
    state.metersPerPx = num;
    saveMeta();
    renderScaleHud();
    renderScaleControlsUI();
    renderAll();
    renderRightPanel();
    updateDrawingBanner();
    showToast(`このエリアの縮尺基準を「1px = ${num}m」に更新しました`);
  };

  document.querySelectorAll('.mpp-preset-btn').forEach(b => {
    b.onclick = () => applyAreaMetersPerPx(Number(b.dataset.mpp));
  });
  on('areaMppApplyBtn', 'onclick', () => {
    const inp = document.getElementById('areaMppInput');
    if (inp) applyAreaMetersPerPx(inp.value);
  });

  on('scaleHudToggle', 'onchange', e => {
    state.scaleHud.visible = e.target.checked;
    saveScaleHud();
    renderScaleHud();
  });
  on('scaleHudMode', 'onchange', e => {
    state.scaleHud.mode = e.target.value === 'fixed' ? 'fixed' : 'auto';
    saveScaleHud();
    renderScaleControlsUI();
    renderScaleHud();
  });
  on('scaleHudFixedInput', 'onchange', e => {
    const v = Math.max(0.5, Math.min(500000, Number(e.target.value) || 100));
    state.scaleHud.fixedMeters = v;
    e.target.value = v;
    saveScaleHud();
    renderScaleHud();
  });
  document.querySelectorAll('.hud-fixed-preset').forEach(b => {
    b.onclick = () => {
      const m = Number(b.dataset.m) || 100;
      state.scaleHud.mode = 'fixed';
      state.scaleHud.fixedMeters = m;
      saveScaleHud();
      renderScaleControlsUI();
      renderScaleHud();
    };
  });
  on('addScaleBarObjBtn', 'onclick', () => { if (requireEditUnlocked()) addScaleBarObject(); });

  // 座標表示をメートル単位に自動フォーマット（コンテナのバブル段階でapp.jsの後に反映）
  if (dom.containerEl) {
    dom.containerEl.addEventListener('pointermove', e => {
      const cLbl = document.getElementById('coordLabel');
      if (!cLbl || state.unitMode === 'px') return;
      const w = clientToWorld(e.clientX, e.clientY);
      cLbl.textContent = `X: ${formatMeters(pxToMeters(w.x))}, Y: ${formatMeters(pxToMeters(w.y))}`;
    });
  }

  updateAuthUI();
  updateUnitUI();
  renderScaleControlsUI();
  renderScaleHud();
  updateEditLockUI();


  // ==================== 頂点優先判定・交差点ピンタップ・PCマウス直接移動 ====================
  const hitSelectedBezierHandle = (worldPt) => {
    if (state.tool !== 'select' || state.selectedIds.length !== 1) return false;
    const sel = state.items[state.selectedId];
    if (!sel || state.vertexMode !== 'curve' || !sel.curved || state.selectedVertexIdx === null) return false;
    const pts = toArraySafe(sel.points).filter(p => p && isFinite(p.x) && isFinite(p.y));
    const idx = state.selectedVertexIdx;
    const p = pts[idx];
    if (!p) return false;
    const z = Math.max(0.15, state.zoom || 1);
    const hHitR = 22 / z;
    const isPoly = isPolygonType(sel.type);
    const { hIn, hOut } = getEffectiveHandles(pts, idx, isPoly);
    if ((isPoly || idx > 0) && Math.hypot(worldPt.x - (p.x + hIn.x), worldPt.y - (p.y + hIn.y)) <= hHitR) return true;
    if ((isPoly || idx < pts.length - 1) && Math.hypot(worldPt.x - (p.x + hOut.x), worldPt.y - (p.y + hOut.y)) <= hHitR) return true;
    return false;
  };

  const findSelectedVertexIndexAt = (worldPt, hitRadiusPx = 22) => {
    if (state.tool !== 'select' || state.selectedIds.length !== 1) return -1;
    const sel = state.items[state.selectedId];
    if (!sel || state.vertexMode === 'shift') return -1;
    const pts = toArraySafe(sel.points);
    if (pts.length < 2) return -1;
    const z = Math.max(0.15, state.zoom || 1);
    const r = hitRadiusPx / z;
    let bestIdx = -1, bestD = r;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!p || !isFinite(p.x) || !isFinite(p.y)) continue;
      const d = Math.hypot(worldPt.x - p.x, worldPt.y - p.y);
      if (d <= bestD) { bestD = d; bestIdx = i; }
    }
    return bestIdx;
  };

  const isNearSelectedVertexOrHandle = (worldPt) => {
    if (hitSelectedBezierHandle(worldPt)) return true;
    if (findSelectedVertexIndexAt(worldPt, 22) >= 0) return true;
    if (state.tool !== 'select' || state.selectedIds.length !== 1) return false;
    const sel = state.items[state.selectedId];
    if (sel && sel.type === 'text' && typeof sel.x === 'number' && typeof sel.y === 'number') {
      const z = Math.max(0.15, state.zoom || 1);
      const isVert = !!sel.vertical;
      const boxLen = getEffectiveTextBoxWidth(sel);
      const rad = -((sel.rotate || 0) * Math.PI) / 180;
      const dx = worldPt.x - sel.x, dy = worldPt.y - sel.y;
      const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
      const half = boxLen / 2;
      const hHitR = 16 / z;
      if (isVert) {
        if (Math.hypot(lx, ly + half) <= hHitR || Math.hypot(lx, ly - half) <= hHitR) return true;
      } else {
        if (Math.hypot(lx + half, ly) <= hHitR || Math.hypot(lx - half, ly) <= hHitR) return true;
      }
    }
    return false;
  };

  if (dom.svgEl) {
    // 1. 交差点ピンタップ（ただし選択中の頂点・ハンドル近傍では頂点操作を最優先）
    dom.svgEl.addEventListener('pointerdown', e => {
      const pin = e.target?.closest?.('.road-crossing-pin');
      if (!pin) return;
      const w = clientToWorld(e.clientX, e.clientY);
      if (isNearSelectedVertexOrHandle(w)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const idA = pin.getAttribute('data-cross-a');
      const idB = pin.getAttribute('data-cross-b');
      const x = parseFloat(pin.getAttribute('data-cross-x'));
      const y = parseFloat(pin.getAttribute('data-cross-y'));
      if (idA && idB && isFinite(x) && isFinite(y)) {
        openCrossingModal(idA, idB, x, y);
      }
    }, true);

    // 2. パソコン（マウス）専用：ボタン切替なしで「傾き編集中も頂点ドラッグ移動」「本体ドラッグ＝移動」「余白/中ボタン/Spaceドラッグ＝地図パン」
    let spacePanActive = false;
    let pcDrag = null;
    let suppressNextPcClick = false;

    const isEditableInputFocused = () => {
      const ae = document.activeElement;
      if (!ae) return false;
      const tag = (ae.tagName || '').toUpperCase();
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ae.isContentEditable;
    };

    window.addEventListener('keydown', e => {
      if (isEditableInputFocused()) return;
      // パソコン限定：描画中や道路トレース・区画選択中に Delete キーで「中止」を実行
      if (e.key === 'Delete' || e.code === 'Delete') {
        if (state.drawingPoints.length > 0) {
          e.preventDefault();
          e.stopImmediatePropagation();
          hooks.cancelDrawing?.();
          showToast('描画を中止しました（Delete）');
          return;
        }
        if (blockMode.active || tramMode.active) {
          e.preventDefault();
          e.stopImmediatePropagation();
          exitRoadAssistModes(false);
          showToast('モードを中止しました（Delete）');
          return;
        }
      }
      if (e.code === 'Space') {
        spacePanActive = true;
        dom.containerEl?.classList.add('cursor-pan');
        return;
      }
      // パワポ風：Ctrl+G（MacはCmd+G）でグループ化、Ctrl+Shift+Gでグループ解除
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'g' || e.key === 'G' || e.code === 'KeyG')) {
        e.preventDefault();
        if (!requireEditUnlocked()) return;
        if (e.shiftKey) {
          if (state.selectedIds.some(id => !!state.items[id]?.groupId)) {
            ungroupSelectedItems();
          } else {
            showToast('グループ化されているオブジェクトが選択されていません');
          }
        } else {
          if (state.selectedIds.length >= 2) {
            groupSelectedItems();
          } else {
            showToast('Ctrl+クリックで2個以上選んでから Ctrl+G でグループ化できます');
          }
        }
      }
    }, true);
    window.addEventListener('keyup', e => {
      if (e.code === 'Space') {
        spacePanActive = false;
        if (!pcDrag) dom.containerEl?.classList.remove('cursor-pan');
      }
    });
    window.addEventListener('blur', () => {
      spacePanActive = false;
      pcDrag = null;
      dom.containerEl?.classList.remove('cursor-pan', 'cursor-panning');
    });

    dom.svgEl.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse') return;
      if (state.eyedropperCallback || state.dragBaseMode) return;

      // 中ボタン（ホイール押し込み）または Space+左ドラッグは、どのツールでも即座に地図パン
      if (e.button === 1 || (spacePanActive && e.button === 0)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        pcDrag = {
          kind: 'pan',
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origPanX: state.panX,
          origPanY: state.panY,
          moved: true,
          deselectOnClick: false
        };
        dom.containerEl?.classList.add('cursor-panning');
        try { dom.svgEl.setPointerCapture(e.pointerId); } catch (_) {}
        return;
      }

      if (e.button !== 0 || state.tool !== 'select') return;
      if (e.target?.closest?.('.bezier-handle')) return;

      const w = clientToWorld(e.clientX, e.clientY);
      // 傾き調整（オレンジ□）が最優先
      if (hitSelectedBezierHandle(w)) return;

      // 頂点の傾き（curve）モード中でも、PCマウスなら頂点（○）を直接ドラッグして移動可能にする
      // （クリックだけならapp.js側で頂点選択＆オレンジ□表示がそのまま動く）
      const vIdx = findSelectedVertexIndexAt(w, 20);
      if (vIdx >= 0) {
        if (state.vertexMode === 'curve' && canEditCurrentRoom()) {
          const sel = state.items[state.selectedId];
          const pt = sel ? toArraySafe(sel.points)[vIdx] : null;
          if (sel && pt) {
            pcDrag = {
              kind: 'move-vertex',
              pointerId: e.pointerId,
              itemId: sel.id,
              vertexIdx: vIdx,
              startX: e.clientX,
              startY: e.clientY,
              origX: pt.x,
              origY: pt.y,
              moved: false,
              historyRecorded: false
            };
          }
        }
        return;
      }

      if (e.target?.closest?.('.vertex-handle')) return;
      const pin = e.target?.closest?.('.road-crossing-pin');
      if (pin && !isNearSelectedVertexOrHandle(w)) return;
      if (isNearSelectedVertexOrHandle(w)) return;

      const hitEl = e.target?.closest?.('[data-shape-id], [data-point-id], [data-id], [data-item-id]');
      const hitId = hitEl?.getAttribute('data-shape-id')
        || hitEl?.getAttribute('data-point-id')
        || hitEl?.getAttribute('data-id')
        || hitEl?.getAttribute('data-item-id');

      // パワポ風：Ctrl+クリック（またはShift+クリック）でボタン切替なしに複数選択を追加・解除
      if ((e.ctrlKey || e.metaKey || e.shiftKey) && hitId && state.items[hitId]) {
        e.preventDefault();
        e.stopImmediatePropagation();
        selectWithGroupAwareness(hitId, true);
        updateSelectionBars();
        renderAll();
        renderRightPanel();
        renderObjectListModal();
        suppressNextPcClick = true;
        setTimeout(() => { suppressNextPcClick = false; }, 120);
        return;
      }

      // A0) 複数選択中（グループ含む）のどれかをドラッグ → 「まとめて移動」をONにしなくてもそのまま移動
      if (state.selectedIds.length >= 2 && hitId && isItemSelected(hitId) && !state.multiMoveUnlocked) {
        if (!canEditCurrentRoom()) return;
        const targets = state.selectedIds.map(id => state.items[id]).filter(Boolean);
        if (targets.length >= 2) {
          e.preventDefault();
          e.stopImmediatePropagation();
          pcDrag = {
            kind: 'move-multi',
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            origMap: targets.map(it => ({
              id: it.id,
              points: Array.isArray(it.points) ? JSON.parse(JSON.stringify(it.points)) : null,
              rings: Array.isArray(it.rings) ? JSON.parse(JSON.stringify(it.rings)) : null,
              x: it.x,
              y: it.y
            })),
            moved: false,
            historyRecorded: false
          };
          try { dom.svgEl.setPointerCapture(e.pointerId); } catch (_) {}
          return;
        }
      }

      // A) 選択中の1オブジェクト本体（頂点以外）をドラッグ → ボタン切替なしでそのまま全体移動
      if (state.selectedIds.length === 1 && hitId && hitId === state.selectedId) {
        const sel = state.items[state.selectedId];
        if (!sel || !canEditCurrentRoom()) return;
        const pts = toArraySafe(sel.points);
        const isLineOrPoly = pts.length >= 2;
        const isPoint = ['station', 'symbol', 'text', 'image'].includes(sel.type);

        if (isLineOrPoly && (state.vertexMode === 'move' || state.vertexMode === 'curve')) {
          e.preventDefault();
          e.stopImmediatePropagation();
          pcDrag = {
            kind: 'move-line',
            pointerId: e.pointerId,
            itemId: sel.id,
            startX: e.clientX,
            startY: e.clientY,
            origPoints: JSON.parse(JSON.stringify(pts)),
            origRings: Array.isArray(sel.rings) ? JSON.parse(JSON.stringify(sel.rings)) : null,
            moved: false,
            historyRecorded: false
          };
          try { dom.svgEl.setPointerCapture(e.pointerId); } catch (_) {}
          return;
        }
        if (isPoint && !state.pointMoveUnlocked) {
          e.preventDefault();
          e.stopImmediatePropagation();
          pcDrag = {
            kind: 'move-point',
            pointerId: e.pointerId,
            itemId: sel.id,
            startX: e.clientX,
            startY: e.clientY,
            origX: sel.x || 0,
            origY: sel.y || 0,
            moved: false,
            historyRecorded: false
          };
          try { dom.svgEl.setPointerCapture(e.pointerId); } catch (_) {}
          return;
        }
        return;
      }

      // B) 何もない余白のドラッグ → 頂点編集を維持したまま地図をパン移動（クリックだけなら選択解除）
      if (!hitId) {
        e.preventDefault();
        e.stopImmediatePropagation();
        pcDrag = {
          kind: 'pan',
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origPanX: state.panX,
          origPanY: state.panY,
          moved: false,
          deselectOnClick: state.selectedIds.length > 0
        };
        try { dom.svgEl.setPointerCapture(e.pointerId); } catch (_) {}
      }
    }, true);

    window.addEventListener('pointermove', e => {
      if (!pcDrag || e.pointerId !== pcDrag.pointerId) return;
      const dxScreen = e.clientX - pcDrag.startX;
      const dyScreen = e.clientY - pcDrag.startY;
      if (!pcDrag.moved && Math.hypot(dxScreen, dyScreen) < 4) return;
      pcDrag.moved = true;

      if (pcDrag.kind === 'pan') {
        dom.containerEl?.classList.add('cursor-panning');
        state.panX = pcDrag.origPanX + dxScreen;
        state.panY = pcDrag.origPanY + dyScreen;
        updateViewport();
        return;
      }

      const z = Math.max(0.05, state.zoom || 1);
      const dwx = dxScreen / z;
      const dwy = dyScreen / z;

      if (pcDrag.kind === 'move-multi') {
        if (!pcDrag.historyRecorded) {
          recordHistory();
          pcDrag.historyRecorded = true;
        }
        const movedItems = [];
        pcDrag.origMap.forEach(o => {
          const item = state.items[o.id];
          if (!item) return;
          if (o.points && o.points.length >= 2) {
            item.points = o.points.map(p => ({ ...p, x: round1(p.x + dwx), y: round1(p.y + dwy) }));
            if (o.rings && o.rings.length >= 2) {
              item.rings = o.rings.map(r => toArraySafe(r).map(p => ({ ...p, x: round1(p.x + dwx), y: round1(p.y + dwy) })));
            } else if (item.type === 'terrain') {
              delete item.rings;
            }
          } else if (typeof o.x === 'number' && typeof o.y === 'number') {
            item.x = round1(o.x + dwx);
            item.y = round1(o.y + dwy);
          }
          movedItems.push(item);
        });
        if (movedItems.length) scheduleDragRender(movedItems);
        return;
      }

      const it = state.items[pcDrag.itemId];
      if (!it) return;
      if (!pcDrag.historyRecorded) {
        recordHistory();
        pcDrag.historyRecorded = true;
      }

      if (pcDrag.kind === 'move-vertex') {
        // すでにapp.js側で頂点またはハンドルをドラッグ中なら重複させず譲る
        if (runtime.draggingVertex || runtime.draggingHandle) { pcDrag = null; return; }
        const pts = toArraySafe(it.points);
        const pt = pts[pcDrag.vertexIdx];
        if (!pt) return;
        pt.x = round1(pcDrag.origX + dwx);
        pt.y = round1(pcDrag.origY + dwy);
        it.points = pts;
        if (it.type === 'terrain' && toArraySafe(it.rings).length < 2) delete it.rings;
        state.selectedVertexIdx = pcDrag.vertexIdx;
        scheduleDragRender(it);
        renderDraftLayer();
      } else if (pcDrag.kind === 'move-line') {
        it.points = pcDrag.origPoints.map(p => ({ ...p, x: round1(p.x + dwx), y: round1(p.y + dwy) }));
        if (pcDrag.origRings && pcDrag.origRings.length >= 2) {
          it.rings = pcDrag.origRings.map(r => toArraySafe(r).map(p => ({ ...p, x: round1(p.x + dwx), y: round1(p.y + dwy) })));
        } else if (it.type === 'terrain') {
          delete it.rings;
        }
        scheduleDragRender(it);
        renderDraftLayer();
      } else if (pcDrag.kind === 'move-point') {
        it.x = round1(pcDrag.origX + dwx);
        it.y = round1(pcDrag.origY + dwy);
        scheduleDragRender(it);
      }
    }, true);

    const finishPcDrag = e => {
      if (!pcDrag || e.pointerId !== pcDrag.pointerId) return;
      const drag = pcDrag;
      pcDrag = null;
      dom.containerEl?.classList.remove('cursor-panning');
      if (!spacePanActive) dom.containerEl?.classList.remove('cursor-pan');
      try { dom.svgEl.releasePointerCapture(drag.pointerId); } catch (_) {}

      if (drag.moved) {
        suppressNextPcClick = true;
        setTimeout(() => { suppressNextPcClick = false; }, 120);
        if (drag.kind === 'move-multi') {
          const movedItems = drag.origMap.map(o => state.items[o.id]).filter(Boolean);
          if (movedItems.length) {
            saveItemsBatch(movedItems);
            updateSelectionBars();
            renderAll();
            renderRightPanel();
          }
        } else if (drag.kind === 'move-vertex' || drag.kind === 'move-line' || drag.kind === 'move-point') {
          const it = state.items[drag.itemId];
          if (it) {
            saveItem(it);
            updateSelectionBars();
            renderAll();
            renderRightPanel();
          }
        } else if (drag.kind === 'pan') {
          renderDraftLayer();
        }
      } else if (drag.kind === 'pan' && drag.deselectOnClick) {
        setSelectionIds([]);
        updateSelectionBars();
        renderAll();
        renderRightPanel();
      }
    };

    window.addEventListener('pointerup', finishPcDrag, true);
    window.addEventListener('pointercancel', finishPcDrag, true);
    dom.svgEl.addEventListener('click', e => {
      if (suppressNextPcClick) {
        e.preventDefault();
        e.stopImmediatePropagation();
        suppressNextPcClick = false;
      }
    }, true);
  }

  on('closeCrossingModalBtn', 'onclick', () => document.getElementById('crossingModal')?.classList.add('hidden'));
  on('crossingModal', 'onclick', e => { if (e.target.id === 'crossingModal') e.target.classList.add('hidden'); });
  const getCrossOpts = () => ({
    bridge: !!document.getElementById('crossBridgeToggle')?.checked,
    underpass: !!document.getElementById('crossUnderpassToggle')?.checked
  });
  const syncActiveOverpassOpts = () => {
    if (!activeCrossing) return;
    const ov = findOverpassAt(activeCrossing.idA, activeCrossing.idB, activeCrossing.x, activeCrossing.y);
    if (!ov) return;
    const { bridge, underpass } = getCrossOpts();
    setOverpassChoice(ov.topId, ov.bottomId, activeCrossing.x, activeCrossing.y, bridge, underpass);
  };
  on('crossBridgeToggle', 'onchange', syncActiveOverpassOpts);
  on('crossUnderpassToggle', 'onchange', syncActiveOverpassOpts);

  on('crossSetATopBtn', 'onclick', () => {
    if (!activeCrossing) return;
    const { bridge, underpass } = getCrossOpts();
    setOverpassChoice(activeCrossing.idA, activeCrossing.idB, activeCrossing.x, activeCrossing.y, bridge, underpass);
    document.getElementById('crossingModal')?.classList.add('hidden');
    showToast(bridge ? '立体交差（橋表記）に設定しました' : '立体交差に設定しました');
  });
  on('crossSetBTopBtn', 'onclick', () => {
    if (!activeCrossing) return;
    const { bridge, underpass } = getCrossOpts();
    setOverpassChoice(activeCrossing.idB, activeCrossing.idA, activeCrossing.x, activeCrossing.y, bridge, underpass);
    document.getElementById('crossingModal')?.classList.add('hidden');
    showToast(bridge ? '立体交差（橋表記）に設定しました' : '立体交差に設定しました');
  });
  on('crossSetFlatBtn', 'onclick', () => {
    if (!activeCrossing) return;
    clearOverpassChoice(activeCrossing.idA, activeCrossing.idB, activeCrossing.x, activeCrossing.y, activeCrossing.ovId);
    document.getElementById('crossingModal')?.classList.add('hidden');
    showToast('平面交差に戻しました');
  });
  on('crossBatchExpresswayBtn', 'onclick', e => {
    const expId = e.currentTarget?.dataset?.expId;
    if (expId) applyAllOverpassesForExpressway(expId);
  });

  // ==================== インターチェンジ（IC）プリセットモーダル ====================
  on('closeIcPresetModalBtn', 'onclick', () => document.getElementById('icPresetModal')?.classList.add('hidden'));
  on('cancelIcPresetBtn', 'onclick', () => document.getElementById('icPresetModal')?.classList.add('hidden'));
  on('icPresetModal', 'onclick', e => { if (e.target.id === 'icPresetModal') e.target.classList.add('hidden'); });
  document.querySelectorAll('.ic-type-btn').forEach(b => {
    b.onclick = () => { icCfg.type = b.dataset.ic; updateIcModalButtonsUI(); renderIcPreview(); };
  });
  document.querySelectorAll('.ic-theme-btn').forEach(b => {
    b.onclick = () => { icCfg.theme = b.dataset.theme; updateIcModalButtonsUI(); renderIcPreview(); };
  });
  on('icLenSlider', 'oninput', e => { icCfg.len = +e.target.value; renderIcPreview(); });
  on('icSpreadSlider', 'oninput', e => { icCfg.spread = +e.target.value; renderIcPreview(); });
  on('icRotSlider', 'oninput', e => { icCfg.rot = +e.target.value; renderIcPreview(); });
  on('icRampWSlider', 'oninput', e => { icCfg.rampW = +e.target.value; renderIcPreview(); });
  on('icIncludeMain', 'onchange', e => { icCfg.includeMain = e.target.checked; renderIcPreview(); });
  on('icFlipX', 'onchange', e => { icCfg.flipX = e.target.checked; renderIcPreview(); });
  on('icFlipY', 'onchange', e => { icCfg.flipY = e.target.checked; renderIcPreview(); });
  on('icOneWayCheck', 'onchange', e => { icCfg.oneWay = e.target.checked; renderIcPreview(); });
  on('placeIcPresetBtn', 'onclick', placeIcPresetOnMap);

  // ==================== AIマップ相談・自動作図 ====================
  initAIAssistant({
    recordHistory,
    onItemsChanged: () => {
      updateSelectionBars();
      renderRightPanel();
      renderObjectListModal();
    }
  });
}
