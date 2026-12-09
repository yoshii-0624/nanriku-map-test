import {
  MAPPLE_BG, state, runtime, dom, hooks,
  uid, round1, showToast, clientToWorld, isPolygonType, toArraySafe,
  setSelectionIds, selectWithGroupAwareness,
  getEffectiveTextBoxWidth, getItemCenter, worldToTextLocal
} from "./state.js";
import { getEffectiveHandles, findNearestOnItem, findSnapPoint, createShapePoints, mergeOverlappingTerrains } from "./geometry.js";
import { initFirebase, saveItem, saveItemsBatch, deleteItem, deleteItemsBatch, saveMeta, exportJson } from "./storage.js";
import { updateViewport, applyLayerOrder, renderAll, renderBaseImages, renderLayer, renderDraftLayer, scheduleDragRender } from "./render.js";
import {
  applyMobilePanelHeight, openMobilePanel,
  updateCurrentMapHeader, openRoomLockModal, renderMapRegistryList,
  updateSelectionBars, renderLayerOrderUI, renderBaseImageList, syncBaseEditorInputs,
  renderRightPanel, updateDrawingBanner, openVertexChoiceModal, closeChoiceModal,
  groupSelectedItems, ungroupSelectedItems, regroupSelectedItems,
  copySelectedItems, cutSelectedItems, pasteClipboardItems,
  recordHistory, pushHistorySnapshot, undoHistory, redoHistory, updateHistoryButtons,
  openSearchModal, openNewMapModal,
  pickColorFromItem, initUIEvents
} from "./ui.js";
import { initBackupUI, maybeRunDailyAutoBackup } from "./backup.js";
import { initSvgImportUI } from "./svgImport.js";

dom.containerEl.style.backgroundColor = MAPPLE_BG;

function syncTerrainRings(it) {
  if (!it || it.type !== 'terrain') return;
  it.points = toArraySafe(it.points);
  const rawRings = toArraySafe(it.rings).map(toArraySafe).filter(r => r.length >= 3);
  if (rawRings.length >= 2) {
    it.rings = [it.points, ...rawRings.slice(1)];
  } else {
    delete it.rings;
  }
}

// ==================== 描画・編集アクション ====================
function setVertexMode(mode) {
  state.vertexMode = mode;
  const sel = state.items[state.selectedId];
  const pts = sel ? toArraySafe(sel.points) : [];
  if (mode === 'curve' && pts.length) {
    if (state.selectedVertexIdx === null || !pts[state.selectedVertexIdx]) state.selectedVertexIdx = Math.floor(pts.length / 2);
  } else if (mode !== 'move') state.selectedVertexIdx = null;
  updateSelectionBars(); renderAll();
}

function addVertexAt(item, segIdx, pt) {
  recordHistory();
  item.points = toArraySafe(item.points);
  item.points.splice(segIdx + 1, 0, { x: round1(pt.x), y: round1(pt.y) });
  syncTerrainRings(item);
  state.selectedVertexIdx = segIdx + 1; state.vertexMode = 'move';
  saveItem(item); updateSelectionBars(); showToast('頂点を追加しました');
}

function removeVertex(id, idx) {
  const it = state.items[id]; if (!it) return;
  it.points = toArraySafe(it.points);
  const min = isPolygonType(it.type) ? 3 : 2;
  if (it.points.length <= min) { showToast(`最小${min}点のため削除できません`); return; }
  recordHistory();
  it.points.splice(idx, 1);
  syncTerrainRings(it);
  state.selectedVertexIdx = null; saveItem(it); updateSelectionBars(); showToast('頂点を削除しました');
}

function finishDrawing() {
  const pts = state.drawingPoints, tool = state.tool, min = isPolygonType(tool) ? 3 : 2;
  if (pts.length < min) { cancelDrawing(); return; }
  recordHistory();
  const d = state.draft[tool];
  const item = { id: uid(tool.slice(0, 3)), type: tool, ...JSON.parse(JSON.stringify(d)), points: pts.map(p => ({ x: round1(p.x), y: round1(p.y) })) };
  state.drawingPoints = []; state.showHoverPreview = false; updateDrawingBanner();
  saveItem(item);
  if (tool === 'terrain' && d.autoMerge && d.terrainType !== 'district') mergeOverlappingTerrains(item);
  showToast('配置しました');
}

function cancelDrawing() {
  state.drawingPoints = []; state.showHoverPreview = false;
  updateDrawingBanner(); renderDraftLayer();
}

