import { SYMBOLS, TERRAIN_TYPES, getFontFamily } from "./symbols.js";
import {
  MAPPLE_BG, svgNS, state, runtime, dom,
  createSvg, showToast, isItemSelected, isLodVisible, isPolygonType, toArraySafe,
  normalizeLayerOrder, getStationBadges, getEffectiveTextBoxWidth, isItemHidden,
  round1, formatMeters, pickNiceScaleMeters
} from "./state.js";
import { buildPathD, getEffectiveHandles, findNearestOnItem } from "./geometry.js";

const isLiteMode = () => !!window.__MAP_LITE_MODE__;

export function updateViewport() {
  dom.viewportEl.setAttribute('transform', `translate(${state.panX}, ${state.panY}) scale(${state.zoom})`);
  const zLbl = document.getElementById('zoomLabel');
  if (zLbl) zLbl.textContent = `${Math.round(state.zoom * 100)}%`;
  updateLodVisibility();
  renderScaleHud();
  if (!isLiteMode()) {
    const sel = state.items[state.selectedId];
    if ((state.tool === 'select' && sel && CROSSABLE_TYPES.has(sel.type)) || state.showAllRoadCrossings) renderOverpassesAndPins();
  }
}

export function updateLodVisibility() {
  document.querySelectorAll('[data-lod]').forEach(el => {
    el.style.display = isLodVisible(el.getAttribute('data-lod')) ? '' : 'none';
  });
  const hideMinor = state.lodEnabled && state.zoom < 0.75;
  document.querySelectorAll('.minor-station-label').forEach(el => { el.style.display = hideMinor ? 'none' : ''; });
}

export function applyLayerOrder() {
  state.layerOrder = normalizeLayerOrder(state.layerOrder);
  const draftEl = document.getElementById('layer-draft');
  if (!dom.viewportEl || !draftEl) return;
  state.layerOrder.forEach(id => {
    const g = document.getElementById(`layer-${id}`);
    if (g) dom.viewportEl.insertBefore(g, draftEl);
  });
  const ovpEl = document.getElementById('layer-overpass');
  if (ovpEl) {
    // road / rail / river のうち一番上のレイヤーの直後に配置（駅・文字より奥、線より手前）
    let anchor = null;
    for (const id of state.layerOrder) {
      if (CROSSABLE_TYPES.has(id)) {
        const g = document.getElementById(`layer-${id}`);
        if (g) anchor = g;
      }
    }
    if (anchor && anchor.nextSibling) dom.viewportEl.insertBefore(ovpEl, anchor.nextSibling);
    else dom.viewportEl.insertBefore(ovpEl, draftEl);
  }
  const pinsEl = document.getElementById('layer-crossing-pins');
  if (pinsEl) dom.viewportEl.insertBefore(pinsEl, draftEl);
}

function buildTerrainPathD(it) {
  const pts = toArraySafe(it.points).filter(p => p && isFinite(p.x) && isFinite(p.y));
  const rawRings = toArraySafe(it.rings)
    .map(r => toArraySafe(r).filter(p => p && isFinite(p.x) && isFinite(p.y)))
    .filter(r => r.length >= 3);
  let ringsToDraw;
  if (rawRings.length >= 2) {
    ringsToDraw = pts.length >= 3 ? [pts, ...rawRings.slice(1)] : rawRings;
  } else if (pts.length >= 3) {
    ringsToDraw = [pts];
  } else {
    ringsToDraw = rawRings;
  }
  return ringsToDraw.map(r => buildPathD(r, !!it.curved, true)).filter(Boolean).join(' ');
}

function appendTextPath(defs, parent, it, d, dyOffset, color, visStyle, lod) {
  if (!it.showLabel || !it.name || !d) return;
  const pid = `tp_${it.id}`;
  defs.appendChild(createSvg('path', { id: pid, d, 'data-shape-id': it.id }));
  const tx = createSvg('text', {
    'font-size': it.labelSize || 11, 'font-weight': 700, fill: color, dy: dyOffset,
    class: 'map-halo-sm', 'data-lod': lod, style: `${visStyle}pointer-events:none;font-family:"hiragino-kaku-gothic-pron","Noto Sans JP",sans-serif;`
  });
  const tp = createSvg('textPath', { href: `#${pid}`, startOffset: `${it.labelPosPct || 50}%`, 'text-anchor': 'middle' });
  tp.textContent = it.name; tx.appendChild(tp); parent.appendChild(tx);
}

export function renderAll() {
  renderBaseImages(); renderLayer('terrain'); renderLayer('river'); renderLayer('image');
  renderLayer('shape'); renderLayer('boundary'); renderRoads(); renderRails();
  renderOverpassesAndPins();
  renderLayer('station'); renderLayer('symbol'); renderLayer('text');
  renderDraftLayer(); updateLodVisibility(); syncBaseObjImages(); renderScaleHud();
}

function fastUpdateSingleItem(it) {
  if (!it || typeof it !== 'object') return;
  const pts = toArraySafe(it.points);
  if (pts.length >= 2) {
    const isPoly = isPolygonType(it.type);
    const newD = it.type === 'terrain' ? buildTerrainPathD(it) : buildPathD(pts, !!it.curved, isPoly);
    if (newD) document.querySelectorAll(`[data-shape-id="${it.id}"]`).forEach(el => el.setAttribute('d', newD));
    if (isPoly && it.name && pts.length >= 3) {
      const lbl = document.querySelector(`[data-terrain-label="${it.id}"]`);
      if (lbl) {
        const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
        const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
        lbl.setAttribute('x', cx); lbl.setAttribute('y', cy);
      }
    }
    if (runtime.draggingVertex && runtime.draggingVertex.id === it.id) {
      const idx = runtime.draggingVertex.index, p = pts[idx];
      if (p) document.querySelectorAll(`[data-v-circle="${idx}"]`).forEach(c => { c.setAttribute('cx', p.x); c.setAttribute('cy', p.y); });
      updateSnapCircleFast();
    } else if (runtime.draggingHandle && runtime.draggingHandle.id === it.id) {
      updateSelectedVertexHandlesFast(it, runtime.draggingHandle.index);
    }
  } else if (typeof it.x === 'number' && typeof it.y === 'number') {
    const extra = (it.type === 'text' || it.type === 'image' || it.isScaleBar) ? ` rotate(${it.rotate || 0})` : '';
    document.querySelectorAll(`[data-point-id="${it.id}"]`).forEach(el => el.setAttribute('transform', `translate(${it.x}, ${it.y})${extra}`));
    updateSnapCircleFast();
  }
}

