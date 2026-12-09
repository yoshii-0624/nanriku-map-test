import { TERRAIN_TYPES } from "./symbols.js";
import {
  RAIL_STYLES, ROAD_PRESETS, state, dom, hooks,
  uid, esc, round1, showToast, normalizeHex, getRailStylePatch, createSvg
} from "./state.js";
import { saveItemsBatch } from "./storage.js";
import { renderAll } from "./render.js";

let parsedSvg = null; // { viewBox: {x,y,w,h}, elements: [...] }
let importRules = [];
let hoveredRuleId = null;

// ==================== 2D行列変換（Google図形描画のtransform対応） ====================
const IDENTITY = [1, 0, 0, 1, 0, 0];

function mulMat(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
  ];
}

function applyMat(m, x, y) {
  return { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
}

function parseTransform(str) {
  if (!str) return IDENTITY;
  let m = IDENTITY;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]+)\)/g;
  let match;
  while ((match = re.exec(str)) !== null) {
    const fn = match[1];
    const nums = match[2].trim().split(/[\s,]+/).map(Number).filter(n => !isNaN(n));
    let cur = IDENTITY;
    if (fn === 'matrix' && nums.length === 6) cur = nums;
    else if (fn === 'translate') cur = [1, 0, 0, 1, nums[0] || 0, nums[1] || 0];
    else if (fn === 'scale') cur = [nums[0] ?? 1, 0, 0, nums[1] ?? (nums[0] ?? 1), 0, 0];
    else if (fn === 'rotate') {
      const a = (nums[0] || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
      if (nums.length === 3) {
        const cx = nums[1], cy = nums[2];
        cur = mulMat(mulMat([1, 0, 0, 1, cx, cy], [c, s, -s, c, 0, 0]), [1, 0, 0, 1, -cx, -cy]);
      } else cur = [c, s, -s, c, 0, 0];
    } else if (fn === 'skewX') cur = [1, 0, Math.tan((nums[0] || 0) * Math.PI / 180), 1, 0, 0];
    else if (fn === 'skewY') cur = [1, Math.tan((nums[0] || 0) * Math.PI / 180), 0, 1, 0, 0];
    m = mulMat(m, cur);
  }
  return m;
}

// ==================== 色パース・色距離 ====================
function parseCssColor(raw) {
  if (!raw || raw === 'none' || raw === 'transparent') return null;
  const s = String(raw).trim();
  if (s.startsWith('#')) return normalizeHex(s);
  const rgb = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (rgb) {
    if (rgb[4] !== undefined && parseFloat(rgb[4]) === 0) return null;
    const toHex = n => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, '0');
    return `#${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`;
  }
  const named = { black:'#000000', white:'#ffffff', red:'#ff0000', green:'#008000', blue:'#0000ff', yellow:'#ffff00', gray:'#808080', grey:'#808080', orange:'#ffa500', purple:'#800080', cyan:'#00ffff', magenta:'#ff00ff' };
  return named[s.toLowerCase()] || null;
}

function hexToRgb(hex) {
  const n = normalizeHex(hex);
  if (!n) return [0, 0, 0];
  return [parseInt(n.slice(1, 3), 16), parseInt(n.slice(3, 5), 16), parseInt(n.slice(5, 7), 16)];
}