function placeDrawingVertex(world) {
  const pt = (!isPolygonType(state.tool) && findSnapPoint(world)) || world;
  const last = state.drawingPoints[state.drawingPoints.length - 1];
  if (!last || Math.hypot(last.x - pt.x, last.y - pt.y) > 4 / state.zoom) {
    state.drawingPoints.push({ x: round1(pt.x), y: round1(pt.y) });
    updateDrawingBanner(); renderDraftLayer();
  }
}

function placePointToolItem(world) {
  recordHistory();
  const pt = (state.tool === 'station' && findSnapPoint(world)) || world;
  const item = { id: uid(state.tool.slice(0, 3)), type: state.tool, ...JSON.parse(JSON.stringify(state.draft[state.tool])), x: round1(pt.x), y: round1(pt.y) };
  saveItem(item);
  showToast(`${{station:'駅',symbol:'記号',text:'文字'}[state.tool]}を設置しました`);
}

function placeShapeToolItem(world) {
  recordHistory();
  const d = state.draft.shape;
  const { points, curved } = createShapePoints(d.shapeType, world.x, world.y, d.sizeW || 100, d.sizeH || 70);
  const item = {
    id: uid('shp'), type: 'shape',
    ...JSON.parse(JSON.stringify(d)),
    curved: !!curved || !!d.curved,
    points
  };
  saveItem(item);
  showToast('図形を配置しました（選択すると移動・頂点変形ができます）');
}

function centerOnItem(id) {
  const it = state.items[id]; if (!it) return;
  const center = getItemCenter(it);
  if (center) {
    const r = dom.svgEl.getBoundingClientRect();
    if (state.zoom < 0.85) state.zoom = 1;
    state.panX = r.width / 2 - center.x * state.zoom;
    state.panY = r.height / 2 - center.y * state.zoom;
    updateViewport();
  }
  state.tool = 'select';
  selectWithGroupAwareness(id, false);
  document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === 'select'));
  dom.containerEl.classList.remove('cursor-pan', 'cursor-draw'); dom.containerEl.classList.add('cursor-select');
  updateSelectionBars(); renderAll(); renderRightPanel();
}

function setTool(tool) {
  if (state.drawingPoints.length) cancelDrawing();
  state.tool = tool;
  if (tool !== 'select') setSelectionIds([]);
  document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
  dom.containerEl.classList.remove('cursor-pan', 'cursor-draw', 'cursor-select');
  dom.containerEl.classList.add(tool === 'pan' ? 'cursor-pan' : (tool === 'select' ? 'cursor-select' : 'cursor-draw'));
  updateSelectionBars(); renderAll(); renderRightPanel();
  if (window.innerWidth < 768 && !['select', 'pan'].includes(tool)) openMobilePanel();
}

function toggleSnap() {
  state.snapEnabled = !state.snapEnabled;
  document.getElementById('snapToggleLabel').textContent = `スナップ: ${state.snapEnabled ? 'ON' : 'OFF'}`;
  document.getElementById('snapToggleBtn').className = state.snapEnabled
    ? 'px-2 h-7 sm:h-8 rounded-lg bg-emerald-50 border border-emerald-300 text-emerald-800 hover:bg-emerald-100 text-[10px] sm:text-[11px] font-bold flex items-center'
    : 'px-2 h-7 sm:h-8 rounded-lg bg-slate-100 border border-slate-300 text-slate-500 hover:bg-slate-200 text-[10px] sm:text-[11px] font-bold flex items-center';
}

function toggleMultiSelectMode() {
  state.multiSelectMode = !state.multiSelectMode;
  const btn = document.getElementById('multiModeToggleBtn');
  if (btn) {
    btn.innerHTML = `<span>複数選択: ${state.multiSelectMode ? 'ON' : 'OFF'}</span>`;
    btn.className = state.multiSelectMode
      ? 'px-2 h-7 sm:h-8 rounded-lg bg-indigo-600 border border-indigo-700 text-white text-[10px] sm:text-[11px] font-bold flex items-center shadow'
      : 'px-2 h-7 sm:h-8 rounded-lg bg-slate-100 border border-slate-300 text-slate-600 hover:bg-slate-200 text-[10px] sm:text-[11px] font-bold flex items-center';
  }
  if (state.multiSelectMode) {
    if (state.tool !== 'select') setTool('select');
    showToast('複数選択ON：タップで複数の要素を選んでグループ化できます');
  } else {
    showToast('複数選択をOFFにしました');
  }
}

