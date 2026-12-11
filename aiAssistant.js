// aiAssistant.js: AIマップ相談・自動作図・ルート提案モジュール（Cloudflare Workers + Gemini API）
import {
  state, dom, hooks, uid, esc, round1, showToast,
  setSelectionIds, toArraySafe, getRailStylePatch, normalizeHex, getItemDisplayTitle
} from "./state.js";
import { createShapePoints } from "./geometry.js";
import { saveItemsBatch, deleteItemsBatch, canEditCurrentRoom } from "./storage.js";
import { renderAll } from "./render.js";

// ★ Cloudflare Workers をデプロイ後、ここに URL（例: "https://map-ai.xxxx.workers.dev"）を入れると
//   サイトを開いた全員が設定不要ですぐ AI 機能を使えます。
const DEFAULT_WORKER_URL = "https://nanriku-map.jicunjunji83.workers.dev";
const STORAGE_KEY_URL = "nanriku_ai_worker_url";
const STORAGE_KEY_CHAT_PREFIX = "nanriku_ai_chat_v1_";
const MAX_SAVED_MESSAGES = 40;

let chatHistory = [];
let loadedRoomId = null;
let isBusy = false;
let currentAbortController = null;

function getChatStorageKey(roomId = state.roomId) {
  return `${STORAGE_KEY_CHAT_PREFIX}${roomId || "default"}`;
}

function saveChatHistoryToLocal() {
  try {
    const trimmed = chatHistory.slice(-MAX_SAVED_MESSAGES);
    localStorage.setItem(getChatStorageKey(), JSON.stringify(trimmed));
  } catch (e) {}
}