function updateSelectedVertexHandlesFast(it, idx) {
  const pts = toArraySafe(it.points), p = pts[idx]; if (!p) return;
  const isPoly = isPolygonType(it.type), z = state.zoom, sz = 10 / z;
  const { hIn, hOut } = getEffectiveHandles(pts, idx, isPoly);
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

export function scheduleDragRender(payload) {
  runtime.rafDragPayload = payload;
  if (runtime.rafDragPending) return;
  runtime.rafDragPending = true;
  requestAnimationFrame(() => {
    runtime.rafDragPending = false;
    if (Array.isArray(runtime.rafDragPayload)) runtime.rafDragPayload.forEach(fastUpdateSingleItem);
    else fastUpdateSingleItem(runtime.rafDragPayload);
  });
}

export function renderBaseImages() {
  const g = document.getElementById('layer-baseimage');
  if (!g) return;
  g.innerHTML = ''; g.style.display = state.layers.baseimage ? '' : 'none';
  state.baseImages.forEach(img => {
    if (!img.visible) return;
    g.appendChild(createSvg('image', {
      href: img.dataUrl, x: img.x, y: img.y, width: (img.w || 1000) * (img.scale / 100), height: (img.h || 700) * (img.scale / 100),
      opacity: (img.opacity ?? 80) / 100, style: `${isLiteMode() ? '' : `filter: saturate(${img.saturate ?? 100}%); `}cursor: ${state.dragBaseMode ? 'move' : 'default'};`,
      'data-base-id': img.id, 'pointer-events': state.dragBaseMode ? 'all' : 'none'
    }));
  });
}

// ==================== 立体交差（道路・鉄道・河川横断）・橋・トンネルヘルパー ====================
export const CROSSABLE_TYPES = new Set(['road', 'rail', 'river']);

export function normalizeTunnels(it) {
  const pts = toArraySafe(it?.points);
  const maxIdx = pts.length - 1;
  if (maxIdx < 1 || !Array.isArray(it?.tunnels)) return [];
  const valid = [];
  for (const t of it.tunnels) {
    if (!t) continue;
    const f = Math.max(0, Math.min(maxIdx - 1, Math.round(Number(t.from))));
    const to = Math.max(f + 1, Math.min(maxIdx, Math.round(Number(t.to))));
    if (isFinite(f) && isFinite(to) && f < to) {
      valid.push({ from: f, to, kind: t.kind === 'underpass' ? 'underpass' : 'tunnel' });
    }
  }
  return valid.sort((a, b) => a.from - b.from || a.to - b.to);
}

function buildSubPathD(pts, curved, fromIdx, toIdx) {
  const arr = toArraySafe(pts);
  if (fromIdx < 0 || toIdx >= arr.length || fromIdx >= toIdx) return '';
  let d = `M ${arr[fromIdx].x} ${arr[fromIdx].y}`;
  if (!curved) {
    for (let i = fromIdx + 1; i <= toIdx; i++) d += ` L ${arr[i].x} ${arr[i].y}`;
    return d;
  }
  for (let i = fromIdx; i < toIdx; i++) {
    const p0 = arr[i], p3 = arr[i + 1];
    const h0 = getEffectiveHandles(arr, i, false);
    const h1 = getEffectiveHandles(arr, i + 1, false);
    d += ` C ${round1(p0.x + h0.hOut.x)} ${round1(p0.y + h0.hOut.y)}, ${round1(p3.x + h1.hIn.x)} ${round1(p3.y + h1.hIn.y)}, ${p3.x} ${p3.y}`;
  }
  return d;
}

function splitGroundAndTunnelRanges(nPts, tunnels) {
  const segCount = nPts - 1;
  if (segCount <= 0) return { ground: [], tunnels: [] };
  const isTunSeg = new Array(segCount).fill(false);
  tunnels.forEach(t => {
    for (let i = t.from; i < t.to && i < segCount; i++) isTunSeg[i] = true;
  });
  const ground = [];
  let start = null;
  for (let i = 0; i < segCount; i++) {
    if (!isTunSeg[i] && start === null) start = i;
    else if (isTunSeg[i] && start !== null) { ground.push({ from: start, to: i }); start = null; }
  }
  if (start !== null) ground.push({ from: start, to: segCount });
  return { ground, tunnels };
}

function getTangentAngleAtVertex(pts, curved, idx, towardNext) {
  const arr = toArraySafe(pts);
  const p = arr[idx];
  if (!p) return 0;
  let dx = 0, dy = 0;
  if (curved) {
    const h = getEffectiveHandles(arr, idx, false);
    if (towardNext) { dx = h.hOut.x; dy = h.hOut.y; }
    else { dx = h.hIn.x; dy = h.hIn.y; }
  }
  if (Math.hypot(dx, dy) < 0.01) {
    const nb = towardNext ? arr[idx + 1] : arr[idx - 1];
    if (nb) { dx = nb.x - p.x; dy = nb.y - p.y; }
  }
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

function appendTunnelPortals(parent, pts, curved, fromIdx, toIdx, w, kind, color, visStyle, lod) {
  const arr = toArraySafe(pts);
  const pStart = arr[fromIdx], pEnd = arr[toIdx];
  if (!pStart || !pEnd) return;
  const halfGap = Math.max(3.2, w * 0.68);
  const wingLen = Math.max(3.5, w * 0.65);
  const strokeW = Math.max(1.2, Math.min(2.4, w * 0.28));
  const col = color || '#334155';

  // portalAt: angDeg は「トンネル内部へ向かう方向」
  const drawPortal = (pt, angDeg) => {
    const pg = createSvg('g', {
      transform: `translate(${round1(pt.x)}, ${round1(pt.y)}) rotate(${round1(angDeg)})`,
      'data-lod': lod, style: `${visStyle}pointer-events:none;`
    });
    if (kind === 'underpass') {
      // アンダーパス（掘割・地下道）: 角括弧 [ 型（外側に短く開く）
      const d = `M ${round1(wingLen * 0.7)} ${round1(-halfGap)} L 0 ${round1(-halfGap)} L 0 ${round1(halfGap)} L ${round1(wingLen * 0.7)} ${round1(halfGap)}`;
      pg.appendChild(createSvg('path', { d, fill: 'none', stroke: '#ffffff', 'stroke-width': strokeW + 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      pg.appendChild(createSvg('path', { d, fill: 'none', stroke: col, 'stroke-width': strokeW, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    } else {
      // トンネル坑口: 地図帳風の ）（ 型（外側に向かって弧＋ハの字に開く）
      const bx = -wingLen * 0.65;
      const d = `M ${round1(bx)} ${round1(-halfGap - wingLen * 0.45)} Q ${round1(wingLen * 0.45)} ${round1(-halfGap * 0.5)} ${round1(wingLen * 0.45)} 0 Q ${round1(wingLen * 0.45)} ${round1(halfGap * 0.5)} ${round1(bx)} ${round1(halfGap + wingLen * 0.45)}`;
      pg.appendChild(createSvg('path', { d, fill: 'none', stroke: '#ffffff', 'stroke-width': strokeW + 2.2, 'stroke-linecap': 'round' }));
      pg.appendChild(createSvg('path', { d, fill: 'none', stroke: col, 'stroke-width': strokeW, 'stroke-linecap': 'round' }));
    }
    parent.appendChild(pg);
  };

  drawPortal(pStart, getTangentAngleAtVertex(arr, curved, fromIdx, true));
  drawPortal(pEnd, getTangentAngleAtVertex(arr, curved, toIdx, false));
}

export function sampleRoadPolyline(it, stepsPerSeg = 6) {
  const pts = toArraySafe(it?.points).filter(p => p && isFinite(p.x) && isFinite(p.y));
  if (pts.length < 2) return [];
  if (!it.curved) return pts.map(p => ({ x: p.x, y: p.y }));
  const out = [{ x: pts[0].x, y: pts[0].y }];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i], p3 = pts[i + 1];
    const h0 = getEffectiveHandles(pts, i, false);
    const h1 = getEffectiveHandles(pts, i + 1, false);
    const c1x = p0.x + h0.hOut.x, c1y = p0.y + h0.hOut.y;
    const c2x = p3.x + h1.hIn.x, c2y = p3.y + h1.hIn.y;
    for (let s = 1; s <= stepsPerSeg; s++) {
      const t = s / stepsPerSeg, mt = 1 - t;
      const x = mt*mt*mt*p0.x + 3*mt*mt*t*c1x + 3*mt*t*t*c2x + t*t*t*p3.x;
      const y = mt*mt*mt*p0.y + 3*mt*mt*t*c1y + 3*mt*t*t*c2y + t*t*t*p3.y;
      out.push({ x, y });
    }
  }
  return out;
}

function segmentIntersect(a, b, c, d) {
  const dx1 = b.x - a.x, dy1 = b.y - a.y;
  const dx2 = d.x - c.x, dy2 = d.y - c.y;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-6) return null;
  const t = ((c.x - a.x) * dy2 - (c.y - a.y) * dx2) / denom;
  const u = ((c.x - a.x) * dy1 - (c.y - a.y) * dx1) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: round1(a.x + t * dx1), y: round1(a.y + t * dy1) };
}

export function findRoadIntersections(itemA, itemB) {
  if (!itemA || !itemB || itemA.id === itemB.id) return [];
  const polyA = sampleRoadPolyline(itemA, 6);
  const polyB = sampleRoadPolyline(itemB, 6);
  if (polyA.length < 2 || polyB.length < 2) return [];
  const hits = [];
  for (let i = 0; i < polyA.length - 1; i++) {
    const a1 = polyA[i], a2 = polyA[i + 1];
    const minAx = Math.min(a1.x, a2.x), maxAx = Math.max(a1.x, a2.x);
    const minAy = Math.min(a1.y, a2.y), maxAy = Math.max(a1.y, a2.y);
    for (let j = 0; j < polyB.length - 1; j++) {
      const b1 = polyB[j], b2 = polyB[j + 1];
      if (maxAx < Math.min(b1.x, b2.x) || minAx > Math.max(b1.x, b2.x)) continue;
      if (maxAy < Math.min(b1.y, b2.y) || minAy > Math.max(b1.y, b2.y)) continue;
      const pt = segmentIntersect(a1, a2, b1, b2);
      if (!pt) continue;
      // 端点の合流・分岐（T字の接続点）は交差ではなく接続なので除外
      const endA0 = Math.hypot(pt.x - polyA[0].x, pt.y - polyA[0].y) < 4;
      const endA1 = Math.hypot(pt.x - polyA[polyA.length - 1].x, pt.y - polyA[polyA.length - 1].y) < 4;
      const endB0 = Math.hypot(pt.x - polyB[0].x, pt.y - polyB[0].y) < 4;
      const endB1 = Math.hypot(pt.x - polyB[polyB.length - 1].x, pt.y - polyB[polyB.length - 1].y) < 4;
      if ((endA0 || endA1) && (endB0 || endB1)) continue;
      if (!hits.some(h => Math.hypot(h.x - pt.x, h.y - pt.y) < 10)) {
        hits.push(pt);
      }
    }
  }
  return hits;
}

export function findOverpassAt(idA, idB, x, y) {
  const list = Array.isArray(state.roadOverpasses) ? state.roadOverpasses : [];
  let best = null, bestDist = 96;
  for (const ov of list) {
    if (!ov) continue;
    const samePair = (ov.topId === idA && ov.bottomId === idB) || (ov.topId === idB && ov.bottomId === idA);
    if (!samePair) continue;
    const d = Math.hypot((ov.x || 0) - x, (ov.y || 0) - y);
    if (d < bestDist) { bestDist = d; best = ov; }
  }
  return best;
}

export function findAllCrossingsForItem(itemId) {
  const target = state.items[itemId];
  if (!target || !CROSSABLE_TYPES.has(target.type) || isItemHidden(target)) return [];
  const others = Object.values(state.items).filter(it => it && CROSSABLE_TYPES.has(it.type) && it.id !== itemId && !isItemHidden(it));
  const out = [];
  for (const other of others) {
    const pts = findRoadIntersections(target, other);
    for (const pt of pts) {
      const ov = findOverpassAt(target.id, other.id, pt.x, pt.y);
      out.push({ roadA: target, roadB: other, x: pt.x, y: pt.y, overpass: ov });
    }
  }
  return out;
}
export const findAllCrossingsForRoad = findAllCrossingsForItem;

function findTangentAngleNearPoint(it, cx, cy) {
  const poly = sampleRoadPolyline(it, 6);
  if (poly.length < 2) return 0;
  let bestDist = Infinity, bestAng = 0;
  for (let i = 0; i < poly.length - 1; i++) {
    const a = poly[i], b = poly[i + 1];
    const vx = b.x - a.x, vy = b.y - a.y;
    const l2 = vx * vx + vy * vy;
    if (l2 < 1e-6) continue;
    let t = ((cx - a.x) * vx + (cy - a.y) * vy) / l2;
    t = Math.max(0, Math.min(1, t));
    const px = a.x + t * vx, py = a.y + t * vy;
    const dist = Math.hypot(cx - px, cy - py);
    if (dist < bestDist) {
      bestDist = dist;
      bestAng = (Math.atan2(vy, vx) * 180) / Math.PI;
    }
  }
  return bestAng;
}

function appendBridgeMark(parent, cx, cy, angDeg, topW, botW, visStyle, lod) {
  const halfLen = Math.max(12, Math.min(46, botW * 0.72 + 8));
  const halfSpan = Math.max(4, topW * 0.5 + 2.6);
  const flare = Math.max(3.2, Math.min(6.5, topW * 0.45 + 2));
  const sw = Math.max(1.2, Math.min(2.2, topW * 0.22 + 0.8));

  const bg = createSvg('g', {
    transform: `translate(${round1(cx)}, ${round1(cy)}) rotate(${round1(angDeg)})`,
    'data-lod': lod, style: `${visStyle}pointer-events:none;`
  });
  // 両脇の欄干＋両端の「ハの字（親柱）」
  const topLine = `M ${round1(-halfLen - flare)} ${round1(-halfSpan - flare)} L ${round1(-halfLen)} ${round1(-halfSpan)} L ${round1(halfLen)} ${round1(-halfSpan)} L ${round1(halfLen + flare)} ${round1(-halfSpan - flare)}`;
  const botLine = `M ${round1(-halfLen - flare)} ${round1(halfSpan + flare)} L ${round1(-halfLen)} ${round1(halfSpan)} L ${round1(halfLen)} ${round1(halfSpan)} L ${round1(halfLen + flare)} ${round1(halfSpan + flare)}`;

  [topLine, botLine].forEach(d => {
    bg.appendChild(createSvg('path', { d, fill: 'none', stroke: '#ffffff', 'stroke-width': sw + 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    bg.appendChild(createSvg('path', { d, fill: 'none', stroke: '#334155', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  });
  parent.appendChild(bg);
}

function appendOneWayArrow(parent, it, visStyle, lod) {
  if (!it.oneWay) return;
  const poly = sampleRoadPolyline(it, 6);
  if (poly.length < 2) return;
  let total = 0;
  const segs = [];
  for (let i = 0; i < poly.length - 1; i++) {
    const len = Math.hypot(poly[i + 1].x - poly[i].x, poly[i + 1].y - poly[i].y);
    segs.push({ a: poly[i], b: poly[i + 1], len });
    total += len;
  }
  if (total < 14) return;
  const w = Math.max(1.5, Number(it.width ?? 4));
  const targetDist = total * 0.5;
  let acc = 0;
  for (const s of segs) {
    if (acc + s.len >= targetDist) {
      const r = s.len > 0 ? (targetDist - acc) / s.len : 0.5;
      const mx = s.a.x + (s.b.x - s.a.x) * r;
      const my = s.a.y + (s.b.y - s.a.y) * r;
      const ang = (Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x) * 180) / Math.PI;
      const sz = Math.max(2.6, Math.min(5.5, w * 0.72));
      parent.appendChild(createSvg('polygon', {
        points: `${sz},0 ${-sz * 0.75},${-sz * 0.65} ${-sz * 0.75},${sz * 0.65}`,
        transform: `translate(${round1(mx)}, ${round1(my)}) rotate(${round1(ang)})`,
        fill: '#ffffff', stroke: it.borderColor || '#1e293b', 'stroke-width': 0.5,
        'data-lod': lod, style: `${visStyle}pointer-events:none;`
      }));
      break;
    }
    acc += s.len;
  }
}

function drawRoadCorePaths(gB, gF, it, d, isSel, selCol, visStyle, lod, extraAttrs = {}, gCenter = gF) {
  const w = Math.max(0.1, Number(it.width ?? 6));
  const borderAdd = w < 1 ? Math.max(0.2, w * 0.8) : (w < 2.5 ? 1.2 : 2.6);
  gB.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: isSel ? selCol : (it.borderColor||'#334155'), 'stroke-width': w + (isSel ? Math.max(3, borderAdd + 2) : borderAdd), 'stroke-linecap':'round', 'stroke-linejoin':'round', ...extraAttrs }));
  gF.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: it.color||'#f59e0b', 'stroke-width': w, 'stroke-linecap':'round', 'stroke-linejoin':'round', ...extraAttrs }));
  if (it.roadType === 'expressway') gCenter.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke:'#ffffff', 'stroke-width': Math.min(1.2, Math.max(0.2, w * 0.18)), 'stroke-dasharray':'6 6', opacity:0.85, ...extraAttrs }));
}