// ==================== モジュール間フック登録 ====================
Object.assign(hooks, {
  saveItem, deleteItemsBatch, recordHistory, centerOnItem, maybeRunDailyAutoBackup,
  openRoomLockModal, updateCurrentMapHeader, renderMapRegistryList,
  renderAll, renderBaseImages, renderBaseImageList,
  applyLayerOrder, renderLayerOrderUI, renderRightPanel, updateSelectionBars,
  setTool, setVertexMode, addVertexAt, removeVertex,
  finishDrawing, cancelDrawing, toggleSnap, toggleMultiSelectMode
});

// ==================== キャンバス操作（マウス・タッチ） ====================
function startLineShiftDrag(it, world) {
  const pts = toArraySafe(it.points);
  const rawRings = toArraySafe(it.rings).map(toArraySafe).filter(r => r.length >= 3);
  runtime.draggingItem = {
    id: it.id, kind: 'points', startX: world.x, startY: world.y,
    origPoints: JSON.parse(JSON.stringify(pts)),
    origRings: rawRings.length >= 2 ? JSON.parse(JSON.stringify(rawRings)) : null,
    moved: false, snapshot: JSON.stringify(state.items)
  };
}

function startMultiShiftDrag(world) {
  const snapshots = state.selectedIds.map(id => {
    const it = state.items[id]; if (!it) return null;
    const pts = toArraySafe(it.points);
    if (pts.length >= 2) {
      const rawRings = toArraySafe(it.rings).map(toArraySafe).filter(r => r.length >= 3);
      return {
        id, kind: 'points',
        origPoints: JSON.parse(JSON.stringify(pts)),
        origRings: rawRings.length >= 2 ? JSON.parse(JSON.stringify(rawRings)) : null
      };
    }
    return { id, kind: 'point', origX: it.x || 0, origY: it.y || 0 };
  }).filter(Boolean);
  runtime.draggingItem = { kind: 'multi', startX: world.x, startY: world.y, snapshots, moved: false, snapshot: JSON.stringify(state.items) };
}

function autoSelectItem(id) {
  const it = state.items[id]; if (!it) return false;
  state.tool = 'select';
  selectWithGroupAwareness(id, state.multiSelectMode || runtime.shiftPressed);
  document.querySelectorAll('.tool-btn').forEach(b => b.classList.toggle('active', b.dataset.tool === 'select'));
  dom.containerEl.classList.remove('cursor-pan', 'cursor-draw'); dom.containerEl.classList.add('cursor-select');
  updateSelectionBars(); renderAll(); renderRightPanel();
  if (window.innerWidth < 768) openMobilePanel();
  return true;
}

