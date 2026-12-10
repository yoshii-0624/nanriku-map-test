import { TERRAIN_TYPES } from "./symbols.js";

export const CUSTOM_FIREBASE_CONFIG = {
  apiKey: "AIzaSyD5Fjsgw1otlYFPU47VTMGxNZjRtskZwXo",
  authDomain: "nanriku-map.firebaseapp.com",
  projectId: "nanriku-map",
  storageBucket: "nanriku-map.firebasestorage.app",
  messagingSenderId: "211944016617",
  appId: "1:211944016617:web:82c01e58f5a39a73e17e78",
  measurementId: "G-M2P86BGR0M"
};

export const MAPPLE_BG = '#faf9f5';
export const svgNS = 'http://www.w3.org/2000/svg';
export const DEFAULT_LAYER_ORDER = ['baseimage', 'terrain', 'river', 'image', 'shape', 'boundary', 'road', 'rail', 'station', 'symbol', 'text'];
export const LAYER_LABELS = {
  baseimage: '下絵画像', terrain: '地形ポリゴン', river: '河川', image: '画像',
  shape: '図形', boundary: '行政界・等高線', road: '道路', rail: '鉄道・路面電車',
  station: '駅', symbol: '地図記号・標識', text: '文字・地名'
};

// =========================================================================
// 【ここ線路の種類変えられる】
// =========================================================================
export const RAIL_STYLES = [
  { id: 'jnr',         label: 'JR・国鉄（白黒模様）',       color: '#1e293b', width: 5,   jnr: true,  doubleLine: false, tramTriple: false, dash: '',                            lod: 'wide'   },
  { id: 'shinkansen',  label: '新幹線（青白模様）',         color: '#0284c7', width: 7,   jnr: true,  doubleLine: false, tramTriple: false, dash: '',                            lod: 'wide'   },
  { id: 'solid',       label: '私鉄・実線（単色）',         color: '#dc2626', width: 4,   jnr: false, doubleLine: false, tramTriple: false, dash: '',                            lod: 'wide'   },
  { id: 'double',      label: '二重線（単色＋白芯）',       color: '#2563eb', width: 4.5, jnr: false, doubleLine: true,  tramTriple: false, dash: '',                            lod: 'wide'   },
  { id: 'tram_triple', label: '路面鉄道（細・太・細3本）',   color: '#64748b', width: 3.5, jnr: false, doubleLine: false, tramTriple: true,  dash: '',                            lod: 'mid'    },
  { id: 'tram_dash',   label: '路面電車（長長・点々々）',   color: '#1e293b', width: 3.5, jnr: false, doubleLine: false, tramTriple: false, dash: '14 5 14 5 1.5 5 1.5 5 1.5 5', lod: 'mid'    },
  { id: 'subway',      label: '地下鉄（標準破線）',         color: '#2563eb', width: 4,   jnr: false, doubleLine: false, tramTriple: false, dash: '10 6',                        lod: 'mid'    },
  { id: 'tunnel',      label: '地下・トンネル区間（破線）', color: '#475569', width: 4.5, jnr: false, doubleLine: false, tramTriple: false, dash: '8 6',                         lod: 'mid'    },
  { id: 'bus',         label: 'バス路線（細かい破線）',     color: '#ec4899', width: 3,   jnr: false, doubleLine: false, tramTriple: false, dash: '5 5',                         lod: 'detail' },
  { id: 'dash_long',   label: '長い破線',                   color: '#334155', width: 4,   jnr: false, doubleLine: false, tramTriple: false, dash: '16 8',                        lod: 'mid'    },
  { id: 'dotted',      label: '点線風',                     color: '#475569', width: 3,   jnr: false, doubleLine: false, tramTriple: false, dash: '2 5',                         lod: 'detail' }
];

// =========================================================================
// 【ここ道路の種類変えられる】
// =========================================================================
export const ROAD_PRESETS = [
  { id: 'expressway', label: '高速道路（緑＋中央破線）', roadType: 'expressway', color: '#2da46e', borderColor: '#166534', width: 7,   lod: 'wide'   },
  { id: 'national',   label: '国道（赤オレンジ）',       roadType: 'national',   color: '#e86a58', borderColor: '#b93829', width: 5.5, lod: 'wide'   },
  { id: 'pref',       label: '主要地方道・県道（黄）',   roadType: 'pref',       color: '#f7d154', borderColor: '#c2911b', width: 4.5, lod: 'mid'    },
  { id: 'local',      label: '一般道（白＋グレー縁）',   roadType: 'local',      color: '#ffffff', borderColor: '#94a3b8', width: 3,   lod: 'detail' },
  { id: 'alley',      label: '路地・細街路（極細1px）',  roadType: 'alley',      color: '#ffffff', borderColor: '#cbd5e1', width: 1,   lod: 'detail' }
];