function colorDist(hex1, hex2) {
  if (!hex1 || !hex2) return 999;
  const [r1, g1, b1] = hexToRgb(hex1), [r2, g2, b2] = hexToRgb(hex2);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

// ==================== SVG Path d属性パーサー ====================
function parseSvgPathToSubpaths(dStr) {
  const tokens = (dStr || '').match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return [];
  const subpaths = [];
  let curPts = [], closed = false;
  let cx = 0, cy = 0, sx = 0, sy = 0, lastCpX = 0, lastCpY = 0, lastCmd = '';
  let i = 0;

  const flush = () => {
    if (curPts.length >= 2) subpaths.push({ points: curPts, closed });
    curPts = []; closed = false;
  };
  const nextNum = () => parseFloat(tokens[i++]);
  const isCmd = t => /^[a-zA-Z]$/.test(t);

  while (i < tokens.length) {
    let cmd = tokens[i];
    if (isCmd(cmd)) { i++; } else { cmd = lastCmd; }
    if (!cmd) break;

    if (cmd === 'M' || cmd === 'm') {
      flush();
      const x = nextNum(), y = nextNum();
      cx = cmd === 'm' ? cx + x : x;
      cy = cmd === 'm' ? cy + y : y;
      sx = cx; sy = cy;
      curPts.push({ x: cx, y: cy });
      lastCmd = cmd === 'm' ? 'l' : 'L';
    } else if (cmd === 'L' || cmd === 'l') {
      const x = nextNum(), y = nextNum();
      cx = cmd === 'l' ? cx + x : x;
      cy = cmd === 'l' ? cy + y : y;
      curPts.push({ x: cx, y: cy });
      lastCmd = cmd;
    } else if (cmd === 'H' || cmd === 'h') {
      const x = nextNum();
      cx = cmd === 'h' ? cx + x : x;
      curPts.push({ x: cx, y: cy });
      lastCmd = cmd;
    } else if (cmd === 'V' || cmd === 'v') {
      const y = nextNum();
      cy = cmd === 'v' ? cy + y : y;
      curPts.push({ x: cx, y: cy });
      lastCmd = cmd;
    } else if (cmd === 'C' || cmd === 'c') {
      const x1 = nextNum(), y1 = nextNum(), x2 = nextNum(), y2 = nextNum(), x = nextNum(), y = nextNum();
      const p0x = cx, p0y = cy;
      const c1x = cmd === 'c' ? cx + x1 : x1, c1y = cmd === 'c' ? cy + y1 : y1;
      const c2x = cmd === 'c' ? cx + x2 : x2, c2y = cmd === 'c' ? cy + y2 : y2;
      const p3x = cmd === 'c' ? cx + x : x,   p3y = cmd === 'c' ? cy + y : y;
      for (let s = 1; s <= 4; s++) {
        const t = s / 4, mt = 1 - t;
        curPts.push({
          x: mt*mt*mt*p0x + 3*mt*mt*t*c1x + 3*mt*t*t*c2x + t*t*t*p3x,
          y: mt*mt*mt*p0y + 3*mt*mt*t*c1y + 3*mt*t*t*c2y + t*t*t*p3y
        });
      }
      lastCpX = c2x; lastCpY = c2y; cx = p3x; cy = p3y; lastCmd = cmd;
    } else if (cmd === 'S' || cmd === 's') {
      const x2 = nextNum(), y2 = nextNum(), x = nextNum(), y = nextNum();
      const p0x = cx, p0y = cy;
      const c1x = (/[CcSs]/.test(lastCmd)) ? 2 * cx - lastCpX : cx;
      const c1y = (/[CcSs]/.test(lastCmd)) ? 2 * cy - lastCpY : cy;
      const c2x = cmd === 's' ? cx + x2 : x2, c2y = cmd === 's' ? cy + y2 : y2;
      const p3x = cmd === 's' ? cx + x : x,   p3y = cmd === 's' ? cy + y : y;
      for (let s = 1; s <= 4; s++) {
        const t = s / 4, mt = 1 - t;
        curPts.push({
          x: mt*mt*mt*p0x + 3*mt*mt*t*c1x + 3*mt*t*t*c2x + t*t*t*p3x,
          y: mt*mt*mt*p0y + 3*mt*mt*t*c1y + 3*mt*t*t*c2y + t*t*t*p3y
        });
      }
      lastCpX = c2x; lastCpY = c2y; cx = p3x; cy = p3y; lastCmd = cmd;
    } else if (cmd === 'Q' || cmd === 'q') {
      const x1 = nextNum(), y1 = nextNum(), x = nextNum(), y = nextNum();
      const p0x = cx, p0y = cy;
      const c1x = cmd === 'q' ? cx + x1 : x1, c1y = cmd === 'q' ? cy + y1 : y1;
      const p2x = cmd === 'q' ? cx + x : x,   p2y = cmd === 'q' ? cy + y : y;
      for (let s = 1; s <= 4; s++) {
        const t = s / 4, mt = 1 - t;
        curPts.push({
          x: mt*mt*p0x + 2*mt*t*c1x + t*t*p2x,
          y: mt*mt*p0y + 2*mt*t*c1y + t*t*p2y
        });
      }
      lastCpX = c1x; lastCpY = c1y; cx = p2x; cy = p2y; lastCmd = cmd;
    } else if (cmd === 'T' || cmd === 't') {
      const x = nextNum(), y = nextNum();
      const p0x = cx, p0y = cy;
      const c1x = (/[QqTt]/.test(lastCmd)) ? 2 * cx - lastCpX : cx;
      const c1y = (/[QqTt]/.test(lastCmd)) ? 2 * cy - lastCpY : cy;
      const p2x = cmd === 't' ? cx + x : x, p2y = cmd === 't' ? cy + y : y;
      for (let s = 1; s <= 4; s++) {
        const t = s / 4, mt = 1 - t;
        curPts.push({ x: mt*mt*p0x + 2*mt*t*c1x + t*t*p2x, y: mt*mt*p0y + 2*mt*t*c1y + t*t*p2y });
      }
      lastCpX = c1x; lastCpY = c1y; cx = p2x; cy = p2y; lastCmd = cmd;
    } else if (cmd === 'A' || cmd === 'a') {
      nextNum(); nextNum(); nextNum(); nextNum(); nextNum();
      const x = nextNum(), y = nextNum();
      cx = cmd === 'a' ? cx + x : x;
      cy = cmd === 'a' ? cy + y : y;
      curPts.push({ x: cx, y: cy });
      lastCmd = cmd;
    } else if (cmd === 'Z' || cmd === 'z') {
      closed = true; cx = sx; cy = sy;
      flush();
      lastCmd = '';
    } else {
      break;
    }
  }
  flush();
  return subpaths;
}

function getStyleProp(el, prop, inherited) {
  const inline = el.getAttribute('style') || '';
  const m = inline.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i'));
  if (m) return m[1].trim();
  const attr = el.getAttribute(prop);
  if (attr !== null && attr !== '') return attr.trim();
  return inherited[prop];
}

function simplifyPoints(pts, tol = 0.8) {
  if (pts.length <= 2) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y) >= tol || i === pts.length - 1) {
      out.push(pts[i]);
    }
  }
  return out;
}