function handlePointerDown(clientX, clientY, target, button = 0, clickDetail = 1) {
  if (state.eyedropperCallback) {
    const hitEl = target?.closest?.('.selectable-item');
    const col = hitEl ? pickColorFromItem(state.items[hitEl.dataset.id]) : null;
    if (col) { state.eyedropperCallback(col); if (window.innerWidth < 768) openMobilePanel(); }
    else { state.eyedropperCallback = null; showToast('スポイトをキャンセルしました'); }
    return;
  }
  if (button === 1 || state.tool === 'pan' || runtime.spacePressed) {
    runtime.isPanning = true; dom.containerEl.classList.add('cursor-panning');
    runtime.panStart = { x: clientX, y: clientY, panX: state.panX, panY: state.panY };
    return;
  }
  if (button !== 0) return;
  const world = clientToWorld(clientX, clientY);

  if (state.dragBaseMode && target?.dataset?.baseId) {
    const img = state.baseImages.find(b => b.id === target.dataset.baseId);
    if (img) { state.selectedBaseId = img.id; runtime.draggingBase = { id: img.id, startX: world.x, startY: world.y, origX: img.x, origY: img.y }; renderBaseImageList(); return; }
  }

  if (state.tool === 'select') {
    const additive = state.multiSelectMode || runtime.shiftPressed;

    if (state.selectedIds.length >= 2 && state.multiMoveUnlocked && !additive) {
      startMultiShiftDrag(world); return;
    }

    const sel = state.items[state.selectedId];
    const selPts = sel ? toArraySafe(sel.points) : [];
    const isSingleLine = state.selectedIds.length === 1 && sel && selPts.length >= 2;

    if (!additive && state.selectedIds.length === 1 && sel && sel.type === 'text') {
      const local = worldToTextLocal(sel, world), halfL = getEffectiveTextBoxWidth(sel) / 2, hThresh = 24 / state.zoom;
      const d1 = sel.vertical ? Math.hypot(local.x, local.y - (-halfL)) : Math.hypot(local.x - (-halfL), local.y);
      const d2 = sel.vertical ? Math.hypot(local.x, local.y - halfL) : Math.hypot(local.x - halfL, local.y);
      if (d1 < hThresh) { runtime.draggingTextResize = { id: sel.id, side: 'left', snapshot: JSON.stringify(state.items) }; return; }
      if (d2 < hThresh) { runtime.draggingTextResize = { id: sel.id, side: 'right', snapshot: JSON.stringify(state.items) }; return; }
    }

    if (!additive && isSingleLine && state.vertexMode === 'shift') {
      const hitEl = target?.closest?.('.selectable-item');
      if (!hitEl || hitEl.dataset.id === sel.id) {
        startLineShiftDrag(sel, world); return;
      }
    }

    if (!additive && state.selectedIds.length === 1 && sel && ['station', 'symbol', 'text', 'image'].includes(sel.type) && state.pointMoveUnlocked) {
      runtime.draggingItem = { id: sel.id, kind: 'point', startX: world.x, startY: world.y, origX: sel.x || 0, origY: sel.y || 0, moved: false, snapshot: JSON.stringify(state.items) };
      return;
    }

    if (!additive && isSingleLine && (state.vertexMode === 'add' || state.vertexMode === 'delete')) {
      let nearIdx = -1, nearDist = Infinity;
      selPts.forEach((p, i) => { const d = Math.hypot(world.x - p.x, world.y - p.y); if (d < nearDist) { nearDist = d; nearIdx = i; } });
      const nearVertexThreshold = 22 / state.zoom, np = findNearestOnItem(sel, world);
      if (state.vertexMode === 'add') {
        if (nearDist < nearVertexThreshold && np) { openVertexChoiceModal(sel, nearIdx, np.segIdx, { x: np.x, y: np.y }); return; }
        if (np && np.dist < 34 / state.zoom) { addVertexAt(sel, np.segIdx, { x: np.x, y: np.y }); return; }
      } else if (state.vertexMode === 'delete' && nearDist < nearVertexThreshold) {
        const crowded = selPts.filter((p, i) => i !== nearIdx && Math.hypot(p.x - selPts[nearIdx].x, p.y - selPts[nearIdx].y) < 22 / state.zoom).length > 0;
        if (crowded && np) openVertexChoiceModal(sel, nearIdx, np.segIdx, { x: np.x, y: np.y }); else removeVertex(sel.id, nearIdx);
        return;
      }
    }

    if (!additive && isSingleLine && state.vertexMode === 'move') {
      let nearIdx = -1, nearDist = Infinity;
      selPts.forEach((p, i) => { const d = Math.hypot(world.x - p.x, world.y - p.y); if (d < nearDist) { nearDist = d; nearIdx = i; } });
      if (nearIdx !== -1 && nearDist < 56 / state.zoom) {
        state.selectedVertexIdx = nearIdx;
        runtime.draggingVertex = { id: sel.id, index: nearIdx, moved: false, snapshot: JSON.stringify(state.items) };
        updateSelectionBars(); renderDraftLayer(); return;
      }
    }

    if (!additive && isSingleLine && state.vertexMode === 'curve' && sel.curved) {
      if (state.selectedVertexIdx !== null && selPts[state.selectedVertexIdx]) {
        const idx = state.selectedVertexIdx, p = selPts[idx], isPoly = isPolygonType(sel.type);
        const { hIn, hOut } = getEffectiveHandles(selPts, idx, isPoly), hThresh = 44 / state.zoom;
        let bestKind = null, bestDist = Infinity;
        if (isPoly || idx > 0) { const dIn = Math.hypot(world.x - (p.x + hIn.x), world.y - (p.y + hIn.y)); if (dIn < hThresh && dIn < bestDist) { bestDist = dIn; bestKind = 'hIn'; } }
        if (isPoly || idx < selPts.length - 1) { const dOut = Math.hypot(world.x - (p.x + hOut.x), world.y - (p.y + hOut.y)); if (dOut < hThresh && dOut < bestDist) { bestDist = dOut; bestKind = 'hOut'; } }
        if (bestKind) { runtime.draggingHandle = { id: sel.id, index: idx, kind: bestKind, moved: false, snapshot: JSON.stringify(state.items) }; return; }
      }
      let nearIdx = -1, nearDist = Infinity;
      selPts.forEach((p, i) => { const d = Math.hypot(world.x - p.x, world.y - p.y); if (d < nearDist) { nearDist = d; nearIdx = i; } });
      if (nearIdx !== -1 && nearDist < 56 / state.zoom) {
        state.selectedVertexIdx = nearIdx; updateSelectionBars(); renderDraftLayer(); return;
      }
    }

    const selEl = target?.closest?.('.selectable-item');
    if (selEl) {
      const id = selEl.dataset.id;
      if (!additive && state.selectedId === id && state.vertexMode === 'curve' && isSingleLine) {
        let nearIdx = 0, nearDist = Infinity;
        selPts.forEach((p, i) => { const d = Math.hypot(world.x - p.x, world.y - p.y); if (d < nearDist) { nearDist = d; nearIdx = i; } });
        state.selectedVertexIdx = nearIdx; updateSelectionBars(); renderDraftLayer(); return;
      }
      if (additive) selectWithGroupAwareness(id, true);
      else if (state.selectedId !== id || state.selectedIds.length !== 1) selectWithGroupAwareness(id, false);
      updateSelectionBars(); renderAll(); renderRightPanel();
      if (window.innerWidth < 768) openMobilePanel();
      return;
    }

    if (!additive) { setSelectionIds([]); updateSelectionBars(); renderAll(); renderRightPanel(); }
    return;
  }

  if (state.drawingPoints.length === 0) {
    const hitEl = target?.closest?.('.selectable-item');
    if (hitEl && autoSelectItem(hitEl.dataset.id)) return;
  }

  if (['station', 'symbol', 'text'].includes(state.tool)) { placePointToolItem(world); return; }
  if (state.tool === 'shape') {
    if (state.draft.shape.shapeType !== 'free') { placeShapeToolItem(world); return; }
    if (clickDetail >= 2 && state.drawingPoints.length > 0) return;
    placeDrawingVertex(world); return;
  }
  if (['rail', 'road', 'boundary', 'river', 'terrain'].includes(state.tool)) {
    if (clickDetail >= 2 && state.drawingPoints.length > 0) return;
    placeDrawingVertex(world);
  }
}

