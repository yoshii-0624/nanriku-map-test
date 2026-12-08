import { SYMBOLS, TERRAIN_TYPES, getFontFamily } from "./symbols.js";
import {
  MAPPLE_BG, svgNS, state, runtime, dom,
  createSvg, showToast, isItemSelected, isLodVisible,
  normalizeLayerOrder, getStationBadges, getEffectiveTextBoxWidth
} from "./state.js";
import { buildPathD, getEffectiveHandles, findNearestOnItem } from "./geometry.js";

export function updateViewport() {
  dom.viewportEl.setAttribute('transform', `translate(${state.panX}, ${state.panY}) scale(${state.zoom})`);
  const zLbl = document.getElementById('zoomLabel');
  if (zLbl) zLbl.textContent = `${Math.round(state.zoom * 100)}%`;
  updateLodVisibility();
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
  tp.textContent = it.name; tx.appendChild(tp); parent.appendChild(tx);
}

export function renderAll() {
  renderBaseImages(); renderLayer('terrain'); renderLayer('river'); renderLayer('boundary');
  renderRoads(); renderRails(); renderLayer('station'); renderLayer('symbol'); renderLayer('text');
  renderDraftLayer(); updateLodVisibility();
}

function fastUpdateSingleItem(it) {
  if (!it || typeof it !== 'object') return;
  if (Array.isArray(it.points)) {
    const isPoly = it.type === 'terrain', newD = buildPathD(it.points, !!it.curved, isPoly);
    document.querySelectorAll(`[data-shape-id="${it.id}"]`).forEach(el => el.setAttribute('d', newD));
    if (isPoly && it.name && it.points.length >= 3) {
      const lbl = document.querySelector(`[data-terrain-label="${it.id}"]`);
      if (lbl) {
        const cx = it.points.reduce((s, p) => s + p.x, 0) / it.points.length;
        const cy = it.points.reduce((s, p) => s + p.y, 0) / it.points.length;
        lbl.setAttribute('x', cx); lbl.setAttribute('y', cy);
      }
    }
    if (runtime.draggingVertex && runtime.draggingVertex.id === it.id) {
      const idx = runtime.draggingVertex.index, p = it.points[idx];
      if (p) document.querySelectorAll(`[data-v-circle="${idx}"]`).forEach(c => { c.setAttribute('cx', p.x); c.setAttribute('cy', p.y); });
      updateSnapCircleFast();
    } else if (runtime.draggingHandle && runtime.draggingHandle.id === it.id) {
      updateSelectedVertexHandlesFast(it, runtime.draggingHandle.index);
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

export function renderRoads() {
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

export function renderRails() {
  const g = document.getElementById('layer-rail');
  g.innerHTML = ''; g.style.display = state.layers.rail ? '' : 'none';
  const defs = createSvg('defs'), gHalo = createSvg('g'), gMain = createSvg('g'), gL = createSvg('g'), gHit = createSvg('g');
  Object.values(state.items).filter(it => it.type === 'rail').sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0)).forEach(it => {
    const d = buildPathD(it.points, it.curved), w = Math.max(0.1, Number(it.width ?? 5)), isSel = isItemSelected(it.id), lod = it.lod || 'wide';
    const visStyle = isLodVisible(lod) ? '' : 'display:none;', col = it.color || '#1e293b';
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

export function renderLayer(type) {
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
      const d = buildPathD(it.points, it.curved), rg = createSvg('g', { 'data-lod': lod, style: visStyle });
      rg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke: isSel ? selCol : (it.color||'#7cc7ed'), 'stroke-width': (it.width||6) + (isSel ? 3 : 0), 'stroke-linecap':'round', 'stroke-linejoin':'round' }));
      appendTextPath(defs, rg, it, d, -((it.width||6)*0.5 + 4), '#0369a1', visStyle, lod);
      rg.appendChild(createSvg('path', { d, fill:'none', 'data-shape-id': it.id, stroke:'transparent', 'stroke-width': Math.max(24, (it.width||6) + 16), 'data-id': it.id, class: 'selectable-item', 'pointer-events': 'all' }));
      g.appendChild(rg);
    } else if (type === 'boundary') {
      const d = buildPathD(it.points, it.curved), w = it.width || 2.5, bg = createSvg('g', { 'data-lod': lod, style: visStyle });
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
      const tg = createSvg('g', { transform: `translate(${it.x}, ${it.y}) rotate(${it.rotate || 0})`, 'data-point-id': it.id, 'data-id': it.id, 'data-lod': lod, class:'selectable-item', style