// ==================== SVGドキュメント解析 ====================
function parseSvgText(svgText) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, 'image/svg+xml');
  const root = doc.querySelector('svg');
  if (!root) throw new Error('SVGタグが見つかりません');

  let vbX = 0, vbY = 0, vbW = 960, vbH = 720;
  const vbAttr = root.getAttribute('viewBox');
  if (vbAttr) {
    const nums = vbAttr.trim().split(/[\s,]+/).map(Number);
    if (nums.length === 4 && nums[2] > 0 && nums[3] > 0) [vbX, vbY, vbW, vbH] = nums;
  } else {
    vbW = parseFloat(root.getAttribute('width')) || 960;
    vbH = parseFloat(root.getAttribute('height')) || 720;
  }

  const elements = [];

  function walk(node, mat, inherited) {
    if (node.nodeType !== 1) return;
    const tag = node.tagName.toLowerCase();
    if (['defs', 'clippath', 'mask', 'style', 'title', 'desc', 'metadata'].includes(tag)) return;

    const nextMat = mulMat(mat, parseTransform(node.getAttribute('transform')));
    const nextInh = {
      fill: getStyleProp(node, 'fill', inherited),
      stroke: getStyleProp(node, 'stroke', inherited),
      'stroke-width': getStyleProp(node, 'stroke-width', inherited),
      'stroke-dasharray': getStyleProp(node, 'stroke-dasharray', inherited),
      'fill-opacity': getStyleProp(node, 'fill-opacity', inherited),
      opacity: getStyleProp(node, 'opacity', inherited),
      'font-size': getStyleProp(node, 'font-size', inherited)
    };

    const op = parseFloat(nextInh.opacity);
    if (!isNaN(op) && op <= 0.01) return;

    const fillOp = parseFloat(nextInh['fill-opacity']);
    const fillHex = (isNaN(fillOp) || fillOp > 0.01) ? parseCssColor(nextInh.fill) : null;
    const strokeHex = parseCssColor(nextInh.stroke);
    const scaleApprox = Math.hypot(nextMat[0], nextMat[1]) || 1;
    const strokeWidth = Math.max(0.5, (parseFloat(nextInh['stroke-width']) || 1) * scaleApprox);
    const dash = (nextInh['stroke-dasharray'] && nextInh['stroke-dasharray'] !== 'none') ? nextInh['stroke-dasharray'].replace(/,/g, ' ') : '';

    const pushShape = (rawPts, closed) => {
      const tPts = simplifyPoints(rawPts.map(p => applyMat(nextMat, p.x, p.y)));
      if (tPts.length < 2) return;
      if (!fillHex && !strokeHex) return;

      // 背景全面の白い枠などを自動除外
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      tPts.forEach(p => { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); });
      const bw = maxX - minX, bh = maxY - minY;
      if (closed && fillHex === '#ffffff' && !strokeHex && bw > vbW * 0.9 && bh > vbH * 0.9) return;

      const isPoly = (closed || tPts.length >= 3) && !!fillHex;
      if (isPoly && tPts.length >= 3) {
        elements.push({
          uid: `e_${elements.length}`,
          kind: 'polygon',
          points: tPts,
          fill: fillHex,
          stroke: strokeHex || fillHex,
          strokeWidth: strokeHex ? strokeWidth : 0,
          fillOpacity: isNaN(fillOp) ? 85 : Math.round(fillOp * 100),
          dash,
          primaryColor: fillHex
        });
      } else if (strokeHex) {
        elements.push({
          uid: `e_${elements.length}`,
          kind: 'line',
          points: tPts,
          stroke: strokeHex,
          strokeWidth,
          dash,
          primaryColor: strokeHex
        });
      }
    };

    if (tag === 'path') {
      const subpaths = parseSvgPathToSubpaths(node.getAttribute('d'));
      subpaths.forEach(sp => pushShape(sp.points, sp.closed));
    } else if (tag === 'line') {
      pushShape([
        { x: parseFloat(node.getAttribute('x1')) || 0, y: parseFloat(node.getAttribute('y1')) || 0 },
        { x: parseFloat(node.getAttribute('x2')) || 0, y: parseFloat(node.getAttribute('y2')) || 0 }
      ], false);
    } else if (tag === 'polyline' || tag === 'polygon') {
      const nums = (node.getAttribute('points') || '').trim().split(/[\s,]+/).map(Number);
      const pts = [];
      for (let k = 0; k + 1 < nums.length; k += 2) pts.push({ x: nums[k], y: nums[k + 1] });
      pushShape(pts, tag === 'polygon');
    } else if (tag === 'rect') {
      const x = parseFloat(node.getAttribute('x')) || 0, y = parseFloat(node.getAttribute('y')) || 0;
      const w = parseFloat(node.getAttribute('width')) || 0, h = parseFloat(node.getAttribute('height')) || 0;
      if (w > 0 && h > 0) pushShape([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true);
    } else if (tag === 'circle' || tag === 'ellipse') {
      const cx = parseFloat(node.getAttribute('cx')) || 0, cy = parseFloat(node.getAttribute('cy')) || 0;
      const rx = parseFloat(node.getAttribute(tag === 'circle' ? 'r' : 'rx')) || 0;
      const ry = parseFloat(node.getAttribute(tag === 'circle' ? 'r' : 'ry')) || 0;
      if (rx > 0 && ry > 0) {
        const pts = [];
        for (let k = 0; k < 12; k++) {
          const a = (Math.PI * 2 * k) / 12;
          pts.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
        }
        pushShape(pts, true);
      }
    } else if (tag === 'text') {
      const txt = (node.textContent || '').trim();
      if (txt) {
        const p = applyMat(nextMat, parseFloat(node.getAttribute('x')) || 0, parseFloat(node.getAttribute('y')) || 0);
        const col = fillHex || strokeHex || '#1e293b';
        const fs = Math.max(8, Math.round((parseFloat(nextInh['font-size']) || 14) * scaleApprox));
        elements.push({
          uid: `e_${elements.length}`,
          kind: 'text',
          x: p.x, y: p.y,
          text: txt,
          fontSize: fs,
          fill: col,
          primaryColor: col
        });
      }
      return;
    }

    Array.from(node.children).forEach(ch => walk(ch, nextMat, nextInh));
  }

  walk(root, IDENTITY, { fill: '#000000', stroke: 'none', 'stroke-width': '1', 'stroke-dasharray': '', 'fill-opacity': '1', opacity: '1', 'font-size': '14' });
  return { viewBox: { x: vbX, y: vbY, w: vbW, h: vbH }, elements };
}