function handlePointerMove(clientX, clientY, isMouse = true) {
  if (runtime.isPanning) {
    state.panX = runtime.panStart.panX + (clientX - runtime.panStart.x);
    state.panY = runtime.panStart.panY + (clientY - runtime.panStart.y);
    updateViewport(); return;
  }
  const world = clientToWorld(clientX, clientY);
  state.mouseWorld = world;
  const cLbl = document.getElementById('coordLabel');
  if (cLbl) cLbl.textContent = `X: ${Math.round(world.x)}, Y: ${Math.round(world.y)}`;

  if (runtime.draggingBase) {
    const img = state.baseImages.find(b => b.id === runtime.draggingBase.id);
    if (img) {
      img.x = Math.round(runtime.draggingBase.origX + (world.x - runtime.draggingBase.startX));
      img.y = Math.round(runtime.draggingBase.origY + (world.y - runtime.draggingBase.startY));
      renderBaseImages(); syncBaseEditorInputs();
    }
    return;
  }

  if (runtime.draggingTextResize) {
    const it = state.items[runtime.draggingTextResize.id];
    if (it) {
      const local = worldToTextLocal(it, world);
      const axis = it.vertical ? Math.abs(local.y) : Math.abs(local.x);
      const nextW = Math.max(24, Math.min(2000, Math.round(axis * 2)));
      it.boxWidth = nextW;
      const bwNum = document.getElementById('s_boxWidth_num'), bwRng = document.getElementById('s_boxWidth');
      if (bwNum) bwNum.value = nextW; if (bwRng) bwRng.value = Math.min(800, nextW);
      renderLayer('text');
    }
    return;
  }

  if (runtime.draggingHandle) {
    const it = state.items[runtime.draggingHandle.id];
    if (it) {
      it.points = toArraySafe(it.points);
      const idx = runtime.draggingHandle.index, pt = it.points[idx];
      if (pt) {
        const isPoly = isPolygonType(it.type);
        const dx = round1(world.x - pt.x), dy = round1(world.y - pt.y), cur = getEffectiveHandles(it.points, idx, isPoly);
        if (!pt.hIn) pt.hIn = cur.hIn; if (!pt.hOut) pt.hOut = cur.hOut;
        pt[runtime.draggingHandle.kind] = { x: dx, y: dy };
        if (pt.smooth !== false && !runtime.shiftPressed) {
          const otherKind = runtime.draggingHandle.kind === 'hIn' ? 'hOut' : 'hIn';
          const other = pt[otherKind], len = Math.hypot(dx, dy), otherLen = Math.hypot(other.x, other.y) || len;
          if (len > 0.5) pt[otherKind] = { x: round1((-dx / len) * otherLen), y: round1((-dy / len) * otherLen) };
        }
        syncTerrainRings(it);
        runtime.draggingHandle.moved = true;
        scheduleDragRender(it);
      }
    }
    return;
  }

  if (runtime.draggingVertex) {
    const it = state.items[runtime.draggingVertex.id];
    if (it) {
      it.points = toArraySafe(it.points);
      const ptObj = it.points[runtime.draggingVertex.index];
      if (ptObj) {
        const snap = !isPolygonType(it.type) ? findSnapPoint(world, it.id, true) : null;
        state.snapTarget = snap; const pt = snap || world;
        ptObj.x = round1(pt.x); ptObj.y = round1(pt.y);
        syncTerrainRings(it);
        runtime.draggingVertex.moved = true;
        scheduleDragRender(it);
      }
    }
    return;
  }

  if (runtime.draggingItem) {
    const dx = world.x - runtime.draggingItem.startX, dy = world.y - runtime.draggingItem.startY;
    if (Math.hypot(dx, dy) > 4 / state.zoom) runtime.draggingItem.moved = true;
    if (runtime.draggingItem.moved) {
      if (runtime.draggingItem.kind === 'multi') {
        const updated = [];
        runtime.draggingItem.snapshots.forEach(s => {
          const it = state.items[s.id]; if (!it) return;
          if (s.kind === 'point') { it.x = round1(s.origX + dx); it.y = round1(s.origY + dy); }
          else {
            it.points = s.origPoints.map(op => ({ ...op, x: round1(op.x + dx), y: round1(op.y + dy) }));
            if (s.origRings) it.rings = s.origRings.map(r => r.map(op => ({ ...op, x: round1(op.x + dx), y: round1(op.y + dy) })));
            else if (it.type === 'terrain') delete it.rings;
          }
          updated.push(it);
        });
        scheduleDragRender(updated);
      } else {
        const it = state.items[runtime.draggingItem.id];
        if (it) {
          if (runtime.draggingItem.kind === 'point') {
            const raw = { x: runtime.draggingItem.origX + dx, y: runtime.draggingItem.origY + dy };
            const snap = it.type === 'station' ? findSnapPoint(raw, it.id, true) : null;
            state.snapTarget = snap; const pt = snap || raw;
            it.x = round1(pt.x); it.y = round1(pt.y);
          } else if (runtime.draggingItem.kind === 'points') {
            it.points = runtime.draggingItem.origPoints.map(op => ({ ...op, x: round1(op.x + dx), y: round1(op.y + dy) }));
            if (runtime.draggingItem.origRings) it.rings = runtime.draggingItem.origRings.map(r => r.map(op => ({ ...op, x: round1(op.x + dx), y: round1(op.y + dy) })));
            else if (it.type === 'terrain') delete it.rings;
          }
          scheduleDragRender(it);
        }
      }
    }
    return;
  }

  state.showHoverPreview = isMouse && state.drawingPoints.length > 0;
  if (state.tool === 'select' && state.vertexMode === 'add' && state.selectedId) { renderDraftLayer(); return; }
  if (['rail','road','station','river','boundary'].includes(state.tool)) { state.snapTarget = findSnapPoint(world); renderDraftLayer(); }
  else if (state.drawingPoints.length) { state.snapTarget = null; renderDraftLayer(); }
}