function loadChatHistoryFromLocal(roomId = state.roomId) {
  try {
    const raw = localStorage.getItem(getChatStorageKey(roomId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(m => m && (m.role === "user" || m.role === "model") && typeof m.text === "string")
      .slice(-MAX_SAVED_MESSAGES);
  } catch (e) {
    return [];
  }
}
let callbacks = {
  recordHistory: null,
  onItemsChanged: null
};

function getWorkerUrl() {
  const saved = (localStorage.getItem(STORAGE_KEY_URL) || "").trim();
  return saved || DEFAULT_WORKER_URL.trim();
}

function getViewportContext() {
  const r = dom.svgEl?.getBoundingClientRect?.() || { width: 800, height: 600 };
  const z = state.zoom || 1;
  const minX = round1(-state.panX / z);
  const minY = round1(-state.panY / z);
  const maxX = round1((-state.panX + r.width) / z);
  const maxY = round1((-state.panY + r.height) / z);
  return {
    minX,
    minY,
    maxX,
    maxY,
    centerX: round1((minX + maxX) / 2),
    centerY: round1((minY + maxY) / 2),
    width: round1(maxX - minX),
    height: round1(maxY - minY)
  };
}

function downsamplePoints(pts, maxPts = 12) {
  const arr = toArraySafe(pts).filter(p => p && isFinite(p.x) && isFinite(p.y));
  if (arr.length <= maxPts) return arr.map(p => ({ x: round1(p.x), y: round1(p.y) }));
  const out = [];
  for (let i = 0; i < maxPts; i++) {
    const idx = Math.round((i * (arr.length - 1)) / (maxPts - 1));
    out.push({ x: round1(arr[idx].x), y: round1(arr[idx].y) });
  }
  return out;
}

function buildMapContext() {
  const viewBounds = getViewportContext();
  const all = Object.values(state.items || {}).filter(it => it && it.type !== "image");

  const distSqToCenter = (it) => {
    if (typeof it.x === "number" && typeof it.y === "number") {
      return (it.x - viewBounds.centerX) ** 2 + (it.y - viewBounds.centerY) ** 2;
    }
    const pts = toArraySafe(it.points);
    if (pts.length) {
      return (pts[0].x - viewBounds.centerX) ** 2 + (pts[0].y - viewBounds.centerY) ** 2;
    }
    return 1e12;
  };

  // 駅はルート検索用に優先保持し、その他は表示中心に近い順で最大90件に圧縮
  const stations = all.filter(it => it.type === "station").slice(0, 45);
  const others = all
    .filter(it => it.type !== "station")
    .sort((a, b) => distSqToCenter(a) - distSqToCenter(b))
    .slice(0, 75);

  const compactItems = [...stations, ...others].map(it => {
    const base = {
      id: it.id,
      type: it.type,
      name: getItemDisplayTitle(it)
    };
    if (it.category) base.category = it.category;
    if (typeof it.x === "number" && typeof it.y === "number") {
      base.x = round1(it.x);
      base.y = round1(it.y);
    }
    if (it.points) {
      base.points = downsamplePoints(it.points, 12);
    }
    if (it.type === "terrain") base.terrainType = it.terrainType || "plain";
    if (it.type === "road") base.roadType = it.roadType || "local";
    if (it.type === "symbol") base.symbolId = it.symbolId || "";
    return base;
  });

  return {
    viewBounds,
    metersPerPx: Number(state.metersPerPx) || 1,
    unitMode: state.unitMode || "m",
    totalObjectCount: all.length,
    existingItems: compactItems
  };
}

function normalizeGeneratedItems(rawItems, defaultCategory = "") {
  const vb = getViewportContext();
  const validTypes = new Set(["rail", "station", "road", "river", "boundary", "terrain", "shape", "symbol", "text"]);
  const out = [];

  // 既存レイヤーごとの最大 zIndex を取得
  const maxZByType = {};
  Object.values(state.items || {}).forEach(it => {
    maxZByType[it.type] = Math.max(maxZByType[it.type] ?? -1, it.zIndex || 0);
  });

  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object" || !validTypes.has(raw.type)) continue;
    const type = raw.type;
    const id = uid(type.slice(0, 3));
    maxZByType[type] = (maxZByType[type] ?? -1) + 1;

    const category = String(raw.category || defaultCategory || "").trim();
    const common = {
      id,
      type,
      lod: "wide",
      zIndex: maxZByType[type],
      ...(category ? { category } : {})
    };

    if (["rail", "road", "river", "boundary", "terrain", "shape"].includes(type)) {
      let pts = toArraySafe(raw.points)
        .filter(p => p && isFinite(Number(p.x)) && isFinite(Number(p.y)))
        .map(p => ({ x: round1(Number(p.x)), y: round1(Number(p.y)) }));

      const minPts = (type === "terrain" || type === "shape") ? 3 : 2;
      if (pts.length < minPts) {
        if (type === "shape") {
          const cx = isFinite(Number(raw.x)) ? Number(raw.x) : vb.centerX;
          const cy = isFinite(Number(raw.y)) ? Number(raw.y) : vb.centerY;
          const gen = createShapePoints(raw.shapeType || "rect", cx, cy, 120, 80);
          pts = gen.points;
        } else {
          continue;
        }
      }

      if (type === "rail") {
        const styleId = raw.railStyleId || "solid";
        const patch = getRailStylePatch(styleId, true);
        out.push({
          ...common,
          ...patch,
          name: String(raw.name || "AI路線"),
          color: normalizeHex(raw.color) || patch.color || "#16a34a",
          width: Math.min(16, Math.max(1, Number(raw.width) || 5)),
          curved: raw.curved !== false,
          showLabel: raw.showLabel !== false,
          labelSize: 11,
          labelPosPct: 50,
          points: pts
        });
      } else if (type === "road") {
        out.push({
          ...common,
          name: String(raw.name || "AI道路"),
          roadType: raw.roadType || "national",
          color: normalizeHex(raw.color) || "#f59e0b",
          borderColor: normalizeHex(raw.borderColor) || "#334155",
          width: Math.min(20, Math.max(1, Number(raw.width) || 7)),
          curved: raw.curved !== false,
          showLabel: raw.showLabel !== false,
          labelSize: 11,
          labelPosPct: 50,
          points: pts
        });
      } else if (type === "river") {
        out.push({
          ...common,
          name: String(raw.name || "河川"),
          color: normalizeHex(raw.color) || "#7cc7ed",
          width: Math.min(40, Math.max(2, Number(raw.width) || 10)),
          curved: raw.curved !== false,
          showLabel: raw.showLabel !== false,
          labelSize: 11,
          labelPosPct: 50,
          points: pts
        });
      } else if (type === "boundary") {
        out.push({
          ...common,
          name: String(raw.name || "境界線"),
          color: normalizeHex(raw.color) || "#94a3b8",
          width: Math.min(12, Math.max(0.5, Number(raw.width) || 2)),
          dash: String(raw.dash ?? "8 4 2 4"),
          doubleLine: !!raw.doubleLine,
          curved: raw.curved !== false,
          showLabel: !!raw.showLabel,
          points: pts
        });
      } else if (type === "terrain") {
        const validTerrains = ["plain", "forest", "mountain", "water", "urban", "park", "sand"];
        out.push({
          ...common,
          name: String(raw.name || ""),
          terrainType: validTerrains.includes(raw.terrainType) ? raw.terrainType : "plain",
          curved: raw.curved !== false,
          points: pts
        });
      } else if (type === "shape") {
        out.push({
          ...common,
          name: String(raw.name || ""),
          shapeType: "free",
          fillColor: normalizeHex(raw.fillColor) || "#93c5fd",
          fillOpacity: Math.min(100, Math.max(0, Number(raw.fillOpacity) || 60)),
          color: normalizeHex(raw.color) || "#2563eb",
          strokeWidth: Math.min(16, Math.max(0, Number(raw.strokeWidth) || 2)),
          strokeJoin: "round",
          curved: !!raw.curved,
          showLabel: Boolean(raw.showLabel && raw.name),
          labelSize: 12,
          points: pts
        });
      }
    } else {
      // 点オブジェクト (station, symbol, text)
      const x = isFinite(Number(raw.x)) ? round1(Number(raw.x)) : vb.centerX;
      const y = isFinite(Number(raw.y)) ? round1(Number(raw.y)) : vb.centerY;

      if (type === "station") {
        out.push({
          ...common,
          name: String(raw.name || "新駅"),
          x,
          y,
          style: ["box", "circle", "square"].includes(raw.style) ? raw.style : "circle",
          labelPos: ["right", "left", "top", "bottom"].includes(raw.labelPos) ? raw.labelPos : "right",
          major: raw.major !== false,
          color: normalizeHex(raw.color) || "#1e293b",
          fontSize: Math.min(32, Math.max(8, Number(raw.fontSize) || 12)),
          badges: Array.isArray(raw.badges) ? raw.badges : []
        });
      } else if (type === "symbol") {
        out.push({
          ...common,
          name: String(raw.name || "施設"),
          symbolId: String(raw.symbolId || "bus_stop"),
          x,
          y,
          color: normalizeHex(raw.color) || "#ec4899",
          size: Math.min(3, Math.max(0.5, Number(raw.size) || 1)),
          rotate: 0,
          fontSize: Math.min(32, Math.max(8, Number(raw.fontSize) || 11)),
          labelPos: ["right", "left", "top", "bottom"].includes(raw.labelPos) ? raw.labelPos : "right",
          halo: true,
          haloColor: "#ffffff",
          haloWidth: 3
        });
      } else if (type === "text") {
        out.push({
          ...common,
          text: String(raw.text || raw.name || "地名"),
          x,
          y,
          size: Math.min(96, Math.max(8, Number(raw.size) || 16)),
          color: normalizeHex(raw.color) || "#1e293b",
          bold: raw.bold !== false,
          italic: !!raw.italic,
          vertical: !!raw.vertical,
          halo: raw.halo !== false,
          haloColor: "#ffffff",
          haloWidth: 4,
          align: "center",
          rotate: 0
        });
      }
    }
  }
  return out;
}

function buildAIModalDOM() {
  if (document.getElementById("aiAssistantModal")) return;

  const modal = document.createElement("div");
  modal.id = "aiAssistantModal";
  modal.className = "hidden fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 transition-opacity duration-200 opacity-0";
  modal.innerHTML = `
    <div id="aiSheetPanel" class="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl border-t sm:border border-slate-200 flex flex-col max-h-[82dvh] overflow-hidden transform translate-y-full transition-transform duration-250 ease-out">
      <div class="sm:hidden flex justify-center pt-1.5 pb-0.5 bg-indigo-600 shrink-0">
        <div class="w-10 h-1 rounded-full bg-white/40"></div>
      </div>
      <div class="px-3.5 py-2 bg-gradient-to-r from-indigo-600 to-violet-600 text-white flex items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-base">🤖</span>
          <div class="min-w-0">
            <div class="font-bold text-xs sm:text-sm truncate">AIマップ相談・自動ルート作図</div>
            <div class="text-[10px] text-indigo-100 truncate">操作案内・街づくり相談・路線や道路の自動配置</div>
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button type="button" id="aiClearHistoryBtn" class="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[10px] font-bold" title="このエリアのチャット履歴を消去">🗑 履歴</button>
          <button type="button" id="aiToggleSettingsBtn" class="px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[10px] font-bold" title="中継サーバーURL設定">⚙️ URL</button>
          <button type="button" id="aiCloseModalBtn" class="w-7 h-7 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center font-bold text-sm">✕</button>
        </div>
      </div>

      <div id="aiSettingsDrawer" class="hidden px-3.5 py-2.5 bg-amber-50 border-b border-amber-200 space-y-1.5 text-[11px] shrink-0">
        <div class="font-bold text-amber-900">Cloudflare Workers 中継URL</div>
        <div class="flex gap-1.5">
          <input id="aiWorkerUrlInput" type="url" placeholder="https://map-ai.xxxx.workers.dev" class="flex-1 min-w-0 px-2 py-1 border border-amber-300 rounded-lg bg-white font-mono text-[11px]" />
          <button type="button" id="aiSaveWorkerUrlBtn" class="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold shrink-0">保存</button>
        </div>
        <div class="text-[10px] text-amber-800">※ 管理者側で <code>DEFAULT_WORKER_URL</code> に設定済みの場合は入力不要です。</div>
      </div>

      <div id="aiChatMessages" class="flex-1 overflow-y-auto p-3 space-y-2.5 bg-slate-50 text-xs">
        <div class="p-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 leading-relaxed shadow-2xs">
          こんにちは！操作方法の質問から、<b>「この画面に線路と駅を引いて」「A駅とB駅をつなぐバイパス道路案を作って」</b>といった自動作図までお手伝いします。
        </div>
      </div>

      <div class="px-3 py-1.5 bg-white border-t border-slate-100 flex gap-1.5 overflow-x-auto shrink-0">
        <button type="button" class="ai-chip shrink-0 px-2.5 py-1 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-[10px] font-bold" data-q="初心者向けにこの地図エディタの基本操作と便利なコツを教えて">🔰 基本操作を教えて</button>
        <button type="button" class="ai-chip shrink-0 px-2.5 py-1 rounded-full bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[10px] font-bold" data-q="今見ている画面の左から右へ、緩やかにカーブするJR線と駅を3つ配置して">🚆 JR線と駅を3つ配置</button>
        <button type="button" class="ai-chip shrink-0 px-2.5 py-1 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold" data-q="今ある駅同士をつなぐバイパス道路ルート案を、川や地形を工夫して引いて">🛣️ バイパス道路ルート案</button>
        <button type="button" class="ai-chip shrink-0 px-2.5 py-1 rounded-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold" data-q="画面中央に駅前ロータリー（図形）とバス停、市役所を配置して">🚌 駅前ロータリー配置</button>
      </div>

      <form id="aiChatForm" class="p-2.5 bg-white border-t border-slate-200 flex items-end gap-1.5 shrink-0">
        <textarea id="aiPromptInput" rows="2" placeholder="例：〇〇駅から△△駅まで川を避けて新線を引いて..." class="flex-1 min-w-0 px-2.5 py-1.5 border border-slate-300 rounded-xl text-xs focus:outline-none focus:border-indigo-500 resize-none"></textarea>
        <button type="button" id="aiAbortBtn" disabled class="px-2.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white font-bold text-xs shrink-0 shadow-xs transition" title="AIの応答を中止">中止</button>
        <button type="submit" id="aiSendBtn" class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold text-xs shrink-0 shadow-xs">送信</button>
      </form>
    </div>
  `;
  document.body.appendChild(modal);

  // 既存ボタンが index.html にない場合、左下にコンパクトな「🤖 AI相談」ボタンを自動配置
  if (!document.getElementById("openAiModalBtn")) {
    const fab = document.createElement("button");
    fab.id = "openAiModalBtn";
    fab.type = "button";
    fab.title = "AI君と相談しながらマップを作成";
    fab.className = "fixed left-14 bottom-14 md:bottom-4 z-30 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 text-white font-bold text-[11px] shadow-lg border border-white/30 transition";
    fab.innerHTML = `<span>🤖</span><span>AI相談</span>`;
    document.body.appendChild(fab);
  }
}

const WELCOME_HTML = `<div class="p-2.5 rounded-xl bg-white border border-slate-200 text-slate-700 leading-relaxed shadow-2xs">
          こんにちは！操作方法の質問から、<b>「この画面に線路と駅を引いて」「A駅とB駅をつなぐバイパス道路案を作って」</b>といった自動作図までお手伝いします。
        </div>`;

function syncRoomChatHistory(force = false) {
  const rid = state.roomId || "default";
  if (!force && loadedRoomId === rid) return;
  loadedRoomId = rid;
  chatHistory = loadChatHistoryFromLocal(rid);
  const box = document.getElementById("aiChatMessages");
  if (!box) return;
  box.innerHTML = WELCOME_HTML;
  chatHistory.forEach(m => {
    appendMessageBubble(m.role, m.text, Array.isArray(m.createdIds) ? m.createdIds : []);
  });
}

function appendMessageBubble(role, text, createdIds = []) {
  const box = document.getElementById("aiChatMessages");
  if (!box) return null;

  const wrap = document.createElement("div");
  wrap.className = role === "user" ? "flex justify-end" : "flex justify-start";

  const bubble = document.createElement("div");
  bubble.className = role === "user"
    ? "max-w-[85%] px-3 py-2 rounded-2xl rounded-br-sm bg-indigo-600 text-white leading-relaxed whitespace-pre-wrap shadow-2xs"
    : "max-w-[92%] px-3 py-2 rounded-2xl rounded-bl-sm bg-white border border-slate-200 text-slate-800 leading-relaxed whitespace-pre-wrap shadow-2xs space-y-2";

  const textDiv = document.createElement("div");
  textDiv.textContent = text;
  bubble.appendChild(textDiv);

  if (role === "model" && createdIds.length > 0) {
    const bar = document.createElement("div");
    bar.className = "pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap";
    bar.innerHTML = `
      <span class="text-[10px] font-bold text-emerald-700">✨ ${createdIds.length}個のオブジェクトを地図に配置しました</span>
      <button type="button" class="ai-undo-batch px-2 py-0.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold">↩ この配置を取り消す</button>
    `;
    bar.querySelector(".ai-undo-batch").onclick = (e) => {
      const alive = createdIds.filter(id => !!state.items[id]);
      if (!alive.length) {
        showToast("すでに取り消されています");
        return;
      }
      callbacks.recordHistory?.();
      deleteItemsBatch(alive);
      renderAll();
      callbacks.onItemsChanged?.();
      e.target.disabled = true;
      e.target.textContent = "取り消し済み";
      e.target.className = "px-2 py-0.5 rounded bg-slate-100 text-slate-400 text-[10px] font-bold";
      showToast("AIが配置したオブジェクトを取り消しました");
    };
    bubble.appendChild(bar);
  }

  wrap.appendChild(bubble);
  box.appendChild(wrap);
  box.scrollTop = box.scrollHeight;
  return wrap;
}

async function sendPromptToAI(promptText) {
  if (isBusy) return;
  const workerUrl = getWorkerUrl();
  if (!workerUrl) {
    document.getElementById("aiSettingsDrawer")?.classList.remove("hidden");
    appendMessageBubble("model", "先に上部の「⚙️ URL」に Cloudflare Workers の中継URLを設定してください。");
    return;
  }

  const cleanPrompt = promptText.trim();
  if (!cleanPrompt) return;

  isBusy = true;
  currentAbortController = new AbortController();
  const sendBtn = document.getElementById("aiSendBtn");
  const abortBtn = document.getElementById("aiAbortBtn");
  if (sendBtn) {
    sendBtn.disabled = true;
    sendBtn.textContent = "思考中...";
  }
  if (abortBtn) abortBtn.disabled = false;

  appendMessageBubble("user", cleanPrompt);
  const loadingEl = appendMessageBubble("model", "地図の状況を読み取って考えています...");

  try {
    const mapContext = buildMapContext();
    const res = await fetch(workerUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: currentAbortController.signal,
      body: JSON.stringify({
        prompt: cleanPrompt,
        history: chatHistory.slice(-6),
        mapContext
      })
    });

    const data = await res.json().catch(() => ({}));
    loadingEl?.remove();

    if (!res.ok) {
      appendMessageBubble("model", `エラーが発生しました：${data.error || res.statusText}`);
      return;
    }

    let reply = String(data.reply || "完了しました。");
    const rawItems = Array.isArray(data.items) ? data.items : [];
    let created = normalizeGeneratedItems(rawItems, data.category || "");

    if (created.length > 0 && !canEditCurrentRoom()) {
      created = [];
      reply += "\n\n🔒 現在は閲覧専用モード（編集ロック中）のため、地図への自動配置は行いませんでした。画面上部の「閲覧専用」バナーから編集パスワードを入力すると配置できます。";
    } else if (created.length > 0) {
      callbacks.recordHistory?.();
      created.forEach(it => { state.items[it.id] = it; });
      saveItemsBatch(created);
      hooks.setTool?.("select");
      setSelectionIds(created.map(it => it.id));
      renderAll();
      callbacks.onItemsChanged?.();
    }

    const createdIds = created.map(it => it.id);
    chatHistory.push({ role: "user", text: cleanPrompt });
    chatHistory.push({ role: "model", text: reply, ...(createdIds.length ? { createdIds } : {}) });
    saveChatHistoryToLocal();
    appendMessageBubble("model", reply, createdIds);
  } catch (err) {
    loadingEl?.remove();
    if (err?.name === "AbortError") {
      appendMessageBubble("model", "⏹ 応答を中止しました。");
    } else {
      appendMessageBubble("model", `通信に失敗しました。URLやネットワークを確認してください。（${err?.message || "Network Error"}）`);
    }
  } finally {
    isBusy = false;
    currentAbortController = null;
    if (sendBtn) {
      sendBtn.disabled = false;
      sendBtn.textContent = "送信";
    }
    if (abortBtn) abortBtn.disabled = true;
  }
}