// =========================================================================
// 【図形プリセット（Googleスライド準拠）】
// =========================================================================
export const SHAPE_TYPES = [
  { id: 'rect',           label: '□ 四角形' },
  { id: 'round_rect',     label: '▢ 角丸四角形' },
  { id: 'circle',         label: '○ 円・楕円' },
  { id: 'semicircle',     label: '◗ 半円' },
  { id: 'crescent',       label: '🌙 三日月' },
  { id: 'triangle',       label: '△ 三角形' },
  { id: 'right_triangle', label: '⊿ 直角三角形' },
  { id: 'diamond',        label: '◇ ひし形' },
  { id: 'parallelogram',  label: '▱ 平行四辺形' },
  { id: 'trapezoid',      label: '⏢ 台形' },
  { id: 'pentagon',       label: '⬠ 五角形' },
  { id: 'hexagon',        label: '⬡ 六角形' },
  { id: 'octagon',        label: '⯄ 八角形' },
  { id: 'star',           label: '★ 星' },
  { id: 'cross',          label: '✚ 十字（クロス）' },
  { id: 'arrow',          label: '➡ 矢印' },
  { id: 'double_arrow',   label: '⬌ 両矢印' },
  { id: 'heart',          label: '♥ ハート' },
  { id: 'callout',        label: '💬 吹き出し' },
  { id: 'free',           label: '✎ 自由多角形（タップで描画）' }
];

const GROUP_BADGE_COLORS = [
  'bg-emerald-100 text-emerald-800',
  'bg-sky-100 text-sky-800',
  'bg-amber-100 text-amber-800',
  'bg-rose-100 text-rose-800',
  'bg-violet-100 text-violet-800',
  'bg-teal-100 text-teal-800',
  'bg-orange-100 text-orange-800',
  'bg-pink-100 text-pink-800'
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
function loadUnitMode() { try { return localStorage.getItem('fantasymap_unit_mode') === 'px' ? 'px' : 'm'; } catch (e) { return 'm'; } }
function loadScaleHud() {
  try {
    const raw = JSON.parse(localStorage.getItem('fantasymap_scale_hud') || 'null');
    if (raw && typeof raw === 'object') {
      return {
        visible: raw.visible !== false,
        mode: raw.mode === 'fixed' ? 'fixed' : 'auto',
        fixedMeters: Math.max(0.5, Number(raw.fixedMeters) || 100)
      };
    }
  } catch (e) {}
  return { visible: true, mode: 'auto', fixedMeters: 100 };
}

const initialLocalUid = getOrCreateLocalUid();

export const state = {
  localUid: initialLocalUid,
  myUid: initialLocalUid,
  authUser: null,
  unitMode: loadUnitMode(),
  metersPerPx: 1,
  scaleHud: loadScaleHud(),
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
  lastGroupMembers: [],
  undoStack: [],
  redoStack: [],
  hiddenCategories: {},
  eyedropperCallback: null,
  isExporting: false,
  zoom: 1, panX: 200, panY: 180,
  snapEnabled: true, lodEnabled: true, dragBaseMode: false,
  layers: { baseimage: true, terrain: true, river: true, image: true, shape: true, boundary: true, road: true, rail: true, station: true, symbol: true, text: true },
  layerOrder: [...DEFAULT_LAYER_ORDER],
  items: {}, baseImages: [], selectedBaseId: null,
  drawingPoints: [], mouseWorld: { x: 0, y: 0 }, showHoverPreview: false, snapTarget: null, symbolCat: 'すべて',
  syncDetail: '接続確認中...',
  draft: {
    rail: { name: '路線', railStyleId: 'jnr', color: '#1e293b', width: 5, jnr: true, doubleLine: false, tramTriple: false, dash: '', curved: true, showLabel: false, labelSize: 11, labelPosPct: 50, lod: 'wide' },
    station: { name: '駅', style: 'box', labelPos: 'right', major: true, color: '#1e293b', vertical: false, rotate: 0, fontId: 'hiragino_kaku', fontWeight: 600, fontSize: 11, badges: [], lod: 'wide' },
    road: { name: '道路', roadType: 'expressway', color: '#2da46e', borderColor: '#166534', width: 7, curved: true, showLabel: false, labelSize: 10, labelPosPct: 50, lod: 'wide' },
    symbol: { symbolId: 'map_pin', name: '市役所', labelPos: 'right', color: '#ea4335', size: 1.1, fontSize: 12, rotate: 0, fontId: 'hiragino_kaku', fontWeight: 600, halo: true, haloColor: '#ffffff', haloWidth: 3, lod: 'mid' },
    text: { text: '地名', size: 18, color: '#334155', bold: true, italic: false, vertical: false, halo: true, haloColor: '#ffffff', haloWidth: 4, spacing: 2, rotate: 0, align: 'center', boxWidth: 0, fontId: 'hiragino_kaku', lod: 'wide' },
    shape: { shapeType: 'rect', name: '図形', fillColor: '#93c5fd', fillOpacity: 60, color: '#2563eb', strokeWidth: 2, strokeJoin: 'round', dash: '', sizeW: 100, sizeH: 70, curved: false, lod: 'wide' },
    boundary: { name: '境界線', color: '#94a3b8', width: 2.5, dash: '8 4 2 4', doubleLine: false, curved: true, showLabel: false, labelSize: 10, labelPosPct: 50, lod: 'mid' },
    terrain: { terrainType: 'plain', name: '', curved: true, autoMerge: false, lod: 'wide' },
    river: { name: '河川', color: '#7cc7ed', width: 6, curved: true, showLabel: false, labelSize: 11, labelPosPct: 50, lod: 'wide' }
  }
};

try { const s = sessionStorage.getItem('fantasymap_unlocked_rooms'); if (s) state.unlockedRooms = JSON.parse(s); } catch (e) {}

export const runtime = {
  isPanning: false, spacePressed: false, shiftPressed: false,
  panStart: { x: 0, y: 0, panX: 0, panY: 0 },
  draggingItem: null, draggingVertex: null, draggingHandle: null, draggingBase: null, draggingTextResize: null,
  pinchState: null, pendingChoice: null, touchTapCandidate: null,
  rafDragPending: false, rafDragPayload: null,
  mobilePanelExpanded: false
};

export const dom = {
  svgEl: document.getElementById('mapSvg'),
  viewportEl: document.getElementById('viewport'),
  containerEl: document.getElementById('canvasContainer'),
  rightPanelEl: document.getElementById('rightPanel')
};

export const hooks = {};

export const uid = (p = 'it') => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
export const esc = (s = '') => String(s).replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[m]));
export const round1 = n => Math.round(n * 10) / 10;
export const isPolygonType = type => type === 'terrain' || type === 'shape';

