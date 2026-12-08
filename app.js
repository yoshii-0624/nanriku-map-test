import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, collection, doc, setDoc, deleteDoc, getDocs, getDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { SYMBOL_CATS, SYMBOLS, TERRAIN_TYPES, FONT_OPTIONS, getFontFamily } from "./symbols.js";

const CUSTOM_FIREBASE_CONFIG = {
  apiKey: "AIzaSyD5Fjsgw1otlYFPU47VTMGxNZjRtskZwXo",
  authDomain: "nanriku-map.firebaseapp.com",
  projectId: "nanriku-map",
  storageBucket: "nanriku-map.firebasestorage.app",
  messagingSenderId: "211944016617",
  appId: "1:211944016617:web:82c01e58f5a39a73e17e78",
  measurementId: "G-M2P86BGR0M"
};

const MAPPLE_BG = '#faf9f5';
const DEFAULT_LAYER_ORDER = ['baseimage', 'terrain', 'river', 'boundary', 'road', 'rail', 'station', 'symbol', 'text'];
const LAYER_LABELS = {
  baseimage: '下絵画像', terrain: '地形ポリゴン', river: '河川', boundary: '行政界・等高線',
  road: '道路', rail: '鉄道・路面電車', station: '駅', symbol: '地図記号・標識', text: '文字・地名'
};

// =========================================================================
// 【ここ線路の種類変えられる】
// label（プルダウンの表示名）や color / width / dash などを自由に変更・追加できます
// =========================================================================
const RAIL_STYLES = [
  { id: 'jnr',         label: 'JR・国鉄（白黒模様）',     color: '#1e293b', width: 5,   jnr: true,  doubleLine: false, tramTriple: false, dash: '',                             lod: 'wide'   },
  { id: 'shinkansen',  label: '新幹線（青白模様）',       color: '#0284c7', width: 7,   jnr: true,  doubleLine: false, tramTriple: false, dash: '',                             lod: 'wide'   },
  { id: 'solid',       label: '私鉄・実線（単色）',       color: '#dc2626', width: 4,   jnr: false, doubleLine: false, tramTriple: false, dash: '',                             lod: 'wide'   },
  { id: 'double',      label: '二重線（単色＋白芯）',     color: '#2563eb', width: 4.5, jnr: false, doubleLine: true,  tramTriple: false, dash: '',                             lod: 'wide'   },
  { id: 'tram_triple', label: '路面鉄道（細・太・細3本）', color: '#64748b', width: 3.5, jnr: false, doubleLine: false, tramTriple: true,  dash: '',                             lod: 'mid'    },
  { id: 'tram_dash',   label: '路面電車（長長・点々々）', color: '#1e293b', width: 3.5, jnr: false, doubleLine: false, tramTriple: false, dash: '14 5 14 5 1.5 5 1.5 5 1.5 5',  lod: 'mid'    },
  { id: 'subway',      label: '地下鉄（標準破線）',       color: '#2563eb', width: 4,   jnr: false, doubleLine: false, tramTriple: false, dash: '10 6',                         lod: 'mid'    },
  { id: 'tunnel',      label: '地下・トンネル区間（破線）', color: '#475569', width: 4.5, jnr: false, doubleLine: false, tramTriple: false, dash: '8 6',                          lod: 'mid'    },
  { id: 'bus',         label: 'バス路線（細かい破線）',   color: '#ec4899', width: 3,   jnr: false, doubleLine: false, tramTriple: false, dash: '5 5',                          lod: 'detail' },
  { id: 'dash_long',   label: '長い破線',                 color: '#334155', width: 4,   jnr: false, doubleLine: false, tramTriple: false, dash: '16 8',                         lod: 'mid'    },
  { id: 'dotted',      label: '点線風',                   color: '#475569', width: 3,   jnr: false, doubleLine: false, tramTriple: false, dash: '2 5',                          lod: 'detail' }
];

// =========================================================================
// 【ここ道路の種類変えられる】
// プルダウンに表示される道路の種類・色・初期幅を自由に変更・追加できます
// =========================================================================
const ROAD_PRESETS = [
  { id: 'expressway', label: '高速道路（緑＋中央破線）', roadType: 'expressway', color: '#2da46e', borderColor: '#166534', width: 7,   lod: 'wide'   },
  { id: 'national',   label: '国道（赤オレンジ）',       roadType: 'national',   color: '#e86a58', borderColor: '#b93829', width: 5.5, lod: 'wide'   },
  { id: 'pref',       label: '主要地方道・県道（黄）',   roadType: 'pref',       color: '#f7d154', borderColor: '#c2911b', width: 4.5, lod: 'mid'    },
  { id: 'local',      label: '一般道（白＋グレー縁）',   roadType: 'local',      color: '#ffffff', borderColor: '#94a3b8', width: 3,   lod: 'detail' },
  { id: 'alley',      label: '路地・細街路（極細1px）',  roadType: 'alley',      color: '#ffffff', borderColor: '#cbd5e1', width: 1,   lod: 'detail' }
];

const urlParams = new URLSearchParams(location.search);
const initialRoomId = (urlParams.get('map') || 'nanriku-main').replace(/[^a-zA-Z0-9_-]/g, '') || 'nanriku-main';