function drawRailCorePaths(gHalo, gOuter, it, d, isSel, selCol, visStyle, lod, extraAttrs = {}, gInner = gOuter, gCenter = gInner, isOverpass = false) {
  const w = Math.max(0.1, Number(it.width ?? 5)), col = it.color || '#1e293b';
  if (it.tramTriple) {
    const outerW = w * 2.2, gapW = w * 1.45, centerW = w * 0.78;
    if (isSel) gHalo.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: selCol, 'stroke-width': outerW + 5, opacity: 0.45, 'stroke-linecap':'butt', 'stroke-linejoin':'round', ...extraAttrs }));
    else if (isOverpass) gHalo.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: '#ffffff', 'stroke-width': outerW + 3, 'stroke-linecap':'butt', 'stroke-linejoin':'round', ...extraAttrs }));
    gOuter.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: col, 'stroke-width': outerW, 'stroke-linecap':'butt', 'stroke-linejoin':'round', ...extraAttrs }));
    gInner.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: '#ffffff', 'stroke-width': gapW, 'stroke-linecap':'butt', 'stroke-linejoin':'round', ...extraAttrs }));
    gCenter.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: col, 'stroke-width': centerW, 'stroke-linecap':'butt', 'stroke-linejoin':'round', ...extraAttrs }));
  } else {
    const isRoundDash = it.dash === '14 5 14 5 1.5 5 1.5 5 1.5 5';
    const haloAdd = isOverpass ? (w < 1.5 ? Math.max(0.8, w) : 3) : (w < 1.5 ? Math.max(0.4, w * 0.5) : 1.4);
    if (!it.dash) {
      if (isSel) gHalo.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: selCol, 'stroke-width': w + Math.max(4, haloAdd + 2.5), 'stroke-linecap':'round', 'stroke-linejoin':'round', ...extraAttrs }));
      else if (isOverpass || (!it.jnr && !it.doubleLine)) gHalo.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: '#ffffff', 'stroke-width': w + haloAdd, opacity: isOverpass ? 1 : 0.72, 'stroke-linecap':'round', 'stroke-linejoin':'round', ...extraAttrs }));
    } else if (isSel) gHalo.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: selCol, 'stroke-width': w + 5, opacity: 0.45, ...extraAttrs }));
    gOuter.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: col, 'stroke-width': w, 'stroke-dasharray': it.dash || '', 'stroke-linecap': isRoundDash ? 'round' : (it.dash ? 'butt' : 'round'), 'stroke-linejoin':'round', ...extraAttrs }));
    const isSleeper = !!(it.sleepers || it.railStyleId === 'private_mapple_sleeper');
    if (!it.dash && it.jnr) gInner.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke:'#ffffff', 'stroke-width': Math.max(w * 0.45, w - 2.2), 'stroke-dasharray': `${Math.max(2, w * 2.2)} ${Math.max(2, w * 2.2)}`, ...extraAttrs }));
    else if (!it.dash && it.doubleLine) gInner.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke:'#ffffff', 'stroke-width': Math.max(0.04, w * 0.38), 'stroke-linecap':'round', 'stroke-linejoin':'round', ...extraAttrs }));
    else if (!it.dash && isSleeper) gCenter.appendChild(createSvg('path', { d, fill:'none', 'data-lod': lod, style: visStyle, stroke: col, 'stroke-width': Math.max(4.4, w * 2.8), 'stroke-dasharray': `${round1(Math.max(0.9, w * 0.45))} ${round1(Math.max(5.5, w * 2.8))}`, 'stroke-linecap':'butt', 'stroke-linejoin':'miter', ...extraAttrs }));
  }
}

export function renderRoads() {
  const g = document.getElementById('layer-road');
  if (!g) return;
  g.innerHTML = ''; g.style.display = state.layers.road ? '' : 'none';
  const defs = createSvg('defs'), gB = createSvg('g'), gF = createSvg('g'), gC = createSvg('g'), gTun = createSvg('g'), gL = createSvg('g'), gH = createSvg('g');
  const roads = Object.values(state.items).filter(it => it.type === 'road' && !isItemHidden(it)).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

  roads.forEach(it => {
    const pts = toArraySafe(it.points);
    const fullD = buildPathD(pts, it.curved); if (!fullD) return;
    const isSel = isItemSelected(it.id), lod = it.lod || 'wide';
    const w = Math.max(0.1, Number(it.width ?? 6)), visStyle = isLodVisible(lod) ? '' : 'display:none;';
    const selCol = (state.vertexMode === 'shift' || state.multiMoveUnlocked) ? '#0284c7' : '#4f46e5';
    const tunnels = normalizeTunnels(it);

    if (!tunnels.length) {
      drawRoadCorePaths(gB, gF, it, fullD, isSel, selCol, visStyle, lod, { 'data-shape-id': it.id }, gC);
    } else {
      const { ground } = splitGroundAndTunnelRanges(pts.length, tunnels);
      ground.forEach(seg => {
        const sd = buildSubPathD(pts, it.curved, seg.from, seg.to);
        if (sd) drawRoadCorePaths(gB, gF, it, sd, isSel, selCol, visStyle, lod, {}, gC);
      });
      tunnels.forEach(t => {
        const td = buildSubPathD(pts, it.curved, t.from, t.to);
        if (!td) return;
        const borderAdd = w < 1 ? Math.max(0.2, w * 0.8) : (w < 2.5 ? 1.2 : 2.2);
        const dash = t.kind === 'underpass' ? `${Math.max(3, w * 0.7)} ${Math.max(2.5, w * 0.55)}` : `${Math.max(5, w * 1.1)} ${Math.max(4, w * 0.85)}`;
        gTun.appendChild(createSvg('path', { d: td, fill: 'none', 'data-lod': lod, style: visStyle, stroke: '#ffffff', 'stroke-width': w + borderAdd + 1, opacity: 0.45, 'stroke-linecap': 'butt' }));
        gTun.appendChild(createSvg('path', { d: td, fill: 'none', 'data-lod': lod, style: visStyle, stroke: isSel ? selCol : (it.borderColor || '#334155'), 'stroke-width': w + borderAdd, 'stroke-dasharray': dash, opacity: 0.65, 'stroke-linecap': 'butt', 'stroke-linejoin': 'round' }));
        gTun.appendChild(createSvg('path', { d: td, fill: 'none', 'data-lod': lod, style: visStyle, stroke: it.color || '#f59e0b', 'stroke-width': Math.max(0.5, w * 0.85), 'stroke-dasharray': dash, opacity: 0.55, 'stroke-linecap': 'butt', 'stroke-linejoin': 'round' }));
        appendTunnelPortals(gTun, pts, it.curved, t.from, t.to, w, t.kind, it.borderColor || '#334155', visStyle, lod);
      });
    }

    appendOneWayArrow(gF, it, visStyle, lod);
    appendTextPath(defs, gL, it, fullD, 3.5, '#1e293b', visStyle, lod);
    gH.appendChild(createSvg('path', { d: fullD, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, stroke:'transparent', 'stroke-width': Math.max(24, w + 16), 'data-id': it.id, class:'selectable-item', style: `${visStyle}cursor:pointer` }));
  });
  g.append(defs, gB, gF, gC, gTun, gL, gH);
}