export function initAIAssistant(opts = {}) {
  callbacks = { ...callbacks, ...opts };
  buildAIModalDOM();

  const modal = document.getElementById("aiAssistantModal");
  const urlInput = document.getElementById("aiWorkerUrlInput");
  if (urlInput) urlInput.value = getWorkerUrl();

  const sheet = document.getElementById("aiSheetPanel");

  const openModal = () => {
    syncRoomChatHistory();
    modal?.classList.remove("hidden");
    requestAnimationFrame(() => {
      modal?.classList.remove("opacity-0");
      modal?.classList.add("opacity-100");
      sheet?.classList.remove("translate-y-full");
      sheet?.classList.add("translate-y-0");
    });
    if (!getWorkerUrl()) {
      document.getElementById("aiSettingsDrawer")?.classList.remove("hidden");
    }
    const box = document.getElementById("aiChatMessages");
    if (box) setTimeout(() => { box.scrollTop = box.scrollHeight; }, 60);
  };

  const closeModal = () => {
    modal?.classList.remove("opacity-100");
    modal?.classList.add("opacity-0");
    sheet?.classList.remove("translate-y-0");
    sheet?.classList.add("translate-y-full");
    setTimeout(() => { modal?.classList.add("hidden"); }, 220);
  };

  document.getElementById("openAiModalBtn")?.addEventListener("click", openModal);
  document.getElementById("aiCloseModalBtn")?.addEventListener("click", closeModal);
  modal?.addEventListener("click", e => {
    if (e.target === modal) closeModal();
  });

  document.getElementById("aiClearHistoryBtn")?.addEventListener("click", () => {
    if (!chatHistory.length) {
      showToast("消去する履歴がありません");
      return;
    }
    if (!confirm("このエリアのAIチャット履歴をすべて消去しますか？")) return;
    chatHistory = [];
    try { localStorage.removeItem(getChatStorageKey()); } catch (e) {}
    const box = document.getElementById("aiChatMessages");
    if (box) box.innerHTML = WELCOME_HTML;
    showToast("AIチャット履歴を消去しました");
  });

  document.getElementById("aiToggleSettingsBtn")?.addEventListener("click", () => {
    document.getElementById("aiSettingsDrawer")?.classList.toggle("hidden");
  });

  document.getElementById("aiSaveWorkerUrlBtn")?.addEventListener("click", () => {
    const val = (urlInput?.value || "").trim();
    if (!val) {
      localStorage.removeItem(STORAGE_KEY_URL);
      showToast("URL設定をクリアしました");
      return;
    }
    localStorage.setItem(STORAGE_KEY_URL, val);
    document.getElementById("aiSettingsDrawer")?.classList.add("hidden");
    showToast("AI中継サーバーURLを保存しました");
  });

  document.querySelectorAll(".ai-chip").forEach(btn => {
    btn.addEventListener("click", () => {
      const q = btn.dataset.q || "";
      const inp = document.getElementById("aiPromptInput");
      if (inp) inp.value = q;
      sendPromptToAI(q);
      if (inp) inp.value = "";
    });
  });

  document.getElementById("aiAbortBtn")?.addEventListener("click", () => {
    if (currentAbortController) {
      currentAbortController.abort();
      showToast("AIの応答を中止しました");
    }
  });

  document.getElementById("aiChatForm")?.addEventListener("submit", e => {
    e.preventDefault();
    const inp = document.getElementById("aiPromptInput");
    const val = inp?.value || "";
    if (!val.trim()) return;
    inp.value = "";
    sendPromptToAI(val);
  });
}