function getOrCreateLocalUid() {
  try {
    let id = localStorage.getItem('fantasymap_my_uid');
    if (!id) { id = `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; localStorage.setItem('fantasymap_my_uid', id); }
    return id;
  } catch (e) { return `u_${Math.random().toString(36).slice(2, 8)}`; }
}

function loadRecentMap() { try { return JSON.parse(localStorage.getItem('fantasymap_recent_opened') || '{}'); } catch (e) { return {}; } }
function touchRecentRoom(roomId) {
  state.recentOpened[roomId] = Date.now();
  try { localStorage.setItem('fantasymap_recent_opened', JSON.stringify(state.recentOpened)); } catch (e) {}
}

const state = {
  myUid: getOrCreateLocalUid(),
  recentOpened: loadRecentMap(),
  unlockedRooms: {},
  pendingLockRoomId: null,
  editingMapId: null,
  roomId: initialRoomId,
  mapRegistry: { 'nanriku-main': { id: 'nanriku-main', title: '南陸・メイン', desc: '初期エリア', createdAt: 0, isPrivate: false, roomPwd: '', ownerUid: '' } },
  tool: 'select',
  vertexMode: 'move',
  pointMoveUnlocked: false,
  multiSelectMode: false,
  multiMoveUnlocked: false,
  selectedIds: [],
  selectedId: null,
  selectedVertexIdx: null,
  eyedropperCallback: null,
  isExporting: false,
  zoom: 1, panX: 200, panY: 180,
  snapEnabled: true, lodEnabled: true, dragBaseMode: false,
  layers: { baseimage: true, terrain: true, river: true, boundary: true, road: true, rail: true, station: true, symbol: true, text: true },
  layerOrder: [...DEFAULT_LAYER_ORDER],
  items: {}, baseImages: [], selectedBaseId: null,
  drawingPoints: [], mouseWorld: { x: 0, y: 0 }, showHoverPreview: false, snapTarget: null, symbolCat: 'すべて',
  syncDetail: '接続確認中...',
  draft: {
    rail: { name: '路線', railStyleId: 'jnr', color: '#1e293b', width: 5, jnr: true, doubleLine: false, tramTriple: false, dash: '', curved: true, showLabel: false, labelSize: 11, labelPosPct: 50, lod: 'wide' },
    station: { name: '駅', style: 'box', labelPos: 'right', major: true, color: '#1e293b', vertical: false, rotate: 0, fontId: 'hiragino_kaku', fontWeight: 600, fontSize: 11, badges: [], lod: 'wide' },
    road: { name: '道路', roadType: 'expressway', color: '#2da46e', borderColor: '#166534', width: 7, curved: true, showLabel: false, labelSize: 10, labelPosPct: 50, lod: 'wide' },
    symbol: { symbolId: 'map_pin', name: '市役所', labelPos: 'right', color: '#ea4335', size: 1.1, fontSize: 12, rotate: 0, fontId: 'hiragino_kaku', fontWeight: 600, lod: 'mid' },
    text: { text: '地名', size: 18, color: '#334155', bold: true, italic: false, halo: true, haloColor: '#ffffff', haloWidth: 4, spacing: 2, rotate: 0, align: 'center', boxWidth: 0, fontId: 'hiragino_kaku', lod: 'wide' },
    boundary: { name: '境界線', color: '#94a3b8', width: 2.5, dash: '8 4 2 4', doubleLine: false, curved: true, showLabel: false, labelSize: 10, labelPosPct: 50, lod: 'mid' },
    terrain: { terrainType: 'plain', name: '', curved: true, autoMerge: false, lod: 'wide' },
    river: { name: '河川', color: '#7cc7ed', width: 6, curved: true, showLabel: false, labelSize: 11, labelPosPct: 50, lod: 'wide' }
  }
};

try { const s = sessionStorage.getItem('fantasymap_unlocked_rooms'); if (s) state.unlockedRooms = JSON.parse(s); } catch (e) {}

let db = null, auth = null, fbOnline = false, unsubItems = null, unsubMeta = null, unsubRegistry = null;
let isPanning = false, spacePressed = false, shiftPressed = false;
let panStart = { x: 0, y: 0, panX: 0, panY: 0 };
let draggingItem = null, draggingVertex = null, draggingHandle = null, draggingBase = null, draggingTextResize = null;
let pinchState = null, pendingChoice = null, touchTapCandidate = null;
let rafDragPending = false, rafDragPayload = null;

const svgEl = document.getElementById('mapSvg');
const viewportEl = document.getElementById('viewport');
const containerEl = document.getElementById('canvasContainer');
const rightPanelEl = document.getElementById('rightPanel');
containerEl.style.backgroundColor = MAPPLE_BG;

const uid = (p = 'it') => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
const esc = (s = '') => String(s).replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
const round1 = n => Math.round(n * 10) / 10;
const svgNS = 'http://www.w3.org/2000/svg';
function createSvg(tag, attrs = {}) {
  const el = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, v);
  return el;
}

let toastTimer = null;
function showToast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

function setSyncStatus(colorClass, detail) {
  const dot = document.getElementById('syncDot');
  if (dot) dot.className = `w-2.5 h-2.5 rounded-full ${colorClass} shrink-0`;
  state.syncDetail = detail;
}

// ==================== 選択状態ヘルパー ====================
function isItemSelected(id) { return state.selectedIds.includes(id); }

function setSelectionIds(ids, preserveVertexMode = false) {
  const valid = [...new Set(ids)].filter(id => !!state.items[id]);
  state.selectedIds = valid;
  state.selectedId = valid.length === 1 ? valid[0] : null;
  if (!preserveVertexMode) {
    state.selectedVertexIdx = null;
    state.vertexMode = 'move';
  }
  state.pointMoveUnlocked = false;
  if (valid.length < 2) state.multiMoveUnlocked = false;
}

function selectWithGroupAwareness(id, additive = false) {
  const it = state.items[id];
  if (!it) return;
  const targetIds = it.groupId
    ? Object.values(state.items).filter(x => x.groupId === it.groupId).map(x => x.id)
    : [id];

  if (additive) {
    const allIn = targetIds.every(tid => state.selectedIds.includes(tid));
    if (allIn) setSelectionIds(state.selectedIds.filter(x => !targetIds.includes(x)));
    else setSelectionIds([...state.selectedIds, ...targetIds]);
  } else {
    setSelectionIds(targetIds);
  }
}

// ==================== 線路・道路スタイル判定ヘルパー ====================
function detectRailStyleId(obj) {
  if (obj.railStyleId && RAIL_STYLES.some(r => r.id === obj.railStyleId)) return obj.railStyleId;
  if (obj.tramTriple) return 'tram_triple';
  if (obj.dash) {
    const found = RAIL_STYLES.find(r => r.dash === obj.dash);
    if (found) return found.id;
  }
  if (obj.jnr) return (obj.color === '#0284c7') ? 'shinkansen' : 'jnr';
  if (obj.doubleLine) return 'double';
  return 'solid';
}

function getRailStylePatch(styleId, applyPresetColorWidth = false) {
  const s = RAIL_STYLES.find(r => r.id === styleId) || RAIL_STYLES[0];
  const patch = { railStyleId: s.id, jnr: s.jnr, doubleLine: s.doubleLine, tramTriple: s.tramTriple, dash: s.dash };
  if (applyPresetColorWidth) { patch.color = s.color; patch.width = s.width; patch.lod = s.lod; }
  return patch;
}

function getDefaultTextBoxWidth(it) {
  const sz = it.size || 16, sp = it.spacing || 0, len = Math.max(1, (it.text || 'テキスト').length);
  return Math.max(44, Math.round(len * (sz + sp) + 16));
}

function getEffectiveTextBoxWidth(it) {
  return (it.boxWidth && it.boxWidth >= 20) ? it.boxWidth : getDefaultTextBoxWidth(it);
}

// ==================== 数値直接入力＋スライダー共通UI ====================
function renderRangeNumber(id, label, value, min, max, step = 1, unit = 'px', inputMax = max) {
  const numVal = Number(value ?? min);
  const sliderVal = Math.max(min, Math.min(max, numVal));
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
  const roundStep = v => step < 1 ? Math.round(v * 10) / 10 : Math.round(v);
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

// ==================== オブジェクト前後順（zIndex） ====================
function moveZOrder(it, dir) {
  const same = Object.values(state.items).filter(x => x.type === it.type).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
  const idx = same.findIndex(x => x.id === it.id);
  if (idx === -1 || same.length < 2) return;
  const zs = same.map(x => x.zIndex || 0);
  if (dir === 'front') {
    saveItem({ ...it, zIndex: Math.max(...zs) + 1 });
    showToast('最前面へ移動しました');
  } else if (dir === 'back') {
    saveItem({ ...it, zIndex: Math.min(...zs) - 1 });
    showToast('最背面へ移動しました');
  } else if (dir === 'forward' && idx < same.length - 1) {
    const above = same[idx + 1], nextZ = (above.zIndex || 0) + 0.5;
    saveItem({ ...it, zIndex: nextZ });
    showToast('1つ前面へ移動しました');
  } else if (dir === 'backward' && idx > 0) {
    const below = same[idx - 1], nextZ = (below.zIndex || 0) - 0.5;
    saveItem({ ...it, zIndex: nextZ });
    showToast('1つ背面へ移動しました');
  }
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

// ==================== レイヤー上下並び替え ====================
function normalizeLayerOrder(order) {
  const valid = Array.isArray(order) ? order.filter(id => DEFAULT_LAYER_ORDER.includes(id)) : [];
  DEFAULT_LAYER_ORDER.forEach(id => { if (!valid.includes(id)) valid.push(id); });
  return valid;
}

function applyLayerOrder() {
  state.layerOrder = normalizeLayerOrder(state.layerOrder);
  const draftEl = document.getElementById('layer-draft');
  if (!viewportEl || !draftEl) return;
  state.layerOrder.forEach(id => {
    const g = document.getElementById(`layer-${id}`);
    if (g) viewportEl.insertBefore(g, draftEl);
  });
}

let layerOrderContainer = null;
function renderLayerOrderUI() {
  if (!layerOrderContainer) {
    const firstToggle = document.querySelector('.layer-toggle');
    if (!firstToggle) return;
    const grid = firstToggle.closest('.grid');
    if (!grid) return;
    const gridToggle = document.getElementById('gridToggle');
    const gridLabel = gridToggle ? gridToggle.closest('label') : null;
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
      if (idx < state.layerOrder.length - 1) {
        [state.layerOrder[idx], state.layerOrder[idx + 1]] = [state.layerOrder[idx + 1], state.layerOrder[idx]];
        applyLayerOrder(); renderLayerOrderUI(); saveMeta();
      }
    };
    row.querySelector('.lyr-dn').onclick = () => {
      const idx = state.layerOrder.indexOf(id);
      if (idx > 0) {
        [state.layerOrder[idx], state.layerOrder[idx - 1]] = [state.layerOrder[idx - 1], state.layerOrder[idx]];
        applyLayerOrder(); renderLayerOrderUI(); saveMeta();
      }
    };
    layerOrderContainer.appendChild(row);
  });
}

// ==================== スマホ下パネル ====================
let mobilePanelExpanded = false;
function applyMobilePanelHeight() {
  if (!rightPanelEl) return;
  if (window.innerWidth >= 768) { rightPanelEl.style.height = ''; return; }
  rightPanelEl.style.transition = 'height 150ms ease';
  rightPanelEl.style.height = mobilePanelExpanded ? '52vh' : '22vh';
  const expBtn = document.getElementById('expandRightPanelBtn');
  if (expBtn) expBtn.textContent = mobilePanelExpanded ? '▼ 小さく' : '▲ 広げる';
}
function openMobilePanel() {
  mobilePanelExpanded = false; applyMobilePanelHeight();
  rightPanelEl.classList.remove('hidden'); rightPanelEl.classList.add('flex');
  document.getElementById('toggleRightPanelBtn')?.classList.add('hidden');
}
function closeMobilePanel() {
  rightPanelEl.classList.add('hidden'); rightPanelEl.classList.remove('flex');
  document.getElementById('toggleRightPanelBtn')?.classList.remove('hidden');
}
window.addEventListener('resize', applyMobilePanelHeight);

function clientToWorld(cx, cy) {
  const r = svgEl.getBoundingClientRect();
  return { x: (cx - r.left - state.panX) / state.zoom, y: (cy - r.top - state.panY) / state.zoom };
}

function updateViewport() {
  viewportEl.setAttribute('transform', `translate(${state.panX}, ${state.panY}) scale(${state.zoom})`);
  const zLbl = document.getElementById('zoomLabel');
  if (zLbl) zLbl.textContent = `${Math.round(state.zoom * 100)}%`;
  updateLodVisibility();
}

function isLodVisible(lod) {
  if (!state.lodEnabled || !lod || lod === 'wide') return true;
  if (lod === 'mid') return state.zoom >= 0.7;
  if (lod === 'detail') return state.zoom >= 1.4;
  return true;
}

function updateLodVisibility() {
  document.querySelectorAll('[data-lod]').forEach(el => {
    el.style.display = isLodVisible(el.getAttribute('data-lod')) ? '' : 'none';
  });
  const hideMinor = state.lodEnabled && state.zoom < 0.75;
  document.querySelectorAll('.minor-station-label').forEach(el => { el.style.display = hideMinor ? 'none' : ''; });
}

function isRoomOwner(entry) { return !!(entry && (!entry.ownerUid || entry.ownerUid === state.myUid)); }
function canEnterRoom(entry) { return !entry || !entry.isPrivate || isRoomOwner(entry) || !!state.unlockedRooms[entry.id]; }
function markRoomUnlocked(roomId) {
  state.unlockedRooms[roomId] = true;
  try { sessionStorage.setItem('fantasymap_unlocked_rooms', JSON.stringify(state.unlockedRooms)); } catch (e) {}
}

function updateCurrentMapHeader() {
  const entry = state.mapRegistry[state.roomId];
  const titleEl = document.getElementById('currentMapTitle');
  if (titleEl) titleEl.textContent = entry?.title || state.roomId;
  document.getElementById('currentMapLockBadge')?.classList.toggle('hidden', !entry?.isPrivate);
  try { const u = new URL(location.href); u.searchParams.set('map', state.roomId); history.replaceState(null, '', u.toString()); } catch (e) {}
  renderOwnerAccessUI();
}

function renderOwnerAccessUI() {
  const entry = state.mapRegistry[state.roomId];
  const badge = document.getElementById('ownerBadge'), controls = document.getElementById('ownerControls'), lockedMsg = document.getElementById('ownerLockedMsg');
  if (!badge) return;
  if (entry && isRoomOwner(entry)) {
    badge.textContent = 'あなたが作成者'; badge.className = 'text-[10px] px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 font-bold';
    controls.classList.remove('hidden'); lockedMsg.classList.add('hidden');
    document.getElementById('ownerPrivateToggle').checked = !!entry.isPrivate;
    document.getElementById('ownerPwdInput').value = entry.roomPwd || '';
    document.getElementById('ownerPwdBox').style.display = entry.isPrivate ? '' : 'none';
  } else {
    badge.textContent = entry?.isPrivate ? '🔒 非公開' : '公開中'; badge.className = 'text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 font-semibold';
    controls.classList.add('hidden'); lockedMsg.classList.remove('hidden');
  }
}

function openRoomLockModal(entry) {
  state.pendingLockRoomId = entry.id;
  document.getElementById('roomLockTitle').textContent = `非公開エリア：${entry.title || entry.id}`;
  document.getElementById('roomLockDesc').textContent = entry.desc ? `メモ: ${entry.desc}` : 'このエリアは非公開設定です。入室パスワードを入力してください。';
  document.getElementById('roomLockPwdInput').value = '';
  document.getElementById('roomLockError').classList.add('hidden');
  document.getElementById('roomLockModal').classList.remove('hidden');
  setTimeout(() => document.getElementById('roomLockPwdInput').focus(), 50);
}

function tryOpenRoom(roomId) {
  const entry = state.mapRegistry[roomId];
  if (entry && !canEnterRoom(entry)) { openRoomLockModal(entry); return; }
  subscribeRoom(roomId);
}

// ==================== カラーピッカー＋コード＋スポイト ====================
function normalizeHex(val) {
  let v = String(val || '').trim();
  if (!v.startsWith('#')) v = '#' + v;
  if (/^#[0-9a-fA-F]{3}$/.test(v)) v = '#' + v[1]+v[1]+v[2]+v[2]+v[3]+v[3];
  return /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : null;
}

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
    state.eyedropperCallback = (hex) => { apply(hex); state.eyedropperCallback = null; showToast(`色 ${hex.toUpperCase()} をコピーしました`); };
    if (window.innerWidth < 768) closeMobilePanel();
    showToast('地図上の線・駅・文字をタップして色を吸い取ってください', 3500);
  };
}

function pickColorFromItem(it) {
  if (!it) return null;
  if (it.color) return normalizeHex(it.color);
  if (it.type === 'terrain') return normalizeHex((TERRAIN_TYPES[it.terrainType] || TERRAIN_TYPES.plain).color);
  return null;
}

function renderLodSelect(id, val = 'wide') {
  return `
    <label class="block"><span class="text-slate-500 text-[11px]">ズーム表示ランク</span>
      <select id="${id}" class="w-full mt-0.5 px-2 py-1 border rounded-lg bg-white text-[11px]">
        <option value="wide" ${val==='wide'?'selected':''}>広域（常に表示）</option>
        <option value="mid" ${val==='mid'?'selected':''}>中域（70%以上で表示）</option>
        <option value="detail" ${val==='detail'?'selected':''}>詳細（140%以上で表示）</option>
      </select>
    </label>`;
}

function renderLineLabelSection(prefix, obj) {
  return `
    <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
      <label class="flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
        <input id="${prefix}_showLabel" type="checkbox" ${obj.showLabel?'checked':''} class="accent-indigo-600"/>
        <span>線沿いに名称を表示</span>
      </label>
      <div id="${prefix}_lblBox" class="${obj.showLabel?'':'hidden'} grid grid-cols-2 gap-1.5 pt-1">
        <label class="block"><span class="text-slate-500 text-[10px]">文字サイズ (<span id="${prefix}_ls_v">${obj.labelSize||11}</span>px)</span><input id="${prefix}_labelSize" type="range" min="6" max="36" value="${obj.labelSize||11}" class="w-full accent-indigo-600"/></label>
        <label class="block"><span class="text-slate-500 text-[10px]">位置 (<span id="${prefix}_lp_v">${obj.labelPosPct||50}</span>%)</span><input id="${prefix}_labelPosPct" type="range" min="10" max="90" value="${obj.labelPosPct||50}" class="w-full accent-indigo-600"/></label>
      </div>
    </div>`;
}

function bindLineLabelSection(prefix, obj, onPatch) {
  const cb = document.getElementById(`${prefix}_showLabel`), box = document.getElementById(`${prefix}_lblBox`);
  const sz = document.getElementById(`${prefix}_labelSize`), pos = document.getElementById(`${prefix}_labelPosPct`);
  if (!cb) return;
  cb.onchange = e => { const v = e.target.checked; box.classList.toggle('hidden', !v); onPatch({ showLabel: v }); };
  sz.oninput = e => { const v = +e.target.value; document.getElementById(`${prefix}_ls_v`).textContent = v; onPatch({ labelSize: v }); };
  pos.oninput = e => { const v = +e.target.value; document.getElementById(`${prefix}_lp_v`).textContent = v; onPatch({ labelPosPct: v }); };
}

// ==================== ベジェ曲線 ====================
function getAutoHandles(pts, i, closed = false) {
  const n = pts.length;
  if (n < 2) return { hIn: { x: 0, y: 0 }, hOut: { x: 0, y: 0 } };
  const p = pts[i];
  const prev = (!closed && i === 0) ? p : pts[(i - 1 + n) % n];
  const next = (!closed && i === n - 1) ? p : pts[(i + 1) % n];
  let dx = (next.x - prev.x) / 6, dy = (next.y - prev.y) / 6;
  if (!closed && i === 0) { dx = (next.x - p.x) / 4; dy = (next.y - p.y) / 4; }
  if (!closed && i === n - 1) { dx = (p.x - prev.x) / 4; dy = (p.y - prev.y) / 4; }
  return { hIn: { x: round1(-dx), y: round1(-dy) }, hOut: { x: round1(dx), y: round1(dy) } };
}

function getEffectiveHandles(pts, i, closed = false) {
  const auto = getAutoHandles(pts, i, closed), p = pts[i];
  return { hIn: p.hIn ? { x: p.hIn.x, y: p.hIn.y } : auto.hIn, hOut: p.hOut ? { x: p.hOut.x, y: p.hOut.y } : auto.hOut };
}

function buildPathD(pts, curved = true, closed = false) {
  if (!pts || pts.length === 0) return '';
  if (!curved || pts.length < 2) {
    const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    return closed ? d + ' Z' : d;
  }
  const hasCustom = pts.some(p => p.hIn || p.hOut);
  if (pts.length === 2 && !hasCustom) {
    const d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`;
    return closed ? d + ' Z' : d;
  }
  const n = pts.length, segs = closed ? n : n - 1;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n, p1 = pts[i], p2 = pts[j];
    const h1 = getEffectiveHandles(pts, i, closed).hOut, h2 = getEffectiveHandles(pts, j, closed).hIn;
    d += ` C ${(p1.x + h1.x).toFixed(1)} ${(p1.y + h1.y).toFixed(1)}, ${(p2.x + h2.x).toFixed(1)} ${(p2.y + h2.y).toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return closed ? d + ' Z' : d;
}

function sampleCurveWithSegs(pts, curved, closed = false, steps = 8) {
  const out = [];
  if (!pts || pts.length < 2) return out;
  const n = pts.length, segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % n, p1 = pts[i], p2 = pts[j];
    if (!curved) out.push({ a: p1, b: p2, segIdx: i });
    else {
      const h1 = getEffectiveHandles(pts, i, closed).hOut, h2 = getEffectiveHandles(pts, j, closed).hIn;
      const cp1x = p1.x + h1.x, cp1y = p1.y + h1.y, cp2x = p2.x + h2.x, cp2y = p2.y + h2.y;
      let prev = p1;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps, mt = 1 - t;
        const cur = { x: mt*mt*mt*p1.x + 3*mt*mt*t*cp1x + 3*mt*t*t*cp2x + t*t*t*p2.x, y: mt*mt*mt*p1.y + 3*mt*mt*t*cp1y + 3*mt*t*t*cp2y + t*t*t*p2.y };
        out.push({ a: prev, b: cur, segIdx: i }); prev = cur;
      }
    }
  }
  return out;
}

function nearestPointOnSegment(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { x: a.x, y: a.y, dist: Math.hypot(p.x - a.x, p.y - a.y) };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const x = a.x + t * dx, y = a.y + t * dy;
  return { x, y, dist: Math.hypot(p.x - x, p.y - y) };
}

function findNearestOnItem(item, worldPt) {
  const isPoly = item.type === 'terrain';
  const segs = sampleCurveWithSegs(item.points, !!item.curved, isPoly, 8);
  let best = null;
  for (const s of segs) {
    const np = nearestPointOnSegment(worldPt, s.a, s.b);
    if (!best || np.dist < best.dist) best = { x: np.x, y: np.y, dist: np.dist, segIdx: s.segIdx };
  }
  return best;
}

function isNearBBox(pts, worldPt, pad) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  return worldPt.x >= minX - pad && worldPt.x <= maxX + pad && worldPt.y >= minY - pad && worldPt.y <= maxY + pad;
}

function findSnapPoint(worldPt, excludeId = null, tight = false) {
  if (!state.snapEnabled || shiftPressed) return null;
  const threshold = (tight ? 11 : 16) / state.zoom;
  const bboxPad = threshold + 60;
  let best = null;
  for (const item of Object.values(state.items)) {
    if (item.id === excludeId) continue;
    if (item.type === 'station') {
      if (Math.abs(worldPt.x - item.x) > threshold || Math.abs(worldPt.y - item.y) > threshold) continue;
      const d = Math.hypot(worldPt.x - item.x, worldPt.y - item.y);
      if (d < threshold && (!best || d < best.dist)) best = { x: item.x, y: item.y, dist: d };
    } else if (['rail', 'road', 'river', 'boundary'].includes(item.type) && item.points?.length >= 2) {
      if (!isNearBBox(item.points, worldPt, bboxPad)) continue;
      const np = findNearestOnItem(item, worldPt);
      if (np && np.dist < threshold && (!best || np.dist < best.dist)) best = { x: np.x, y: np.y, dist: np.dist };
    }
  }
  return best;
}

// ==================== 保存 & Firebase 同期 ====================
const localKey = (rid = state.roomId) => `fantasymap_v9_${rid}`;
const registryLocalKey = 'fantasymap_v9_registry';

function saveLocal() { try { localStorage.setItem(localKey(), JSON.stringify({ items: state.items, baseImages: state.baseImages, layerOrder: state.layerOrder })); } catch (e) {} }
function loadLocal() {
  try {
    const raw = localStorage.getItem(localKey()); if (!raw) return;
    const data = JSON.parse(raw);
    if (data.items) state.items = data.items;
    if (Array.isArray(data.baseImages)) state.baseImages = data.baseImages;
    if (Array.isArray(data.layerOrder)) state.layerOrder = normalizeLayerOrder(data.layerOrder);
  } catch (e) {}
}
function saveRegistryLocal() { try { localStorage.setItem(registryLocalKey, JSON.stringify(state.mapRegistry)); } catch (e) {} }
function loadRegistryLocal() { try { const raw = localStorage.getItem(registryLocalKey); if (raw) state.mapRegistry = { ...state.mapRegistry, ...JSON.parse(raw) }; } catch (e) {} }

async function initFirebase() {
  loadRegistryLocal();
  if (!CUSTOM_FIREBASE_CONFIG) { setSyncStatus('bg-slate-400', 'ローカル保存モード'); tryOpenRoom(state.roomId); return; }
  try {
    const app = initializeApp(CUSTOM_FIREBASE_CONFIG);
    auth = getAuth(app); db = getFirestore(app);
    const cred = await signInAnonymously(auth);
    if (cred?.user?.uid) state.myUid = cred.user.uid;
    fbOnline = true;
    setSyncStatus('bg-emerald-400', `オンライン同期中（エリアID: ${state.roomId}）`);
    subscribeRegistry(); tryOpenRoom(state.roomId);
  } catch (err) {
    fbOnline = false;
    setSyncStatus('bg-rose-500', `認証エラー: ${err?.code || err?.message || 'unknown'}`);
    tryOpenRoom(state.roomId);
  }
}

function subscribeRegistry() {
  if (unsubRegistry) unsubRegistry();
  if (!fbOnline || !db) return;
  unsubRegistry = onSnapshot(collection(db, 'rooms_index'), snap => {
    const next = { 'nanriku-main': { id: 'nanriku-main', title: '南陸・メイン', desc: '初期エリア', createdAt: 0, isPrivate: false, roomPwd: '', ownerUid: '' } };
    snap.forEach(d => { next[d.id] = { id: d.id, ...d.data() }; });
    state.mapRegistry = next; saveRegistryLocal(); updateCurrentMapHeader(); renderMapRegistryList();
    const cur = state.mapRegistry[state.roomId];
    if (cur && !canEnterRoom(cur)) {
      if (unsubItems) { unsubItems(); unsubItems = null; }
      state.items = {}; renderAll(); openRoomLockModal(cur);
    }
  }, err => { setSyncStatus('bg-rose-500', `同期エラー: ${err?.code || 'permission-denied'}`); });
}

function registerMapEntry(entry) {
  state.mapRegistry[entry.id] = entry; saveRegistryLocal(); updateCurrentMapHeader(); renderMapRegistryList();
  if (fbOnline && db) setDoc(doc(db, 'rooms_index', entry.id), entry, { merge: true }).catch(() => {});
}

function deleteMapEntry(id) {
  if (id === 'nanriku-main') { showToast('メインエリアは削除できません'); return; }
  delete state.mapRegistry[id]; saveRegistryLocal();
  if (fbOnline && db) deleteDoc(doc(db, 'rooms_index', id)).catch(() => {});
  if (state.roomId === id) subscribeRoom('nanriku-main');
  renderMapRegistryList(); showToast('エリアを一覧から削除しました');
}

async function migrateMapId(oldId, newEntry) {
  const newId = newEntry.id;
  if (oldId === newId) { registerMapEntry(newEntry); return; }
  try {
    const rawLocal = localStorage.getItem(localKey(oldId));
    if (rawLocal) localStorage.setItem(localKey(newId), rawLocal);
  } catch (e) {}

  if (fbOnline && db) {
    try {
      const itemsSnap = await getDocs(collection(db, 'rooms', oldId, 'items'));
      const jobs = [];
      itemsSnap.forEach(d => { jobs.push(setDoc(doc(db, 'rooms', newId, 'items', d.id), d.data())); });
      const metaSnap = await getDoc(doc(db, 'rooms', oldId, 'meta', 'config'));
      if (metaSnap.exists()) jobs.push(setDoc(doc(db, 'rooms', newId, 'meta', 'config'), metaSnap.data()));
      await Promise.all(jobs);
      await setDoc(doc(db, 'rooms_index', newId), newEntry, { merge: true });
      if (oldId !== 'nanriku-main') await deleteDoc(doc(db, 'rooms_index', oldId)).catch(() => {});
    } catch (e) {}
  }
  delete state.mapRegistry[oldId];
  state.mapRegistry[newId] = newEntry;
  saveRegistryLocal();
  markRoomUnlocked(newId);
  if (state.roomId === oldId) subscribeRoom(newId);
  else { updateCurrentMapHeader(); renderMapRegistryList(); }
}

function subscribeRoom(roomId) {
  if (unsubItems) unsubItems();
  if (unsubMeta) unsubMeta();
  state.roomId = roomId; touchRecentRoom(roomId);
  state.items = {}; state.baseImages = []; state.layerOrder = [...DEFAULT_LAYER_ORDER];
  setSelectionIds([]); state.selectedBaseId = null;
  if (state.drawingPoints.length) cancelDrawing();
  if (!state.mapRegistry[roomId]) registerMapEntry({ id: roomId, title: roomId, desc: '', createdAt: Date.now(), isPrivate: false, roomPwd: '', ownerUid: state.myUid });
  updateCurrentMapHeader(); updateSelectionBars();

  if (!fbOnline || !db) { loadLocal(); applyLayerOrder(); renderLayerOrderUI(); renderAll(); renderBaseImageList(); renderRightPanel(); return; }

  setSyncStatus('bg-emerald-400', `オンライン同期中（エリアID: ${roomId}）`);
  unsubItems = onSnapshot(collection(db, 'rooms', roomId, 'items'), snap => {
    const next = {};
    snap.forEach(d => { next[d.id] = { id: d.id, ...d.data() }; });
    state.items = next; saveLocal();
    const stillValid = state.selectedIds.filter(id => !!state.items[id]);
    if (stillValid.length !== state.selectedIds.length) { setSelectionIds(stillValid); updateSelectionBars(); renderRightPanel(); }
    renderAll();
  }, err => { setSyncStatus('bg-rose-500', `読込エラー: ${err?.code || 'error'}`); loadLocal(); renderAll(); });

  unsubMeta = onSnapshot(doc(db, 'rooms', roomId, 'meta', 'config'), snap => {
    if (snap.exists()) {
      const d = snap.data();
      if (Array.isArray(d.baseImages)) state.baseImages = d.baseImages;
      if (Array.isArray(d.layerOrder)) state.layerOrder = normalizeLayerOrder(d.layerOrder);
    } else { state.baseImages = []; state.layerOrder = [...DEFAULT_LAYER_ORDER]; }
    applyLayerOrder(); renderLayerOrderUI(); renderBaseImages(); renderBaseImageList();
  });
}

function saveItem(item) {
  state.items[item.id] = item; saveLocal(); renderAll();
  if (fbOnline && db) setDoc(doc(db, 'rooms', state.roomId, 'items', item.id), item).catch(err => setSyncStatus('bg-rose-500', `書込エラー: ${err?.code || 'error'}`));
}
async function saveItemsBatch(items) {
  items.forEach(it => state.items[it.id] = it);
  saveLocal(); renderAll();
  if (fbOnline && db) await Promise.all(items.map(it => setDoc(doc(db, 'rooms', state.roomId, 'items', it.id), it).catch(() => {})));
}
function deleteItem(id) {
  delete state.items[id];
  setSelectionIds(state.selectedIds.filter(x => x !== id));
  saveLocal(); updateSelectionBars(); renderAll(); renderRightPanel();
  if (fbOnline && db) deleteDoc(doc(db, 'rooms', state.roomId, 'items', id)).catch(() => {});
}
async function deleteItemsBatch(ids) {
  ids.forEach(id => delete state.items[id]);
  setSelectionIds(state.selectedIds.filter(x => !ids.includes(x)));
  saveLocal(); updateSelectionBars(); renderAll(); renderRightPanel();
  if (fbOnline && db) await Promise.all(ids.map(id => deleteDoc(doc(db, 'rooms', state.roomId, 'items', id)).catch(() => {})));
}
function saveMeta() {
  saveLocal();
  if (fbOnline && db) setDoc(doc(db, 'rooms', state.roomId, 'meta', 'config'), { baseImages: state.baseImages, layerOrder: state.layerOrder }, { merge: true }).catch(() => {});
}

// ==================== 選択中バー制御 ====================
function setVertexMode(mode) {
  state.vertexMode = mode;
  const sel = state.items[state.selectedId];
  if (mode === 'curve' && sel?.points?.length) {
    if (state.selectedVertexIdx === null || !sel.points[state.selectedVertexIdx]) {
      state.selectedVertexIdx = Math.floor(sel.points.length / 2);
    }
  } else if (mode !== 'move') {
    state.selectedVertexIdx = null;
  }
  updateSelectionBars(); renderAll();
}

function updateSelectionBars() {
  const vBar = document.getElementById('vertexEditBar');
  const pBar = document.getElementById('pointMoveBar');
  const mBar = document.getElementById('multiSelectBar');
  const sel = state.items[state.selectedId];

  // 複数選択時（またはグループ選択時）
  if (state.tool === 'select' && state.selectedIds.length >= 2) {
    vBar.classList.add('hidden');
    pBar.classList.add('hidden');
    mBar.classList.remove('hidden');
    document.getElementById('multiSelectCount').textContent = `${state.selectedIds.length}個選択中`;
    const mMoveBtn = document.getElementById('multiMoveToggleBtn');
    mMoveBtn.textContent = state.multiMoveUnlocked ? 'まとめて移動: ON' : 'まとめて移動: OFF';
    mMoveBtn.className = state.multiMoveUnlocked
      ? 'px-2 py-1 rounded-lg bg-sky-600 text-white font-bold text-[11px] shadow transition'
      : 'px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] transition';

    const hasGroup = state.selectedIds.some(id => !!state.items[id]?.groupId);
    document.getElementById('ungroupBtn').classList.toggle('hidden', !hasGroup);
    return;
  }
  mBar.classList.add('hidden');

  const isLineEditable = state.tool === 'select' && sel && Array.isArray(sel.points) && sel.points.length >= 2;
  if (isLineEditable) {
    if (!sel.curved && state.vertexMode === 'curve') state.vertexMode = 'move';
    vBar.classList.remove('hidden');
    const cls = (active, activeCls) => `px-2 py-1 rounded-lg font-bold text-[11px] transition ${active ? activeCls : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`;
    document.getElementById('vModeMoveBtn').className  = cls(state.vertexMode === 'move',   'bg-indigo-600 text-white shadow');
    const curveBtn = document.getElementById('vModeCurveBtn');
    if (curveBtn) {
      curveBtn.style.display = sel.curved ? '' : 'none';
      curveBtn.className = cls(state.vertexMode === 'curve', 'bg-orange-500 text-white shadow');
    }
    document.getElementById('vModeShiftBtn').className = cls(state.vertexMode === 'shift',  'bg-sky-600 text-white shadow');
    document.getElementById('vModeAddBtn').className   = cls(state.vertexMode === 'add',    'bg-emerald-600 text-white shadow');
    document.getElementById('vModeDelBtn').className   = cls(state.vertexMode === 'delete', 'bg-rose-600 text-white shadow');

    const actBox = document.getElementById('vertexSelectedActions');
    if ((state.vertexMode === 'move' || state.vertexMode === 'curve') && state.selectedVertexIdx !== null && sel.points[state.selectedVertexIdx]) {
      actBox.classList.remove('hidden');
      const pt = sel.points[state.selectedVertexIdx], isSmooth = pt.smooth !== false, smBtn = document.getElementById('vToggleSmoothBtn');
      const showCurveBtns = state.vertexMode === 'curve' && sel.curved;
      smBtn.style.display = showCurveBtns ? '' : 'none';
      smBtn.textContent = isSmooth ? '連動: ON' : '片側折れ';
      smBtn.className = isSmooth ? 'px-2 py-1 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[10px] font-bold' : 'px-2 py-1 rounded-lg bg-slate-200 border border-slate-400 text-slate-800 text-[10px] font-bold';
      document.getElementById('vResetHandleBtn').style.display = showCurveBtns ? '' : 'none';
    } else actBox.classList.add('hidden');
  } else vBar.classList.add('hidden');

  const isPointSel = state.tool === 'select' && sel && ['station', 'symbol', 'text'].includes(sel.type);
  if (isPointSel) {
    pBar.classList.remove('hidden');
    const btn = document.getElementById('pointMoveToggleBtn');
    btn.textContent = state.pointMoveUnlocked ? '移動ON（画面をドラッグで移動）' : '位置固定中（タップで移動ON）';
    btn.className = state.pointMoveUnlocked ? 'px-2.5 py-1 rounded-lg bg-sky-600 text-white font-bold text-[11px] shadow transition' : 'px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] transition';
  } else pBar.classList.add('hidden');
}

function addVertexAt(item, segIdx, pt) {
  item.points.splice(segIdx + 1, 0, { x: round1(pt.x), y: round1(pt.y) });
  if (item.type === 'terrain') item.rings = [item.points];
  state.selectedVertexIdx = segIdx + 1; state.vertexMode = 'move';
  saveItem(item); updateSelectionBars(); showToast('頂点を追加しました');
}

function removeVertex(id, idx) {
  const it = state.items[id]; if (!it?.points) return;
  const min = it.type === 'terrain' ? 3 : 2;
  if (it.points.length <= min) { showToast(`最小${min}点のため削除できません`); return; }
  it.points.splice(idx, 1);
  if (it.type === 'terrain') it.rings = [it.points];
  state.selectedVertexIdx = null; saveItem(it); updateSelectionBars(); showToast('頂点を削除しました');
}

function openVertexChoiceModal(item, nearIdx, insertSegIdx, insertPt) {
  pendingChoice = { item, nearIdx, insertSegIdx, insertPt };
  document.getElementById('vertexChoiceModal').classList.remove('hidden');
}

// ==================== エリア一覧＆編集モーダル ====================
function openEditMapModal(m) {
  state.editingMapId = m.id;
  document.getElementById('editMapTitleInput').value = m.title || m.id;
  document.getElementById('editMapDescInput').value = m.desc || '';
  const idIn = document.getElementById('editMapIdInput');
  idIn.value = m.id;
  idIn.disabled = (m.id === 'nanriku-main');

  const owner = isRoomOwner(m);
  document.getElementById('editMapPrivacyBox').classList.toggle('hidden', !owner);
  document.getElementById('editMapPrivacyLocked').classList.toggle('hidden', owner);
  if (owner) {
    document.getElementById('editMapPrivateCheck').checked = !!m.isPrivate;
    const pwdIn = document.getElementById('editMapPwdInput');
    pwdIn.value = m.roomPwd || '';
    pwdIn.classList.toggle('hidden', !m.isPrivate);
  }
  document.getElementById('editMapModal').classList.remove('hidden');
}

function renderMapRegistryList() {
  const box = document.getElementById('mapRegistryList');
  if (!box) return;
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
          ${m.isPrivate ? '<span class="px-1 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-bold shrink-0">🔒 非公開</span>' : ''}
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
    card.querySelectorAll('.open-area-btn').forEach(el => el.onclick = () => { document.getElementById('mapListModal').classList.add('hidden'); tryOpenRoom(m.id); });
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

// ==================== オブジェクト一覧モーダル（軽量・オンデマンド生成） ====================
function getItemDisplayTitle(it) {
  if (it.type === 'text') return it.text || '（文字）';
  if (it.type === 'terrain') return it.name || (TERRAIN_TYPES[it.terrainType]?.name || '地形');
  return it.name || LAYER_LABELS[it.type] || it.type;
}

function renderObjectListModal() {
  const body = document.getElementById('objectListBody');
  const filterType = document.getElementById('objFilterType').value;
  const kw = document.getElementById('objSearchInput').value.trim().toLowerCase();
  const list = Object.values(state.items).filter(it => {
    if (filterType !== 'all' && it.type !== filterType) return false;
    if (kw && !getItemDisplayTitle(it).toLowerCase().includes(kw)) return false;
    return true;
  }).sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));

  document.getElementById('objListSelInfo').textContent = `${state.selectedIds.length}個選択中`;
  body.innerHTML = '';
  if (!list.length) {
    body.innerHTML = `<div class="text-center text-slate-400 py-8">該当するオブジェクトがありません</div>`;
    return;
  }
  const frag = document.createDocumentFragment();
  list.forEach(it => {
    const checked = isItemSelected(it.id);
    const row = document.createElement('div');
    row.className = `flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border ${checked ? 'bg-indigo-50 border-indigo-400' : 'bg-white border-slate-200 hover:bg-slate-50'}`;
    row.innerHTML = `
      <label class="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
        <input type="checkbox" class="obj-list-cb accent-indigo-600" ${checked ? 'checked' : ''}/>
        <span class="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9px] font-bold shrink-0">${LAYER_LABELS[it.type] || it.type}</span>
        <span class="truncate font-semibold text-slate-800">${esc(getItemDisplayTitle(it))}</span>
        ${it.groupId ? '<span class="px-1 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-bold shrink-0">グループ</span>' : ''}
      </label>
      <button type="button" class="obj-focus-btn px-2 py-0.5 rounded bg-slate-100 hover:bg-indigo-100 text-[10px] font-semibold shrink-0">選択</button>`;
    row.querySelector('.obj-list-cb').onchange = () => {
      state.tool = 'select';
      selectWithGroupAwareness(it.id, true);
      updateSelectionBars(); renderAll(); renderRightPanel(); renderObjectListModal();
    };
    row.querySelector('.obj-focus-btn').onclick = () => {
      state.tool = 'select';
      selectWithGroupAwareness(it.id, false);
      document.getElementById('objectListModal').classList.add('hidden');
      updateSelectionBars(); renderAll(); renderRightPanel();
    };
    frag.appendChild(row);
  });
  body.appendChild(frag);
}

// ==================== グループ化・解除 ====================
function groupSelectedItems() {
  if (state.selectedIds.length < 2) { showToast('2個以上選択してからグループ化してください'); return; }
  const gid = uid('grp');
  const updated = state.selectedIds.map(id => ({ ...state.items[id], groupId: gid }));
  saveItemsBatch(updated);
  updateSelectionBars();
  showToast(`${updated.length}個のオブジェクトをグループ化しました`);
}

function ungroupSelectedItems() {
  const targets = state.selectedIds.map(id => state.items[id]).filter(it => it && it.groupId);
  if (!targets.length) return;
  const updated = targets.map(it => { const copy = { ...it }; delete copy.groupId; return copy; });
  saveItemsBatch(updated);
  updateSelectionBars();
  showToast('グループを解除しました');
}

// ==================== 地形合体 ====================
function ringsToTurfPoly(rings) {
  return turf.polygon(rings.map(r => {
    const coords = r.map(p => [p.x / 1000, p.y / 1000]);
    if (coords.length && (coords[0][0] !== coords[coords.length-1][0] || coords[0][1] !== coords[coords.length-1][1])) coords.push([...coords[0]]);
    return coords;
  }));
}
function turfGeomToRingsList(geom) {
  if (geom.type === 'Polygon') return [geom.coordinates.map(r => r.slice(0, -1).map(([x, y]) => ({ x: x * 1000, y: y * 1000 })))];
  if (geom.type === 'MultiPolygon') return geom.coordinates.map(p => p.map(r => r.slice(0, -1).map(([x, y]) => ({ x: x * 1000, y: y * 1000 }))));
  return [];
}
function mergeOverlappingTerrains(targetItem) {
  if (typeof turf === 'undefined') return;
  const sameType = Object.values(state.items).filter(it => it.type === 'terrain' && it.terrainType === targetItem.terrainType && it.id !== targetItem.id);
  if (!sameType.length) return;
  let current = ringsToTurfPoly(targetItem.rings || [targetItem.points]);
  const mergedIds = [];
  for (const other of sameType) {
    try {
      const of = ringsToTurfPoly(other.rings || [other.points]);
      if (!turf.booleanDisjoint(current, of)) { const u = turf.union(turf.featureCollection([current, of])); if (u) { current = u; mergedIds.push(other.id); } }
    } catch (e) {}
  }
  if (mergedIds.length) {
    const list = turfGeomToRingsList(current.geometry);
    deleteItemsBatch([targetItem.id, ...mergedIds]);
    list.forEach(rings => saveItem({ id: uid('ter'), type: 'terrain', terrainType: targetItem.terrainType, name: targetItem.name || '', curved: !!targetItem.curved, lod: targetItem.lod || 'wide', points: rings[0], rings }));
    showToast(`重なった地形を${mergedIds.length + 1}個合体しました`);
  }
}

// ==================== 描画エンジン ====================
function getStationBadges(it) {
  if (Array.isArray(it.badges)) return it.badges;
  if (it.code && it.badgeShape && it.badgeShape !== 'none') return [{ code: it.code, shape: it.badgeShape, color: it.badgeColor || it.color || '#0284c7' }];
  return [];
}

function appendTextPath(defs, parent, it, d, dyOffset, color, visStyle, lod) {
  if (!it.showLabel || !it.name) return;
  const pid = `tp_${it.id}`;
  defs.appendChild(createSvg('path', { id: pid, d, 'data-shape-id': it.id }));
  const tx = createSvg('text', {
    'font-size': it.labelSize || 11, 'font-weight': 700, fill: color, dy: dyOffset,
    class: 'map-halo-sm', 'data-lod': lod, style: `${visStyle}pointer-events:none;font-family:"hiragino-kaku-gothic-pron","Noto Sans JP",sans-serif;`
  });
  const tp = createSvg('textPath', { href: `#${pid}`, startOffset: `${it.labelPosPct || 50}%`, 'text-anchor': 'middle' });
  tp.textContent = it.name;
  tx.appendChild(tp);
  parent.appendChild(tx);
}

function renderAll() {
  renderBaseImages(); renderLayer('terrain'); renderLayer('river'); renderLayer('boundary');
  renderRoads(); renderRails(); renderLayer('station'); renderLayer('symbol'); renderLayer('text');
  renderDraftLayer(); updateLodVisibility();
}

function fastUpdateSingleItem(it) {
  if (!it || typeof it !== 'object') return;
  if (Array.isArray(it.points)) {
    const isPoly = it.type === 'terrain';
    const newD = buildPathD(it.points, !!it.curved, isPoly);
    document.querySelectorAll(`[data-shape-id="${it.id}"]`).forEach(el => el.setAttribute('d', newD));
    if (isPoly && it.name && it.points.length >= 3) {
      const lbl = document.querySelector(`[data-terrain-label="${it.id}"]`);
      if (lbl) {
        const cx = it.points.reduce((s, p) => s + p.x, 0) / it.points.length;
        const cy = it.points.reduce((s, p) => s + p.y, 0) / it.points.length;
        lbl.setAttribute('x', cx); lbl.setAttribute('y', cy);
      }
    }
    if (draggingVertex && draggingVertex.id === it.id) {
      const idx = draggingVertex.index, p = it.points[idx];
      if (p) document.querySelectorAll(`[data-v-circle="${idx}"]`).forEach(c => { c.setAttribute('cx', p.x); c.setAttribute('cy', p.y); });
      updateSnapCircleFast();
    } else if (draggingHandle && draggingHandle.id === it.id) {
      updateSelectedVertexHandlesFast(it, draggingHandle.index);
    }
  } else if (typeof it.x === 'number' && typeof it.y === 'number') {
    const extra = it.type === 'text' ? ` rotate(${it.rotate || 0})` : '';
    document.querySelectorAll(`[data-point-id="${it.id}"]`).forEach(el => el.setAttribute('transform', `translate(${it.x}, ${it.y})${extra}`));
    updateSnapCircleFast();
  }
}

function updateSelectedVertexHandlesFast(it, idx) {
  const p = it.points[idx]; if (!p) return;
  const isPoly = it.type === 'terrain', z = state.zoom, sz = 10 / z;
  const { hIn, hOut } = getEffectiveHandles(it.points, idx, isPoly);
  [['hIn', hIn], ['hOut', hOut]].forEach(([kind, h]) => {
    const hx = p.x + h.x, hy = p.y + h.y;
    const line = document.querySelector(`[data-bh-line="${kind}"]`);
    if (line) { line.setAttribute('x1', p.x); line.setAttribute('y1', p.y); line.setAttribute('x2', hx); line.setAttribute('y2', hy); }
    const hit = document.querySelector(`[data-bh-hit="${kind}"]`);
    if (hit) { hit.setAttribute('cx', hx); hit.setAttribute('cy', hy); }
    const rect = document.querySelector(`[data-bh-rect="${kind}"]`);
    if (rect) { rect.setAttribute('x', hx - sz / 2); rect.setAttribute('y', hy - sz / 2); }
  });
}

function updateSnapCircleFast() {
  const g = document.getElementById('layer-draft');
  let sc = document.getElementById('fastSnapCircle');
  if (state.snapTarget) {
    if (!sc) { sc = createSvg('circle', { id: 'fastSnapCircle', fill: 'rgba(16,185,129,0.2)', stroke: '#10b981', 'pointer-events': 'none' }); g.appendChild(sc); }
    sc.setAttribute('cx', state.snapTarget.x); sc.setAttribute('cy', state.snapTarget.y);
    sc.setAttribute('r', 9 / state.zoom); sc.setAttribute('stroke-width', 2.2 / state.zoom);
  } else if (sc) sc.remove();
}

function scheduleDragRender(payload) {
  rafDragPayload = payload;
  if (rafDragPending) return;
  rafDragPending = true;
  requestAnimationFrame(() => {
    rafDragPending = false;
    if (Array.isArray(rafDragPayload)) rafDragPayload.forEach(fastUpdateSingleItem);
    else fastUpdateSingleItem(rafDragPayload);
  });
}

function renderBaseImages() {
  const g = document.getElementById('layer-baseimage');
  g.innerHTML = ''; g.style.display = state.layers.baseimage ? '' : 'none';
  state.baseImages.forEach(img => {
    if (!img.visible) return;
    g.appendChild(createSvg('image', {
      href: img.dataUrl, x: img.x, y: img.y, width: (img.w || 1000) * (img.scale / 100), height: (img.h || 700) * (img.scale / 100),
      opacity: (img.opacity ?? 80) / 100, style: `filter: saturate(${img.saturate ?? 100}%); cursor: ${state.dragBaseMode ? 'move' : 'default'};`,
      'data-base-id': img.id, 'pointer-events': state.dragBaseMode ? 'all' : 'none'
    }));
  });
}

function renderRoads() {
  const g = document.getElementById('layer-road');
  g.innerHTML = ''; g.style.display = state.layers.road ? '' : 'none';
  const defs = createSvg('defs'), gB = createSvg('g'), gF = createSvg('g'), gL = createSvg('g'), gH = createSvg('g');
  Object.values(state.items).filter(it => it.type === 'road').sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0)).forEach(it => {
    const d = buildPathD(it.points, it.curved), isSel = isItemSelected(it.id), lod = it.lod || 'wide';
    const w = Math.max(0.1, Number(it.width ?? 6)), visStyle = isLodVisible(lod) ? '' : 'display:none;';
    const borderAdd = w < 1 ? Math.max(0.2, w * 0.8) : (w < 2.5 ? 1.2 : 2.6);
    const selCol = (state.vertexMode === 'shift' || state.multiMoveUnlocked) ? '#0284c7' : '#4f46e5';
    gB.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke: isSel ? selCol : (it.borderColor||'#334155'), 'stroke-width': w + (isSel ? Math.max(3, borderAdd + 2) : borderAdd), 'stroke-linecap':'round', 'stroke-linejoin':'round' }));
    gF.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke: it.color||'#f59e0b', 'stroke-width': w, 'stroke-linecap':'round', 'stroke-linejoin':'round' }));
    if (it.roadType === 'expressway') gF.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke:'#ffffff', 'stroke-width': Math.min(1.2, Math.max(0.2, w * 0.18)), 'stroke-dasharray':'6 6', opacity:0.85 }));
    appendTextPath(defs, gL, it, d, 3.5, '#1e293b', visStyle, lod);
    gH.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, stroke:'transparent', 'stroke-width': Math.max(24, w + 16), 'data-id': it.id, class:'selectable-item', style: `${visStyle}cursor:pointer` }));
  });
  g.append(defs, gB, gF, gL, gH);
}