// ==================== ルールマッチング ====================
function matchRuleForElement(el) {
  for (const r of importRules) {
    if (r.targetKind !== 'any' && r.targetKind !== el.kind) continue;
    const dist = colorDist(el.primaryColor, r.color);
    if (dist <= (r.tolerance ?? 12)) return r;
  }
  return null;
}

// ==================== プレビュー＆UI描画 ====================
function renderPreview() {
  const svg = document.getElementById('svgImportPreview');
  if (!svg || !parsedSvg) return;
  const { x, y, w, h } = parsedSvg.viewBox;
  svg.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
  svg.innerHTML = '';
  svg.appendChild(createSvg('rect', { x, y, width: w, height: h, fill: '#faf9f5' }));

  parsedSvg.elements.forEach(el => {
    const matched = matchRuleForElement(el);
    const isHl = hoveredRuleId && matched && matched.id === hoveredRuleId;
    const op = hoveredRuleId ? (isHl ? 1 : 0.22) : 0.95;

    let node;
    if (el.kind === 'line') {
      const d = el.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
      node = createSvg('path', {
        d, fill: 'none', stroke: el.stroke,
        'stroke-width': Math.max(w / 220, el.strokeWidth) * (isHl ? 1.8 : 1),
        'stroke-dasharray': el.dash || '',
        'stroke-linecap': 'round', opacity: op,
        style: 'cursor:crosshair'
      });
    } else if (el.kind === 'polygon') {
      const d = el.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') + ' Z';
      node = createSvg('path', {
        d, fill: el.fill, 'fill-opacity': (el.fillOpacity ?? 80) / 100,
        stroke: isHl ? '#4f46e5' : (el.strokeWidth > 0 ? el.stroke : 'none'),
        'stroke-width': isHl ? Math.max(w / 180, 3) : el.strokeWidth,
        opacity: op, style: 'cursor:crosshair'
      });
    } else {
      node = createSvg('text', {
        x: el.x, y: el.y, fill: el.fill, 'font-size': el.fontSize,
        opacity: op, style: 'cursor:crosshair;font-family:sans-serif;font-weight:700;'
      });
      node.textContent = el.text;
    }

    node.onclick = e => {
      e.stopPropagation();
      pickElementIntoRuleForm(el);
    };
    svg.appendChild(node);
  });
}