export function toArraySafe(val) {
  if (Array.isArray(val)) return val;
  if (val && typeof val === 'object') return Object.keys(val).sort((a, b) => Number(a) - Number(b)).map(k => val[k]);
  return [];
}

export function createSvg(tag, attrs = {}) {
  const el = document.createElementNS(svgNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, v);
  return el;
}

let toastTimer = null;
export function showToast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), ms);
}

export function setSyncStatus(colorClass, detail) {
  const dot = document.getElementById('syncDot');
  if (dot) dot.className = `w-2.5 h-2.5 rounded-full ${colorClass} shrink-0`;
  state.syncDetail = detail;
}

export function touchRecentRoom(roomId) {
  state.recentOpened[roomId] = Date.now();
  try { localStorage.setItem('fantasymap_recent_opened', JSON.stringify(state.recentOpened)); } catch (e) {}
}

export function isItemSelected(id) { return state.selectedIds.includes(id); }

export function setSelectionIds(ids, preserveVertexMode = false) {
  const valid = [...new Set(ids)].filter(id => !!state.items[id]);
  state.selectedIds = valid;
  state.selectedId = valid.length === 1 ? valid[0] : null;
  if (!preserveVertexMode) {
    state.selectedVertexIdx = null;
    const single = state.selectedId ? state.items[state.selectedId] : null;
    state.vertexMode = (single && single.type === 'shape') ? 'shift' : 'move';
  }
  state.pointMoveUnlocked = false;
  if (valid.length < 2) state.multiMoveUnlocked = false;
}

export function selectWithGroupAwareness(id, additive = false) {
  const it = state.items[id]; if (!it) return;
  const targetIds = it.groupId ? Object.values(state.items).filter(x => x.groupId === it.groupId).map(x => x.id) : [id];
  if (additive) {
    const allIn = targetIds.every(tid => state.selectedIds.includes(tid));
    setSelectionIds(allIn ? state.selectedIds.filter(x => !targetIds.includes(x)) : [...state.selectedIds, ...targetIds]);
  } else {
    setSelectionIds(targetIds);
  }
}