export function renderRails() {
  const g = document.getElementById('layer-rail');
  if (!g) return;
  g.innerHTML = ''; g.style.display = state.layers.rail ? '' : 'none';
  const defs = createSvg('defs'), gHalo = createSvg('g'), gOuter = createSvg('g'), gInner = createSvg('g'), gCenter = createSvg('g'), gTun = createSvg('g'), gL = createSvg('g'), gHit = createSvg('g');
  Object.values(state.items).filter(it => it.type === 'rail').sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0)).forEach(it => {
    if (isItemHidden(it)) return;
    const pts = toArraySafe(it.points);
    const fullD = buildPathD(pts, it.curved); if (!fullD) return;
    const w = Math.max(0.1, Number(it.width ?? 5)), isSel = isItemSelected(it.id), lod = it.lod || 'wide';
    const visStyle = isLodVisible(lod) ? '' : 'display:none;', col = it.color || '#1e293b';
    const selCol = (state.vertexMode === 'shift' || state.multiMoveUnlocked) ? '#0284c7' : '#6366f1';
    const tunnels = normalizeTunnels(it);

    if (!tunnels.length) {
      drawRailCorePaths(gHalo, gOuter, it, fullD, isSel, selCol, visStyle, lod, { 'data-shape-id': it.id }, gInner, gCenter, false);
    } else {
      const { ground } = splitGroundAndTunnelRanges(pts.length, tunnels);
      ground.forEach(seg => {
        const sd = buildSubPathD(pts, it.curved, seg.from, seg.to);
        if (sd) drawRailCorePaths(gHalo, gOuter, it, sd, isSel, selCol, visStyle, lod, {}, gInner, gCenter, false);
      });
      tunnels.forEach(t => {
        const td = buildSubPathD(pts, it.curved, t.from, t.to);
        if (!td) return;
        const dash = t.kind === 'underpass' ? `${Math.max(3, w * 0.8)} ${Math.max(2.5, w * 0.65)}` : `${Math.max(5, w * 1.25)} ${Math.max(4, w * 0.95)}`;
        if (isSel) gTun.appendChild(createSvg('path', { d: td, fill: 'none', 'data-lod': lod, style: visStyle, stroke: selCol, 'stroke-width': w + 4, opacity: 0.35 }));
        gTun.appendChild(createSvg('path', { d: td, fill: 'none', 'data-lod': lod, style: visStyle, stroke: '#ffffff', 'stroke-width': w + 1.8, opacity: 0.55, 'stroke-linecap': 'butt' }));
        gTun.appendChild(createSvg('path', { d: td, fill: 'none', 'data-lod': lod, style: visStyle, stroke: col, 'stroke-width': Math.max(1, w * 0.85), 'stroke-dasharray': dash, opacity: 0.72, 'stroke-linecap': 'butt', 'stroke-linejoin': 'round' }));
        appendTunnelPortals(gTun, pts, it.curved, t.from, t.to, w, t.kind, col, visStyle, lod);
      });
    }

    appendTextPath(defs, gL, it, fullD, -(w * 0.8 + 5), col, visStyle, lod);
    gHit.appendChild(createSvg('path', { d: fullD, fill:'none', 'data-shape-id': it.id, 'data-lod': lod, stroke:'transparent', 'stroke-width': Math.max(24, w * 2 + 14), 'data-id': it.id, class:'selectable-item', style: `${visStyle}cursor:pointer` }));
  });
  g.append(defs, gHalo, gOuter, gInner, gCenter, gTun, gL, gHit);
}