function pickElementIntoRuleForm(el) {
  const col = el.primaryColor || '#1e293b';
  const colPicker = document.getElementById('svgRuleColor');
  const colHex = document.getElementById('svgRuleColorHex');
  const kindSel = document.getElementById('svgRuleTargetKind');
  const destSel = document.getElementById('svgRuleDestType');
  if (colPicker) colPicker.value = col;
  if (colHex) colHex.value = col.toUpperCase();
  if (kindSel) kindSel.value = el.kind;
  if (destSel) {
    if (el.kind === 'line') destSel.value = 'rail';
    else if (el.kind === 'polygon') destSel.value = 'shape';
    else if (el.kind === 'text') destSel.value = 'text';
    updateRuleSubOptions();
  }
  showToast(`スポイト取得: ${col.toUpperCase()}（${{line:'線',polygon:'塗り',text:'文字'}[el.kind]}）`);
}

function renderDetectedColorPalette() {
  const box = document.getElementById('svgDetectedColors');
  if (!box || !parsedSvg) return;
  const counts = {};
  parsedSvg.elements.forEach(el => {
    const key = `${el.kind}|${el.primaryColor}`;
    if (!counts[key]) counts[key] = { kind: el.kind, color: el.primaryColor, count: 0, sample: el };
    counts[key].count++;
  });
  const sorted = Object.values(counts).sort((a, b) => b.count - a.count).slice(0, 24);
  box.innerHTML = '';
  sorted.forEach(c => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 bg-white hover:border-indigo-400 text-[10px]';
    btn.title = `${c.color.toUpperCase()} (${c.count}個) をスポイト選択`;
    btn.innerHTML = `<span class="w-3 h-3 rounded-sm border border-slate-300 shrink-0" style="background:${c.color}"></span><span class="text-slate-600">${{line:'線',polygon:'塗',text:'字'}[c.kind]}×${c.count}</span>`;
    btn.onclick = () => pickElementIntoRuleForm(c.sample);
    box.appendChild(btn);
  });
}

function updateRuleSubOptions() {
  const dest = document.getElementById('svgRuleDestType')?.value;
  document.getElementById('svgRuleRailSub')?.classList.toggle('hidden', dest !== 'rail');
  document.getElementById('svgRuleRoadSub')?.classList.toggle('hidden', dest !== 'road');
  document.getElementById('svgRuleTerSub')?.classList.toggle('hidden', dest !== 'terrain');
}