export function getGroupBadgeMap() {
  const gids = [...new Set(Object.values(state.items).map(it => it.groupId).filter(Boolean))].sort();
  const map = {};
  gids.forEach((gid, idx) => {
    map[gid] = { label: `G${idx + 1}`, cls: GROUP_BADGE_COLORS[idx % GROUP_BADGE_COLORS.length] };
  });
  return map;
}

export function canRegroupSelection() {
  if (!state.lastGroupMembers || state.lastGroupMembers.length < 2) return false;
  const alive = state.lastGroupMembers.filter(id => !!state.items[id]);
  if (alive.length < 2) return false;
  const alreadySameGroup = alive.every(id => state.items[id].groupId && state.items[id].groupId === state.items[alive[0]].groupId);
  if (alreadySameGroup) return false;
  if (!state.selectedIds.length) return true;
  return state.selectedIds.some(id => alive.includes(id));
}

export function detectRailStyleId(obj) {
  if (obj.railStyleId && RAIL_STYLES.some(r => r.id === obj.railStyleId)) return obj.railStyleId;
  if (obj.tramTriple) return 'tram_triple';
  if (obj.dash) { const f = RAIL_STYLES.find(r => r.dash === obj.dash); if (f) return f.id; }
  if (obj.jnr) return (obj.color === '#0284c7') ? 'shinkansen' : 'jnr';
  if (obj.doubleLine) return 'double';
  return 'solid';
}

export function getRailStylePatch(styleId, applyPresetColorWidth = false) {
  const s = RAIL_STYLES.find(r => r.id === styleId) || RAIL_STYLES[0];
  const patch = { railStyleId: s.id, jnr: s.jnr, doubleLine: s.doubleLine, tramTriple: s.tramTriple, dash: s.dash };
  if (applyPresetColorWidth) { patch.color = s.color; patch.width = s.width; patch.lod = s.lod; }
  return patch;
}

export function getDefaultTextBoxWidth(it) {
  const sz = it.size || 16, sp = it.spacing || 0, len = Math.max(1, (it.text || 'テキスト').length);
  return Math.max(44, Math.round(len * (sz + sp) + 16));
}
export function getEffectiveTextBoxWidth(it) { return (it.boxWidth && it.boxWidth >= 20) ? it.boxWidth : getDefaultTextBoxWidth(it); }

export function normalizeLayerOrder(order) {
  const valid = Array.isArray(order) ? order.filter(id => DEFAULT_LAYER_ORDER.includes(id)) : [];
  DEFAULT_LAYER_ORDER.forEach(id => { if (!valid.includes(id)) valid.push(id); });
  return valid;
}

export function clientToWorld(cx, cy) {
  const r = dom.svgEl.getBoundingClientRect();
  return { x: (cx - r.left - state.panX) / state.zoom, y: (cy - r.top - state.panY) / state.zoom };
}

export function isLodVisible(lod) {
  if (!state.lodEnabled || !lod || lod === 'wide') return true;
  if (lod === 'mid') return state.zoom >= 0.7;
  if (lod === 'detail') return state.zoom >= 1.4;
  return true;
}

export function isGoogleLoggedIn() {
  return !!(state.authUser && !state.authUser.isAnonymous);
}

export function isRoomOwner(entry) {
  if (!entry) return false;
  if (entry.ownerEmail) {
    if (!isGoogleLoggedIn()) return false;
    return (entry.ownerUid && state.authUser.uid === entry.ownerUid)
      || (state.authUser.email && state.authUser.email === entry.ownerEmail);
  }
  return !entry.ownerUid || entry.ownerUid === state.myUid || entry.ownerUid === state.localUid;
}

export function canClaimRoomOwnership(entry) {
  return !!(entry && isGoogleLoggedIn() && !entry.ownerEmail);
}

export function canEnterRoom(entry) { return !entry || !entry.isPrivate || isRoomOwner(entry) || !!state.unlockedRooms[entry.id]; }

export function saveUnitMode(mode) {
  state.unitMode = mode === 'px' ? 'px' : 'm';
  try { localStorage.setItem('fantasymap_unit_mode', state.unitMode); } catch (e) {}
}

export function saveScaleHud() {
  try { localStorage.setItem('fantasymap_scale_hud', JSON.stringify(state.scaleHud)); } catch (e) {}
}