export function renderOverpassesAndPins() {
  if (!dom.viewportEl) return;
  let gOvp = document.getElementById('layer-overpass');
  let gPins = document.getElementById('layer-crossing-pins');
  const draftEl = document.getElementById('layer-draft');
  if (!gOvp) {
    gOvp = createSvg('g', { id: 'layer-overpass' });
    dom.viewportEl.insertBefore(gOvp, draftEl || null);
  }
  if (!gPins) {
    gPins = createSvg('g', { id: 'layer-crossing-pins' });
    dom.viewportEl.insertBefore(gPins, draftEl || null);
  }
  gOvp.innerHTML = '';
  gPins.innerHTML = '';

  const defs = createSvg('defs');
  const gUnder = createSvg('g'), gTop = createSvg('g'), gBridge = createSvg('g');

  // 1. 立体交差（道路・鉄道・河川を横断して上側を再描画＋橋／アンダーパス表記）
  const overpasses = Array.isArray(state.roadOverpasses) ? state.roadOverpasses : [];
  overpasses.forEach((ov, idx) => {
    if (!ov || !ov.topId || !ov.bottomId) return;
    const top = state.items[ov.topId], bot = state.items[ov.bottomId];
    if (!top || !bot || !CROSSABLE_TYPES.has(top.type) || !CROSSABLE_TYPES.has(bot.type)) return;
    if (isItemHidden(top) || isItemHidden(bot)) return;
    if (!state.layers[top.type] || !state.layers[bot.type]) return;

    const dTop = buildPathD(top.points, top.curved);
    const dBot = buildPathD(bot.points, bot.curved);
    if (!dTop || !dBot) return;

    let cx = Number(ov.x), cy = Number(ov.y);
    const curHits = findRoadIntersections(top, bot);
    if (curHits.length) {
      let bestPt = null, bestD = 96;
      for (const h of curHits) {
        const dist = Math.hypot(h.x - cx, h.y - cy);
        if (dist < bestD) { bestD = dist; bestPt = h; }
      }
      if (bestPt) { cx = bestPt.x; cy = bestPt.y; }
    }
    if (!isFinite(cx) || !isFinite(cy)) return;

    const topW = Math.max(0.5, Number(top.width ?? (top.type === 'rail' ? 5 : 6)));
    const botW = Math.max(0.5, Number(bot.width ?? (bot.type === 'rail' ? 5 : 6)));
    const clipR = Math.max(topW, botW) * 2.1 + 11;
    const clipId = `ovp_clip_${idx}_${top.id.slice(-4)}`;
    const cp = createSvg('clipPath', { id: clipId });
    cp.appendChild(createSvg('circle', { cx: round1(cx), cy: round1(cy), r: round1(clipR) }));
    defs.appendChild(cp);

    const lod = top.lod || 'wide';
    const visStyle = isLodVisible(lod) ? '' : 'display:none;';
    const isSel = isItemSelected(top.id);
    const selCol = (state.vertexMode === 'shift' || state.multiMoveUnlocked) ? '#0284c7' : '#4f46e5';

    // 下側アンダーパス風（くぐり抜け点線＋半透明マスク）
    if (ov.underpass) {
      const uClipId = `und_clip_${idx}_${bot.id.slice(-4)}`;
      const ucp = createSvg('clipPath', { id: uClipId });
      ucp.appendChild(createSvg('circle', { cx: round1(cx), cy: round1(cy), r: round1(clipR * 1.15) }));
      defs.appendChild(ucp);
      const ug = createSvg('g', { 'clip-path': `url(#${uClipId})`, 'data-lod': bot.lod || 'wide', style: `${isLodVisible(bot.lod || 'wide') ? '' : 'display:none;'}pointer-events:none;` });
      ug.appendChild(createSvg('path', { d: dBot, fill: 'none', stroke: MAPPLE_BG, 'stroke-width': botW + 5, opacity: 0.78 }));
      ug.appendChild(createSvg('path', { d: dBot, fill: 'none', stroke: bot.borderColor || bot.color || '#334155', 'stroke-width': Math.max(1.4, botW * 0.7), 'stroke-dasharray': '4 3.5', opacity: 0.75 }));
      gUnder.appendChild(ug);
    }

    // 上側の再描画
    const cg = createSvg('g', { 'clip-path': `url(#${clipId})`, 'data-lod': lod, style: `${visStyle}pointer-events:none;` });
    if (top.type === 'road') {
      drawRoadCorePaths(cg, cg, top, dTop, isSel, selCol, visStyle, lod);
    } else if (top.type === 'rail') {
      drawRailCorePaths(cg, cg, top, dTop, isSel, selCol, visStyle, lod, {}, cg, cg, true);
    } else if (top.type === 'river') {
      cg.appendChild(createSvg('path', { d: dTop, fill: 'none', stroke: '#ffffff', 'stroke-width': topW + 3.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      cg.appendChild(createSvg('path', { d: dTop, fill: 'none', stroke: '#0284c7', 'stroke-width': topW + 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      cg.appendChild(createSvg('path', { d: dTop, fill: 'none', stroke: isSel ? selCol : (top.color || '#7cc7ed'), 'stroke-width': topW, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    gTop.appendChild(cg);

    // 橋の表記（両端ハの字・欄干）
    if (ov.bridge) {
      const ang = findTangentAngleNearPoint(top, cx, cy);
      appendBridgeMark(gBridge, cx, cy, ang, topW, botW, visStyle, lod);
    }
  });

  gOvp.append(defs, gUnder, gTop, gBridge);

  // 2. 交差点ピン（ライト版ではクラッシュ防止のため総当たり計算をスキップ）
  if (isLiteMode()) return;
  const selItem = state.items[state.selectedId];
  const showPins = (state.tool === 'select' && selItem && CROSSABLE_TYPES.has(selItem.type)) || !!state.showAllRoadCrossings;
  if (!showPins) return;

  const crossables = Object.values(state.items).filter(it => it && CROSSABLE_TYPES.has(it.type) && !isItemHidden(it) && state.layers[it.type]);
  const targetList = state.showAllRoadCrossings ? crossables : [selItem];
  const crossings = [];
  const seenKeys = new Set();

  for (const rA of targetList) {
    if (!rA) continue;
    for (const rB of crossables) {
      if (rA.id === rB.id) continue;
      const pairKey = rA.id < rB.id ? `${rA.id}__${rB.id}` : `${rB.id}__${rA.id}`;
      if (state.showAllRoadCrossings && seenKeys.has(pairKey)) continue;
      seenKeys.add(pairKey);
      const hits = findRoadIntersections(rA, rB);
      for (const h of hits) {
        const ov = findOverpassAt(rA.id, rB.id, h.x, h.y);
        crossings.push({ idA: rA.id, idB: rB.id, x: h.x, y: h.y, ov });
      }
    }
  }

  const z = Math.max(0.15, state.zoom || 1);
  const pinR = 10.5 / z;
  const selPts = (state.tool === 'select' && selItem && state.vertexMode !== 'shift')
    ? toArraySafe(selItem.points).filter(p => p && isFinite(p.x) && isFinite(p.y))
    : [];

  crossings.forEach(c => {
    const isOvp = !!c.ov;
    const isBridge = !!(c.ov && c.ov.bridge);

    // 選択中の線（道路・鉄道・河川）の頂点と重なる場合、頂点編集を邪魔しないようピンを斜め横に自動で避ける
    let px = c.x, py = c.y, shifted = false;
    if (selPts.length) {
      const tooClose = selPts.some(p => Math.hypot(p.x - c.x, p.y - c.y) < 22 / z);
      if (tooClose) {
        const off = 24 / z;
        const candidates = [
          { x: c.x + off, y: c.y - off },
          { x: c.x - off, y: c.y - off },
          { x: c.x + off, y: c.y + off },
          { x: c.x - off, y: c.y + off }
        ];
        let best = candidates[0], bestMinD = -1;
        for (const cand of candidates) {
          const minD = Math.min(...selPts.map(p => Math.hypot(p.x - cand.x, p.y - cand.y)));
          if (minD > bestMinD) { bestMinD = minD; best = cand; }
        }
        px = round1(best.x);
        py = round1(best.y);
        shifted = true;
      }
    }

    if (shifted) {
      gPins.appendChild(createSvg('line', {
        x1: c.x, y1: c.y, x2: px, y2: py,
        stroke: isOvp ? '#059669' : '#4f46e5',
        'stroke-width': 1.5 / z,
        'stroke-dasharray': `${3 / z} ${2.5 / z}`,
        opacity: 0.85,
        'pointer-events': 'none'
      }));
    }

    const pg = createSvg('g', {
      class: 'road-crossing-pin',
      'data-cross-a': c.idA,
      'data-cross-b': c.idB,
      'data-cross-x': c.x,
      'data-cross-y': c.y,
      transform: `translate(${px}, ${py})`,
      style: 'cursor:pointer;pointer-events:all;'
    });
    pg.appendChild(createSvg('circle', { cx: 0, cy: 0, r: pinR * 1.35, fill: 'transparent' }));
    pg.appendChild(createSvg('circle', {
      cx: 0, cy: 0, r: pinR,
      fill: isBridge ? '#047857' : (isOvp ? '#059669' : '#ffffff'),
      stroke: isOvp ? '#ffffff' : '#4f46e5',
      'stroke-width': 2.2 / z,
      opacity: 0.94
    }));
    const txt = createSvg('text', {
      x: 0, y: 0.5 / z, 'text-anchor': 'middle', 'dominant-baseline': 'central',
      'font-size': (isBridge ? 9.5 : 11) / z, 'font-weight': 900,
      fill: isOvp ? '#ffffff' : '#4f46e5',
      style: 'pointer-events:none;font-family:sans-serif;'
    });
    txt.textContent = isBridge ? '橋' : (isOvp ? '⇅' : '＋');
    pg.appendChild(txt);
    gPins.appendChild(pg);
  });
}

export function renderLayer(type) {
  const g = document.getElementById(`layer-${type}`);
  if (!g) return;
  g.innerHTML = ''; g.style.display = state.layers[type] ? '' : 'none';
  const defs = (type === 'river' || type === 'boundary') ? createSvg('defs') : null;
  if (defs) g.appendChild(defs);

  const getTypeSortRank = (it) => {
    if (type === 'boundary') {
      // 丁目界（chome）は住所・町名界（town）の下側に描画する
      if (it.boundaryRank === 'chome') return 0;
      if (it.boundaryRank === 'town') return 2;
      return 1;
    }
    if (type === 'terrain') {
      // 通常地形 → 町名エリア → 丁目エリア の順に薄く重ねる
      if (it.districtRank === 'town') return 1;
      if (it.districtRank === 'chome') return 2;
      return 0;
    }
    return 0;
  };

  Object.values(state.items)
    .filter(it => it.type === type)
    .sort((a, b) => (getTypeSortRank(a) - getTypeSortRank(b)) || ((a.zIndex || 0) - (b.zIndex || 0)))
    .forEach(it => {
    if (isItemHidden(it)) return;
    const isSel = isItemSelected(it.id), lod = it.lod || 'wide', visStyle = isLodVisible(lod) ? '' : 'display:none;';
    const selCol = (state.vertexMode === 'shift' || state.pointMoveUnlocked || state.multiMoveUnlocked) ? '#0284c7' : '#4f46e5';

    if (type === 'terrain') {
      const tDef = TERRAIN_TYPES[it.terrainType] || TERRAIN_TYPES.plain;
      const isDist = !!tDef.isDistrict || !!it.districtRank || !!it.customFill;
      const d = buildTerrainPathD(it); if (!d) return;
      const pts = toArraySafe(it.points).filter(p => p && isFinite(p.x) && isFinite(p.y));
      const fillCol = it.customFill || tDef.color;
      const strokeCol = it.customStroke !== undefined ? it.customStroke : (it.customFill ? 'none' : tDef.stroke);
      const fillOp = it.customOpacity !== undefined ? Math.max(0.05, Math.min(1, Number(it.customOpacity) / 100)) : (isDist ? 0.35 : 0.85);
      const tg = createSvg('g', { 'data-lod': lod, style: visStyle });
      tg.appendChild(createSvg('path', {
        d, fill: fillCol, 'fill-rule':'evenodd', 'data-shape-id': it.id,
        stroke: isSel ? selCol : strokeCol,
        'stroke-width': isSel ? 3 : (strokeCol === 'none' ? 0 : (isDist ? 1.4 : 1.2)),
        'stroke-dasharray': (isDist && !it.customFill) ? '5 3' : '',
        'fill-opacity': fillOp,
        'stroke-opacity': isSel ? 1 : (isDist ? 0.65 : 0.85),
        'data-id': it.id, class: 'selectable-item', 'pointer-events': 'all'
      }));
      if (it.name && pts.length >= 3) {
        // 面積重心（ポリゴン形状が凹んでいてもなるべく中央寄り）を計算
        let cx = 0, cy = 0, area2 = 0;
        for (let i = 0; i < pts.length; i++) {
          const p0 = pts[i], p1 = pts[(i + 1) % pts.length];
          const cr = p0.x * p1.y - p1.x * p0.y;
          area2 += cr;
          cx += (p0.x + p1.x) * cr;
          cy += (p0.y + p1.y) * cr;
        }
        if (Math.abs(area2) > 1e-3) { cx /= (3 * area2); cy /= (3 * area2); }
        else { cx = pts.reduce((s, p) => s + p.x, 0) / pts.length; cy = pts.reduce((s, p) => s + p.y, 0) / pts.length; }
        const lblFs = it.labelSize || (it.districtRank === 'town' ? 15 : (it.districtRank === 'chome' ? 12 : 13));
        const lblCol = it.labelColor || (it.districtRank === 'town' ? '#9f1239' : (it.districtRank === 'chome' ? '#be185d' : '#475569'));
        const tx = createSvg('text', {
          'data-terrain-label': it.id, x: round1(cx), y: round1(cy),
          'text-anchor':'middle', 'dominant-baseline':'central',
          'font-size': lblFs, 'font-weight': 700, fill: lblCol,
          class:'map-halo-sm', 'pointer-events':'none',
          style: 'font-family:"hiragino-kaku-gothic-pron","Noto Sans JP",sans-serif;'
        });
        tx.textContent = it.name; tg.appendChild(tx);
      }
      g.appendChild(tg);
    } else if (type === 'image') {
      const sc = (it.scale ?? 100) / 100;
      const dw = (it.w || 400) * sc, dh = (it.h || 300) * sc;
      const ig = createSvg('g', {
        transform: `translate(${it.x || 0}, ${it.y || 0}) rotate(${it.rotate || 0})`,
        'data-point-id': it.id, 'data-id': it.id, 'data-lod': lod,
        class: 'selectable-item', style: `${visStyle}cursor:pointer`
      });
      ig.appendChild(createSvg('image', {
        href: it.dataUrl, x: -dw / 2, y: -dh / 2, width: dw, height: dh,
        opacity: (it.opacity ?? 100) / 100,
        style: isLiteMode() ? '' : `filter: saturate(${it.saturate ?? 100}%);`
      }));
      if (isSel) {
        ig.appendChild(createSvg('rect', {
          x: -dw / 2, y: -dh / 2, width: dw, height: dh,
          fill: 'rgba(79,70,229,0.06)', stroke: selCol,
          'stroke-width': 2 / state.zoom, 'stroke-dasharray': `${6 / state.zoom} ${3 / state.zoom}`,
          'pointer-events': 'none'
        }));
      }
      g.appendChild(ig);
    } else if (type === 'shape') {
      const pts = toArraySafe(it.points).filter(p => p && isFinite(p.x) && isFinite(p.y));
      const d = buildPathD(pts, !!it.curved, true); if (!d) return;
      const sw = Number(it.strokeWidth ?? 2);
      const sg = createSvg('g', { 'data-lod': lod, style: visStyle });
      sg.appendChild(createSvg('path', {
        d, 'data-shape-id': it.id,
        fill: it.fillColor || '#93c5fd',
        'fill-opacity': (it.fillOpacity ?? 60) / 100,
        stroke: isSel ? selCol : (it.color || '#2563eb'),
        'stroke-width': isSel ? Math.max(sw + 1.5, 2.5) : sw,
        'stroke-dasharray': it.dash || '',
        'stroke-linejoin': it.strokeJoin || 'round',
        'stroke-miterlimit': 10,
        'data-id': it.id, class: 'selectable-item', style: 'cursor:pointer'
      }));
      if (it.showLabel && it.name && pts.length >= 3) {
        const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
        const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
        const useHalo = it.halo !== false && (it.haloWidth ?? 3) > 0;
        const haloStyle = useHalo ? `paint-order:stroke fill;stroke:${it.haloColor || '#ffffff'};stroke-width:${it.haloWidth ?? 3}px;stroke-linejoin:round;stroke-linecap:round;` : '';
        const tx = createSvg('text', {
          'data-terrain-label': it.id,
          x: cx, y: cy, 'text-anchor': 'middle', 'dominant-baseline': 'central',
          'font-size': it.labelSize || 12, 'font-weight': 700,
          fill: it.labelColor || '#1e293b',
          style: `font-family:"hiragino-kaku-gothic-pron","Noto Sans JP",sans-serif;pointer-events:none;${haloStyle}`
        });
        tx.textContent = it.name; sg.appendChild(tx);
      }
      g.appendChild(sg);
    } else if (type === 'river') {
      const d = buildPathD(it.points, it.curved); if (!d) return;
      const rg = createSvg('g', { 'data-lod': lod, style: visStyle });
      rg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke: isSel ? selCol : (it.color||'#7cc7ed'), 'stroke-width': (it.width||6) + (isSel ? 3 : 0), 'stroke-linecap':'round', 'stroke-linejoin':'round' }));
      appendTextPath(defs, rg, it, d, -((it.width||6)*0.5 + 4), '#0369a1', visStyle, lod);
      rg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke:'transparent', 'stroke-width': Math.max(24, (it.width||6) + 16), 'data-id': it.id, class: 'selectable-item', 'pointer-events': 'all' }));
      g.appendChild(rg);
    } else if (type === 'boundary') {
      const d = buildPathD(it.points, it.curved); if (!d) return;
      const w = it.width || 2.5, bg = createSvg('g', { 'data-lod': lod, style: visStyle });
      if (isSel) bg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke: selCol, 'stroke-width': w + 5, opacity: 0.4, 'pointer-events': 'none' }));
      if (it.boundaryRank === 'town') {
        bg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke: '#ffffff', 'stroke-width': w + 2.2, opacity: 0.85, 'stroke-linecap':'round', 'stroke-linejoin':'round', 'pointer-events': 'none' }));
      }
      bg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke: it.color||'#94a3b8', 'stroke-width': w, 'stroke-dasharray': it.dash || '', 'stroke-linecap':'round', 'stroke-linejoin':'round', opacity: it.boundaryRank === 'chome' ? 0.85 : 1, 'data-id': it.id, class:'selectable-item', 'pointer-events': 'stroke', style: 'cursor:pointer' }));
      if (it.doubleLine) bg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke:'#ffffff', 'stroke-width': Math.max(1, w * 0.4), 'pointer-events': 'none' }));
      appendTextPath(defs, bg, it, d, 3.5, it.color || '#64748b', visStyle, lod);
      bg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke:'transparent', 'stroke-width': Math.max(28, w + 18), 'stroke-linecap':'round', 'stroke-linejoin':'round', 'data-id': it.id, class:'selectable-item', 'pointer-events': 'stroke', style: 'cursor:pointer' }));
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
        let curX = -totalW / 2; const by = -(fs * 1.35 + 10);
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
      if (it.isScaleBar) {
        const mpp = Number(state.metersPerPx) || 1;
        const sbMeters = Math.max(0.5, Number(it.scaleMeters) || 100);
        const sbGroup = createSvg('g', {
          transform: `translate(${it.x || 0}, ${it.y || 0}) rotate(${it.rotate || 0})`,
          'data-point-id': it.id, 'data-id': it.id, 'data-lod': lod,
          class: 'selectable-item', style: `${visStyle}cursor:pointer`
        });
        const built = buildScaleBarSvgGroup({
          meters: sbMeters,
          mpp,
          divisions: it.divisions || 4,
          barStyle: it.barStyle || 'striped',
          color: it.color || '#1e293b',
          fontSize: it.fontSize || 11,
          barHeight: it.barHeight || 7,
          showBg: it.showBg !== false,
          isSelected: isSel,
          selCol,
          zoom: state.zoom || 1,
          centered: true
        });
        sbGroup.appendChild(built);
        g.appendChild(sbGroup);
        return;
      }
      const sym = SYMBOLS.find(s => s.id === it.symbolId) || SYMBOLS[0];
      const sg = createSvg('g', { transform: `translate(${it.x}, ${it.y})`, 'data-point-id': it.id, 'data-id': it.id, 'data-lod': lod, class:'selectable-item', style: `${visStyle}cursor:pointer` });
      const sc = it.size || 1, fs = it.fontSize || 12, isPin = it.symbolId === 'map_pin', rot = it.rotate || 0;
      const ff = getFontFamily(it.fontId), fw = it.fontWeight || 600, col = it.color || '#1e293b';
      if (isSel) sg.appendChild(createSvg('circle', { cx:0, cy: isPin ? -11 * sc : 0, r:13 * sc, fill: 'rgba(79,70,229,0.12)', stroke: selCol, 'stroke-width':1.6, 'stroke-dasharray':'3 2' }));
      if (sym.isSign) {
        const num = (it.name || '').trim() || '1', signG = createSvg('g', { transform: `rotate(${rot}) scale(${sc})` }), numFs = num.length >= 3 ? 6.5 : 8;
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
      const inner = createSvg('g', { transform: it.italic ? 'skewX(-12)' : '' }), ff = getFontFamily(it.fontId);
      const txtStr = it.text || 'テキスト', sz = it.size || 16, isVert = !!it.vertical, align = it.align || 'center';
      const boxLen = getEffectiveTextBoxWidth(it);
      const rectW = isVert ? (sz + 14) : boxLen;
      const rectH = isVert ? boxLen : (sz + 14);
      let txX = 0, txY = 0, anchor = 'middle';
      if (isVert) {
        if (align === 'left') { txY = -rectH / 2 + 4; anchor = 'start'; }
        else if (align === 'right') { txY = rectH / 2 - 4; anchor = 'end'; }
      } else {
        if (align === 'left') { txX = -rectW / 2 + 4; anchor = 'start'; }
        else if (align === 'right') { txX = rectW / 2 - 4; anchor = 'end'; }
      }
      const useHalo = it.halo !== false && (it.haloWidth ?? 4) > 0;
      const haloStyle = useHalo ? `paint-order:stroke fill;stroke:${it.haloColor || '#ffffff'};stroke-width:${it.haloWidth ?? 4}px;stroke-linejoin:round;stroke-linecap:round;` : '';
      const vertStyle = isVert ? 'writing-mode:vertical-rl;text-orientation:upright;' : '';
      const txAttrs = { x: txX, y: txY, 'text-anchor': anchor, 'dominant-baseline': 'central', 'font-size': sz, 'font-weight': it.bold ? 700 : 400, 'font-style': it.italic ? 'italic' : 'normal', fill: it.color || '#1e293b', style: `font-family:${ff};${vertStyle}${haloStyle}` };
      if (align === 'justify' && txtStr.length >= 2) { txAttrs.textLength = Math.max(20, boxLen - 8); txAttrs.lengthAdjust = 'spacing'; }
      else txAttrs['letter-spacing'] = `${it.spacing || 0}px`;
      const tx = createSvg('text', txAttrs); tx.textContent = txtStr; inner.appendChild(tx); tg.appendChild(inner);
      tg.appendChild(createSvg('rect', { x: -rectW / 2, y: -rectH / 2, width: rectW, height: rectH, rx: 4, fill: isSel ? 'rgba(79,70,229,0.06)' : 'transparent', stroke: isSel ? selCol : 'none', 'stroke-width': 1.5, 'stroke-dasharray': isSel ? '4 2' : '' }));
      if (isSel && state.selectedIds.length === 1) {
        const hs = 9 / state.zoom;
        ['left', 'right'].forEach(side => {
          const hx = isVert ? 0 : (side === 'left' ? -rectW / 2 : rectW / 2);
          const hy = isVert ? (side === 'left' ? -rectH / 2 : rectH / 2) : 0;
          tg.appendChild(createSvg('rect', { x: hx - hs / 2, y: hy - hs / 2, width: hs, height: hs, rx: 1.5 / state.zoom, fill: '#10b981', stroke: '#ffffff', 'stroke-width': 1.8 / state.zoom, 'pointer-events': 'none' }));
        });
      }
      g.appendChild(tg);
    }
  });
}