function renderRulesList() {
  const listEl = document.getElementById('svgRulesList');
  const summaryEl = document.getElementById('svgMatchSummary');
  if (!listEl || !parsedSvg) return;

  const counts = {};
  let matchedTotal = 0;
  parsedSvg.elements.forEach(el => {
    const r = matchRuleForElement(el);
    if (r) { counts[r.id] = (counts[r.id] || 0) + 1; matchedTotal++; }
  });

  if (summaryEl) {
    const rest = parsedSvg.elements.length - matchedTotal;
    summaryEl.textContent = `全${parsedSvg.elements.length}要素中：ルール一致 ${matchedTotal}個 ／ 未分類 ${rest}個`;
  }

  if (!importRules.length) {
    listEl.innerHTML = `<div class="text-center text-slate-400 py-4 text-[11px]">左のプレビューをクリック（スポイト）するか、カラーコードを入力して「ルール追加」を押してください。</div>`;
    renderPreview();
    return;
  }

  const destLabels = { rail:'鉄道', road:'道路', river:'河川', boundary:'境界線', terrain:'地形', shape:'図形', station:'駅', text:'文字', skip:'取り込まない' };
  listEl.innerHTML = '';
  importRules.forEach((r, idx) => {
    const cnt = counts[r.id] || 0;
    const row = document.createElement('div');
    row.className = 'p-2 rounded-lg border border-slate-200 bg-white flex items-center justify-between gap-2 text-[11px] hover:border-indigo-400';
    row.innerHTML = `
      <div class="flex items-center gap-1.5 min-w-0 flex-1">
        <span class="w-4 h-4 rounded border border-slate-300 shrink-0" style="background:${r.color}"></span>
        <div class="min-w-0">
          <div class="font-bold text-slate-800 truncate">
            ${destLabels[r.destType] || r.destType}${r.category ? ` [${esc(r.category)}]` : ''}
            <span class="ml-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[9px]">${cnt}個一致</span>
          </div>
          <div class="text-[9px] text-slate-500 font-mono">
            ${r.color.toUpperCase()} / ${{any:'すべて',line:'線のみ',polygon:'塗りのみ',text:'文字のみ'}[r.targetKind]} / ${r.tolerance > 0 ? '近い色も' : '完全一致'}
          </div>
        </div>
      </div>
      <button type="button" class="rule-del px-1.5 py-0.5 rounded text-rose-600 hover:bg-rose-50 font-bold">✕</button>`;
    row.onmouseenter = () => { hoveredRuleId = r.id; renderPreview(); };
    row.onmouseleave = () => { hoveredRuleId = null; renderPreview(); };
    row.querySelector('.rule-del').onclick = () => { importRules.splice(idx, 1); hoveredRuleId = null; renderRulesList(); };
    listEl.appendChild(row);
  });
  renderPreview();
}