function renderRails() {
  const g = document.getElementById('layer-rail');
  g.innerHTML = ''; g.style.display = state.layers.rail ? '' : 'none';
  const defs = createSvg('defs'), gHalo = createSvg('g'), gMain = createSvg('g'), gL = createSvg('g'), gHit = createSvg('g');
  Object.values(state.items).filter(it => it.type === 'rail').sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0)).forEach(it => {
    const d = buildPathD(it.points, it.curved), w = Math.max(0.1, Number(it.width ?? 5)), isSel = isItemSelected(it.id), lod = it.lod || 'wide';
    const visStyle = isLodVisible(lod) ? '' : 'display:none;';
    const col = it.color || '#1e293b';
    const selCol = (state.vertexMode === 'shift' || state.multiMoveUnlocked) ? '#0284c7' : '#6366f1';

    if (it.tramTriple) {
      const outerW = w * 2.2, gapW = w * 1.45, centerW = w * 0.78;
      if (isSel) gHalo.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke: selCol, 'stroke-width': outerW + 5, opacity: 0.45, 'stroke-linecap':'butt', 'stroke-linejoin':'round' }));
      gMain.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke: col, 'stroke-width': outerW, 'stroke-linecap':'butt', 'stroke-linejoin':'round' }));
      gMain.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke: '#ffffff', 'stroke-width': gapW, 'stroke-linecap':'butt', 'stroke-linejoin':'round' }));
      gMain.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke: col, 'stroke-width': centerW, 'stroke-linecap':'butt', 'stroke-linejoin':'round' }));
    } else {
      const isRoundDash = it.dash === '14 5 14 5 1.5 5 1.5 5 1.5 5';
      const haloAdd = w < 1.5 ? Math.max(0.5, w * 0.8) : 3;
      if (!it.dash) gHalo.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke: isSel ? selCol : '#ffffff', 'stroke-width': w + (isSel ? Math.max(4, haloAdd + 2.5) : haloAdd), 'stroke-linecap':'round', 'stroke-linejoin':'round' }));
      else if (isSel) gHalo.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke: selCol, 'stroke-width': w + 5, opacity: 0.45 }));
      gMain.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke: col, 'stroke-width': w, 'stroke-dasharray': it.dash || '', 'stroke-linecap': isRoundDash ? 'round' : (it.dash ? 'butt' : 'round'), 'stroke-linejoin':'round' }));
      if (!it.dash && it.jnr) gMain.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke:'#ffffff', 'stroke-width': Math.max(w * 0.45, w - 2.2), 'stroke-dasharray': `${Math.max(2, w * 2.2)} ${Math.max(2, w * 2.2)}` }));
      else if (!it.dash && it.doubleLine) gMain.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, style: visStyle, stroke:'#ffffff', 'stroke-width': Math.max(0.04, w * 0.38) }));
    }

    appendTextPath(defs, gL, it, d, -(w * 0.8 + 5), col, visStyle, lod);
    gHit.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, stroke:'transparent', 'stroke-width': Math.max(24, w * 2 + 14), 'data-id': it.id, class:'selectable-item', style: `${visStyle}cursor:pointer` }));
  });
  g.append(defs, gHalo, gMain, gL, gHit);
}