function handlePointerUp() {
  if (runtime.isPanning) { runtime.isPanning = false; dom.containerEl.classList.remove('cursor-panning'); }
  if (runtime.draggingBase) { runtime.draggingBase = null; saveMeta(); }
  if (runtime.draggingTextResize) {
    const { id, snapshot } = runtime.draggingTextResize;
    const it = state.items[id];
    runtime.draggingTextResize = null;
    if (it) { pushHistorySnapshot(snapshot); saveItem(it); }
  }
  if (runtime.draggingHandle) {
    const { id, moved, snapshot } = runtime.draggingHandle;
    const it = state.items[id];
    runtime.draggingHandle = null;
    if (it && moved) { pushHistorySnapshot(snapshot); syncTerrainRings(it); saveItem(it); }
  }
  if (runtime.draggingVertex) {
    const { id, moved, snapshot } = runtime.draggingVertex;
    const it = state.items[id];
    runtime.draggingVertex = null; state.snapTarget = null;
    if (it && moved) { pushHistorySnapshot(snapshot); syncTerrainRings(it); saveItem(it); }
  }
  if (runtime.draggingItem) {
    const { kind, moved, snapshot } = runtime.draggingItem;
    if (kind === 'multi') {
      const items = runtime.draggingItem.snapshots.map(s => state.items[s.id]).filter(Boolean);
      runtime.draggingItem = null; state.snapTarget = null;
      if (moved && items.length) { pushHistorySnapshot(snapshot); saveItemsBatch(items); }
    } else {
      const it = state.items[runtime.draggingItem.id];
      runtime.draggingItem = null; state.snapTarget = null;
      if (it && moved) { pushHistorySnapshot(snapshot); syncTerrainRings(it); saveItem(it); }
    }
  }
}