// ==================== 地図への一括取り込み実行 ====================
function executeSvgImport() {
  if (!parsedSvg || !parsedSvg.elements.length) return;
  const scalePct = Number(document.getElementById('svgImportScale')?.value || 100) / 100;
  const importUnmatched = document.getElementById('svgImportUnmatched')?.checked !== false;

  const r = dom.svgEl.getBoundingClientRect();
  const viewCenterX = (-state.panX + r.width / 2) / state.zoom;
  const viewCenterY = (-state.panY + r.height / 2) / state.zoom;
  const vbCx = parsedSvg.viewBox.x + parsedSvg.viewBox.w / 2;
  const vbCy = parsedSvg.viewBox.y + parsedSvg.viewBox.h / 2;

  const mapPt = p => ({
    x: round1(viewCenterX + (p.x - vbCx) * scalePct),
    y: round1(viewCenterY + (p.y - vbCy) * scalePct)
  });

  const newItems = [];

  parsedSvg.elements.forEach(el => {
    const rule = matchRuleForElement(el);
    if (!rule && !importUnmatched) return;
    if (rule && rule.destType === 'skip') return;

    const dest = rule ? rule.destType : (el.kind === 'line' ? 'boundary' : (el.kind === 'polygon' ? 'shape' : 'text'));
    const category = rule?.category || '';
    const keepCol = rule ? rule.keepOriginalColor !== false : true;
    const scaledW = Math.max(0.5, round1((el.strokeWidth || 2) * scalePct));

    if (el.kind === 'text' || dest === 'text' || dest === 'station') {
      const center = el.kind === 'text'
        ? mapPt({ x: el.x, y: el.y })
        : mapPt({
            x: el.points.reduce((s, p) => s + p.x, 0) / el.points.length,
            y: el.points.reduce((s, p) => s + p.y, 0) / el.points.length
          });
      if (dest === 'station') {
        newItems.push({
          id: uid('sta'), type: 'station', category,
          name: el.text || '駅', x: center.x, y: center.y,
          style: 'circle', labelPos: 'right', major: true,
          color: el.primaryColor || '#1e293b',
          vertical: false, rotate: 0, fontId: 'hiragino_kaku', fontWeight: 600,
          fontSize: Math.max(8, Math.round((el.fontSize || 12) * scalePct)),
          badges: [], lod: 'wide'
        });
      } else {
        newItems.push({
          id: uid('txt'), type: 'text', category,
          text: el.text || '地名', x: center.x, y: center.y,
          size: Math.max(8, Math.round((el.fontSize || 14) * scalePct)),
          color: el.primaryColor || '#334155',
          bold: true, italic: false, vertical: false, halo: true, haloColor: '#ffffff', haloWidth: 3,
          spacing: 1, rotate: 0, align: 'center', boxWidth: 0, fontId: 'hiragino_kaku', lod: 'wide'
        });
      }
      return;
    }

    const pts = el.points.map(mapPt);
    if (pts.length < 2) return;

    if (dest === 'rail') {
      const styleId = rule?.railStyleId || 'solid';
      const patch = getRailStylePatch(styleId, !keepCol);
      newItems.push({
        id: uid('rai'), type: 'rail', category,
        name: category || '路線',
        ...patch,
        color: keepCol ? (el.primaryColor || '#1e293b') : (patch.color || '#1e293b'),
        width: keepCol ? Math.min(16, Math.max(1, scaledW)) : (patch.width || 4),
        dash: (keepCol && el.dash && !patch.jnr && !patch.doubleLine && !patch.tramTriple) ? el.dash : (patch.dash || ''),
        curved: false, showLabel: false, labelSize: 11, labelPosPct: 50, lod: 'wide',
        points: pts
      });
    } else if (dest === 'road') {
      const preset = ROAD_PRESETS.find(r => r.id === (rule?.roadType || 'local')) || ROAD_PRESETS[3];
      newItems.push({
        id: uid('roa'), type: 'road', category,
        name: category || '道路',
        roadType: preset.roadType,
        color: keepCol ? (el.primaryColor || preset.color) : preset.color,
        borderColor: keepCol ? '#475569' : preset.borderColor,
        width: keepCol ? Math.min(20, Math.max(1, scaledW)) : preset.width,
        curved: false, showLabel: false, labelSize: 10, labelPosPct: 50, lod: 'wide',
        points: pts
      });
    } else if (dest === 'river') {
      newItems.push({
        id: uid('riv'), type: 'river', category,
        name: category || '河川',
        color: keepCol ? (el.primaryColor || '#7cc7ed') : '#7cc7ed',
        width: Math.min(40, Math.max(1, scaledW)),
        curved: false, showLabel: false, labelSize: 11, labelPosPct: 50, lod: 'wide',
        points: pts
      });
    } else if (dest === 'terrain' && pts.length >= 3) {
      newItems.push({
        id: uid('ter'), type: 'terrain', category,
        terrainType: rule?.terrainType || 'plain',
        name: category || '',
        curved: false, lod: 'wide',
        points: pts
      });
    } else if (dest === 'shape' && pts.length >= 3) {
      newItems.push({
        id: uid('shp'), type: 'shape', category,
        shapeType: 'free', name: category || '図形',
        fillColor: el.fill || el.primaryColor || '#93c5fd',
        fillOpacity: el.fillOpacity ?? 75,
        color: el.stroke || el.primaryColor || '#2563eb',
        strokeWidth: el.strokeWidth > 0 ? Math.min(16, scaledW) : 0,
        strokeJoin: 'round', dash: el.dash || '',
        curved: false, lod: 'wide',
        points: pts
      });
    } else {
      newItems.push({
        id: uid('bnd'), type: 'boundary', category,
        name: category || '線',
        color: el.primaryColor || '#94a3b8',
        width: Math.min(12, Math.max(0.5, scaledW)),
        dash: el.dash || '', doubleLine: false,
        curved: false, showLabel: false, labelSize: 10, labelPosPct: 50, lod: 'mid',
        points: pts
      });
    }
  });

  if (!newItems.length) { showToast('取り込むオブジェクトがありませんでした'); return; }
  hooks.recordHistory?.();
  saveItemsBatch(newItems);
  renderAll();
  hooks.renderRightPanel?.();
  document.getElementById('svgImportModal')?.classList.add('hidden');
  showToast(`Google図形描画から ${newItems.length}個を取り込みました`);
}