function renderLayer(type) {
  const g = document.getElementById(`layer-${type}`);
  g.innerHTML = ''; g.style.display = state.layers[type] ? '' : 'none';
  const defs = (type === 'river' || type === 'boundary') ? createSvg('defs') : null;
  if (defs) g.appendChild(defs);

  Object.values(state.items).filter(it => it.type === type).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0)).forEach(it => {
    const isSel = isItemSelected(it.id), lod = it.lod || 'wide', visStyle = isLodVisible(lod) ? '' : 'display:none;';
    const selCol = (state.vertexMode === 'shift' || state.pointMoveUnlocked || state.multiMoveUnlocked) ? '#0284c7' : '#4f46e5';

    if (type === 'terrain') {
      const tDef = TERRAIN_TYPES[it.terrainType] || TERRAIN_TYPES.plain, isDist = !!tDef.isDistrict;
      const d = (it.rings || [it.points]).map(r => buildPathD(r, !!it.curved, true)).join(' ');
      const tg = createSvg('g', { 'data-lod': lod, style: visStyle });
      tg.appendChild(createSvg('path', {
        d, fill: tDef.color, 'fill-rule':'evenodd', 'data-shape-id': it.id, stroke: isSel ? selCol : tDef.stroke,
        'stroke-width': isSel ? 3 : (isDist ? 1.6 : 1.2), 'stroke-dasharray': isDist ? '5 3' : '', opacity: isDist ? 0.35 : 0.85,
        'data-id': it.id, class: 'selectable-item', 'pointer-events': 'all'
      }));
      if (it.name && it.points?.length >= 3) {
        const cx = it.points.reduce((s, p) => s + p.x, 0) / it.points.length, cy = it.points.reduce((s, p) => s + p.y, 0) / it.points.length;
        const tx = createSvg('text', { 'data-terrain-label': it.id, x: cx, y: cy, 'text-anchor':'middle', 'dominant-baseline':'central', 'font-size': 13, 'font-weight': 700, fill: '#475569', class:'map-halo-sm', 'pointer-events':'none' });
        tx.textContent = it.name; tg.appendChild(tx);
      }
      g.appendChild(tg);
    } else if (type === 'river') {
      const d = buildPathD(it.points, it.curved);
      const rg = createSvg('g', { 'data-lod': lod, style: visStyle });
      rg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke: isSel ? selCol : (it.color||'#7cc7ed'), 'stroke-width': (it.width||6) + (isSel ? 3 : 0), 'stroke-linecap':'round', 'stroke-linejoin':'round' }));
      appendTextPath(defs, rg, it, d, -((it.width||6)*0.5 + 4), '#0369a1', visStyle, lod);
      rg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke:'transparent', 'stroke-width': Math.max(24, (it.width||6) + 16), 'data-id': it.id, class: 'selectable-item', 'pointer-events': 'all' }));
      g.appendChild(rg);
    } else if (type === 'boundary') {
      const d = buildPathD(it.points, it.curved), w = it.width || 2.5;
      const bg = createSvg('g', { 'data-lod': lod, style: visStyle });
      if (isSel) bg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke: selCol, 'stroke-width': w + 5, opacity: 0.4 }));
      bg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke: it.color||'#94a3b8', 'stroke-width': w, 'stroke-dasharray': it.dash || '' }));
      if (it.doubleLine) bg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke:'#ffffff', 'stroke-width': Math.max(1, w * 0.4) }));
      appendTextPath(defs, bg, it, d, 3.5, it.color || '#64748b', visStyle, lod);
      bg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke:'transparent', 'stroke-width': 24, 'data-id': it.id, class:'selectable-item', style: 'cursor:pointer' }));
      g.appendChild(bg);
    } else if (type === 'station') {
      const sg = createSvg('g', { transform: `translate(${it.x}, ${it.y})`, 'data-point-id': it.id, 'data-id': it.id, 'data-lod': lod, class:'selectable-item', style: `${visStyle}cursor:pointer` });
      const color = it.color || '#1e293b', name = it.name || '駅', rot = it.rotate || 0, isVert = !!it.vertical;
      const ff = getFontFamily(it.fontId), fw = it.fontWeight || (it.major ? 700 : 500), fs = it.fontSize || (it.style === 'box' ? 11 : (it.major ? 12 : 10.5));
      if (it.style === 'box') {
        const boxG = createSvg('g', { transform: rot ? `rotate(${rot})` : '' });
        if (isVert) {
          const w = Math.round(fs * 2), h = Math.max(fs * 3.2, name.length * (fs * 1.18) + fs);
          boxG.appendChild(createSvg('rect', { x: -w/2, y: -h/2, width: w, height: h, rx: 3, fill:'#ffffff', stroke: isSel ? selCol : color, 'stroke-width': isSel ? 2.8 : 1.8 }));
          const tx = createSvg('text', { x: 0, y: 0, 'text-anchor':'middle', 'dominant-baseline':'central', 'font-size': fs, 'font-weight': fw, fill: color, style: `font-family:${ff};writing-mode:vertical-rl;text-orientation:upright;letter-spacing:1px;` });
          tx.textContent = name; boxG.appendChild(tx);
        } else {
          const w = Math.max(fs * 3.2, name.length * fs + fs * 1.4), h = Math.round(fs * 1.8);
          boxG.appendChild(createSvg('rect', { x: -w/2, y: -h/2, width: w, height: h, rx: 3, fill:'#ffffff', stroke: isSel ? selCol : color, 'stroke-width': isSel ? 2.8 : 1.8 }));
          const tx = createSvg('text', { x: 0, y: 0, 'text-anchor':'middle', 'dominant-baseline':'central', 'font-size': fs, 'font-weight': fw, fill: color, style: `font-family:${ff};` });
          tx.textContent = name; boxG.appendChild(tx);
        }
        sg.appendChild(boxG);
      } else {
        const r = Math.max(4, fs * 0.48);
        if (it.style === 'square') sg.appendChild(createSvg('rect', { x:-r, y:-r, width:r*2, height:r*2, fill:'#ffffff', stroke: isSel ? selCol : color, 'stroke-width': isSel ? 3 : 2 }));
        else sg.appendChild(createSvg('circle', { cx:0, cy:0, r:r, fill:'#ffffff', stroke: isSel ? selCol : color, 'stroke-width': isSel ? 3 : 2 }));
        const off = r + 4;
        const cfg = { right:{x:off,y:0,a:isVert?'middle':'start',b:'central'}, left:{x:-off,y:0,a:isVert?'middle':'end',b:'central'}, top:{x:0,y:-off,a:'middle',b:isVert?'end':'auto'}, bottom:{x:0,y:off,a:'middle',b:isVert?'start':'hanging'} }[it.labelPos || 'right'];
        const lblG = createSvg('g', { transform: `translate(${cfg.x}, ${cfg.y}) ${rot ? `rotate(${rot})` : ''}` });
        const tx = createSvg('text', { x: 0, y: 0, 'text-anchor': cfg.a, 'dominant-baseline': cfg.b, 'font-size': fs, 'font-weight': fw, fill: color, class: `map-halo-sm ${it.major ? '' : 'minor-station-label'}`, style: `font-family:${ff};${isVert ? 'writing-mode:vertical-rl;text-orientation:upright;' : ''}` });
        tx.textContent = name; lblG.appendChild(tx); sg.appendChild(lblG);
      }

      const badges = getStationBadges(it).filter(b => b.code && b.code.trim());
      if (badges.length > 0) {
        const itemsLayout = badges.map(b => ({ ...b, w: Math.max(19, b.code.trim().length * 6.2 + 7) }));
        const gap = 3, totalW = itemsLayout.reduce((s, b) => s + b.w, 0) + gap * (itemsLayout.length - 1);
        let curX = -totalW / 2;
        const by = -(fs * 1.35 + 10);
        itemsLayout.forEach(b => {
          const cx = curX + b.w / 2, bc = b.color || color, bh = 16;
          const bg = createSvg('g', { transform: `translate(${cx}, ${by})` });
          if (b.shape === 'circle') bg.appendChild(createSvg('circle', { cx: 0, cy: 0, r: Math.max(9.5, b.w/2), fill: '#ffffff', stroke: bc, 'stroke-width': 2.2 }));
          else bg.appendChild(createSvg('rect', { x: -b.w/2, y: -bh/2, width: b.w, height: bh, rx: 3.5, fill: '#ffffff', stroke: bc, 'stroke-width': 2.2 }));
          const btx = createSvg('text', { x: 0, y: 0, 'text-anchor':'middle', 'dominant-baseline':'central', 'font-size': 8.5, 'font-weight': 800, fill: '#0f172a', style: 'font-family:"din-2014","helvetica-lt-pro",sans-serif;' });
          btx.textContent = b.code.trim(); bg.appendChild(btx); sg.appendChild(bg);
          curX += b.w + gap;
        });
      }

      sg.appendChild(createSvg('circle', { cx:0, cy:0, r: Math.max(16, fs * 1.4), fill:'transparent' }));
      g.appendChild(sg);
    } else if (type === 'symbol') {
      const sym = SYMBOLS.find(s => s.id === it.symbolId) || SYMBOLS[0];
      const sg = createSvg('g', { transform: `translate(${it.x}, ${it.y})`, 'data-point-id': it.id, 'data-id': it.id, 'data-lod': lod, class:'selectable-item', style: `${visStyle}cursor:pointer` });
      const sc = it.size || 1, fs = it.fontSize || 12, isPin = it.symbolId === 'map_pin', rot = it.rotate || 0;
      const ff = getFontFamily(it.fontId), fw = it.fontWeight || 600, col = it.color || '#1e293b';

      if (isSel) sg.appendChild(createSvg('circle', { cx:0, cy: isPin ? -11 * sc : 0, r:13 * sc, fill: 'rgba(79,70,229,0.12)', stroke: selCol, 'stroke-width':1.6, 'stroke-dasharray':'3 2' }));

      if (sym.isSign) {
        const num = (it.name || '').trim() || '1';
        const signG = createSvg('g', { transform: `rotate(${rot}) scale(${sc})` });
        const numFs = num.length >= 3 ? 6.5 : 8;
        if (it.symbolId === 'route_onigiri') {
          signG.appendChild(createSvg('path', { d: 'M-10 -6.5 Q0 -11 10 -6.5 Q12.5 1.5 0 11 Q-12.5 1.5 -10 -6.5 Z', fill: '#ffffff', stroke: col, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
          const t = createSvg('text', { x: 0, y: 0.5, 'text-anchor':'middle', 'dominant-baseline':'central', 'font-size': numFs, 'font-weight': 800, fill: col, style: 'font-family:"din-2014","helvetica-lt-pro",sans-serif;' });
          t.textContent = num; signG.appendChild(t);
        } else if (it.symbolId === 'route_hexa') {
          signG.appendChild(createSvg('polygon', { points: '0,-10.5 10,-4.5 10,4.5 0,10.5 -10,4.5 -10,-4.5', fill: '#ffffff', stroke: col, 'stroke-width': 2, 'stroke-linejoin': 'round' }));
          const t = createSvg('text', { x: 0, y: 0.5, 'text-anchor':'middle', 'dominant-baseline':'central', 'font-size': numFs, 'font-weight': 800, fill: col, style: 'font-family:"din-2014","helvetica-lt-pro",sans-serif;' });
          t.textContent = num; signG.appendChild(t);
        } else if (it.symbolId === 'route_exp') {
          const w = Math.max(22, num.length * 6.5 + 8);
          signG.appendChild(createSvg('rect', { x: -w/2, y: -7.5, width: w, height: 15, rx: 3, fill: col, stroke: '#ffffff', 'stroke-width': 1.4 }));
          const t = createSvg('text', { x: 0, y: 0.3, 'text-anchor':'middle', 'dominant-baseline':'central', 'font-size': 8.5, 'font-weight': 800, fill: '#ffffff', style: 'font-family:"din-2014","helvetica-lt-pro",sans-serif;' });
          t.textContent = num; signG.appendChild(t);
        }
        sg.appendChild(signG);
      } else {
        const iconG = createSvg('g', { transform: `rotate(${rot}) scale(${sc})`, style: `color: ${col}` });
        iconG.innerHTML = sym.svg; sg.appendChild(iconG);
        if (it.name) {
          const off = (it.symbolId === 'dot' ? 6 : 11) * sc;
          const cfg = isPin
            ? { right:{x:10*sc,y:-11*sc,anchor:'start',base:'central'}, left:{x:-10*sc,y:-11*sc,anchor:'end',base:'central'}, top:{x:0,y:-(23*sc+fs*0.45),anchor:'middle',base:'central'}, bottom:{x:0,y:(5+fs*0.55),anchor:'middle',base:'central'} }[it.labelPos || 'right']
            : { right:{x:off,y:0,anchor:'start',base:'central'}, left:{x:-off,y:0,anchor:'end',base:'central'}, top:{x:0,y:-(off+fs*0.45),anchor:'middle',base:'central'}, bottom:{x:0,y:(off+fs*0.55),anchor:'middle',base:'central'} }[it.labelPos || 'right'];
          const tx = createSvg('text', { x: cfg.x, y: cfg.y, 'text-anchor': cfg.anchor, 'dominant-baseline': cfg.base, 'font-size': fs, 'font-weight': fw, fill: col, class: 'map-halo-sm', style: `font-family:${ff};` });
          tx.textContent = it.name; sg.appendChild(tx);
        }
      }
      sg.appendChild(createSvg('circle', { cx:0, cy: isPin ? -10 * sc : 0, r: Math.max(16, 13 * sc), fill:'transparent' }));
      g.appendChild(sg);
    } else if (type === 'text') {
      const tg = createSvg('g', { transform: `translate(${it.x}, ${it.y}) rotate(${it.rotate || 0})`, 'data-point-id': it.id, 'data-id': it.id, 'data-lod': lod, class:'selectable-item', style: `${visStyle}cursor:pointer` });
      const inner = createSvg('g', { transform: it.italic ? 'skewX(-12)' : '' });
      const ff = getFontFamily(it.fontId);
      const txtStr = it.text || 'テキスト', sz = it.size || 16, boxW = getEffectiveTextBoxWidth(it), boxH = sz + 14, align = it.align || 'center';

      let txX = 0, anchor = 'middle';
      if (align === 'left') { txX = -boxW / 2 + 4; anchor = 'start'; }
      else if (align === 'right') { txX = boxW / 2 - 4; anchor = 'end'; }

      const useHalo = it.halo !== false && (it.haloWidth ?? 4) > 0;
      const haloStyle = useHalo ? `paint-order:stroke fill;stroke:${it.haloColor || '#ffffff'};stroke-width:${it.haloWidth ?? 4}px;stroke-linejoin:round;stroke-linecap:round;` : '';
      const txAttrs = { x: txX, y: 0, 'text-anchor': anchor, 'dominant-baseline': 'central', 'font-size': sz, 'font-weight': it.bold ? 700 : 400, 'font-style': it.italic ? 'italic' : 'normal', fill: it.color || '#1e293b', style: `font-family:${ff};${haloStyle}` };
      if (align === 'justify' && txtStr.length >= 2) { txAttrs.textLength = Math.max(20, boxW - 8); txAttrs.lengthAdjust = 'spacing'; }
      else txAttrs['letter-spacing'] = `${it.spacing || 0}px`;

      const tx = createSvg('text', txAttrs); tx.textContent = txtStr; inner.appendChild(tx); tg.appendChild(inner);

      tg.appendChild(createSvg('rect', {
        x: -boxW / 2, y: -boxH / 2, width: boxW, height: boxH, rx: 4,
        fill: isSel ? 'rgba(79,70,229,0.06)' : 'transparent',
        stroke: isSel ? selCol : 'none', 'stroke-width': 1.5, 'stroke-dasharray': isSel ? '4 2' : ''
      }));

      if (isSel && state.selectedIds.length === 1) {
        const hs = 9 / state.zoom;
        ['left', 'right'].forEach(side => {
          const hx = side === 'left' ? -boxW / 2 : boxW / 2;
          tg.appendChild(createSvg('rect', { x: hx - hs / 2, y: -hs / 2, width: hs, height: hs, rx: 1.5 / state.zoom, fill: '#10b981', stroke: '#ffffff', 'stroke-width': 1.8 / state.zoom, 'pointer-events': 'none' }));
        });
      }
      g.appendChild(tg);
    }
  });
}