export function renderDraftLayer() {
  const g = document.getElementById('layer-draft');
  if (!g) return;
  g.setAttribute('pointer-events', 'none');
  g.innerHTML = '';

  if (state.drawingPoints.length > 0) {
    const isPoly = isPolygonType(state.tool), curved = state.draft[state.tool]?.curved ?? true, z = state.zoom;
    if (state.drawingPoints.length >= 2) g.appendChild(createSvg('path', { d: buildPathD(state.drawingPoints, curved, isPoly), fill: isPoly ? 'rgba(79,70,229,0.18)' : 'none', stroke: '#4f46e5', 'stroke-width': 3 / z, 'pointer-events': 'none' }));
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
  const selPts = sel ? toArraySafe(sel.points) : [];
  if (state.tool === 'select' && state.selectedIds.length === 1 && sel && selPts.length >= 2) {
    if (state.vertexMode === 'shift') return;
    const pts = selPts, isPoly = isPolygonType(sel.type), z = state.zoom;
    if (state.vertexMode === 'add') {
      const np = findNearestOnItem(sel, state.mouseWorld);
      if (np && np.dist < 32 / z) g.appendChild(createSvg('circle', { cx: np.x, cy: np.y, r: 7 / z, fill: 'rgba(16,185,129,0.35)', stroke: '#059669', 'stroke-width': 2 / z, 'pointer-events': 'none' }));
    }
    if (state.vertexMode === 'curve' && sel.curved && state.selectedVertexIdx !== null && pts[state.selectedVertexIdx]) {
      const idx = state.selectedVertexIdx, p = pts[idx], { hIn, hOut } = getEffectiveHandles(pts, idx, isPoly);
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
      } else if (sel.type === 'road' || sel.type === 'rail') {
        const nTxt = createSvg('text', { x: p.x, y: p.y + 0.3 / z, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: isSelV ? '#ffffff' : '#1e3a8a', 'font-size': 7.5 / z, 'font-weight': 800, 'pointer-events': 'none' });
        nTxt.textContent = String(i + 1); vg.appendChild(nTxt);
      }
      g.appendChild(vg);
    });
  }

  if (state.snapTarget && (['rail','road','station','river','boundary'].includes(state.tool) || runtime.draggingVertex || (runtime.draggingItem && runtime.draggingItem.kind === 'point'))) {
    g.appendChild(createSvg('circle', { id: 'fastSnapCircle', cx:state.snapTarget.x, cy:state.snapTarget.y, r:9/state.zoom, fill:'rgba(16,185,129,0.2)', stroke:'#10b981', 'stroke-width':2.2/state.zoom, 'pointer-events':'none' }));
  }
}