// ==================== モーダル起動＆イベント初期化 ====================
export function handleSvgImportFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      parsedSvg = parseSvgText(reader.result);
      if (!parsedSvg.elements.length) { showToast('取り込める線・図形・文字が見つかりませんでした'); return; }
      importRules = [];
      hoveredRuleId = null;

      // 画面サイズに合わせた初期倍率を自動提案
      const r = dom.svgEl.getBoundingClientRect();
      const fitScale = Math.round(Math.min(100, Math.max(20, Math.min(r.width * 0.7 / parsedSvg.viewBox.w, r.height * 0.7 / parsedSvg.viewBox.h) * 100)));
      const scEl = document.getElementById('svgImportScale');
      const scVal = document.getElementById('svgImportScaleVal');
      if (scEl) scEl.value = fitScale;
      if (scVal) scVal.textContent = `${fitScale}%`;

      document.getElementById('svgImportModal')?.classList.remove('hidden');
      renderDetectedColorPalette();
      updateRuleSubOptions();
      renderRulesList();
      showToast(`${parsedSvg.elements.length}個の要素を検出しました。スポイトで色を選んで仕分けできます`);
    } catch (e) {
      showToast('SVGファイルの読み込みに失敗しました');
    }
  };
  reader.readAsText(file);
}

export function initSvgImportUI() {
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el[ev] = fn; };

  // プリセット選択肢を流し込む
  const railSel = document.getElementById('svgRuleRailStyle');
  if (railSel) railSel.innerHTML = RAIL_STYLES.map(s => `<option value="${s.id}">${esc(s.label)}</option>`).join('');
  const roadSel = document.getElementById('svgRuleRoadType');
  if (roadSel) roadSel.innerHTML = ROAD_PRESETS.map(r => `<option value="${r.id}">${esc(r.label)}</option>`).join('');
  const terSel = document.getElementById('svgRuleTerrainType');
  if (terSel) terSel.innerHTML = Object.entries(TERRAIN_TYPES).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join('');

  on('svgImportFileInput', 'onchange', e => {
    if (e.target.files?.[0]) handleSvgImportFile(e.target.files[0]);
    e.target.value = '';
  });
  on('closeSvgImportBtn', 'onclick', () => document.getElementById('svgImportModal')?.classList.add('hidden'));
  on('svgRuleDestType', 'onchange', updateRuleSubOptions);

  on('svgRuleColor', 'oninput', e => {
    const hexEl = document.getElementById('svgRuleColorHex');
    if (hexEl) hexEl.value = e.target.value.toUpperCase();
  });
  on('svgRuleColorHex', 'onchange', e => {
    const norm = normalizeHex(e.target.value);
    if (norm) {
      document.getElementById('svgRuleColor').value = norm;
      e.target.value = norm.toUpperCase();
    }
  });

  on('svgAddRuleBtn', 'onclick', () => {
    const color = normalizeHex(document.getElementById('svgRuleColorHex')?.value || document.getElementById('svgRuleColor')?.value);
    if (!color) { showToast('有効なカラーコードを入力してください'); return; }
    importRules.push({
      id: uid('rule'),
      color,
      targetKind: document.getElementById('svgRuleTargetKind')?.value || 'any',
      tolerance: Number(document.getElementById('svgRuleTolerance')?.value || 12),
      destType: document.getElementById('svgRuleDestType')?.value || 'rail',
      category: (document.getElementById('svgRuleCategory')?.value || '').trim(),
      railStyleId: document.getElementById('svgRuleRailStyle')?.value || 'solid',
      roadType: document.getElementById('svgRuleRoadType')?.value || 'local',
      terrainType: document.getElementById('svgRuleTerrainType')?.value || 'plain',
      keepOriginalColor: document.getElementById('svgRuleKeepColor')?.checked !== false
    });
    renderRulesList();
  });

  on('svgImportScale', 'oninput', e => {
    const v = document.getElementById('svgImportScaleVal');
    if (v) v.textContent = `${e.target.value}%`;
  });

  on('svgExecuteImportBtn', 'onclick', executeSvgImport);
}