function renderDraftLayer() {
  const g = document.getElementById('layer-draft');
  g.setAttribute('pointer-events', 'none');
  g.innerHTML = '';

  if (state.drawingPoints.length > 0) {
    const isPoly = state.tool === 'terrain', curved = state.draft[state.tool]?.curved ?? true, z = state.zoom;
    if (state.drawingPoints.length >= 2) {
      g.appendChild(createSvg('path', { d: buildPathD(state.drawingPoints, curved, isPoly), fill: isPoly ? 'rgba(79,70,229,0.18)' : 'none', stroke: '#4f46e5', 'stroke-width': 3 / z, 'pointer-events': 'none' }));
    }
    if (state.showHoverPreview) {
      const lastPt = state.drawingPoints[state.drawingPoints.length - 1], nextPt = state.snapTarget || state.mouseWorld;
      g.appendChild(createSvg('line', { x1: lastPt.x, y1: lastPt.y, x2: nextPt.x, y2: nextPt.y, stroke: '#818cf8', 'stroke-width': 1.8 / z, 'stroke-dasharray': `${5 / z} ${4 / z}`, 'pointer-events': 'none' }));
    }
    const lastIdx = state.drawingPoints.length - 1;
    state.drawingPoints.forEach((p, idx) => {
      const isEnd = idx === lastIdx;
      g.appendChild(createSvg('circle', { cx: p.x, cy: p.y, r: (isEnd ? 6.5 : 4.5) / z, fill: isEnd ? '#f97316' : (idx === 0 ? '#10b981' : '#ffffff'), stroke: isEnd ? '#ffffff' : '#4f46e5', 'stroke-width': 2 / z, 'pointer-events': 'none' }));
    });
  }

  const sel = state.items[state.selectedId];
  if (state.tool === 'select' && state.selectedIds.length === 1 && sel && Array.isArray(sel.points) && sel.points.length >= 2) {
    if (state.vertexMode === 'shift') return;
    const pts = sel.points, isPoly = sel.type === 'terrain', z = state.zoom;

    if (state.vertexMode === 'add') {
      const np = findNearestOnItem(sel, state.mouseWorld);
      if (np && np.dist < 32 / z) g.appendChild(createSvg('circle', { cx: np.x, cy: np.y, r: 7 / z, fill: 'rgba(16,185,129,0.35)', stroke: '#059669', 'stroke-width': 2 / z, 'pointer-events': 'none' }));
    }

    if (state.vertexMode === 'curve' && sel.curved && state.selectedVertexIdx !== null && pts[state.selectedVertexIdx]) {
      const idx = state.selectedVertexIdx, p = pts[idx];
      const { hIn, hOut } = getEffectiveHandles(pts, idx, isPoly);
      const drawHandle = (kind, h) => {
        const hx = p.x + h.x, hy = p.y + h.y, sz = 10 / z;
        g.appendChild(createSvg('line', { 'data-bh-line': kind, x1: p.x, y1: p.y, x2: hx, y2: hy, stroke: '#f97316', 'stroke-width': 2 / z, 'stroke-dasharray': `${4/z} ${2.5/z}`, 'pointer-events': 'none' }));
        const hg = createSvg('g', { class: 'bezier-handle', 'data-item-id': sel.id, 'data-vertex-index': idx, 'data-handle-kind': kind });
        hg.appendChild(createSvg('circle', { 'data-bh-hit': kind, cx: hx, cy: hy, r: 22 / z, fill: 'transparent' }));
        hg.appendChild(createSvg('rect', { 'data-bh-rect': kind, x: hx - sz/2, y: hy - sz/2, width: sz, height: sz, rx: 2/z, fill: '#fff7ed', stroke: '#ea580c', 'stroke-width': 2.4 / z }));
        g.appendChild(hg);
      };
      if (isPoly || idx > 0) drawHandle('hIn', hIn);
      if (isPoly || idx < pts.length - 1) drawHandle('hOut', hOut);
    }

    pts.forEach((p, i) => {
      const isSelV = (state.vertexMode === 'move' || state.vertexMode === 'curve') && state.selectedVertexIdx === i;
      const isDelMode = state.vertexMode === 'delete', isCurveMode = state.vertexMode === 'curve';
      const vg = createSvg('g', { class: 'vertex-handle', 'data-item-id': sel.id, 'data-vertex-index': i });
      vg.appendChild(createSvg('circle', { 'data-v-circle': i, cx: p.x, cy: p.y, r: 22 / z, fill: 'transparent' }));
      vg.appendChild(createSvg('circle', { 'data-v-circle': i, cx: p.x, cy: p.y, r: (isSelV ? 8.5 : 7) / z, fill: isDelMode ? '#ffe4e6' : (isSelV ? (isCurveMode ? '#f97316' : '#4f46e5') : '#ffffff'), stroke: isDelMode ? '#e11d48' : (isSelV ? '#ffffff' : '#2563eb'), 'stroke-width': 2.4 / z }));
      if (isDelMode) {
        const xTxt = createSvg('text', { x: p.x, y: p.y, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#e11d48', 'font-size': 9 / z, 'font-weight': 900, 'pointer-events': 'none' });
        xTxt.textContent = '×'; vg.appendChild(xTxt);
      }
      g.appendChild(vg);
    });
  }

  if (state.snapTarget && (['rail','road','station','river','boundary'].includes(state.tool) || draggingVertex || (draggingItem && draggingItem.kind === 'point'))) {
    g.appendChild(createSvg('circle', { id: 'fastSnapCircle', cx:state.snapTarget.x, cy:state.snapTarget.y, r:9/state.zoom, fill:'rgba(16,185,129,0.2)', stroke:'#10b981', 'stroke-width':2.2/state.zoom, 'pointer-events':'none' }));
  }
}

// ==================== 画像書き出し ====================
function getContentBounds() {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const addPt = (x, y, pad = 60) => { minX = Math.min(minX, x - pad); minY = Math.min(minY, y - pad); maxX = Math.max(maxX, x + pad); maxY = Math.max(maxY, y + pad); };
  Object.values(state.items).forEach(it => {
    if (Array.isArray(it.points)) it.points.forEach(p => addPt(p.x, p.y, 70));
    if (typeof it.x === 'number' && typeof it.y === 'number') addPt(it.x, it.y, 90);
  });
  if (!isFinite(minX)) return { x: -300, y: -200, w: 800, h: 600 };
  return { x: minX, y: minY, w: Math.max(200, maxX - minX), h: Math.max(200, maxY - minY) };
}

function exportMapImage() {
  if (state.isExporting) return;
  const btn = document.getElementById('exportImageBtn');
  state.isExporting = true; btn.disabled = true; btn.textContent = '画像を作成中...';
  const resetBtn = () => { state.isExporting = false; btn.disabled = false; btn.textContent = '画像をダウンロード'; };

  setTimeout(() => {
    try {
      const scope = document.getElementById('expScope').value;
      const format = document.getElementById('expFormat').value;
      let scale = +document.getElementById('expScale').value || 2;
      const quality = (+document.getElementById('expQuality').value || 92) / 100;
      const hideGrid = document.getElementById('expHideGrid').checked;
      const hideBase = document.getElementById('expHideBase').checked;

      const r = svgEl.getBoundingClientRect();
      const box = scope === 'all' ? getContentBounds() : { x: -state.panX / state.zoom, y: -state.panY / state.zoom, w: r.width / state.zoom, h: r.height / state.zoom };

      const clone = svgEl.cloneNode(true);
      clone.setAttribute('xmlns', svgNS);
      clone.setAttribute('width', Math.round(box.w));
      clone.setAttribute('height', Math.round(box.h));
      clone.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);

      const cVp = clone.getElementById('viewport');
      cVp.setAttribute('transform', '');
      const cGrid = clone.getElementById('gridRect');
      if (cGrid && (hideGrid || !document.getElementById('gridToggle').checked)) cGrid.remove();
      const cBase = clone.getElementById('layer-baseimage');
      if (cBase && hideBase) cBase.remove();
      const cDraft = clone.getElementById('layer-draft');
      if (cDraft) cDraft.remove();

      const bgRect = createSvg('rect', { x: box.x - 100, y: box.y - 100, width: box.w + 200, height: box.h + 200, fill: MAPPLE_BG });
      cVp.insertBefore(bgRect, cVp.firstChild);

      const svgStr = new XMLSerializer().serializeToString(clone);
      if (format === 'svg') {
        const a = document.createElement('a');
        const blobUrl = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }));
        a.href = blobUrl; a.download = `${state.roomId}_map.svg`; a.click();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
        showToast('SVG画像を保存しました'); resetBtn(); return;
      }

      const isMobile = window.innerWidth < 768;
      const maxDim = isMobile ? 1600 : 3200;
      let outW = Math.max(1, Math.round(box.w * scale)), outH = Math.max(1, Math.round(box.h * scale)), capped = false;
      if (outW > maxDim || outH > maxDim) {
        const ratio = maxDim / Math.max(outW, outH);
        outW = Math.max(1, Math.round(outW * ratio)); outH = Math.max(1, Math.round(outH * ratio)); capped = true;
      }

      const img = new Image();
      const url = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        try {
          canvas.width = outW; canvas.height = outH;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = MAPPLE_BG; ctx.fillRect(0, 0, outW, outH);
          ctx.drawImage(img, 0, 0, outW, outH);
          URL.revokeObjectURL(url);
          const mime = format === 'jpeg' ? 'image/jpeg' : 'image/png';
          canvas.toBlob(blob => {
            canvas.width = 0; canvas.height = 0;
            if (!blob) { showToast('画像生成に失敗しました'); resetBtn(); return; }
            const a = document.createElement('a'), dlUrl = URL.createObjectURL(blob);
            a.href = dlUrl; a.download = `${state.roomId}_${outW}x${outH}.${format === 'jpeg' ? 'jpg' : 'png'}`; a.click();
            setTimeout(() => URL.revokeObjectURL(dlUrl), 3000);
            showToast(capped ? `安全サイズ(${outW}×${outH})で保存しました` : `${format.toUpperCase()}（${outW}×${outH}）を保存しました`);
            resetBtn();
          }, mime, quality);
        } catch (err) {
          canvas.width = 0; canvas.height = 0; URL.revokeObjectURL(url);
          showToast('メモリ不足のため保存できませんでした'); resetBtn();
        }
      };
      img.onerror = () => { URL.revokeObjectURL(url); showToast('画像変換に失敗しました'); resetBtn(); };
      img.src = url;
    } catch (e) { showToast('画像書き出しでエラーが発生しました'); resetBtn(); }
  }, 50);
}

