import { state, hooks, esc, showToast } from "./state.js";
import { saveItemsBatch, deleteItemsBatch, saveMeta } from "./storage.js";
import { renderAll, applyLayerOrder } from "./render.js";

const DB_NAME = 'fantasymap_backups_db';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';
const MAX_AUTO_DAYS = 5;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('roomId', 'roomId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function getTodayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDateTime(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${y}/${mo}/${da} ${h}:${mi}`;
}

async function putRecord(record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteRecord(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getRecordsByRoom(roomId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const idx = tx.objectStore(STORE_NAME).index('roomId');
    const req = idx.getAll(roomId);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function getRecordById(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

function buildSnapshotPayload() {
  return {
    items: JSON.parse(JSON.stringify(state.items || {})),
    baseImages: JSON.parse(JSON.stringify(state.baseImages || [])),
    layerOrder: [...(state.layerOrder || [])]
  };
}

// 1日1回の自動バックアップ（直近5日分を保持）
export async function maybeRunDailyAutoBackup(forceUpdateToday = false) {
  try {
    const roomId = state.roomId;
    const itemCount = Object.keys(state.items || {}).length;
    if (!roomId || itemCount === 0) return;

    const dateKey = getTodayKey();
    const autoId = `auto_${roomId}_${dateKey}`;
    if (!forceUpdateToday) {
      const existing = await getRecordById(autoId);
      if (existing) return;
    }

    await putRecord({
      id: autoId,
      roomId,
      kind: 'auto',
      dateKey,
      createdAt: Date.now(),
      label: `自動保存 (${dateKey})`,
      itemCount,
      data: buildSnapshotPayload()
    });

    // 直近5日分を超えた古い自動保存を削除
    const all = await getRecordsByRoom(roomId);
    const autos = all
      .filter(r => r.kind === 'auto')
      .sort((a, b) => (b.dateKey || '').localeCompare(a.dateKey || ''));
    if (autos.length > MAX_AUTO_DAYS) {
      for (const old of autos.slice(MAX_AUTO_DAYS)) {
        await deleteRecord(old.id);
      }
    }
  } catch (e) {
    console.warn('自動バックアップに失敗:', e);
  }
}

export async function createManualBackup(label = '') {
  try {
    const roomId = state.roomId;
    const itemCount = Object.keys(state.items || {}).length;
    const now = Date.now();
    const rec = {
      id: `manual_${roomId}_${now}`,
      roomId,
      kind: 'manual',
      dateKey: getTodayKey(),
      createdAt: now,
      label: label.trim() || `手動保存 (${formatDateTime(now)})`,
      itemCount,
      data: buildSnapshotPayload()
    };
    await putRecord(rec);
    showToast(`バックアップ「${rec.label}」を保存しました`);
    renderBackupList();
  } catch (e) {
    showToast('バックアップの保存に失敗しました');
  }
}

async function restoreBackupById(id) {
  const rec = await getRecordById(id);
  if (!rec || !rec.data) { showToast('バックアップデータが見つかりません'); return; }
  if (!confirm(`「${rec.label}」（${rec.itemCount}個）の状態に復元しますか？\n※現在の状態は復元直前データとして自動退避されます。`)) return;

  try {
    // 復元直前の状態を自動退避
    const now = Date.now();
    await putRecord({
      id: `pre_${state.roomId}_${now}`,
      roomId: state.roomId,
      kind: 'pre_restore',
      dateKey: getTodayKey(),
      createdAt: now,
      label: `復元前の自動退避 (${formatDateTime(now)})`,
      itemCount: Object.keys(state.items || {}).length,
      data: buildSnapshotPayload()
    });

    hooks.recordHistory?.();

    const nextItems = rec.data.items || {};
    const curIds = Object.keys(state.items || {});
    const toDelete = curIds.filter(k => !nextItems[k]);
    const toSave = Object.values(nextItems);

    if (toDelete.length) deleteItemsBatch(toDelete);
    if (toSave.length) saveItemsBatch(toSave);

    if (Array.isArray(rec.data.baseImages)) state.baseImages = rec.data.baseImages;
    if (Array.isArray(rec.data.layerOrder) && rec.data.layerOrder.length) {
      state.layerOrder = rec.data.layerOrder;
      applyLayerOrder();
      hooks.renderLayerOrderUI?.();
    }
    saveMeta();
    renderAll();
    hooks.renderBaseImageList?.();
    hooks.updateSelectionBars?.();
    hooks.renderRightPanel?.();

    document.getElementById('backupModal')?.classList.add('hidden');
    showToast(`「${rec.label}」から復元しました`);
  } catch (e) {
    showToast('復元に失敗しました');
  }
}

export async function renderBackupList() {
  const listEl = document.getElementById('backupListBody');
  if (!listEl) return;
  listEl.innerHTML = `<div class="text-center text-slate-400 py-6">読み込み中...</div>`;

  try {
    const records = (await getRecordsByRoom(state.roomId))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    if (!records.length) {
      listEl.innerHTML = `<div class="text-center text-slate-400 py-8">このエリアのバックアップはまだありません。<br>上のボタンから手動保存するか、編集すると1日1回自動保存されます。</div>`;
      return;
    }

    listEl.innerHTML = '';
    records.forEach(r => {
      const badge = r.kind === 'auto'
        ? '<span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[9px] font-bold">自動(5日保持)</span>'
        : (r.kind === 'pre_restore'
          ? '<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px] font-bold">復元前退避</span>'
          : '<span class="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[9px] font-bold">手動保存</span>');

      const row = document.createElement('div');
      row.className = 'p-2.5 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2';
      row.innerHTML = `
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5 flex-wrap">
            ${badge}
            <span class="font-bold text-slate-800 truncate">${esc(r.label)}</span>
          </div>
          <div class="text-[10px] text-slate-500 mt-0.5">${formatDateTime(r.createdAt)} ／ 要素数: ${r.itemCount}個</div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button type="button" class="bk-restore px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-bold">復元</button>
          <button type="button" class="bk-del px-1.5 py-1 rounded-lg text-rose-600 hover:bg-rose-50 text-[10px] font-bold">削除</button>
        </div>`;
      row.querySelector('.bk-restore').onclick = () => restoreBackupById(r.id);
      row.querySelector('.bk-del').onclick = async () => {
        if (confirm(`バックアップ「${r.label}」を削除しますか？`)) {
          await deleteRecord(r.id);
          renderBackupList();
        }
      };
      listEl.appendChild(row);
    });
  } catch (e) {
    listEl.innerHTML = `<div class="text-center text-rose-500 py-6">一覧の読み込みに失敗しました</div>`;
  }
}

export function openBackupModal() {
  const modal = document.getElementById('backupModal');
  if (!modal) return;
  const areaTitle = state.mapRegistry[state.roomId]?.title || state.roomId;
  const titleEl = document.getElementById('backupAreaName');
  if (titleEl) titleEl.textContent = areaTitle;
  modal.classList.remove('hidden');
  renderBackupList();
}

export function initBackupUI() {
  const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el[ev] = fn; };
  on('openBackupModalBtn', 'onclick', openBackupModal);
  on('closeBackupModalBtn', 'onclick', () => document.getElementById('backupModal')?.classList.add('hidden'));
  on('backupModal', 'onclick', e => { if (e.target.id === 'backupModal') e.target.classList.add('hidden'); });
  on('createManualBackupBtn', 'onclick', () => {
    const inp = document.getElementById('manualBackupMemoInput');
    createManualBackup(inp ? inp.value : '');
    if (inp) inp.value = '';
  });
}