// ==================== イベント登録 ====================
dom.svgEl.addEventListener('mousedown', e => handlePointerDown(e.clientX, e.clientY, e.target, e.button, e.detail));
window.addEventListener('mousemove', e => handlePointerMove(e.clientX, e.clientY, true));
window.addEventListener('mouseup', handlePointerUp);
dom.svgEl.addEventListener('mouseleave', () => { state.showHoverPreview = false; renderDraftLayer(); });

dom.svgEl.addEventListener('touchstart', e => {
  state.showHoverPreview = false;
  if (e.touches.length === 2) {
    e.preventDefault(); runtime.touchTapCandidate = null; runtime.isPanning = false;
    runtime.draggingItem = null; runtime.draggingVertex = null; runtime.draggingHandle = null; runtime.draggingTextResize = null;
    const [t1, t2] = e.touches;
    runtime.pinchState = { dist: Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY), cx: (t1.clientX + t2.clientX) / 2, cy: (t1.clientY + t2.clientY) / 2, zoom: state.zoom, panX: state.panX, panY: state.panY };
    return;
  }
  if (e.touches.length === 1) {
    e.preventDefault(); const t = e.touches[0];
    if (state.eyedropperCallback) { handlePointerDown(t.clientX, t.clientY, document.elementFromPoint(t.clientX, t.clientY), 0, 1); return; }
    const isDrawTool = ['rail','road','boundary','river','terrain','shape','station','symbol','text'].includes(state.tool);
    if (isDrawTool) runtime.touchTapCandidate = { x: t.clientX, y: t.clientY, moved: false };
    else handlePointerDown(t.clientX, t.clientY, document.elementFromPoint(t.clientX, t.clientY), 0, 1);
  }
}, { passive: false });

dom.svgEl.addEventListener('touchmove', e => {
  if (e.touches.length === 2 && runtime.pinchState) {
    e.preventDefault(); runtime.touchTapCandidate = null;
    const [t1, t2] = e.touches;
    const dist = Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY), cx = (t1.clientX + t2.clientX) / 2, cy = (t1.clientY + t2.clientY) / 2;
    const nextZoom = Math.max(0.15, Math.min(12, runtime.pinchState.zoom * (dist / runtime.pinchState.dist))), r = dom.svgEl.getBoundingClientRect();
    state.panX = (cx - r.left) - ((runtime.pinchState.cx - r.left) - runtime.pinchState.panX) * (nextZoom / runtime.pinchState.zoom);
    state.panY = (cy - r.top) - ((runtime.pinchState.cy - r.top) - runtime.pinchState.panY) * (nextZoom / runtime.pinchState.zoom);
    state.zoom = nextZoom; updateViewport(); renderDraftLayer(); return;
  }
  if (e.touches.length === 1) {
    e.preventDefault(); const t = e.touches[0];
    if (runtime.touchTapCandidate) { if (Math.hypot(t.clientX - runtime.touchTapCandidate.x, t.clientY - runtime.touchTapCandidate.y) > 10) runtime.touchTapCandidate.moved = true; return; }
    handlePointerMove(t.clientX, t.clientY, false);
  }
}, { passive: false });