// ==================== 右（スマホ下）パネル ====================
function renderFontSelect(id, currentFontId) {
  return `<select id="${id}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg bg-white text-[11px]">${FONT_OPTIONS.map(f => `<option value="${f.id}" ${currentFontId===f.id?'selected':''}>${esc(f.label)}</option>`).join('')}</select>`;
}

function renderRailStyleSelect(id, currentStyleId) {
  return `
    <label class="block"><span class="text-slate-500 text-[11px]">線路の表示種類</span>
      <select id="${id}" class="w-full mt-0.5 px-2 py-1.5 border border-indigo-300 rounded-lg bg-white text-[11px] font-semibold">
        ${RAIL_STYLES.map(s => `<option value="${s.id}" ${currentStyleId===s.id?'selected':''}>${esc(s.label)}</option>`).join('')}
      </select>
    </label>`;
}

function renderRoadTypeSelect(id, currentType) {
  return `
    <label class="block"><span class="text-slate-500 text-[11px]">道路の種類（プリセット）</span>
      <select id="${id}" class="w-full mt-0.5 px-2 py-1.5 border border-indigo-300 rounded-lg bg-white text-[11px] font-semibold">
        ${ROAD_PRESETS.map(r => `<option value="${r.id}" ${currentType===r.id?'selected':''}>${esc(r.label)}</option>`).join('')}
      </select>
    </label>`;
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
      <div class="flex items-center justify-between">
        <span class="text-[11px] font-bold text-slate-700">駅ナンバリング（複数可）</span>
        <button type="button" id="${prefix}_addBadge" class="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold">＋ 追加</button>
      </div>
      <div class="space-y-1">
        ${badges.map((b, i) => `
          <div class="flex items-center gap-1">
            <input type="text" data-idx="${i}" class="${prefix}-b-code w-16 px-1.5 py-1 border rounded bg-white font-mono text-[11px]" value="${esc(b.code||'')}" placeholder="JC01"/>
            <select data-idx="${i}" class="${prefix}-b-shape px-1 py-1 border rounded bg-white text-[10px]">
              <option value="square" ${b.shape!=='circle'?'selected':''}>四角</option>
              <option value="circle" ${b.shape==='circle'?'selected':''}>丸</option>
            </select>
            <input type="color" data-idx="${i}" class="${prefix}-b-color w-7 h-7 rounded border p-0.5 bg-white" value="${normalizeHex(b.color)||'#0284c7'}"/>
            <button type="button" data-idx="${i}" class="${prefix}-b-del px-1.5 py-1 text-rose-600 font-bold text-[11px]">✕</button>
          </div>`).join('')}
      </div>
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
  const align = obj.align || 'center';
  const boxW = getEffectiveTextBoxWidth(obj);
  return `
    <label class="block"><span class="text-slate-500">文字内容</span><input id="${prefix}_text" value="${esc(obj.text)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    <label class="block"><span class="text-slate-500">フォント（Adobe Fonts）</span>${renderFontSelect(`${prefix}_fontId`, obj.fontId)}</label>
    ${renderColorControl(`${prefix}_color`, '文字色', obj.color || '#1e293b')}
    ${renderRangeNumber(`${prefix}_size`, '文字サイズ', obj.size || 16, 6, 160, 1, 'px', 300)}
    <div class="flex gap-1.5">
      <button id="${prefix}_bold" class="flex-1 py-1.5 rounded border font-bold ${obj.bold?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">B 太字</button>
      <button id="${prefix}_italic" class="flex-1 py-1.5 rounded border italic ${obj.italic?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">I 斜体</button>
      <button id="${prefix}_halo" class="flex-1 py-1.5 rounded border ${obj.halo!==false?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">ふちON</button>
    </div>
    <div class="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-2 ${obj.halo===false?'opacity-50':''}">
      ${renderColorControl(`${prefix}_haloColor`, 'ふちの色', obj.haloColor || '#ffffff')}
      ${renderRangeNumber(`${prefix}_haloWidth`, 'ふちの太さ', obj.haloWidth ?? 4, 0, 20, 0.5, 'px', 40)}
    </div>
    <div class="block">
      <span class="text-slate-500 text-[11px]">文字揃え・均等割付</span>
      <div class="grid grid-cols-4 gap-1 mt-0.5">
        ${[['left','左揃え'],['center','中央'],['right','右揃え'],['justify','均等割付']].map(([a, lbl]) => `
          <button type="button" class="${prefix}-txt-align py-1.5 rounded border text-[10px] font-bold ${align===a?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50 text-slate-700'}" data-a="${a}">${lbl}</button>
        `).join('')}
      </div>
    </div>
    ${renderRangeNumber(`${prefix}_boxWidth`, '文字枠の幅（緑■ドラッグ可）', boxW, 20, 800, 1, 'px', 2000)}
    ${renderRangeNumber(`${prefix}_spacing`, '字間（均等割付以外）', obj.spacing || 0, -10, 100, 0.5, 'px', 200)}
    ${renderRangeNumber(`${prefix}_rotate`, '回転角度', obj.rotate || 0, -180, 180, 1, '°', 360)}
    ${renderLodSelect(`${prefix}_lod`, obj.lod || 'wide')}
    ${isSelected ? '<div class="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1">文字枠左右の <b>緑の■</b> をドラッグすると幅や均等割付の間隔を直接変えられます。</div>' : ''}`;
}

function bindTextControls(prefix, obj, onPatch, onRerender) {
  const byId = id => document.getElementById(id);
  byId(`${prefix}_text`).oninput = e => onPatch({ text: e.target.value });
  byId(`${prefix}_fontId`).onchange = e => onPatch({ fontId: e.target.value });
  bindColorControl(`${prefix}_color`, c => onPatch({ color: c }));
  bindRangeNumber(`${prefix}_size`, 6, 160, 1, v => onPatch({ size: v }), 300);
  byId(`${prefix}_bold`).onclick = () => { onPatch({ bold: !obj.bold }); onRerender(); };
  byId(`${prefix}_italic`).onclick = () => { onPatch({ italic: !obj.italic }); onRerender(); };
  byId(`${prefix}_halo`).onclick = () => { onPatch({ halo: obj.halo === false }); onRerender(); };
  bindColorControl(`${prefix}_haloColor`, c => onPatch({ haloColor: c }));
  bindRangeNumber(`${prefix}_haloWidth`, 0, 20, 0.5, v => onPatch({ haloWidth: v }), 40);
  document.querySelectorAll(`.${prefix}-txt-align`).forEach(b => b.onclick = () => {
    const nextAlign = b.dataset.a, p = { align: nextAlign };
    if ((nextAlign === 'justify' || nextAlign === 'left' || nextAlign === 'right') && !obj.boxWidth) p.boxWidth = getDefaultTextBoxWidth(obj);
    onPatch(p); onRerender();
  });
  bindRangeNumber(`${prefix}_boxWidth`, 20, 800, 1, v => onPatch({ boxWidth: v }), 2000);
  bindRangeNumber(`${prefix}_spacing`, -10, 100, 0.5, v => onPatch({ spacing: v }), 200);
  bindRangeNumber(`${prefix}_rotate`, -180, 180, 1, v => onPatch({ rotate: v }), 360);
}

function renderRightPanel() {
  const panel = document.getElementById('panelProps');
  if (state.tool === 'select' && state.selectedIds.length >= 2) {
    const hasGroup = state.selectedIds.some(id => !!state.items[id]?.groupId);
    panel.innerHTML = `
      <div class="p-3 rounded-xl bg-indigo-50 border border-indigo-200 space-y-2.5">
        <div class="font-bold text-indigo-900">${state.selectedIds.length}個のオブジェクトを選択中</div>
        <p class="text-[11px] text-slate-600">上部のバーまたは下のボタンで、グループ化やまとめて移動ができます。</p>
        <div class="grid grid-cols-2 gap-1.5">
          <button id="pGroupBtn" class="py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold">グループ化</button>
          <button id="pUngroupBtn" class="py-2 rounded-lg ${hasGroup?'bg-amber-500 hover:bg-amber-400 text-white':'bg-slate-200 text-slate-400 pointer-events-none'} font-bold">グループ解除</button>
        </div>
        <button id="pMultiMoveBtn" class="w-full py-2 rounded-lg ${state.multiMoveUnlocked?'bg-sky-600 text-white':'bg-white border border-slate-300 text-slate-700'} font-bold">
          ${state.multiMoveUnlocked ? 'まとめて移動: ON（ドラッグで移動）' : 'まとめて移動をONにする'}
        </button>
        <button id="pMultiDelBtn" class="w-full py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold">選択中を一括撤去</button>
      </div>`;
    document.getElementById('pGroupBtn').onclick = groupSelectedItems;
    document.getElementById('pUngroupBtn').onclick = ungroupSelectedItems;
    document.getElementById('pMultiMoveBtn').onclick = () => { state.multiMoveUnlocked = !state.multiMoveUnlocked; updateSelectionBars(); renderAll(); renderRightPanel(); };
    document.getElementById('pMultiDelBtn').onclick = () => { if (confirm(`${state.selectedIds.length}個のオブジェクトを撤去しますか？`)) deleteItemsBatch([...state.selectedIds]); };
    return;
  }

  const sel = state.items[state.selectedId];
  if (state.tool === 'select' && sel) { panel.innerHTML = renderSelectedEditorHTML(sel); bindSelectedEditorEvents(sel); return; }
  if (state.tool === 'select' || state.tool === 'pan') {
    panel.innerHTML = `
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5 text-slate-600">
        <div class="font-bold text-slate-800">操作ガイド</div>
        <ul class="list-disc pl-4 space-y-1 text-[11px]">
          <li><b>頂点の傾き</b>：同じ線の別の頂点をタップしてもモードを維持したまま連続調整できます</li>
          <li><b>複数選択・グループ化</b>：PCは <b>Shift+クリック</b>、スマホは左下の <b>複数選択: ON</b> で複数選んでグループ化できます</li>
          <li><b>前後順・オブジェクト一覧</b>：選択パネルの最前面／最背面や、右上の <b>「一覧」</b> ボタンから管理できます</li>
        </ul>
      </div>`;
    return;
  }
  panel.innerHTML = renderDraftEditorHTML(state.tool);
  bindDraftEditorEvents(state.tool);
}