function getContentBounds() {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const addPt = (x, y, pad = 60) => { minX = Math.min(minX, x - pad); minY = Math.min(minY, y - pad); maxX = Math.max(maxX, x + pad); maxY = Math.max(maxY, y + pad); };
  Object.values(state.items).forEach(it => {
    const pts = toArraySafe(it.points);
    if (pts.length) pts.forEach(p => { if (p && isFinite(p.x) && isFinite(p.y)) addPt(p.x, p.y, 70); });
    else if (it.type === 'image') {
      const sc = (it.scale ?? 100) / 100, hw = ((it.w || 400) * sc) / 2, hh = ((it.h || 300) * sc) / 2;
      addPt((it.x || 0) - hw, (it.y || 0) - hh, 20); addPt((it.x || 0) + hw, (it.y || 0) + hh, 20);
    } else if (typeof it.x === 'number' && typeof it.y === 'number') addPt(it.x, it.y, 90);
  });
  if (!isFinite(minX)) return { x: -300, y: -200, w: 800, h: 600 };
  return { x: minX, y: minY, w: Math.max(200, maxX - minX), h: Math.max(200, maxY - minY) };
}

export function exportMapImage() {
  if (state.isExporting) return;
  const btn = document.getElementById('exportImageBtn');
  state.isExporting = true; btn.disabled = true; btn.textContent = '画像を作成中...';
  const resetBtn = () => { state.isExporting = false; btn.disabled = false; btn.textContent = '画像をダウンロード'; };
  setTimeout(() => {
    try {
      const scope = document.getElementById('expScope').value, format = document.getElementById('expFormat').value;
      let scale = +document.getElementById('expScale').value || 2;
      const quality = (+document.getElementById('expQuality').value || 92) / 100;
      const hideGrid = document.getElementById('expHideGrid').checked, hideBase = document.getElementById('expHideBase').checked;
      const r = dom.svgEl.getBoundingClientRect();
      const box = scope === 'all' ? getContentBounds() : { x: -state.panX / state.zoom, y: -state.panY / state.zoom, w: r.width / state.zoom, h: r.height / state.zoom };
      const clone = dom.svgEl.cloneNode(true);
      clone.setAttribute('xmlns', svgNS); clone.setAttribute('width', Math.round(box.w)); clone.setAttribute('height', Math.round(box.h)); clone.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
      const cVp = clone.getElementById('viewport'); cVp.setAttribute('transform', '');
      const cGrid = clone.getElementById('gridRect'); if (cGrid && (hideGrid || !document.getElementById('gridToggle').checked)) cGrid.remove();
      const cBase = clone.getElementById('layer-baseimage'); if (cBase && hideBase) cBase.remove();
      const cDraft = clone.getElementById('layer-draft'); if (cDraft) cDraft.remove();
      const cAssist = clone.getElementById('layer-road-assist'); if (cAssist) cAssist.remove();
      clone.querySelectorAll('.road-crossing-pin').forEach(el => el.remove());
      cVp.insertBefore(createSvg('rect', { x: box.x - 100, y: box.y - 100, width: box.w + 200, height: box.h + 200, fill: MAPPLE_BG }), cVp.firstChild);

      // 書き出し画像に縮尺バーを焼き込む
      const incScale = document.getElementById('expIncludeScale')?.checked !== false;
      if (incScale) {
        const pos = document.getElementById('expScalePos')?.value || 'bl';
        const mpp = Number(state.metersPerPx) || 1;
        const targetBarW = Math.max(80, Math.min(box.w * 0.22, box.w * 0.35));
        let expMeters = state.scaleHud?.mode === 'fixed'
          ? Math.max(0.5, Number(state.scaleHud.fixedMeters) || 100)
          : pickNiceScaleMeters(targetBarW, 1, mpp);
        let barWorldW = expMeters / mpp;
        if (barWorldW > box.w * 0.45 || barWorldW < box.w * 0.06) {
          expMeters = pickNiceScaleMeters(targetBarW, 1, mpp);
          barWorldW = expMeters / mpp;
        }
        const uiUnit = Math.max(10, Math.min(box.w, box.h) * 0.02);
        const fs = round1(uiUnit * 0.95);
        const bh = round1(Math.max(5, uiUnit * 0.55));
        const padX = round1(uiUnit * 1.1);
        const padY = round1(uiUnit * 0.8);
        const cardW = barWorldW + padX * 2 + fs * 1.8;
        const cardH = bh + fs * 2.1 + padY * 1.6;
        const margin = round1(Math.max(14, Math.min(box.w, box.h) * 0.025));

        const sx = (pos === 'tr' || pos === 'br') ? (box.x + box.w - margin - cardW / 2) : (box.x + margin + cardW / 2);
        const sy = (pos === 'tl' || pos === 'tr') ? (box.y + margin + cardH / 2) : (box.y + box.h - margin - cardH / 2);

        const expBarWrap = createSvg('g', { id: 'export-scale-bar', transform: `translate(${round1(sx)}, ${round1(sy)})` });
        expBarWrap.appendChild(buildScaleBarSvgGroup({
          meters: expMeters,
          mpp,
          divisions: 4,
          barStyle: 'striped',
          color: '#0f172a',
          fontSize: fs,
          barHeight: bh,
          showBg: true,
          isSelected: false,
          selCol: '#4f46e5',
          zoom: 1,
          centered: true,
          subCaption: `1px = ${mpp}m`
        }));
        cVp.appendChild(expBarWrap);
      }

      const svgStr = new XMLSerializer().serializeToString(clone);
      if (format === 'svg') {
        const a = document.createElement('a'), blobUrl = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }));
        a.href = blobUrl; a.download = `${state.roomId}_map.svg`; a.click(); setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
        showToast('SVG画像を保存しました'); resetBtn(); return;
      }
      const maxDim = window.innerWidth < 768 ? 1600 : 3200;
      let outW = Math.max(1, Math.round(box.w * scale)), outH = Math.max(1, Math.round(box.h * scale)), capped = false;
      if (outW > maxDim || outH > maxDim) { const ratio = maxDim / Math.max(outW, outH); outW = Math.max(1, Math.round(outW * ratio)); outH = Math.max(1, Math.round(outH * ratio)); capped = true; }
      const img = new Image(), url = URL.createObjectURL(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        try {
          canvas.width = outW; canvas.height = outH;
          const ctx = canvas.getContext('2d'); ctx.fillStyle = MAPPLE_BG; ctx.fillRect(0, 0, outW, outH); ctx.drawImage(img, 0, 0, outW, outH);
          URL.revokeObjectURL(url);
          canvas.toBlob(blob => {
            canvas.width = 0; canvas.height = 0;
            if (!blob) { showToast('画像生成に失敗しました'); resetBtn(); return; }
            const a = document.createElement('a'), dlUrl = URL.createObjectURL(blob);
            a.href = dlUrl; a.download = `${state.roomId}_${outW}x${outH}.${format === 'jpeg' ? 'jpg' : 'png'}`; a.click();
            setTimeout(() => URL.revokeObjectURL(dlUrl), 3000);
            showToast(capped ? `安全サイズ(${outW}×${outH})で保存しました` : `${format.toUpperCase()}（${outW}×${outH}）を保存しました`); resetBtn();
          }, format === 'jpeg' ? 'image/jpeg' : 'image/png', quality);
        } catch (err) { canvas.width = 0; canvas.height = 0; URL.revokeObjectURL(url); showToast('メモリ不足のため保存できませんでした'); resetBtn(); }
      };
     img.onerror = () => { URL.revokeObjectURL(url); showToast('画像変換に失敗しました'); resetBtn(); };
      img.src = url;
    } catch (e) { showToast('画像書き出しでエラーが発生しました'); resetBtn(); }
  }, 50);
}

