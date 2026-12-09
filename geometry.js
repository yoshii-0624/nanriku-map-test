import { state, runtime, hooks, uid, round1, showToast, isPolygonType } from "./state.js";

export function getAutoHandles(pts, i, closed = false) {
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

export function getEffectiveHandles(pts, i, closed = false) {
  const auto = getAutoHandles(pts, i, closed), p = pts[i];
  return { hIn: p.hIn ? { x: p.hIn.x, y: p.hIn.y } : auto.hIn, hOut: p.hOut ? { x: p.hOut.x, y: p.hOut.y } : auto.hOut };
}

export function buildPathD(pts, curved = true, closed = false) {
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

export function createShapePoints(shapeType, cx, cy, w = 100, h = 70) {
  const hw = w / 2, hh = h / 2;
  const pt = (x, y) => ({ x: round1(cx + x), y: round1(cy + y) });
  if (shapeType === 'circle') {
    const pts = [];
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8;
      pts.push(pt(Math.cos(a) * hw, Math.sin(a) * hh));
    }
    return { points: pts, curved: true };
  }
  if (shapeType === 'triangle') {
    return { points: [pt(0, -hh), pt(hw, hh), pt(-hw, hh)], curved: false };
  }
  if (shapeType === 'diamond') {
    return { points: [pt(0, -hh), pt(hw, 0), pt(0, hh), pt(-hw, 0)], curved: false };
  }
  if (shapeType === 'hexagon') {
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6 - Math.PI / 2;
      pts.push(pt(Math.cos(a) * hw, Math.sin(a) * hh));
    }
    return { points: pts, curved: false };
  }
  if (shapeType === 'star') {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const a = (Math.PI * 2 * i) / 10 - Math.PI / 2;
      const r = i % 2 === 0 ? 1 : 0.42;
      pts.push(pt(Math.cos(a) * hw * r, Math.sin(a) * hh * r));
    }
    return { points: pts, curved: false };
  }
  if (shapeType === 'arrow') {
    return {
      points: [
        pt(-hw, -hh * 0.35), pt(hw * 0.15, -hh * 0.35), pt(hw * 0.15, -hh),
        pt(hw, 0), pt(hw * 0.15, hh), pt(hw * 0.15, hh * 0.35), pt(-hw, hh * 0.35)
      ],
      curved: false
    };
  }
  // rect
  return { points: [pt(-hw, -hh), pt(hw, -hh), pt(hw, hh), pt(-hw, hh)], curved: false };
}

export function sampleCurveWithSegs(pts, curved, closed = false, steps = 8) {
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

export function nearestPointOnSegment(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { x: a.x, y: a.y, dist: Math.hypot(p.x - a.x, p.y - a.y) };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const x = a.x + t * dx, y = a.y + t * dy;
  return { x, y, dist: Math.hypot(p.x - x, p.y - y) };
}

export function findNearestOnItem(item, worldPt) {
  const isPoly = isPolygonType(item.type);
  const segs = sampleCurveWithSegs(item.points, !!item.curved, isPoly, 8);
  let best = null;
  for (const s of segs) {
    const np = nearestPointOnSegment(worldPt, s.a, s.b);
    if (!best || np.dist < best.dist) best = { x: np.x, y: np.y, dist: np.dist, segIdx: s.segIdx };
  }
  return best;
}

export function isNearBBox(pts, worldPt, pad) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  return worldPt.x >= minX - pad && worldPt.x <= maxX + pad && worldPt.y >= minY - pad && worldPt.y <= maxY + pad;
}

export function findSnapPoint(worldPt, excludeId = null, tight = false) {
  if (!state.snapEnabled || runtime.shiftPressed) return null;
  const threshold = (tight ? 11 : 16) / state.zoom, bboxPad = threshold + 60;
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

export function mergeOverlappingTerrains(targetItem) {
  if (typeof turf === 'undefined') return;
  const sameType = Object.values(state.items).filter(it => it.type === 'terrain' && it.terrainType === targetItem.terrainType && it.id !== targetItem.id);
  if (!sameType.length) return;
  let current = ringsToTurfPoly(targetItem.rings || [targetItem.points]);
  const mergedIds = [];
  for (const other of sameType) {
    try {
      const of = ringsToTurfPoly(other.rings || [other.points]);
      if (!turf.booleanDisjoint(current, of)) {
        const u = turf.union(turf.featureCollection([current, of]));
        if (u) { current = u; mergedIds.push(other.id); }
      }
    } catch (e) {}
  }
  if (mergedIds.length) {
    const list = turfGeomToRingsList(current.geometry);
    hooks.deleteItemsBatch([targetItem.id, ...mergedIds]);
    list.forEach(rings => hooks.saveItem({
      id: uid('ter'), type: 'terrain', terrainType: targetItem.terrainType,
      name: targetItem.name || '', curved: !!targetItem.curved, lod: targetItem.lod || 'wide',
      points: rings[0], rings
    }));
    showToast(`重なった地形を${mergedIds.length + 1}個合体しました`);
  }
}