function renderDraftEditorHTML(tool) {
  const d = state.draft[tool];
  if (tool === 'rail') return `
    <div class="font-bold text-slate-800">鉄道・路面電車・バス路線</div>
    ${renderRailStyleSelect('d_railStyle', detectRailStyleId(d))}
    <label class="block"><span class="text-slate-500">路線名</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('d_color', '路線カラー', d.color)}
    ${renderRangeNumber('d_width', '太さ（0.1〜16px）', d.width, 0.1, 16, 0.1, 'px', 16)}
    ${renderLineLabelSection('d', d)}
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-2 p-1.5 rounded-lg bg-slate-50 border"><input id="d_curved" type="checkbox" ${d.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;

  if (tool === 'station') return `
    <div class="font-bold text-slate-800">駅・ナンバリングを配置</div>
    <label class="block"><span class="text-slate-500">駅名</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderBadgeListEditor('d', d.badges)}
    <label class="block"><span class="text-slate-500">フォント（Adobe Fonts）</span>${renderFontSelect('d_fontId', d.fontId)}</label>
    ${renderRangeNumber('d_st_fs', '大きさ', d.fontSize||11, 6, 48, 1, 'px', 96)}
    <div class="grid grid-cols-3 gap-1">${['box','circle','square'].map(s => `<button class="st-style py-1.5 rounded border ${d.style===s?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-s="${s}">${{box:'長方形枠',circle:'●＋文字',square:'□＋文字'}[s]}</button>`).join('')}</div>
    <div class="grid grid-cols-2 gap-1.5">
      <button id="d_st_horiz" class="py-1 rounded border font-semibold ${!d.vertical?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">横書き</button>
      <button id="d_st_vert" class="py-1 rounded border font-semibold ${d.vertical?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">縦書き</button>
    </div>
    ${renderRangeNumber('d_st_rot', '角度', d.rotate||0, -90, 90, 1, '°', 180)}
    <div class="grid grid-cols-4 gap-1">${['right','left','top','bottom'].map(p => `<button class="st-pos py-1 rounded border ${d.labelPos===p?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-p="${p}">${{right:'右',left:'左',top:'上',bottom:'下'}[p]}</button>`).join('')}</div>
    ${renderColorControl('d_color', '駅色', d.color)}
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-1.5"><input id="d_major" type="checkbox" ${d.major?'checked':''} class="accent-indigo-600"/><span>主要駅</span></label>`;

  if (tool === 'road') return `
    <div class="font-bold text-slate-800">道路を引く（まっぷる配色）</div>
    ${renderRoadTypeSelect('d_roadType', d.roadType || 'expressway')}
    <label class="block"><span class="text-slate-500">道路名</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('d_color', '中身の色', d.color)}
    ${renderColorControl('d_border', '縁の色', d.borderColor)}
    ${renderRangeNumber('d_width', '太さ（0.1〜20px）', d.width, 0.1, 20, 0.1, 'px', 20)}
    ${renderLineLabelSection('d', d)}
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_curved" type="checkbox" ${d.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;

  if (tool === 'symbol') {
    const isSign = SYMBOLS.find(s => s.id === d.symbolId)?.isSign;
    return `
      <div class="font-bold text-slate-800">地図記号・バス停・標識</div>
      ${renderSymbolPicker(d.symbolId, 'draft-sym-btn')}
      <label class="block"><span class="text-slate-500">${isSign ? '路線番号（標識の中央に表示）' : '施設名・バス停名'}</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
      ${!isSign ? `<label class="block"><span class="text-slate-500">フォント（Adobe Fonts）</span>${renderFontSelect('d_fontId', d.fontId)}</label>
      <div class="grid grid-cols-4 gap-1">${['right','left','top','bottom'].map(p => `<button class="sym-pos py-1 rounded border ${d.labelPos===p?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-p="${p}">${{right:'右',left:'左',top:'上',bottom:'下'}[p]}</button>`).join('')}</div>` : ''}
      ${renderColorControl('d_color', '色', d.color)}
      <div class="grid grid-cols-2 gap-2">
        <label class="block"><span class="text-slate-500">サイズ (<span id="d_size_v">${Math.round(d.size*100)}</span>%)</span><input id="d_size" type="range" min="0.5" max="3" step="0.1" value="${d.size}" class="w-full mt-1 accent-indigo-600"/></label>
        <label class="block"><span class="text-slate-500">向き (<span id="d_rot_v">${d.rotate||0}</span>°)</span><input id="d_rotate" type="range" min="-180" max="180" value="${d.rotate||0}" class="w-full mt-1 accent-indigo-600"/></label>
      </div>
      ${!isSign ? `<label class="block"><span class="text-slate-500">文字サイズ (<span id="d_fs_v">${d.fontSize}</span>px)</span><input id="d_fontSize" type="range" min="6" max="48" value="${d.fontSize}" class="w-full mt-1 accent-indigo-600"/></label>` : ''}
      ${renderLodSelect('d_lod', d.lod)}`;
  }

  if (tool === 'text') return `<div class="font-bold text-slate-800">文字を配置</div>${renderTextControls('d', d, false)}`;

  if (tool === 'boundary') return `
    <div class="font-bold text-slate-800">境界線・等高線・自由線</div>
    <div class="grid grid-cols-3 gap-1">
      <button class="bnd-preset py-1 rounded border bg-slate-50 text-[10px] font-semibold" data-p="admin">行政界</button>
      <button class="bnd-preset py-1 rounded border bg-amber-50 text-amber-900 text-[10px] font-semibold" data-p="contour_m">等高線(主)</button>
      <button class="bnd-preset py-1 rounded border bg-amber-100 text-amber-950 text-[10px] font-semibold" data-p="contour_i">計曲線+標高</button>
    </div>
    <label class="block"><span class="text-slate-500">名称・標高数値</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('d_color', '線の色', d.color)}
    ${renderRangeNumber('d_width', '太さ', d.width, 0.1, 12, 0.1, 'px', 12)}
    <select id="d_dash" class="w-full px-2 py-1.5 border rounded-lg bg-white">
      <option value="" ${d.dash===''?'selected':''}>実線</option><option value="8 5" ${d.dash==='8 5'?'selected':''}>破線</option>
      <option value="8 4 2 4" ${d.dash==='8 4 2 4'?'selected':''}>一点鎖線</option><option value="12 4 2 4 2 4" ${d.dash==='12 4 2 4 2 4'?'selected':''}>二点鎖線</option>
    </select>
    ${renderLineLabelSection('d', d)}
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_double" type="checkbox" ${d.doubleLine?'checked':''} class="accent-indigo-600"/><span>二重線</span></label>
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_curved" type="checkbox" ${d.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;

  if (tool === 'terrain') return `
    <div class="font-bold text-slate-800">地形ポリゴン・町名エリア</div>
    <div class="space-y-1">${Object.entries(TERRAIN_TYPES).map(([k, v]) => `<button class="ter-type w-full flex items-center gap-2 p-1.5 rounded-lg border ${d.terrainType===k?'border-indigo-600 bg-indigo-50 font-bold':'border-slate-200 bg-white'}" data-t="${k}"><span class="w-4 h-4 rounded border" style="background:${v.color};border-color:${v.stroke}"></span><span>${v.name}</span></button>`).join('')}</div>
    <label class="block"><span class="text-slate-500">エリア名・町名（任意）</span><input id="d_name" value="${esc(d.name||'')}" placeholder="例: 中央一丁目" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_curved" type="checkbox" ${d.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線（ベジェ）</span></label>
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_merge" type="checkbox" ${d.autoMerge?'checked':''} class="accent-indigo-600"/><span>重なる同種地形を自動合体</span></label>`;

  if (tool === 'river') return `
    <div class="font-bold text-slate-800">河川を引く</div>
    <label class="block"><span class="text-slate-500">河川名</span><input id="d_name" value="${esc(d.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('d_color', '川の色', d.color)}
    ${renderRangeNumber('d_width', '川幅', d.width, 0.5, 40, 0.5, 'px', 60)}
    ${renderLineLabelSection('d', d)}
    ${renderLodSelect('d_lod', d.lod)}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="d_curved" type="checkbox" ${d.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;
  return '';
}

function bindDraftEditorEvents(tool) {
  const d = state.draft[tool], byId = id => document.getElementById(id);
  if (byId('d_lod')) byId('d_lod').onchange = e => d.lod = e.target.value;
  bindLineLabelSection('d', d, p => Object.assign(d, p));

  if (tool === 'rail') {
    byId('d_railStyle').onchange = e => { Object.assign(d, getRailStylePatch(e.target.value, true)); renderRightPanel(); };
    byId('d_name').oninput = e => d.name = e.target.value;
    bindColorControl('d_color', c => d.color = c);
    bindRangeNumber('d_width', 0.1, 16, 0.1, v => d.width = v, 16);
    byId('d_curved').onchange = e => d.curved = e.target.checked;
  } else if (tool === 'station') {
    byId('d_name').oninput = e => d.name = e.target.value;
    bindBadgeListEditor('d', d.badges, (list, rerender) => { d.badges = list; if (rerender) renderRightPanel(); });
    byId('d_fontId').onchange = e => d.fontId = e.target.value;
    bindRangeNumber('d_st_fs', 6, 48, 1, v => d.fontSize = v, 96);
    document.querySelectorAll('.st-style').forEach(b => b.onclick = () => { d.style = b.dataset.s; renderRightPanel(); });
    byId('d_st_horiz').onclick = () => { d.vertical = false; renderRightPanel(); };
    byId('d_st_vert').onclick = () => { d.vertical = true; renderRightPanel(); };
    bindRangeNumber('d_st_rot', -90, 90, 1, v => d.rotate = v, 180);
    document.querySelectorAll('.st-pos').forEach(b => b.onclick = () => { d.labelPos = b.dataset.p; renderRightPanel(); });
    bindColorControl('d_color', c => d.color = c);
    byId('d_major').onchange = e => d.major = e.target.checked;
  } else if (tool === 'road') {
    byId('d_roadType').onchange = e => {
      const p = ROAD_PRESETS.find(r => r.id === e.target.value);
      if (p) { Object.assign(d, { roadType: p.roadType, color: p.color, borderColor: p.borderColor, width: p.width, lod: p.lod }); renderRightPanel(); }
    };
    byId('d_name').oninput = e => d.name = e.target.value;
    bindColorControl('d_color', c => d.color = c);
    bindColorControl('d_border', c => d.borderColor = c);
    bindRangeNumber('d_width', 0.1, 20, 0.1, v => d.width = v, 20);
    byId('d_curved').onchange = e => d.curved = e.target.checked;
  } else if (tool === 'symbol') {
    document.querySelectorAll('.sym-cat-btn').forEach(b => b.onclick = () => { state.symbolCat = b.dataset.cat; renderRightPanel(); });
    document.querySelectorAll('.draft-sym-btn').forEach(b => b.onclick = () => {
      d.symbolId = b.dataset.symId;
      if (d.symbolId === 'bus_stop' || d.symbolId === 'bus_pole') { d.color = '#ec4899'; d.name = 'バス停'; }
      else if (d.symbolId === 'express_ic') { d.color = '#16a34a'; }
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
    if (byId('d_fontSize')) byId('d_fontSize').oninput = e => { d.fontSize = +e.target.value; byId('d_fs_v').textContent = d.fontSize; };
  } else if (tool === 'text') {
    bindTextControls('d', d, p => Object.assign(d, p), renderRightPanel);
  } else if (tool === 'boundary') {
    document.querySelectorAll('.bnd-preset').forEach(b => b.onclick = () => {
      const m = {
        admin:{name:'境界線',color:'#94a3b8',width:2.5,dash:'8 4 2 4',doubleLine:false,curved:true,showLabel:false,lod:'mid'},
        contour_m:{name:'等高線',color:'#b08354',width:1,dash:'',doubleLine:false,curved:true,showLabel:false,lod:'detail'},
        contour_i:{name:'100',color:'#8c5e35',width:2,dash:'',doubleLine:false,curved:true,showLabel:true,labelSize:9.5,labelPosPct:50,lod:'mid'}
      };
      Object.assign(d, m[b.dataset.p]); renderRightPanel();
    });
    byId('d_name').oninput = e => d.name = e.target.value;
    bindColorControl('d_color', c => d.color = c);
    bindRangeNumber('d_width', 0.1, 12, 0.1, v => d.width = v, 12);
    byId('d_dash').onchange = e => d.dash = e.target.value;
    byId('d_double').onchange = e => d.doubleLine = e.target.checked;
    byId('d_curved').onchange = e => d.curved = e.target.checked;
  } else if (tool === 'terrain') {
    document.querySelectorAll('.ter-type').forEach(b => b.onclick = () => { d.terrainType = b.dataset.t; renderRightPanel(); });
    byId('d_name').oninput = e => d.name = e.target.value;
    byId('d_curved').onchange = e => d.curved = e.target.checked;
    byId('d_merge').onchange = e => d.autoMerge = e.target.checked;
  } else if (tool === 'river') {
    byId('d_name').oninput = e => d.name = e.target.value;
    bindColorControl('d_color', c => d.color = c);
    bindRangeNumber('d_width', 0.5, 40, 0.5, v => d.width = v, 60);
    byId('d_curved').onchange = e => d.curved = e.target.checked;
  }
}

function renderSelectedEditorHTML(it) {
  let body = '';
  if (it.type === 'rail') body = `
    ${renderRailStyleSelect('s_railStyle', detectRailStyleId(it))}
    <label class="block"><span class="text-slate-500">路線名</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('s_color', '路線カラー', it.color||'#1e293b')}
    ${renderRangeNumber('s_width', '太さ（0.1〜16px）', it.width ?? 5, 0.1, 16, 0.1, 'px', 16)}
    ${renderLineLabelSection('s', it)}
    ${renderLodSelect('s_lod', it.lod||'wide')}
    <label class="flex items-center gap-2 p-1.5 rounded-lg bg-slate-50 border"><input id="s_curved" type="checkbox" ${it.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;
  else if (it.type === 'station') {
    const badges = getStationBadges(it);
    body = `
      <label class="block"><span class="text-slate-500">駅名</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
      ${renderBadgeListEditor('s', badges)}
      <label class="block"><span class="text-slate-500">フォント（Adobe Fonts）</span>${renderFontSelect('s_fontId', it.fontId)}</label>
      ${renderRangeNumber('s_st_fs', '大きさ', it.fontSize||11, 6, 48, 1, 'px', 96)}
      <div class="grid grid-cols-3 gap-1">${['box','circle','square'].map(s => `<button class="s-st-style py-1.5 rounded border ${it.style===s?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-s="${s}">${{box:'長方形枠',circle:'●＋文字',square:'□＋文字'}[s]}</button>`).join('')}</div>
      <div class="grid grid-cols-2 gap-1.5">
        <button id="s_st_horiz" class="py-1 rounded border font-semibold ${!it.vertical?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">横書き</button>
        <button id="s_st_vert" class="py-1 rounded border font-semibold ${it.vertical?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}">縦書き</button>
      </div>
      ${renderRangeNumber('s_st_rot', '角度', it.rotate||0, -90, 90, 1, '°', 180)}
      <div class="grid grid-cols-4 gap-1">${['right','left','top','bottom'].map(p => `<button class="s-st-pos py-1 rounded border ${(it.labelPos||'right')===p?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-p="${p}">${{right:'右',left:'左',top:'上',bottom:'下'}[p]}</button>`).join('')}</div>
      ${renderColorControl('s_color', '駅色', it.color||'#1e293b')}
      ${renderLodSelect('s_lod', it.lod||'wide')}
      <label class="flex items-center gap-1.5"><input id="s_major" type="checkbox" ${it.major?'checked':''} class="accent-indigo-600"/><span>主要駅</span></label>`;
  } else if (it.type === 'road') body = `
    ${renderRoadTypeSelect('s_roadType', it.roadType || 'local')}
    <label class="block"><span class="text-slate-500">道路名</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('s_color', '中身の色', it.color||'#f59e0b')}
    ${renderColorControl('s_border', '縁の色', it.borderColor||'#334155')}
    ${renderRangeNumber('s_width', '太さ（0.1〜20px）', it.width ?? 6, 0.1, 20, 0.1, 'px', 20)}
    ${renderLineLabelSection('s', it)}
    ${renderLodSelect('s_lod', it.lod||'wide')}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="s_curved" type="checkbox" ${it.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;
  else if (it.type === 'symbol') {
    const isSign = SYMBOLS.find(s => s.id === it.symbolId)?.isSign;
    body = `
      ${renderSymbolPicker(it.symbolId, 'sel-sym-btn')}
      <label class="block"><span class="text-slate-500">${isSign ? '路線番号（標識の中央に表示）' : '施設名・バス停名'}</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
      ${!isSign ? `<label class="block"><span class="text-slate-500">フォント（Adobe Fonts）</span>${renderFontSelect('s_fontId', it.fontId)}</label>
      <div class="grid grid-cols-4 gap-1">${['right','left','top','bottom'].map(p => `<button class="s-sym-pos py-1 rounded border ${(it.labelPos||'right')===p?'bg-indigo-600 text-white border-indigo-600':'bg-slate-50'}" data-p="${p}">${{right:'右',left:'左',top:'上',bottom:'下'}[p]}</button>`).join('')}</div>` : ''}
      ${renderColorControl('s_color', '色', it.color||'#1e293b')}
      <div class="grid grid-cols-2 gap-2">
        <label class="block"><span class="text-slate-500">サイズ (<span id="s_size_v">${Math.round((it.size||1)*100)}</span>%)</span><input id="s_size" type="range" min="0.5" max="3" step="0.1" value="${it.size||1}" class="w-full mt-1 accent-indigo-600"/></label>
        <label class="block"><span class="text-slate-500">向き (<span id="s_rot_v">${it.rotate||0}</span>°)</span><input id="s_rotate" type="range" min="-180" max="180" value="${it.rotate||0}" class="w-full mt-1 accent-indigo-600"/></label>
      </div>
      ${!isSign ? `<label class="block"><span class="text-slate-500">文字サイズ (<span id="s_fs_v">${it.fontSize||12}</span>px)</span><input id="s_fontSize" type="range" min="6" max="48" value="${it.fontSize||12}" class="w-full mt-1 accent-indigo-600"/></label>` : ''}
      ${renderLodSelect('s_lod', it.lod||'mid')}`;
  } else if (it.type === 'text') body = renderTextControls('s', it, true);
  else if (it.type === 'boundary') body = `
    <label class="block"><span class="text-slate-500">名称・標高数値</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('s_color', '線の色', it.color||'#94a3b8')}
    ${renderRangeNumber('s_width', '太さ', it.width ?? 2.5, 0.1, 12, 0.1, 'px', 12)}
    <select id="s_dash" class="w-full px-2 py-1.5 border rounded-lg bg-white">
      <option value="" ${(it.dash||'')===''?'selected':''}>実線</option><option value="8 5" ${it.dash==='8 5'?'selected':''}>破線</option>
      <option value="8 4 2 4" ${it.dash==='8 4 2 4'?'selected':''}>一点鎖線</option><option value="12 4 2 4 2 4" ${it.dash==='12 4 2 4 2 4'?'selected':''}>二点鎖線</option>
    </select>
    ${renderLineLabelSection('s', it)}
    ${renderLodSelect('s_lod', it.lod||'mid')}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="s_double" type="checkbox" ${it.doubleLine?'checked':''} class="accent-indigo-600"/><span>二重線</span></label>
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="s_curved" type="checkbox" ${it.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;
  else if (it.type === 'terrain') body = `
    <div class="space-y-1">${Object.entries(TERRAIN_TYPES).map(([k, v]) => `<button class="s-ter-type w-full flex items-center gap-2 p-1.5 rounded-lg border ${it.terrainType===k?'border-indigo-600 bg-indigo-50 font-bold':'border-slate-200 bg-white'}" data-t="${k}"><span class="w-4 h-4 rounded border" style="background:${v.color};border-color:${v.stroke}"></span><span>${v.name}</span></button>`).join('')}</div>
    <label class="block"><span class="text-slate-500">エリア名・町名</span><input id="s_name" value="${esc(it.name||'')}" placeholder="例: 中央一丁目" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderLodSelect('s_lod', it.lod||'wide')}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="s_curved" type="checkbox" ${it.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線（ベジェ）</span></label>
    <button id="s_merge_btn" class="w-full py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold">重なる同種地形を合体</button>`;
  else if (it.type === 'river') body = `
    <label class="block"><span class="text-slate-500">河川名</span><input id="s_name" value="${esc(it.name)}" class="w-full mt-0.5 px-2 py-1.5 border rounded-lg"/></label>
    ${renderColorControl('s_color', '川の色', it.color||'#7cc7ed')}
    ${renderRangeNumber('s_width', '川幅', it.width ?? 6, 0.5, 40, 0.5, 'px', 60)}
    ${renderLineLabelSection('s', it)}
    ${renderLodSelect('s_lod', it.lod||'wide')}
    <label class="flex items-center gap-2 p-2 rounded-lg bg-slate-50 border"><input id="s_curved" type="checkbox" ${it.curved?'checked':''} class="accent-indigo-600"/><span>滑らかな曲線</span></label>`;

  return `
    <div class="flex items-center justify-between pb-1.5 border-b border-slate-200">
      <span class="font-bold text-indigo-700">選択中の編集</span>
      <button id="deselectBtn" class="text-[11px] text-slate-500 hover:text-slate-800">選択解除</button>
    </div>
    ${body}
    ${renderZOrderButtons()}
    <div class="pt-2 border-t border-slate-200">
      <button id="deleteSelectedBtn" class="w-full py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold">このオブジェクトを撤去</button>
    </div>`;
}

function bindSelectedEditorEvents(it) {
  const patch = obj => { saveItem({ ...state.items[it.id], ...obj }); updateSelectionBars(); };
  const byId = id => document.getElementById(id);
  byId('deselectBtn').onclick = () => { setSelectionIds([]); updateSelectionBars(); renderAll(); renderRightPanel(); };
  byId('deleteSelectedBtn').onclick = () => deleteItem(it.id);
  byId('zFrontBtn').onclick = () => moveZOrder(state.items[it.id], 'front');
  byId('zForwardBtn').onclick = () => moveZOrder(state.items[it.id], 'forward');
  byId('zBackwardBtn').onclick = () => moveZOrder(state.items[it.id], 'backward');
  byId('zBackBtn').onclick = () => moveZOrder(state.items[it.id], 'back');
  if (byId('s_lod')) byId('s_lod').onchange = e => patch({ lod: e.target.value });
  bindLineLabelSection('s', it, patch);

  if (it.type === 'rail') {
    byId('s_railStyle').onchange = e => { patch(getRailStylePatch(e.target.value, false)); renderRightPanel(); };
    byId('s_name').oninput = e => patch({ name: e.target.value });
    bindColorControl('s_color', c => patch({ color: c }));
    bindRangeNumber('s_width', 0.1, 16, 0.1, v => patch({ width: v }), 16);
    byId('s_curved').onchange = e => patch({ curved: e.target.checked });
  } else if (it.type === 'station') {
    byId('s_name').oninput = e => patch({ name: e.target.value });
    const badges = getStationBadges(it);
    bindBadgeListEditor('s', badges, (list, rerender) => { patch({ badges: list, code: '', badgeShape: 'none' }); if (rerender) renderRightPanel(); });
    byId('s_fontId').onchange = e => patch({ fontId: e.target.value });
    bindRangeNumber('s_st_fs', 6, 48, 1, v => patch({ fontSize: v }), 96);
    document.querySelectorAll('.s-st-style').forEach(b => b.onclick = () => { patch({ style: b.dataset.s }); renderRightPanel(); });
    byId('s_st_horiz').onclick = () => { patch({ vertical: false }); renderRightPanel(); };
    byId('s_st_vert').onclick = () => { patch({ vertical: true }); renderRightPanel(); };
    bindRangeNumber('s_st_rot', -90, 90, 1, v => patch({ rotate: v }), 180);
    document.querySelectorAll('.s-st-pos').forEach(b => b.onclick = () => { patch({ labelPos: b.dataset.p }); renderRightPanel(); });
    bindColorControl('s_color', c => patch({ color: c }));
    byId('s_major').onchange = e => patch({ major: e.target.checked });
  } else if (it.type === 'road') {
    byId('s_roadType').onchange = e => {
      const p = ROAD_PRESETS.find(r => r.id === e.target.value);
      if (p) { patch({ roadType: p.roadType, color: p.color, borderColor: p.borderColor, width: p.width, lod: p.lod }); renderRightPanel(); }
    };
    byId('s_name').oninput = e => patch({ name: e.target.value });
    bindColorControl('s_color', c => patch({ color: c }));
    bindColorControl('s_border', c => patch({ borderColor: c }));
    bindRangeNumber('s_width', 0.1, 20, 0.1, v => patch({ width: v }), 20);
    byId('s_curved').onchange = e => patch({ curved: e.target.checked });
  } else if (it.type === 'symbol') {
    document.querySelectorAll('.sym-cat-btn').forEach(b => b.onclick = () => { state.symbolCat = b.dataset.cat; renderRightPanel(); });
    document.querySelectorAll('.sel-sym-btn').forEach(b => b.onclick = () => { patch({ symbolId: b.dataset.symId }); renderRightPanel(); });
    byId('s_name').oninput = e => patch({ name: e.target.value });
    if (byId('s_fontId')) byId('s_fontId').onchange = e => patch({ fontId: e.target.value });
    document.querySelectorAll('.s-sym-pos').forEach(b => b.onclick = () => { patch({ labelPos: b.dataset.p }); renderRightPanel(); });
    bindColorControl('s_color', c => patch({ color: c }));
    byId('s_size').oninput = e => { const v = +e.target.value; byId('s_size_v').textContent = Math.round(v * 100); patch({ size: v }); };
    byId('s_rotate').oninput = e => { const v = +e.target.value; byId('s_rot_v').textContent = v; patch({ rotate: v }); };
    if (byId('s_fontSize')) byId('s_fontSize').oninput = e => { const v = +e.target.value; byId('s_fs_v').textContent = v; patch({ fontSize: v }); };
  } else if (it.type === 'text') {
    bindTextControls('s', state.items[it.id], patch, renderRightPanel);
  } else if (it.type === 'boundary') {
    byId('s_name').oninput = e => patch({ name: e.target.value });
    bindColorControl('s_color', c => patch({ color: c }));
    bindRangeNumber('s_width', 0.1, 12, 0.1, v => patch({ width: v }), 12);
    byId('s_dash').onchange = e => patch({ dash: e.target.value });
    byId('s_double').onchange = e => patch({ doubleLine: e.target.checked });
    byId('s_curved').onchange = e => patch({ curved: e.target.checked });
  } else if (it.type === 'terrain') {
    document.querySelectorAll('.s-ter-type').forEach(b => b.onclick = () => { patch({ terrainType: b.dataset.t }); renderRightPanel(); });
    byId('s_name').oninput = e => patch({ name: e.target.value });
    byId('s_curved').onchange = e => patch({ curved: e.target.checked });
    byId('s_merge_btn').onclick = () => mergeOverlappingTerrains(state.items[it.id]);
  } else if (it.type === 'river') {
    byId('s_name').oninput = e => patch({ name: e.target.value });
    bindColorControl('s_color', c => patch({ color: c }));
    bindRangeNumber('s_width', 0.5, 40, 0.5, v => patch({ width: v }), 60);
    byId('s_curved').onchange = e => patch({ curved: e.target.checked });
  }
}

// ==================== 描画・キャンバス操作 ====================
function updateDrawingBanner() {
  const b = document.getElementById('drawingBanner');
  if (!state.drawingPoints.length) { b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  const min = state.tool === 'terrain' ? 3 : 2;
  document.getElementById('drawingGuideText').textContent = `頂点: ${state.drawingPoints.length}（最小${min}点）`;
}

function finishDrawing() {
  const pts = state.drawingPoints, tool = state.tool, min = tool === 'terrain' ? 3 : 2;
  if (pts.length < min) { cancelDrawing(); return; }
  const d = state.draft[tool];
  const item = { id: uid(tool.slice(0, 3)), type: tool, ...JSON.parse(JSON.stringify(d)), points: pts.map(p => ({ x: round1(p.x), y: round1(p.y) })) };
  if (tool === 'terrain') item.rings = [item.points];
  state.drawingPoints = []; state.showHoverPreview = false; updateDrawingBanner();
  saveItem(item);
  if (tool === 'terrain' && d.autoMerge && d.terrainType !== 'district') mergeOverlappingTerrains(item);
  showToast('配置しました');
}

function cancelDrawing() { state.drawingPoints = []; state.showHoverPreview = false; updateDrawingBanner(); renderDraftLayer(); }

function placeDrawingVertex(world) {
  const pt = (state.tool !== 'terrain' && findSnapPoint(world)) || world;
  const last = state.drawingPoints[state.drawingPoints.length - 1];
  if (!last || Math.hypot(last.x - pt.x, last.y - pt.y) > 4 / state.zoom) {
    state.drawingPoints.push({ x: round1(pt.x), y: round1(pt.y) });
    updateDrawingBanner(); renderDraftLayer();
  }
}

function placePointToolItem(world) {
  const pt = (state.tool === 'station' && findSnapPoint(world)) || world;
  const item = { id: uid(state.tool.slice(0, 3)), type: state.tool, ...JSON.parse(JSON.stringify(state.draft[state.tool])), x: round1(pt.x), y: round1(pt.y) };
  saveItem(item);
  showToast(`${{station:'駅',symbol:'記号',text:'文字'}[state.tool]}を設置しました`);
}

function setTool(tool) {
  if (state.drawingPoints.length) cancelDrawing();
  state.tool = tool;
  if (tool !== 'select') setSelectionIds([]);
  document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
  containerEl.classList.remove('cursor-pan', 'cursor-draw', 'cursor-select');
  containerEl.classList.add(tool === 'pan' ? 'cursor-pan' : (tool === 'select' ? 'cursor-select' : 'cursor-draw'));
  updateSelectionBars(); renderAll(); renderRightPanel();
  if (window.innerWidth < 768 && !['select', 'pan'].includes(tool)) openMobilePanel();
}

function startLineShiftDrag(it, world) {
  draggingItem = { id: it.id, kind: 'points', startX: world.x, startY: world.y, origPoints: JSON.parse(JSON.stringify(it.points)), origRings: it.rings ? JSON.parse(JSON.stringify(it.rings)) : null, moved: false };
}

function startMultiShiftDrag(world) {
  const snapshots = state.selectedIds.map(id => {
    const it = state.items[id];
    if (!it) return null;
    if (Array.isArray(it.points)) {
      return { id, kind: 'points', origPoints: JSON.parse(JSON.stringify(it.points)), origRings: it.rings ? JSON.parse(JSON.stringify(it.rings)) : null };
    }
    return { id, kind: 'point', origX: it.x, origY: it.y };
  }).filter(Boolean);
  draggingItem = { kind: 'multi', startX: world.x, startY: world.y, snapshots, moved: false };
}

function autoSelectItem(id) {
  const it = state.items[id]; if (!it) return false;
  state.tool = 'select';
  selectWithGroupAwareness(id, state.multiSelectMode || shiftPressed);
  document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === 'select'));
  containerEl.classList.remove('cursor-pan', 'cursor-draw'); containerEl.classList.add('cursor-select');
  updateSelectionBars(); renderAll(); renderRightPanel();
  if (window.innerWidth < 768) openMobilePanel();
  return true;
}

function worldToTextLocal(it, world) {
  const rad = -((it.rotate || 0) * Math.PI) / 180;
  const dx = world.x - it.x, dy = world.y - it.y;
  return { x: dx * Math.cos(rad) - dy * Math.sin(rad), y: dx * Math.sin(rad) + dy * Math.cos(rad) };
}

function handlePointerDown(clientX, clientY, target, button = 0, clickDetail = 1) {
  if (state.eyedropperCallback) {
    const hitEl = target?.closest?.('.selectable-item');
    const col = hitEl ? pickColorFromItem(state.items[hitEl.dataset.id]) : null;
    if (col) { state.eyedropperCallback(col); if (window.innerWidth < 768) openMobilePanel(); }
    else { state.eyedropperCallback = null; showToast('スポイトをキャンセルしました'); }
    return;
  }
  if (button === 1 || state.tool === 'pan' || spacePressed) {
    isPanning = true; containerEl.classList.add('cursor-panning');
    panStart = { x: clientX, y: clientY, panX: state.panX, panY: state.panY };
    return;
  }
  if (button !== 0) return;
  const world = clientToWorld(clientX, clientY);

  if (state.dragBaseMode && target?.dataset?.baseId) {
    const img = state.baseImages.find(b => b.id === target.dataset.baseId);
    if (img) { state.selectedBaseId = img.id; draggingBase = { id: img.id, startX: world.x, startY: world.y, origX: img.x, origY: img.y }; renderBaseImageList(); return; }
  }

  if (state.tool === 'select') {
    const additive = state