export function syncBaseObjImages() {
  if (!dom.svgEl) return;
  const imgLayer = dom.layers?.image || dom.svgEl.querySelector('#layer-image, [data-layer="image"]');
  const parent = imgLayer?.parentNode;
  if (!parent) return;

  let baseObjLayer = parent.querySelector('#layer-base-obj');
  if (!baseObjLayer) {
    baseObjLayer = createSvg('g', { id: 'layer-base-obj' });
    parent.insertBefore(baseObjLayer, parent.firstChild);
  }
  baseObjLayer.innerHTML = '';

  Object.values(state.items)
    .filter(it => it.type === 'image' && it.isBase && !isItemHidden(it))
    .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
    .forEach(it => {
      const node = imgLayer.querySelector(`[data-id="${it.id}"], [data-item-id="${it.id}"]`);
      if (node) baseObjLayer.appendChild(node);
    });
}


function buildScaleBarSvgGroup({
  meters = 100, mpp = 1, divisions = 4, barStyle = 'striped',
  color = '#1e293b', fontSize = 11, barHeight = 7,
  showBg = true, isSelected = false, selCol = '#4f46e5', zoom = 1,
  centered = true, subCaption = ''
}) {
  const safeMpp = Number(mpp) > 0 ? Number(mpp) : 1;
  const w = Math.max(12, meters / safeMpp);
  const divs = Math.max(1, Math.min(10, Math.round(Number(divisions) || 4)));
  const fs = Math.max(6, Number(fontSize) || 11);
  const bh = Math.max(3, Number(barHeight) || 7);
  const padX = Math.max(10, fs * 1.3);
  const padTop = Math.max(6, fs * 0.5);
  const padBot = subCaption ? (fs * 1.15 + 6) : Math.max(6, fs * 0.5);
  const totalW = w + padX * 2;
  const totalH = fs * 1.25 + bh + padTop + padBot;
  const x0 = centered ? -w / 2 : 0;
  const barY = centered ? (fs * 0.35) : (fs * 1.25);
  const boxX = x0 - padX;
  const boxY = barY - fs * 1.2 - padTop * 0.6;

  const wrap = createSvg('g');

  if (showBg) {
    wrap.appendChild(createSvg('rect', {
      x: boxX, y: boxY, width: totalW, height: totalH, rx: Math.max(4, fs * 0.4),
      fill: 'rgba(255,255,255,0.9)', stroke: '#cbd5e1', 'stroke-width': Math.max(0.8, bh * 0.14)
    }));
  } else {
    wrap.appendChild(createSvg('rect', {
      x: boxX, y: boxY, width: totalW, height: totalH, fill: 'transparent'
    }));
  }

  const sw = Math.max(1, bh * 0.18);
  if (barStyle === 'simple') {
    wrap.appendChild(createSvg('path', {
      d: `M ${x0} ${barY} L ${x0} ${barY + bh} L ${x0 + w} ${barY + bh} L ${x0 + w} ${barY}`,
      fill: 'none', stroke: color, 'stroke-width': Math.max(1.5, sw * 1.3), 'stroke-linecap': 'square'
    }));
    for (let i = 1; i < divs; i++) {
      const tx = x0 + (w * i) / divs;
      wrap.appendChild(createSvg('line', {
        x1: tx, y1: barY + bh * 0.35, x2: tx, y2: barY + bh,
        stroke: color, 'stroke-width': sw
      }));
    }
  } else if (barStyle === 'solid') {
    wrap.appendChild(createSvg('rect', {
      x: x0, y: barY, width: w, height: bh,
      fill: color, stroke: color, 'stroke-width': sw
    }));
  } else {
    // striped（地図帳・まっぷる風の白黒交互）
    const segW = w / divs;
    for (let i = 0; i < divs; i++) {
      wrap.appendChild(createSvg('rect', {
        x: x0 + i * segW, y: barY, width: segW, height: bh,
        fill: i % 2 === 0 ? color : '#ffffff',
        stroke: color, 'stroke-width': sw
      }));
    }
  }

  const lblY = barY - Math.max(3, fs * 0.35);
  const addLbl = (x, text, anchor = 'middle') => {
    const t = createSvg('text', {
      x, y: lblY, 'text-anchor': anchor, 'dominant-baseline': 'auto',
      'font-size': fs, 'font-weight': 700, fill: color,
      style: 'font-family:"Inter","Noto Sans JP",sans-serif;pointer-events:none;'
    });
    t.textContent = text;
    wrap.appendChild(t);
  };

  addLbl(x0, '0', 'middle');
  if (divs >= 2 && divs % 2 === 0 && w >= fs * 4.5) {
    addLbl(x0 + w / 2, formatMeters(meters / 2), 'middle');
  }
  addLbl(x0 + w, formatMeters(meters), 'middle');

  if (subCaption) {
    const sub = createSvg('text', {
      x: x0 + w / 2, y: barY + bh + fs * 0.95, 'text-anchor': 'middle',
      'font-size': Math.max(7, fs * 0.78), 'font-weight': 600, fill: '#64748b',
      style: 'font-family:"Inter","Noto Sans JP",sans-serif;pointer-events:none;'
    });
    sub.textContent = subCaption;
    wrap.appendChild(sub);
  }

  if (isSelected) {
    wrap.appendChild(createSvg('rect', {
      x: boxX - 2, y: boxY - 2, width: totalW + 4, height: totalH + 4, rx: 4,
      fill: 'rgba(79,70,229,0.06)', stroke: selCol,
      'stroke-width': 2 / Math.max(0.15, zoom),
      'stroke-dasharray': `${5 / Math.max(0.15, zoom)} ${3 / Math.max(0.15, zoom)}`,
      'pointer-events': 'none'
    }));
  }
  return wrap;
}

export function renderScaleHud() {
  const hud = document.getElementById('mapScaleHud');
  if (!hud) return;
  const isMobile = window.innerWidth < 768;
  const rp = document.getElementById('rightPanel');
  const rpOpen = !!(rp && !rp.classList.contains('hidden'));

  // スマホで設定パネルを「広げる」で展開中は、画面を広く見せるため縮尺バーを自動非表示
  if (!state.scaleHud || !state.scaleHud.visible || (isMobile && rpOpen && runtime.mobilePanelExpanded)) {
    hud.classList.add('hidden');
    return;
  }
  hud.classList.remove('hidden');

  // スマホ時は下部コントロールバー（および下パネル）のすぐ上に自動連動配置
  if (isMobile) {
    const ctrlBar = document.getElementById('bottomControlBar');
    const toggleBtn = document.getElementById('toggleRightPanelBtn');
    const ctrlH = ctrlBar ? ctrlBar.offsetHeight : 0;
    const toggleH = (toggleBtn && !toggleBtn.classList.contains('hidden')) ? toggleBtn.offsetHeight : 0;
    const offsetBottom = Math.max(ctrlH, toggleH, 36) + 14;
    hud.style.bottom = `${offsetBottom}px`;
  } else {
    hud.style.bottom = '';
  }

  const mpp = Number(state.metersPerPx) || 1;
  const z = Math.max(0.05, Number(state.zoom) || 1);
  let meters;
  let barPx;
  let clampedNote = '';

  if (state.scaleHud.mode === 'fixed') {
    meters = Math.max(0.5, Number(state.scaleHud.fixedMeters) || 100);
    barPx = (meters / mpp) * z;
    if (barPx < 20) {
      clampedNote = '拡大で実寸表示';
      barPx = 20;
    } else if (barPx > 220) {
      clampedNote = '縮小で実寸表示';
      barPx = 220;
    }
  } else {
    meters = pickNiceScaleMeters(108, z, mpp);
    barPx = Math.max(24, Math.min(220, (meters / mpp) * z));
  }

  const labelEl = document.getElementById('scaleHudLabels');
  const barEl = document.getElementById('scaleHudBar');
  const metaEl = document.getElementById('scaleHudMeta');
  if (!labelEl || !barEl || !metaEl) return;

  const midLabel = barPx >= 75 ? `<span>${formatMeters(meters / 2)}</span>` : '';
  labelEl.style.width = `${Math.round(barPx)}px`;
  labelEl.innerHTML = `<span>0</span>${midLabel}<span>${formatMeters(meters)}</span>`;

  barEl.style.width = `${Math.round(barPx)}px`;
  barEl.innerHTML = `
    <span class="flex-1 h-full bg-slate-800"></span>
    <span class="flex-1 h-full bg-white"></span>
    <span class="flex-1 h-full bg-slate-800"></span>
    <span class="flex-1 h-full bg-white"></span>`;

  const worldPx = round1(meters / mpp);
  const modeTxt = state.scaleHud.mode === 'fixed' ? '固定' : '自動';
  const unitHint = state.unitMode === 'px' ? `${worldPx}px` : `1px=${mpp}m`;
  metaEl.textContent = clampedNote ? `${unitHint} (${clampedNote})` : `${unitHint}・${modeTxt}`;
}