export function pxToMeters(px) {
  return Number(px || 0) * (Number(state.metersPerPx) || 1);
}

export function metersToPx(m) {
  const mpp = Number(state.metersPerPx) || 1;
  return Number(m || 0) / (mpp > 0 ? mpp : 1);
}

export function formatMeters(m) {
  const num = Number(m || 0);
  const abs = Math.abs(num);
  if (abs >= 1000) {
    const km = num / 1000;
    const digits = abs >= 10000 ? 1 : 2;
    return `${km.toFixed(digits).replace(/\.?0+$/, '')}km`;
  }
  return `${round1(num)}m`;
}

export function formatDistance(px) {
  if (state.unitMode === 'px') return `${round1(Number(px || 0))}px`;
  return formatMeters(pxToMeters(px));
}

export function calcPathLengthPx(pts, closed = false) {
  const arr = toArraySafe(pts).filter(p => p && isFinite(p.x) && isFinite(p.y));
  if (arr.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < arr.length; i++) {
    total += Math.hypot(arr[i].x - arr[i - 1].x, arr[i].y - arr[i - 1].y);
  }
  if (closed && arr.length >= 3) {
    total += Math.hypot(arr[0].x - arr[arr.length - 1].x, arr[0].y - arr[arr.length - 1].y);
  }
  return total;
}

const NICE_SCALE_STEPS = [
  0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500,
  1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000, 200000, 500000
];

export function pickNiceScaleMeters(targetPx = 110, zoom = 1, metersPerPx = 1) {
  const mpp = Number(metersPerPx) || 1;
  const z = Math.max(0.05, Number(zoom) || 1);
  const targetMeters = (targetPx / z) * mpp;
  let best = NICE_SCALE_STEPS[0];
  let bestRatio = Infinity;
  for (const step of NICE_SCALE_STEPS) {
    const ratio = Math.max(step / targetMeters, targetMeters / step);
    if (ratio < bestRatio) {
      bestRatio = ratio;
      best = step;
    }
  }
  return best;
}
export function markRoomUnlocked(roomId) {
  state.unlockedRooms[roomId] = true;
  try { sessionStorage.setItem('fantasymap_unlocked_rooms', JSON.stringify(state.unlockedRooms)); } catch (e) {}
}

export function normalizeHex(val) {
  let v = String(val || '').trim();
  if (!v.startsWith('#')) v = '#' + v;
  if (/^#[0-9a-fA-F]{3}$/.test(v)) v = '#' + v[1]+v[1]+v[2]+v[2]+v[3]+v[3];
  return /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : null;
}

export function getStationBadges(it) {
  if (Array.isArray(it.badges)) return it.badges;
  if (it.code && it.badgeShape && it.badgeShape !== 'none') return [{ code: it.code, shape: it.badgeShape, color: it.badgeColor || it.color || '#0284c7' }];
  return [];
}

export function getItemDisplayTitle(it) {
  if (it.type === 'symbol' && it.isScaleBar) return it.name || `縮尺バー（${formatMeters(it.scaleMeters || 100)}）`;
  if (it.type === 'text') return it.text || '（文字）';
  if (it.type === 'terrain') return it.name || (TERRAIN_TYPES[it.terrainType]?.name || '地形');
  return it.name || LAYER_LABELS[it.type] || it.type;
}

export function getItemCenter(it) {
  if (!it) return null;
  const pts = toArraySafe(it.points);
  if (pts.length > 0) {
    let sx = 0, sy = 0, cnt = 0;
    pts.forEach(p => { if (p && isFinite(p.x) && isFinite(p.y)) { sx += p.x; sy += p.y; cnt++; } });
    if (cnt > 0) return { x: sx / cnt, y: sy / cnt };
  }
  if (typeof it.x === 'number' && typeof it.y === 'number' && isFinite(it.x) && isFinite(it.y)) {
    return { x: it.x, y: it.y };
  }
  return null;
}

export function worldToTextLocal(it, world) {
  const rad = -((it.rotate || 0) * Math.PI) / 180, dx = world.x - it.x, dy = world.y - it.y;
  return { x: dx * Math.cos(rad) - dy * Math.sin(rad), y: dx * Math.sin(rad) + dy * Math.cos(rad) };
}

export function isItemHidden(it) {
  if (!it) return false;
  const key = (it.category || '').trim() || '__uncat__';
  return !!state.hiddenCategories[key];
}

export function getAllCategories() {
  return [...new Set(Object.values(state.items).map(it => (it.category || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'ja'));
}