dom.svgEl.addEventListener('touchend', e => {
  if (e.touches.length < 2) runtime.pinchState = null;
  if (e.touches.length === 0) {
    if (runtime.touchTapCandidate && !runtime.touchTapCandidate.moved) {
      const { x, y } = runtime.touchTapCandidate; runtime.touchTapCandidate = null;
      if (state.drawingPoints.length === 0) {
        const hitEl = document.elementFromPoint(x, y)?.closest?.('.selectable-item');
        if (hitEl && autoSelectItem(hitEl.dataset.id)) { handlePointerUp(); return; }
      }
      if (['station', 'symbol', 'text'].includes(state.tool)) placePointToolItem(clientToWorld(x, y));
      else if (state.tool === 'shape') {
        if (state.draft.shape.shapeType !== 'free') placeShapeToolItem(clientToWorld(x, y));
        else placeDrawingVertex(clientToWorld(x, y));
      } else if (['rail', 'road', 'boundary', 'river', 'terrain'].includes(state.tool)) placeDrawingVertex(clientToWorld(x, y));
    }
    runtime.touchTapCandidate = null; handlePointerUp();
  }
});

dom.svgEl.addEventListener('touchcancel', () => {
  runtime.pinchState = null; runtime.touchTapCandidate = null; handlePointerUp();
});

dom.svgEl.addEventListener('dblclick', () => { if (state.drawingPoints.length) finishDrawing(); });
dom.containerEl.addEventListener('wheel', e => {
  e.preventDefault();
  const nextZoom = Math.max(0.15, Math.min(12, state.zoom * (e.deltaY < 0 ? 1.12 : 0.89)));
  const r = dom.svgEl.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  state.panX = mx - (mx - state.panX) * (nextZoom / state.zoom); state.panY = my - (my - state.panY) * (nextZoom / state.zoom);
  state.zoom = nextZoom; updateViewport(); renderDraftLayer();
}, { passive: false });

window.addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  const mod = e.ctrlKey || e.metaKey;

  // 入力欄にフォーカス中でも Ctrl+S / Ctrl+F / Esc は効かせる
  if (mod && k === 's') { e.preventDefault(); exportJson(); return; }
  if (mod && k === 'f') { e.preventDefault(); openSearchModal(); return; }
  if ((mod && k === 'n') || (e.altKey && k === 'n')) { e.preventDefault(); openNewMapModal(); return; }
  if (e.key === 'Escape') {
    cancelDrawing(); closeChoiceModal(); state.eyedropperCallback = null;
    document.getElementById('searchModal')?.classList.add('hidden');
    document.getElementById('objectListModal')?.classList.add('hidden');
    document.getElementById('editMapModal')?.classList.add('hidden');
    return;
  }

  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;

  if (e.code === 'Space') { runtime.spacePressed = true; dom.containerEl.classList.add('cursor-pan'); }
  if (e.key === 'Shift') runtime.shiftPressed = true;
  if (e.key === 'Enter' && state.drawingPoints.length) finishDrawing();

  if (mod && k === 'z') {
    e.preventDefault();
    if (e.shiftKey) redoHistory(); else undoHistory();
    return;
  }
  if (mod && k === 'y') { e.preventDefault(); redoHistory(); return; }
  if (mod && k === 'c' && state.selectedIds.length) { e.preventDefault(); copySelectedItems(); return; }
  if (mod && k === 'x' && state.selectedIds.length) { e.preventDefault(); cutSelectedItems(); return; }
  if (mod && k === 'v') { e.preventDefault(); pasteClipboardItems(); return; }
  if (mod && k === 'g') {
    e.preventDefault();
    if (e.shiftKey) ungroupSelectedItems(); else groupSelectedItems();
    return;
  }

  if ((e.key === 'Delete' || e.key === 'Backspace') && state.selectedIds.length) {
    if (state.selectedIds.length >= 2) {
      if (confirm(`${state.selectedIds.length}個のオブジェクトを撤去しますか？`)) {
        recordHistory();
        deleteItemsBatch([...state.selectedIds]);
      }
    } else if (state.selectedId) {
      if (state.selectedVertexIdx !== null) removeVertex(state.selectedId, state.selectedVertexIdx);
      else { recordHistory(); deleteItem(state.selectedId); }
    }
    return;
  }

  if (!mod && !e.altKey) {
    if (k === 'v') setTool('select');
    if (k === 'h') setTool('pan');
    if (k === 's') toggleSnap();
  }
});

window.addEventListener('keyup', e => {
  if (e.code === 'Space') { runtime.spacePressed = false; dom.containerEl.classList.remove('cursor-pan'); }
  if (e.key === 'Shift') runtime.shiftPressed = false;
});

// ==================== 起動 ====================
initUIEvents();
initBackupUI();
initSvgImportUI();
updateHistoryButtons();
applyLayerOrder();
renderLayerOrderUI();
applyMobilePanelHeight();
updateViewport();
renderRightPanel();
initFirebase();
setTimeout(() => maybeRunDailyAutoBackup(false), 5000);
