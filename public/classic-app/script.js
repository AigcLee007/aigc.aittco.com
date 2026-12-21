// public/script.js

// --- 核心配置 ---
const CONFIG = {
  submitUrl: "/api/generate",
  queryUrl: "/api/task/{id}",
  model: "nano-banana-2",
};
const CLASSIC_VIP_MODE = window.__CLASSIC_VIP_MODE__ === true;
let refImages = [];
let smartRatio = null;
let progressInterval = null;
let draggedIdx = null; // 用于参考图拖拽排序的全局索引追踪
let imageModel = localStorage.getItem('nb_image_model') || 'nano-banana';
let suppressThumbPreviewUntil = 0;
let historyObjectUrls = [];
const GROK_REF_MODE_KEY = "nb_grok_ref_mode";
const PromptTagsUtil = window.PromptTagsUtil || null;
const DEFAULT_MAX_REF_IMAGES = 10;
const GPT_MAX_REF_IMAGES = 16;
const GPT_IMAGE_QUALITY_KEY = "classic_gpt_image_quality";
const GPT_IMAGE_OUTPUT_FORMAT_KEY = "classic_gpt_image_output_format";
const GPT_IMAGE_OUTPUT_COMPRESSION_KEY = "classic_gpt_image_output_compression";
const GPT_IMAGE_MODERATION_KEY = "classic_gpt_image_moderation";
const GPT_IMAGE_DEFAULTS = {
  quality: "auto",
  outputFormat: "png",
  outputCompression: null,
  moderation: "auto",
};
const GPT_IMAGE_QUALITY_VALUES = ["auto", "low", "medium", "high", "xhigh", "max", "0.25", "0.5", "1", "2"];
const NOTICE_READ_TS_KEY = "nb_notice_last_read_ts";
const NOTICE_POPUP_DISMISSED_KEY = "nb_notice_popup_dismissed_id";
const CREATE_MODE_STORAGE_KEY = "preferred-create-ui";
const PRICE_LINE_ALL = "__all__";
const AUTH_SESSION_STORAGE_KEY = "auth-session-v1";
const SMART_RATIO_OPTIONS = [
  "21:9",
  "16:9",
  "5:4",
  "4:3",
  "3:2",
  "1:1",
  "2:3",
  "3:4",
  "4:5",
  "9:16",
];

try {
  localStorage.setItem(CREATE_MODE_STORAGE_KEY, "classic");
} catch (_) {}

if (CLASSIC_VIP_MODE) {
  window.addEventListener("DOMContentLoaded", () => {
    document.body?.classList.add("classic-vip-mode");
    document.title = "BananaPro 4K VIP";
  });
}

let classicPricingCatalog = {
  models: [
    {
      id: "nano-banana",
      label: "Nano Banana Pro",
      routeFamily: "nano-banana",
      sizeOptions: ["1k", "2k", "4k"],
      defaultSize: "2k",
      selectorCost: 5,
    },
    {
      id: "nano-banana-2",
      label: "Nano Banana 2",
      routeFamily: "nano-banana-2",
      sizeOptions: ["1k", "2k", "4k"],
      defaultSize: "2k",
      selectorCost: 5,
    },
    {
      id: "gpt-image-2",
      label: "GPT-image-2",
      routeFamily: "gpt-image-2",
      sizeOptions: ["1k", "2k", "4k"],
      defaultSize: "2k",
      selectorCost: 1,
    },
    {
      id: "seedream-5-pro",
      label: "Seedream-5-pro",
      routeFamily: "seedream-5-pro",
      sizeOptions: ["1k", "2k"],
      defaultSize: "2k",
      selectorCost: 3,
    },
    {
      id: "seedream-5.5",
      label: "Seedream-5.5",
      routeFamily: "seedream-5.5",
      sizeOptions: ["1k", "2k"],
      defaultSize: "2k",
      selectorCost: 3,
    },
    {
      id: "gpt-image-2.5",
      label: "GPT-Image-2.5",
      routeFamily: "gpt-image-2.5",
      requestModel: "gpt-image-2.5",
      sizeOptions: ["1k", "2k", "4k"],
      defaultSize: "2k",
      selectorCost: 3,
    },
  ],
  routes: [
    { id: "nano-banana-pro-line1", label: "Line 1", modelFamily: "nano-banana", line: "line1", pointCost: 10 },
    { id: "nano-banana-pro-line2", label: "Line 2", modelFamily: "nano-banana", line: "line2", pointCost: 18 },
    { id: "nano-banana-pro-line3", label: "Line 3", modelFamily: "nano-banana", line: "line3", pointCost: 20 },
    {
      id: "nano-banana-pro-line4",
      label: "Line 4",
      modelFamily: "nano-banana",
      line: "line4",
      pointCost: 5,
      sizeOverrides: {
        "1k": { pointCost: 4 },
        "2k": { pointCost: 4.5 },
        "4k": { pointCost: 5 },
      },
    },
    { id: "openai-image-default", label: "Default Route", modelFamily: "default", line: "default", pointCost: 12 },
    { id: "nano-banana-2-line1", label: "Line 1", modelFamily: "nano-banana-2", line: "line1", pointCost: 5 },
    { id: "nano-banana-2-line2", label: "Line 2", modelFamily: "nano-banana-2", line: "line2", pointCost: 5 },
    {
      id: "gpt-image-2-default",
      label: "Line 1",
      modelFamily: "gpt-image-2",
      line: "line1",
      pointCost: 1,
      sizeOverrides: {
        "1k": { upstreamModel: "gpt-image-2-all", pointCost: 1 },
        "2k": { upstreamModel: "gpt-image-2", pointCost: 2 },
        "4k": { upstreamModel: "gpt-image-2", pointCost: 4 },
      },
    },
    {
      id: "gpt-image-2-line2",
      label: "Line 2",
      modelFamily: "gpt-image-2",
      line: "line2",
      pointCost: 3,
      sizeOverrides: {
        "2k": { upstreamModel: "gpt-image-2", pointCost: 3 },
        "4k": { upstreamModel: "gpt-image-2", pointCost: 4 },
      },
    },
    {
      id: "seedream-5-pro-default",
      label: "Line 1",
      modelFamily: "seedream-5-pro",
      line: "line1",
      pointCost: 3,
    },
    {
      id: "seedream-5.5-default",
      label: "Line 1",
      modelFamily: "seedream-5.5",
      line: "line1",
      pointCost: 3,
      isDefaultRoute: true,
    },
    {
      id: "seedream-5.5-visionary-stable",
      label: "稳定线路",
      modelFamily: "seedream-5.5",
      line: "稳定线路",
      pointCost: 5,
      sizeOverrides: {
        "1k": { pointCost: 4 },
        "2k": { pointCost: 5 },
      },
    },
    {
      id: "gpt-image-2.5-flare",
      label: "Flare",
      modelFamily: "gpt-image-2.5",
      line: "flare",
      upstreamModel: "gpt-image-2.5-flare",
      pointCost: 3,
      isDefaultRoute: true,
      sortOrder: 0,
    },
    {
      id: "gpt-image-2.5-sunburst",
      label: "Sunburst",
      modelFamily: "gpt-image-2.5",
      line: "sunburst",
      upstreamModel: "gpt-image-2.5-sunburst",
      pointCost: 3,
      isDefaultRoute: false,
      sortOrder: 1,
    },
  ],
};

const HISTORY_CACHE_DB = "nb_history_cache_db";
const HISTORY_CACHE_STORE = "images";
const HISTORY_PREVIEW_STORE = "previews";
const HISTORY_RECORD_STORE = "records";
const HISTORY_META_STORE = "meta";
const HISTORY_DB_VERSION = 3;
const HISTORY_MAX_RECORDS = isClassicMobileViewport() ? 60 : 200;
const HISTORY_MIGRATION_KEY = "localStorageMigrationV1";

function openHistoryCacheDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(HISTORY_CACHE_DB, HISTORY_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(HISTORY_CACHE_STORE)) {
        db.createObjectStore(HISTORY_CACHE_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(HISTORY_PREVIEW_STORE)) {
        db.createObjectStore(HISTORY_PREVIEW_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(HISTORY_RECORD_STORE)) {
        db.createObjectStore(HISTORY_RECORD_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(HISTORY_META_STORE)) {
        db.createObjectStore(HISTORY_META_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("图片缓存升级被其他页面阻塞，请关闭旧页面后重试"));
  });
}

function fetchAsBlob(src) {
  return fetchClassicImageBlob(src);
}

async function cacheHistoryImage(recordId, src) {
  if (!recordId || !src) return false;
  const asset = await getClassicImageReader().acquire({ id: recordId, src, variant: "original" });
  const ready = asset.status === "ready";
  asset.release();
  return ready;
}

async function getCachedHistoryImage(recordId) {
  if (!recordId) return null;
  try {
    const db = await openHistoryCacheDB();
    const data = await new Promise((resolve, reject) => {
      const tx = db.transaction(HISTORY_CACHE_STORE, "readonly");
      const req = tx.objectStore(HISTORY_CACHE_STORE).get(recordId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return data?.blob || null;
  } catch (e) {
    console.warn("getCachedHistoryImage failed:", e);
    return null;
  }
}

async function removeCachedHistoryImage(recordId) {
  if (!recordId) return;
  try {
    const db = await openHistoryCacheDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([HISTORY_CACHE_STORE, HISTORY_PREVIEW_STORE], "readwrite");
      tx.objectStore(HISTORY_CACHE_STORE).delete(recordId);
      tx.objectStore(HISTORY_PREVIEW_STORE).delete(recordId);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn("removeCachedHistoryImage failed:", e);
  }
}

async function clearCachedHistoryImages() {
  try {
    const db = await openHistoryCacheDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([HISTORY_CACHE_STORE, HISTORY_PREVIEW_STORE], "readwrite");
      tx.objectStore(HISTORY_CACHE_STORE).clear();
      tx.objectStore(HISTORY_PREVIEW_STORE).clear();
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn("clearCachedHistoryImages failed:", e);
  }
}

function genHistoryId() {
  return `h_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function isClassicLine4LocalOriginal(url) {
  return typeof url === "string" && url.includes("/generated-assets/line4/original/");
}

function getClassicLine4ThumbUrl(url) {
  if (!isClassicLine4LocalOriginal(url)) return "";
  return String(url)
    .replace("/generated-assets/line4/original/", "/generated-assets/line4/thumb/")
    .replace(/\.[a-zA-Z0-9]+(?=$|[?#])/, ".webp");
}

function getHistoryFullUrl(item) {
  if (typeof item === "string") return item;
  return String(item?.fullUrl || item?.url || "").trim();
}

function getHistoryDisplayUrl(item) {
  if (typeof item === "string") return item;
  return String(item?.previewUrl || item?.displayUrl || item?.url || "").trim();
}

let classicImageReader = null;
let classicImageBinder = null;
let classicHistoryRenderGeneration = 0;
let classicLightboxGeneration = 0;
let classicLightboxLease = null;
const classicImageBindings = new Map();
const classicAssetIdsBySource = new Map();
let classicReferenceDecodeQueue = null;

async function readClassicImageCache(store, id) {
  if (!id) return null;
  const db = await openHistoryCacheDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readonly");
      const request = tx.objectStore(store).get(id);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
      tx.onabort = () => reject(tx.error || new Error("图片缓存读取已中止"));
    });
  } finally { db.close(); }
}

async function writeClassicImageCache(store, id, data) {
  if (!id) return;
  const db = await openHistoryCacheDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(store, "readwrite");
      tx.objectStore(store).put({ id, ...data, updatedAt: Date.now() });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("图片缓存写入已中止"));
    });
  } finally { db.close(); }
}

async function getClassicImageCacheState(id) {
  const db = await openHistoryCacheDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction([HISTORY_CACHE_STORE, HISTORY_PREVIEW_STORE], "readonly");
      const state = { originalCached: false, previewCached: false };
      [[HISTORY_CACHE_STORE, 'originalCached'], [HISTORY_PREVIEW_STORE, 'previewCached']].forEach(([name, field]) => {
        const request = tx.objectStore(name).getKey(id);
        request.onsuccess = () => { state[field] = request.result !== undefined; };
      });
      tx.oncomplete = () => resolve(state);
      tx.onabort = tx.onerror = () => reject(tx.error || new Error("图片缓存暂不可读"));
    });
  } finally { db.close(); }
}

// Speed mode reads upstream links straight from their CDN; the proxy is the fallback.
async function fetchClassicDirectBlob(src, signal) {
  if (!/^https?:\/\//i.test(src) || window.ImageResultStore?.getStorageModePreference?.() !== "fast") return null;
  try {
    const response = await window.ClassicImageRuntime.withTimeout(
      () => fetch(src, { signal, mode: "cors", credentials: "omit", referrerPolicy: "no-referrer" }), 8000);
    if (!response.ok) return null;
    const blob = await response.blob();
    return blob.size && blob.type.startsWith("image/") ? blob : null;
  } catch (_) { return null; }
}

async function fetchClassicImageBlob(src, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  const fetchUrl = /^https?:\/\//i.test(src)
    ? `/api/proxy/image?url=${encodeURIComponent(src)}`
    : src;
  try {
    const direct = await fetchClassicDirectBlob(src, controller.signal);
    if (direct) return direct;
    return await window.ClassicImageRuntime.withTimeout(async () => {
      const response = await fetch(fetchUrl, { signal: controller.signal });
      if (!response.ok) throw new Error(`图片读取失败 (${response.status})`);
      const blob = await response.blob();
      if (!blob.size || !blob.type.startsWith("image/")) throw new Error("返回内容不是有效图片");
      return blob;
    }, 15000, abort);
  } finally { signal?.removeEventListener("abort", abort); }
}

function registerClassicImageAsset(input) {
  if (!input.src) return;
  const ids = classicAssetIdsBySource.get(input.src) || new Set();
  if (input.id) ids.add(input.id);
  classicAssetIdsBySource.set(input.src, ids);
  getClassicImageReader().register(input);
}

function getClassicImageReader() {
  if (classicImageReader) return classicImageReader;
  const runtime = window.ClassicImageRuntime;
  classicImageReader = runtime.createAssetReader({
    readOriginal: async (id, src) => {
      const ids = [id, ...(classicAssetIdsBySource.get(src) || []), src].filter(Boolean);
      for (const candidate of new Set(ids)) {
        const blob = (await readClassicImageCache(HISTORY_CACHE_STORE, candidate))?.blob;
        if (blob) return blob;
      }
      // Legacy records retain their original id; resolve it without duplicating their Blob.
      const records = await readHistoryRecordsFromDB();
      const record = records.find((item) => getHistoryFullUrl(item) === src);
      return record?.id ? (await readClassicImageCache(HISTORY_CACHE_STORE, record.id))?.blob || null : null;
    },
    readPreview: (id) => readClassicImageCache(HISTORY_PREVIEW_STORE, id),
    writeOriginal: (id, blob) => writeClassicImageCache(HISTORY_CACHE_STORE, id, { blob }),
    writePreview: (id, preview) => writeClassicImageCache(HISTORY_PREVIEW_STORE, id, preview),
    fetchBlob: fetchClassicImageBlob,
    makePreview: runtime.makeBrowserPreview,
    validateBlob: async (blob) => {
      if (!blob?.size || !blob.type?.startsWith("image/")) return false;
      const bitmap = await runtime.decodeBrowserBlob(blob);
      const valid = bitmap.width > 0 && bitmap.height > 0;
      bitmap.close();
      return valid;
    },
  });
  return classicImageReader;
}

function setClassicImageState(img, state) {
  if (!img?.isConnected) return;
  const parent = img.parentElement;
  let message = parent.querySelector(":scope > .classic-image-status");
  if (state === "ready") {
    message?.remove();
    const card = img.closest(".history-item");
    if (card) setHistoryCacheBadge(card, "local");
    return;
  }
  if (!message) {
    message = document.createElement("div");
    message.className = "classic-image-status";
    message.style.cssText = "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:8px;z-index:1;background:var(--bg-card,#111);font-size:12px;color:var(--text-sub,#aaa);flex-direction:column";
    if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
    parent.appendChild(message);
  }
  message.textContent = state === "reading" ? "正在读取图片…" : state === "missing" ? "本地图片已清理或链接已失效" : "图片读取失败";
  if (state !== "reading") {
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "重试读取";
    retry.className = "classic-live-action-btn";
    retry.onclick = (event) => {
      event.stopPropagation();
      const input = classicImageBindings.get(img);
      if (!input) return;
      classicImageBinder.unbind(img);
      classicImageBinder.bind(img, { ...input, retry: true });
    };
    message.appendChild(retry);
  }
}

function bindClassicPreviewImage(img, input) {
  if (!img) return;
  registerClassicImageAsset(input);
  if (!classicImageBinder) classicImageBinder = window.ClassicImageRuntime.createImageBinder({ reader: getClassicImageReader(), onState: setClassicImageState });
  classicImageBindings.set(img, input);
  const owner = String(window.classicImageJobOwner || '');
  const bind = () => {
    if (img.isConnected && classicImageBindings.get(img) === input && owner === String(window.classicImageJobOwner || '')) classicImageBinder.bind(img, input);
  };
  if (input.record && window.ClassicResultAssets) {
    // Cold local history can paint before the server responds. Establish its
    // cache identity first so an expired URL cannot mask existing legacy bytes.
    void window.ClassicResultAssets.registerResult(input.record)
      .catch(error => console.warn('Result metadata recovery failed:', error)).then(bind);
  } else bind();
}

function releaseClassicImageTree(root) {
  if (!root) return;
  root.querySelectorAll("img").forEach((img) => {
    classicImageBinder?.unbind(img);
    classicImageBindings.delete(img);
  });
}

function getClassicOriginalAsset(src, retry = false) {
  return getClassicImageReader().acquire({ src, variant: "original", retry });
}

const CLASSIC_LIVE_TASKS_KEY = "nb_classic_live_tasks_v1";
// The live area holds work in progress plus results finished in the last
// 4 hours (the cloud original's lifetime); older results live in the gallery.
const CLASSIC_LIVE_MAX_TASKS = 12;
const CLASSIC_LIVE_TTL_MS = 4 * 60 * 60 * 1000;
const CLASSIC_LIVE_STALE_RUNNING_MS = 30 * 60 * 1000;
let classicLiveTasks = [];
let classicLiveSelectedId = "";
let classicLiveResizeTimer = null;
let classicLiveRenderSignature = "";

function isClassicMobileViewport() {
  try {
    return (
      window.innerWidth <= 768 ||
      window.matchMedia?.("(max-width: 768px)")?.matches === true ||
      /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent || "")
    );
  } catch (_) {
    return false;
  }
}

function isClassicHistoryTabActive() {
  const historyTab = document.getElementById("tab-gallery");
  return Boolean(historyTab && historyTab.classList.contains("active"));
}

function shouldAutoCacheHistoryImages() {
  return !isClassicMobileViewport() && isClassicHistoryTabActive();
}

function getClassicHistoryRenderLimit() {
  return isClassicMobileViewport() ? 30 : HISTORY_MAX_RECORDS;
}

function getClassicImageDisplayUrl(fullUrl = "", previewUrl = "") {
  const preview = String(previewUrl || "").trim();
  if (preview) return preview;
  return getClassicLine4ThumbUrl(fullUrl) || String(fullUrl || "").trim();
}

function makeClassicLiveId() {
  return `live_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeClassicLiveTask(task = {}) {
  const createdAt = Number(task.createdAt || task.submittedAt || Date.now());
  return {
    id: String(task.id || task.tempId || task.taskId || makeClassicLiveId()),
    tempId: String(task.tempId || ""),
    taskId: String(task.taskId || ""),
    clientRequestId: String(task.clientRequestId || ""),
    ownerId: String(task.ownerId || ""),
    jobId: String(task.jobId || task.taskId || ""),
    outputIndex: Math.max(0, Number(task.outputIndex || 0)),
    assetId: String(task.assetId || (task.ownerId && (task.jobId || task.taskId) && window.ImageResultStore?.resultId(task.ownerId, task.jobId || task.taskId, task.outputIndex || 0)) || ""),
    storageStatus: String(task.storageStatus || ""),
    cloudExpiresAt: Number(task.cloudExpiresAt || 0),
    connectionMessage: String(task.connectionMessage || ""),
    status: String(task.status || "running"),
    prompt: String(task.prompt || ""),
    modelLabel: String(task.modelLabel || task.model || ""),
    routeLabel: String(task.routeLabel || task.route || ""),
    size: String(task.size || ""),
    ratio: String(task.ratio || ""),
    index: Number(task.index || 1),
    quantity: Number(task.quantity || 1),
    referenceCount: Number(task.referenceCount || 0),
    originalUrl: String(task.originalUrl || task.fullUrl || task.resultUrl || task.url || ""),
    previewUrl: String(task.previewUrl || task.thumbnailUrl || ""),
    fastUrl: String(task.fastUrl || ""),
    compareUrl: String(task.compareUrl || ""),
    compareLabel: String(task.compareLabel || ""),
    errorMessage: String(task.errorMessage || ""),
    createdAt,
    completedAt: task.completedAt ? Number(task.completedAt) : 0,
    updatedAt: Number(task.updatedAt || Date.now()),
  };
}

// Finished tasks age out by completion time; unfinished ones stay so their
// progress survives a reload (stale ones are marked failed below).
function isClassicLiveTaskCurrent(task, now = Date.now()) {
  if (["submitting", "running"].includes(String(task.status || ""))) return true;
  const finishedAt = Number(task.completedAt || task.updatedAt || task.createdAt || now);
  return now - finishedAt < CLASSIC_LIVE_TTL_MS;
}
window.isClassicLiveTaskCurrent = isClassicLiveTaskCurrent;

function readClassicLiveTasks() {
  try {
    const raw = JSON.parse(localStorage.getItem(getClassicLiveStorageKey()) || "[]");
    const now = Date.now();
    classicLiveTasks = (Array.isArray(raw) ? raw : [])
      .map(normalizeClassicLiveTask)
      .filter((task) => isClassicLiveTaskCurrent(task, now))
      .map((task) => {
        const status = String(task.status || "");
        const lastTouchedAt = Number(task.updatedAt || task.createdAt || now);
        if (
          ["submitting", "running"].includes(status) &&
          !task.clientRequestId && !task.taskId.startsWith('job-') &&
          now - lastTouchedAt > CLASSIC_LIVE_STALE_RUNNING_MS
        ) {
          return {
            ...task,
            status: "failed",
            errorMessage: task.errorMessage || "任务长时间未返回结果，已自动标记为失败",
            completedAt: task.completedAt || now,
            updatedAt: now,
          };
        }
        return task;
      })
      .slice(0, CLASSIC_LIVE_MAX_TASKS);
  } catch (_) {
    classicLiveTasks = [];
  }
}

function normalizeHistoryRecord(item = {}) {
  const fullUrl = getHistoryFullUrl(item);
  if (!fullUrl && !item.id && !item.assetId) return null;
  const iso = value => {
    const date = new Date(value || Date.now());
    return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
  };
  const createdAt = iso(item.createdAt || item.completedAt);
  const completedAt = iso(item.completedAt || createdAt);
  const ownerId = String(item.ownerId || "");
  const jobId = String(item.jobId || item.taskId || "");
  const outputIndex = Math.max(0, Number(item.outputIndex || 0));
  const assetId = String(item.assetId || (ownerId && jobId && window.ImageResultStore?.resultId(ownerId, jobId, outputIndex)) || "");
  const date = new Date(completedAt);
  const time =
    String(item.time || "").trim() ||
    (Number.isNaN(date.getTime())
      ? ""
      : `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`);
  return {
    id: assetId || String(item.id || genHistoryId()),
    ownerId, jobId, outputIndex, assetId,
    legacyId: String(item.legacyId || (assetId && item.id && item.id !== assetId ? item.id : "")),
    storageStatus: String(item.storageStatus || ""),
    cloudExpiresAt: Number(item.cloudExpiresAt || 0),
    autoDownloadEligible: item.autoDownloadEligible === true,
    allowLegacyAssociation: item.allowLegacyAssociation === true,
    url: fullUrl,
    fullUrl,
    previewUrl: String(item.previewUrl || item.displayUrl || "").trim() || getClassicLine4ThumbUrl(fullUrl) || fullUrl,
    time,
    createdAt,
    completedAt,
    prompt: String(item.prompt || "").trim(),
  };
}

async function getHistoryMeta(id) {
  try {
    const db = await openHistoryCacheDB();
    const data = await new Promise((resolve, reject) => {
      const tx = db.transaction(HISTORY_META_STORE, "readonly");
      const req = tx.objectStore(HISTORY_META_STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return data;
  } catch (_) {
    return null;
  }
}

async function setHistoryMeta(id, value = {}) {
  try {
    const db = await openHistoryCacheDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(HISTORY_META_STORE, "readwrite");
      tx.objectStore(HISTORY_META_STORE).put({ id, ...value, updatedAt: Date.now() });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (e) {
    console.warn("setHistoryMeta failed:", e);
  }
}

async function readHistoryRecordsFromDB(options = {}) {
  const ownerId = String(options.ownerId ?? window.classicImageJobOwner ?? "");
  const db = await openHistoryCacheDB();
  try {
    const records = await new Promise((resolve, reject) => {
      const tx = db.transaction(HISTORY_RECORD_STORE, "readonly");
      const req = tx.objectStore(HISTORY_RECORD_STORE).getAll();
      let rows = [];
      req.onsuccess = () => { rows = Array.isArray(req.result) ? req.result : []; };
      tx.oncomplete = () => resolve(rows);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error("历史记录读取失败"));
    });
    return records.map(normalizeHistoryRecord).filter(record => record && (options.allOwners || record.ownerId === ownerId))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.outputIndex - b.outputIndex || a.id.localeCompare(b.id));
  } finally { db.close(); }
}

async function writeHistoryRecordsToDB(records = [], options = {}) {
  const incoming = (Array.isArray(records) ? records : []).map(normalizeHistoryRecord).filter(Boolean);
  const ownerId = String(options.ownerId ?? window.classicImageJobOwner ?? "");
  const db = await openHistoryCacheDB();
  try {
    // Read and merge inside the same readwrite transaction. IndexedDB serializes
    // these transactions across tabs, so simultaneous completions cannot lose rows.
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(HISTORY_RECORD_STORE, "readwrite");
      const store = tx.objectStore(HISTORY_RECORD_STORE);
      const request = store.getAll();
      let result = [];
      request.onsuccess = () => {
        try {
          const existing = (request.result || []).map(normalizeHistoryRecord).filter(Boolean);
          if (options.isCurrent && !options.isCurrent()) {
            result = existing.filter(record => record.ownerId === ownerId);
            return;
          }
          const byId = new Map(existing.map(record => [record.id, record]));
          if (options.replace) existing.filter(record => record.ownerId === ownerId).forEach(record => { byId.delete(record.id); store.delete(record.id); });
          for (const record of incoming) {
            const previous = byId.get(record.id);
            const legacy = record.ownerId && record.allowLegacyAssociation
              ? existing.find(item => !item.ownerId && item.fullUrl === record.fullUrl) : null;
            const merged = { ...previous, ...record,
              createdAt: previous?.createdAt || record.createdAt,
              completedAt: previous?.completedAt || record.completedAt,
              legacyId: previous?.legacyId || record.legacyId || legacy?.id || "",
              autoDownloadEligible: record.autoDownloadEligible,
            };
            byId.set(record.id, merged); store.put(merged);
          }
          const owners = new Set(incoming.map(record => record.ownerId));
          for (const owner of owners) {
            const owned = Array.from(byId.values()).filter(record => record.ownerId === owner)
              .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.outputIndex - b.outputIndex || a.id.localeCompare(b.id));
            owned.slice(HISTORY_MAX_RECORDS).forEach(record => { byId.delete(record.id); store.delete(record.id); });
          }
          // Removing a history row never silently removes the sole legacy Blob.
          result = Array.from(byId.values()).filter(record => record.ownerId === ownerId)
            .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.outputIndex - b.outputIndex || a.id.localeCompare(b.id));
        } catch (error) { reject(error); tx.abort(); }
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error("历史记录保存失败"));
    });
  } finally { db.close(); }
}

async function migrateLocalStorageHistoryToIndexedDB() {
  const meta = await getHistoryMeta(HISTORY_MIGRATION_KEY);
  if (meta?.done) return;
  let legacy = [];
  try {
    legacy = JSON.parse(localStorage.getItem("nb_history") || "[]");
  } catch (_) {
    legacy = [];
  }
  const migrated = (Array.isArray(legacy) ? legacy : [])
    .map((item) => {
      if (typeof item === "string") {
        return normalizeHistoryRecord({
          id: genHistoryId(),
          fullUrl: item,
          previewUrl: getClassicLine4ThumbUrl(item) || item,
          createdAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        });
      }
      return normalizeHistoryRecord(item);
    })
    .filter(Boolean);
  if (migrated.length > 0) {
    const existing = await readHistoryRecordsFromDB({ allOwners: true }).catch(() => []);
    const byUrl = new Set(existing.map((record) => getHistoryFullUrl(record)));
    const nextRecords = [...existing, ...migrated.filter((record) => !byUrl.has(getHistoryFullUrl(record)))];
    await writeHistoryRecordsToDB(nextRecords);
  }
  await setHistoryMeta(HISTORY_MIGRATION_KEY, { done: true });
}

function persistClassicLiveTasks() {
  try {
    const now = Date.now();
    classicLiveTasks = classicLiveTasks
      .map(normalizeClassicLiveTask)
      .filter((task) => isClassicLiveTaskCurrent(task, now))
      .sort((a, b) => Number(b.createdAt) - Number(a.createdAt) || Number(a.outputIndex || 0) - Number(b.outputIndex || 0) || String(a.id).localeCompare(String(b.id)))
      .slice(0, CLASSIC_LIVE_MAX_TASKS);
    localStorage.setItem(getClassicLiveStorageKey(), JSON.stringify(classicLiveTasks));
  } catch (_) {}
}

function getClassicLiveStorageKey() {
  return window.classicImageJobOwner ? `${CLASSIC_LIVE_TASKS_KEY}:${window.classicImageJobOwner}` : CLASSIC_LIVE_TASKS_KEY;
}
window.setClassicImageJobOwner = function (owner) {
  const next = String(owner || '');
  if (next === (window.classicImageJobOwner || '')) return;
  persistClassicLiveTasks();
  for (const img of classicImageBindings.keys()) {
    classicImageBinder?.unbind(img);
    delete img.dataset.inputKey;
    const card = img.closest('.history-item'); if (card) delete card.dataset.imageInput;
  }
  classicImageBindings.clear();
  classicAssetIdsBySource.clear();
  classicImageBinder = null;
  classicImageReader = null;
  if (document.getElementById('lightbox')) closeLightbox();
  classicLiveSelectedId = '';
  window.classicImageJobOwner = next;
  readClassicLiveTasks();
  classicLiveRenderSignature = '';
  renderClassicLiveTasks();
  renderClassicHistoryRecords([]);
};

function findClassicLiveTaskIndex(idOrTaskId, outputIndex) {
  const id = String(idOrTaskId || "").trim();
  if (!id) return -1;
  const exact = classicLiveTasks.findIndex(task => task.id === id);
  if (exact >= 0 && (outputIndex === undefined || Number(classicLiveTasks[exact].outputIndex || 0) === outputIndex)) return exact;
  return classicLiveTasks.findIndex(task => (task.tempId === id || task.taskId === id) && Number(task.outputIndex || 0) === Number(outputIndex || 0));
}

function getClassicLiveFullUrl(task = {}) {
  return String(task.originalUrl || task.fullUrl || task.resultUrl || task.url || "").trim();
}

function getClassicLivePreviewUrl(task = {}) {
  const fullUrl = getClassicLiveFullUrl(task);
  return String(task.previewUrl || task.thumbnailUrl || getClassicLine4ThumbUrl(fullUrl) || "").trim();
}

function formatClassicLiveClock(value) {
  const date = new Date(Number(value || Date.now()));
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hm = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  if (sameDay) return hm;
  return `${date.getMonth() + 1}/${date.getDate()} ${hm}`;
}

function getClassicLiveStatusLabel(status) {
  if (status === 'result-unavailable') return '图片保存异常';
  if (status === "success") return "已完成";
  if (status === "failed") return "失败";
  if (status === "submitting") return "提交中";
  return "生成中";
}

function cleanClassicLiveMeta(meta = {}) {
  const cleaned = { ...meta };
  ["prompt", "modelLabel", "routeLabel", "size", "ratio"].forEach((key) => {
    if (String(cleaned[key] || "").trim() === "") delete cleaned[key];
  });
  ["quantity", "referenceCount"].forEach((key) => {
    if (!Number.isFinite(Number(cleaned[key])) || Number(cleaned[key]) <= 0) delete cleaned[key];
  });
  return cleaned;
}

function getClassicLiveCurrentPillLabel(pillId) {
  const pill = document.getElementById(pillId);
  return String(pill?.querySelector(".trigger-label")?.textContent || "").trim();
}

// Internal ids (model / route) are never shown; cards show the catalog names.
function classicDisplayName(kind, value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const list = kind === "route" ? getClassicRoutes() : getClassicModels();
    const hit = list.find((item) => String(item.id || "") === raw);
    if (hit) return String(hit.label || hit.name || raw);
  } catch (_) {}
  // Not in the catalog: show nothing rather than an internal identifier.
  return /^[a-z0-9][a-z0-9._-]*$/i.test(raw) && /[-_.]/.test(raw) ? "" : raw;
}

function getClassicLiveTaskDetails(task = {}) {
  const prompt = String(task.prompt || document.getElementById("prompt")?.value || "").trim();
  const showName = typeof classicDisplayName === "function" ? classicDisplayName : (kind, value) => String(value || "");
  const modelLabel = String(showName("model", task.modelLabel) || getClassicLiveCurrentPillLabel("modelPill") || "未记录").trim();
  const routeLabel = String(showName("route", task.routeLabel) || getClassicLiveCurrentPillLabel("linePill") || "未记录").trim();
  const ratio = String(task.ratio || getClassicLiveCurrentPillLabel("ratioPill") || "").trim();
  const size = String(task.size || getClassicLiveCurrentPillLabel("sizePill") || "").trim();
  const quantity = Number(task.quantity || 0);
  const quantityText =
    quantity > 0 ? `${quantity}张` : String(getClassicLiveCurrentPillLabel("qtyPill") || "").trim();
  const referenceCount = Number(
    task.referenceCount ||
      (typeof refImages !== "undefined" && Array.isArray(refImages) ? refImages.length : 0) ||
      0,
  );
  const timeValue = task.completedAt || task.createdAt || Date.now();
  return {
    prompt: prompt || "未记录提示词",
    modelLabel,
    routeLabel,
    ratio,
    size,
    quantityText,
    referenceCount,
    timeText: formatClassicLiveClock(timeValue) || "-",
  };
}

function buildClassicLiveInfoHtml(task = {}) {
  const details = getClassicLiveTaskDetails(task);
  const paramText = [
    details.ratio ? `比例 ${details.ratio}` : "",
    details.size ? `尺寸 ${details.size}` : "",
    details.quantityText ? `数量 ${details.quantityText}` : "",
    details.referenceCount > 0 ? `参考图 ${details.referenceCount}` : "参考图 0",
  ]
    .filter(Boolean)
    .join(" / ");
  return `
    <div class="classic-live-info-head">
      <span>图像信息</span>
      <b>${escapeHtml(details.timeText)}</b>
    </div>
    <div class="classic-live-info-body">
      <div class="classic-live-prompt-row">
        <span>提示词</span>
        <p>${escapeHtml(details.prompt)}</p>
      </div>
      <div class="classic-live-detail-grid">
        <div>
          <span>模型</span>
          <b>${escapeHtml(details.modelLabel || "未记录")}</b>
        </div>
        <div>
          <span>线路</span>
          <b>${escapeHtml(details.routeLabel || "未记录")}</b>
        </div>
        <div>
          <span>参数</span>
          <b>${escapeHtml(paramText || "当前配置")}</b>
        </div>
        <div>
          <span>生成时间</span>
          <b>${escapeHtml(details.timeText)}</b>
        </div>
      </div>
    </div>
  `;
}

function renderClassicLiveTasks() {
  const grid = document.getElementById("classicLiveGrid");
  if (!grid) return;
  const desktop = typeof window.matchMedia === "function" && window.matchMedia("(min-width: 769px)").matches && !CLASSIC_VIP_MODE;
  const signature = JSON.stringify([desktop, classicLiveSelectedId, classicLiveTasks.map(({updatedAt, ...task}) => task)]);
  if (signature === classicLiveRenderSignature && grid.childElementCount) return;
  classicLiveRenderSignature = signature;
  const container = document.getElementById("imgContainer");
  if (container) container.style.display = "flex";
  for (const [id, count, label] of [
    ["classicLiveRunning", classicLiveTasks.filter(task => ["running", "submitting"].includes(task.status)).length, "进行中"],
    ["classicLiveDone", classicLiveTasks.filter(task => task.status === "success").length, "已完成"],
    ["classicLiveFailed", classicLiveTasks.filter(task => task.status === "failed").length, "失败"],
  ]) {
    const el = document.getElementById(id); if (el) el.textContent = label + " " + count;
  }
  const clear = document.getElementById("classicLiveClearBtn"); if (clear) clear.disabled = !classicLiveTasks.length;
  if (!classicLiveTasks.length) {
    const empty = grid.querySelector("#classicLiveEmpty") || document.createElement("div");
    empty.id = "classicLiveEmpty"; empty.className = "classic-live-empty";
    if (!empty.querySelector(".classic-live-empty-title")) {
      empty.innerHTML = '<div class="classic-live-empty-title">暂无进行中的任务</div>'
        + '<div class="classic-live-empty-sub">这里只显示 4 小时内的生成结果，更早的作品在画廊。</div>'
        + '<button type="button" class="classic-live-gallery-link" onclick="switchTab(\'gallery\')">去画廊查看 →</button>';
    }
    patchClassicChildren(grid, [empty]); return;
  }
  if (!desktop) {
    const previous = new Map(Array.from(grid.children).map(card => [card.dataset.liveId, card]));
    const cards = classicLiveTasks.map((task, index) => patchClassicLiveCard(previous.get(task.id), task, index === 0));
    patchClassicChildren(grid, cards); return;
  }
  const selected = classicLiveTasks.find(task => task.id === classicLiveSelectedId) || classicLiveTasks[0];
  classicLiveSelectedId = selected.id;
  const previousPrimary = grid.querySelector(":scope > .classic-live-card");
  const primary = patchClassicLiveCard(previousPrimary?.dataset.liveId === selected.id ? previousPrimary : null, selected, true);
  const info = grid.querySelector(":scope > .classic-live-selected-info") || document.createElement("div");
  info.className = "classic-live-selected-info";
  const infoHtml = buildClassicLiveInfoHtml(selected);
  if (info.dataset.infoHtml !== infoHtml) { info.innerHTML = infoHtml; info.dataset.infoHtml = infoHtml; }
  const children = [primary, info];
  if (classicLiveTasks.length > 1) {
    const strip = grid.querySelector(":scope > .classic-live-strip") || document.createElement("div"); strip.className = "classic-live-strip";
    const oldThumbs = new Map(Array.from(strip.children).map(thumb => [thumb.dataset.liveId, thumb]));
    const thumbs = classicLiveTasks.map(task => {
      let thumb = oldThumbs.get(task.id);
      if (!thumb) {
        thumb = document.createElement("button"); thumb.type = "button";
        thumb.innerHTML = '<div class="classic-live-thumb-media"></div><div class="classic-live-thumb-meta"><span></span><b></b></div>';
        thumb.onclick = () => { classicLiveSelectedId = thumb.dataset.liveId; renderClassicLiveTasks(); };
      }
      thumb.className = "classic-live-thumb-card" + (task.id === selected.id ? " active" : "") + (task.status === "failed" ? " is-failed" : "");
      thumb.dataset.liveId = task.id;
      patchClassicLiveMedia(thumb, task, ".classic-live-thumb-media");
      thumb.querySelector(".classic-live-thumb-meta span").textContent = getClassicLiveStatusLabel(task.status) + " #" + (task.index || 1);
      thumb.querySelector(".classic-live-thumb-meta b").textContent = formatClassicLiveClock(task.completedAt || task.createdAt);
      return thumb;
    });
    patchClassicChildren(strip, thumbs); children.push(strip);
  }
  patchClassicChildren(grid, children);
}

function patchClassicChildren(parent, children) {
  const retained = new Set(children);
  Array.from(parent.children).forEach(child => { if (!retained.has(child)) { releaseClassicImageTree(child); child.remove(); } });
  children.forEach((child, index) => { if (parent.children[index] !== child) parent.insertBefore(child, parent.children[index] || null); });
}

function patchClassicLiveMedia(card, task, selector = ".classic-live-media") {
  const media = card.querySelector(selector);
  const full = getClassicLiveFullUrl(task), preview = getClassicLivePreviewUrl(task);
  const success = task.status === "success" && full;
  card.dataset.fullUrl = full; card.dataset.previewUrl = preview;
  if (success) {
    let img = media.querySelector("img");
    if (!img) {
      media.querySelector(".classic-live-pending-visual, .classic-live-error, .classic-live-thumb-pending")?.remove();
      img = document.createElement("img"); img.alt = "生成结果预览"; img.loading = "lazy"; img.decoding = "async"; media.prepend(img);
    }
    const imageKey = JSON.stringify([task.assetId || task.id, full, preview]);
    if (img.dataset.inputKey !== imageKey) {
      img.dataset.inputKey = imageKey;
      bindClassicPreviewImage(img, { id: task.assetId || task.id, src: full, previewSrc: preview, record: { ...task, fullUrl: full } });
    }
  } else {
    const img = media.querySelector("img"); if (img) { releaseClassicImageTree(media); img.remove(); }
    let message = media.querySelector(".classic-live-pending-visual, .classic-live-error, .classic-live-thumb-pending");
    if (!message) { message = document.createElement("div"); media.prepend(message); }
    const failed = ["failed", "result-unavailable"].includes(task.status);
    message.className = failed ? "classic-live-error" : "classic-live-pending-visual";
    if (!failed && !message.querySelector(".classic-live-spinner")) message.innerHTML = '<div class="classic-live-spinner"></div><div class="classic-live-pending-message"></div><div class="classic-live-loading-bar"></div>';
    const text = task.errorMessage || task.connectionMessage || (task.status === "submitting" ? "正在提交任务…" : "后台生成中…");
    if (failed) message.textContent = text; else message.querySelector(".classic-live-pending-message").textContent = text;
  }
}

function patchClassicLiveCard(card, task, primary) {
  if (!card) {
    card = document.createElement("div");
    card.innerHTML = '<div class="classic-live-media"><div class="classic-live-meta"><span class="classic-live-chip"></span><span class="classic-live-meta-end"><span class="classic-live-time"></span><span class="history-cache-badge cloud"></span></span></div></div><div class="classic-live-info"><div><div class="classic-live-prompt"></div><div class="classic-live-config"></div></div><div class="classic-live-actions"></div></div>';
    const actions = card.querySelector(".classic-live-actions");
    for (const [action, label] of [["mj9", "V9 操作"], ["upscale", "8K超清"], ["compare", "对比"], ["zoom", "放大"], ["download", "下载原图"], ["folder", "📂"], ["fast", "快速下载"], ["regen", "重生"], ["ref", "参考"], ["copy", "复制图片"], ["recover", "从本地恢复"], ["delete", "删除"]]) {
      const button = document.createElement("button"); button.type = "button"; button.className = "classic-live-action-btn" + (action === "upscale" ? " is-primary-action" : ""); button.dataset.action = action;
      if (action === "upscale") {
        const badge = document.createElement("img"); badge.src = "/8k-ultra-hd.svg"; badge.alt = ""; badge.setAttribute("aria-hidden", "true");
        const text = document.createElement("span"); text.textContent = label;
        button.append(badge, text);
      } else button.textContent = label;
      if (action === "fast") button.title = "高质量 JPEG，体积更小，适合网络较慢时下载";
      if (action === "folder") { button.title = "下载的图片在哪里"; button.setAttribute("aria-label", "下载的图片在哪里"); }
      button.onclick = event => {
        event.stopPropagation(); const src = card.dataset.fullUrl;
        if (action === "mj9") window.MJ9.open({taskId:card.dataset.mj9Task,index:Number(card.dataset.mj9Index),uiMode:'classic'});
        if (action === "zoom") openLightbox(src);
        if (action === "download") downloadSingleImg(src);
        if (action === "upscale") window.openClassicUpscale?.(src, card.dataset.prompt || "");
        if (action === "compare") window.openClassicCompare?.(card.dataset.compareUrl, src, card.dataset.compareLabel);
        if (action === "folder") window.openClassicFolderBrowser?.();
        if (action === "fast" && card.dataset.fastUrl) {
          const link = document.createElement("a");
          link.href = card.dataset.fastUrl + (card.dataset.fastUrl.includes("?") ? "&" : "?") + "download=1";
          link.download = "";
          document.body.appendChild(link); link.click(); link.remove();
        }
        if (action === "regen") regenerateFromHistory(encodeURIComponent(card.dataset.prompt || ""));
        if (action === "ref") useAsRef(src, button);
        if (action === "copy") copyClassicImage(src);
        if (action === "recover") window.restoreClassicLocalFile?.(card.dataset.assetId || card.dataset.liveId, src);
        if (action === "delete") removeClassicLiveTask(card.dataset.liveId);
      };
      actions.appendChild(button);
    }
    card.querySelector(".classic-live-media").ondblclick = () => { if (card.dataset.fullUrl) openLightbox(card.dataset.fullUrl); };
  }
  card.className = "classic-live-card" + (primary ? " is-primary" : "") + (task.status === "success" ? " is-success" : "") + (task.status === "failed" ? " is-failed" : "");
  card.dataset.liveId = task.id; card.dataset.assetId = task.assetId || task.id; card.dataset.prompt = task.prompt || "";
  patchClassicLiveMedia(card, task);
  card.querySelector(".classic-live-chip").textContent = getClassicLiveStatusLabel(task.status) + " #" + (task.index || 1);
  card.querySelector(".classic-live-time").textContent = formatClassicLiveClock(task.completedAt || task.createdAt);
  card.querySelector(".classic-live-prompt").textContent = task.prompt || "未记录提示词";
  const showName = typeof classicDisplayName === "function" ? classicDisplayName : (kind, value) => String(value || "");
  card.querySelector(".classic-live-config").textContent = [showName("model", task.modelLabel), showName("route", task.routeLabel), task.size, task.ratio].filter(Boolean).join(" / ");
  card.dataset.mj9Task = task.jobId || task.taskId || "";
  card.dataset.mj9Index = String(Number(task.outputIndex || 0) + 1);
  card.dataset.fastUrl = task.fastUrl || "";
  card.dataset.compareUrl = task.compareUrl || "";
  card.dataset.compareLabel = task.compareLabel || "";
  card.querySelectorAll("[data-action]").forEach(button => {
    button.hidden = (button.dataset.action === "mj9" && (!card.dataset.mj9Task || !/^midjourney[ -]v9$/i.test(task.modelLabel))) ||
      (button.dataset.action !== "delete" && task.status !== "success") || (button.dataset.action === "fast" && !task.fastUrl) || (button.dataset.action === "compare" && !task.compareUrl);
  });
  window.refreshClassicCacheBadge?.(card, task.assetId || task.id);
  return card;
}


function createClassicLiveTask(snapshot = {}) {
  const task = normalizeClassicLiveTask({
    ...snapshot,
    id: snapshot.id || makeClassicLiveId(),
    tempId: snapshot.tempId || "",
    status: snapshot.status || "submitting",
    createdAt: snapshot.createdAt || Date.now(),
    updatedAt: Date.now(),
  });
  classicLiveTasks = [task, ...classicLiveTasks.filter((item) => item.id !== task.id)];
  persistClassicLiveTasks();
  renderClassicLiveTasks();
  return task.id;
}

function ensureClassicLiveTaskForPending(snapshot = {}) {
  const taskId = String(snapshot.taskId || snapshot.id || "").trim();
  if (!taskId) return "";
  const existingIndex = findClassicLiveTaskIndex(taskId);
  const existingTask = existingIndex >= 0 ? classicLiveTasks[existingIndex] : null;
  if (
    existingTask?.status === "success" &&
    ["running", "submitting"].includes(String(snapshot.status || "running"))
  ) {
    return existingTask.id;
  }
  const nextTask = normalizeClassicLiveTask({
    ...existingTask,
    ...snapshot,
    id: existingIndex >= 0 ? classicLiveTasks[existingIndex].id : taskId,
    taskId,
    createdAt: existingTask?.createdAt || snapshot.createdAt,
    status: snapshot.status || "running",
    updatedAt: Date.now(),
  });
  if (existingIndex >= 0) {
    classicLiveTasks[existingIndex] = {
      ...classicLiveTasks[existingIndex],
      ...nextTask,
      originalUrl: classicLiveTasks[existingIndex].originalUrl || nextTask.originalUrl,
      previewUrl: classicLiveTasks[existingIndex].previewUrl || nextTask.previewUrl,
    };
  } else {
    classicLiveTasks.unshift(nextTask);
  }
  persistClassicLiveTasks();
  renderClassicLiveTasks();
  return nextTask.id;
}

function updateClassicLiveTask(idOrTaskId, updates = {}) {
  const idx = findClassicLiveTaskIndex(idOrTaskId);
  if (idx < 0) return "";
  const previous = classicLiveTasks[idx];
  const next = normalizeClassicLiveTask({
    ...previous,
    ...updates,
    createdAt: previous.createdAt,
    updatedAt: previous.updatedAt,
  });
  if (JSON.stringify(next) === JSON.stringify(previous)) return previous.id;
  next.updatedAt = Date.now();
  classicLiveTasks[idx] = next;
  persistClassicLiveTasks();
  renderClassicLiveTasks();
  return next.id;
}

function removeClassicLiveTask(idOrTaskId) {
  const normalizedId = String(idOrTaskId || "").trim();
  if (!normalizedId) return false;

  const removedTask = classicLiveTasks.find(
    (task) => task.id === normalizedId || task.taskId === normalizedId,
  );
  const nextTasks = classicLiveTasks.filter(
    (task) => task.id !== normalizedId && task.taskId !== normalizedId,
  );
  if (nextTasks.length === classicLiveTasks.length) return false;

  classicLiveTasks = nextTasks;
  if (
    classicLiveSelectedId === normalizedId ||
    (removedTask &&
      (classicLiveSelectedId === removedTask.id ||
        classicLiveSelectedId === removedTask.taskId))
  ) {
    classicLiveSelectedId = "";
  }
  persistClassicLiveTasks();
  renderClassicLiveTasks();
  return true;
}

function clearClassicLiveTasks(options = {}) {
  if (!classicLiveTasks.length) return false;
  classicLiveTasks = [];
  classicLiveSelectedId = "";
  persistClassicLiveTasks();
  renderClassicLiveTasks();
  if (!options.silent && typeof showSoftToast === "function") {
    showSoftToast("创作页列表已清空");
  }
  return true;
}

function promoteClassicLiveTask(tempId, taskId, updates = {}) {
  const id = String(tempId || taskId || "").trim();
  const taskKey = String(taskId || "").trim();
  if (!id && !taskKey) return "";
  const idx = findClassicLiveTaskIndex(id || taskKey);
  if (idx < 0) {
    return ensureClassicLiveTaskForPending({ ...updates, taskId: taskKey, status: "running" });
  }
  const preserveSuccess = classicLiveTasks[idx].status === 'success' && (!updates.status || ['running', 'submitting'].includes(updates.status));
  const next = normalizeClassicLiveTask({
    ...classicLiveTasks[idx],
    ...updates,
    id: classicLiveTasks[idx].id,
    taskId: taskKey || classicLiveTasks[idx].taskId,
    jobId: taskKey || classicLiveTasks[idx].jobId,
    assetId: '',
    createdAt: classicLiveTasks[idx].createdAt,
    status: preserveSuccess ? 'success' : updates.status || "running",
    updatedAt: Date.now(),
  });
  classicLiveTasks[idx] = next;
  persistClassicLiveTasks();
  renderClassicLiveTasks();
  return classicLiveTasks[idx].id;
}

function completeClassicLiveTask(idOrTaskId, url, meta = {}) {
  const fullUrl = String(url || meta.originalUrl || meta.fullUrl || "").trim();
  let id = String(idOrTaskId || meta.taskId || "").trim();
  const outputIndex = Number(meta.outputIndex || 0);
  const cleanedMeta = cleanClassicLiveMeta(meta);
  const exact = classicLiveTasks.findIndex(task => task.id === id);
  let idx = exact >= 0 && classicLiveTasks[exact].status !== 'success' ? exact : findClassicLiveTaskIndex(id, outputIndex);
  if (idx < 0 && outputIndex > 0 && classicLiveTasks.some(task => task.id === id)) id = `${id}:output:${outputIndex}`;
  if (idx < 0) {
    const createdId = createClassicLiveTask({
      ...cleanedMeta,
      id: id || makeClassicLiveId(),
      taskId: meta.taskId || id,
      outputIndex,
      status: "running",
    });
    idx = findClassicLiveTaskIndex(createdId);
  }
  if (idx < 0) return "";
  const previous = classicLiveTasks[idx];
  const next = normalizeClassicLiveTask({
    ...previous,
    ...cleanedMeta,
    id: previous.id,
    ownerId: meta.ownerId || previous.ownerId || window.classicImageJobOwner || '',
    jobId: meta.jobId || meta.taskId || previous.jobId || previous.taskId || previous.id,
    outputIndex,
    assetId: meta.assetId || '',
    status: "success",
    originalUrl: fullUrl || previous.originalUrl,
    previewUrl: String(meta.previewUrl || previous.previewUrl || getClassicLine4ThumbUrl(fullUrl) || ""),
    errorMessage: "",
    createdAt: previous.createdAt,
    completedAt: Number(previous.completedAt || meta.completedAt || Date.now()),
    updatedAt: previous.updatedAt,
  });
  if (JSON.stringify(next) === JSON.stringify(previous)) return previous.id;
  next.updatedAt = Date.now();
  classicLiveTasks[idx] = next;
  persistClassicLiveTasks();
  renderClassicLiveTasks();
  const record = { ...next, fullUrl: next.originalUrl, autoDownloadEligible: meta.autoDownloadEligible !== false };
  const operation = meta.autoDownloadEligible !== false ? window.cacheClassicResult?.(record) : window.ClassicResultAssets?.registerResult(record);
  if (operation) void operation.catch(error => console.warn("Original cache preparation failed:", error));
  return next.id;
}

function failClassicLiveTask(idOrTaskId, message, meta = {}) {
  const id = String(idOrTaskId || meta.taskId || "").trim();
  const cleanedMeta = cleanClassicLiveMeta(meta);
  let idx = findClassicLiveTaskIndex(id);
  if (idx < 0) {
    const createdId = createClassicLiveTask({
      ...cleanedMeta,
      id: id || makeClassicLiveId(),
      taskId: meta.taskId || id,
      status: "running",
    });
    idx = findClassicLiveTaskIndex(createdId);
  }
  if (idx < 0) return "";
  classicLiveTasks[idx] = normalizeClassicLiveTask({
    ...classicLiveTasks[idx],
    ...cleanedMeta,
    status: "failed",
    errorMessage: String(message || "生成失败，请重试"),
    completedAt: Number(meta.completedAt || Date.now()),
    updatedAt: Date.now(),
  });
  persistClassicLiveTasks();
  renderClassicLiveTasks();
  return classicLiveTasks[idx].id;
}

window.createClassicLiveTask = createClassicLiveTask;
window.ensureClassicLiveTaskForPending = ensureClassicLiveTaskForPending;
window.updateClassicLiveTask = updateClassicLiveTask;
window.promoteClassicLiveTask = promoteClassicLiveTask;
window.completeClassicLiveTask = completeClassicLiveTask;
window.failClassicLiveTask = failClassicLiveTask;
window.removeClassicLiveTask = removeClassicLiveTask;
window.clearClassicLiveTasks = clearClassicLiveTasks;
window.renderClassicLiveTasks = renderClassicLiveTasks;

function getGenerationRecordPrimaryUrl(record = {}) {
  return String(record?.resultUrls?.[0] || record?.previewUrl || record?.url || "").trim();
}

function getGenerationRecordClientLiveIds(record = {}) {
  const meta = record?.meta && typeof record.meta === "object" ? record.meta : {};
  return new Set(
    [
      meta.clientLiveTaskId,
      ...(Array.isArray(meta.clientLiveTaskIds) ? meta.clientLiveTaskIds : []),
      ...(Array.isArray(meta.liveTaskIds) ? meta.liveTaskIds : []),
    ]
      .map((item) => String(item || "").trim())
      .filter(Boolean),
  );
}

function reconcileClassicLiveTasksWithGenerationRecords(records = []) {
  if (!Array.isArray(records) || !records.length || !classicLiveTasks.length) return false;
  let changed = false;
  classicLiveTasks = classicLiveTasks.map(task => {
    if (task.ownerId && task.ownerId !== String(window.classicImageJobOwner || "")) return task;
    const matched = records.find(record => {
      if (!["SUCCESS", "FAILED"].includes(String(record.status || "").toUpperCase())) return false;
      const ids = getGenerationRecordClientLiveIds(record);
      const jobId = String(record.meta?.imageJobId || record.taskId || "");
      const explicit = (jobId && [task.jobId, task.taskId].includes(jobId)) || [task.id, task.tempId, task.taskId].some(id => id && ids.has(id));
      return explicit;
    });
    if (!matched) return task;
    const status = String(matched.status || "").toUpperCase();
    const slot = Number(task.outputIndex || 0);
    const fullUrl = matched.resultUrls?.[slot] || (slot === 0 ? getGenerationRecordPrimaryUrl(matched) : "");
    if (status === "SUCCESS" && !fullUrl) return task;
    if (status === "FAILED" && task.status === "success") return task;
    const completedAt = task.completedAt || Date.parse(matched.completedAt || "") || Date.now();
    const next = normalizeClassicLiveTask({ ...task,
      status: status === "SUCCESS" ? "success" : "failed",
      originalUrl: fullUrl || task.originalUrl,
      previewUrl: matched.previewUrls?.[slot] || (slot === 0 ? matched.previewUrl : "") || task.previewUrl || getClassicLine4ThumbUrl(fullUrl) || "",
      storageStatus: matched.meta?.storageStatus || task.storageStatus,
      errorMessage: status === "SUCCESS" ? "" : matched.errorMessage || task.errorMessage || "生成失败",
      completedAt, cloudExpiresAt: task.cloudExpiresAt || (matched.completedAt ? completedAt + 4 * 60 * 60 * 1000 : 0),
    });
    if (JSON.stringify(next) === JSON.stringify(task)) return task;
    changed = true; next.updatedAt = Date.now();
    if (next.status === "success" && next.ownerId && window.ClassicResultAssets) {
      void window.ClassicResultAssets.registerResult({ ...next, fullUrl: next.originalUrl }).catch(error => console.warn("Result metadata recovery failed:", error));
    }
    return next;
  });
  if (changed) { persistClassicLiveTasks(); renderClassicLiveTasks(); }
  return changed;
}

window.reconcileClassicLiveTasksWithGenerationRecords = reconcileClassicLiveTasksWithGenerationRecords;

// A page left open must also let results age out into the gallery.
setInterval(() => {
  const before = classicLiveTasks.length;
  const now = Date.now();
  classicLiveTasks = classicLiveTasks.filter(task => isClassicLiveTaskCurrent(task, now));
  if (classicLiveTasks.length !== before) { persistClassicLiveTasks(); renderClassicLiveTasks(); }
}, 5 * 60 * 1000);

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    readClassicLiveTasks();
    renderClassicLiveTasks();
  });
} else {
  readClassicLiveTasks();
  renderClassicLiveTasks();
}

window.addEventListener("resize", () => {
  if (classicLiveResizeTimer) clearTimeout(classicLiveResizeTimer);
  classicLiveResizeTimer = window.setTimeout(() => {
    renderClassicLiveTasks();
  }, 160);
});

function clearHistoryObjectUrlRefs() {
  classicHistoryRenderGeneration += 1;
  releaseClassicImageTree(document.getElementById("historyGrid"));
  historyObjectUrls.forEach((url) => URL.revokeObjectURL(url));
  historyObjectUrls = [];
}

function parseAspectRatio(ratioText) {
  const txt = String(ratioText || "").trim();
  const m = txt.match(/^(\d+)\s*:\s*(\d+)$/);
  if (!m) return { w: 1, h: 1, text: "1:1" };
  const w = parseInt(m[1], 10);
  const h = parseInt(m[2], 10);
  if (!w || !h) return { w: 1, h: 1, text: "1:1" };
  return { w, h, text: `${w}:${h}` };
}

function getClassicSelectedModelId(fallback = imageModel) {
  return String(
    document.getElementById("modelPill")?.getAttribute("data-selected-value") ||
      fallback ||
      "",
  ).trim();
}

function isClassicGptImageModel(modelId = null) {
  const selected = getClassicSelectedModelId(modelId || imageModel);
  return (
    selected.toLowerCase().startsWith("seedream-") ||
    /^gpt-image-2(?:$|-|\.[56](?:-|$))/i.test(String(selected || "").trim())
  );
}

function isClassicMidjourneyModel(modelId = null) {
  return /^midjourney(?:-|\s)/i.test(getClassicSelectedModelId(modelId || imageModel));
}

function getCurrentRefImageLimit(modelId = imageModel) {
  const selected = getClassicSelectedModelId(modelId);
  if (selected === "midjourney-v9" || selected === "midjourney-v8.2-tehui") return 5;
  if (selected === "higgsfield-soul-2") return 1;
  if (selected === "higgsfield-soul-cinema") return 0;
  return isClassicGptImageModel(modelId) ? GPT_MAX_REF_IMAGES : DEFAULT_MAX_REF_IMAGES;
}

function readClassicGptOutputCompression() {
  try {
    const rawValue = String(localStorage.getItem(GPT_IMAGE_OUTPUT_COMPRESSION_KEY) || "").trim();
    if (!rawValue) return null;
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) return null;
    return Math.max(0, Math.min(100, Math.round(parsed)));
  } catch (_) {
    return null;
  }
}

function getClassicSupportedGptQualities() {
  if (isClassicMidjourneyModel()) return ['0.25', '0.5', '1', '2'];
  if (!isClassicGptImageModel()) return GPT_IMAGE_QUALITY_VALUES.slice(0, 6);
  if (window.ClassicImageQualityPolicy.isSeedreamModel(getClassicSelectedModelId())) return ["auto"];
  const route = getClassicSelectedRoute();
  const configured = Array.isArray(route?.supportedQualities)
    ? route.supportedQualities
        .map((value) => String(value || "").trim().toLowerCase())
        .filter((value) => GPT_IMAGE_QUALITY_VALUES.includes(value))
    : [];
  return configured.length ? Array.from(new Set(configured)) : GPT_IMAGE_QUALITY_VALUES.slice(0, 6);
}

function getClassicGptSettings() {
  try {
    const quality = String(localStorage.getItem(GPT_IMAGE_QUALITY_KEY) || GPT_IMAGE_DEFAULTS.quality).trim().toLowerCase();
    const supportedQualities = getClassicSupportedGptQualities();
    const animation = getClassicSelectedRoute()?.id === 'gpt-image-2.6-sunburst-osodm-1k';
    return {
      quality: supportedQualities.includes(quality)
        ? quality
        : supportedQualities.includes('auto') ? 'auto'
        : supportedQualities.includes('medium') ? 'medium'
        : supportedQualities.includes('1') ? '1' : supportedQualities[0],
      outputFormat: animation && localStorage.getItem('classic_animation_format') === 'gif' ? 'gif' : GPT_IMAGE_DEFAULTS.outputFormat,
      outputCompression: null,
      moderation: GPT_IMAGE_DEFAULTS.moderation,
      ...(animation ? {
        complexity: localStorage.getItem('classic_animation_complexity') || 'auto',
        frameCount: Number(localStorage.getItem('classic_animation_frames') || 9),
        frameDurationMs: Number(localStorage.getItem('classic_animation_duration') || 200),
      } : {}),
    };
  } catch (_) {
    return { ...GPT_IMAGE_DEFAULTS };
  }
}

function setClassicAnimationSetting(key, value) {
  localStorage.setItem('classic_animation_' + key, String(value));
  updateClassicGptSettingsUi();
}

function setClassicGptCompression(value) {
  const input = document.getElementById("gptOutputCompressionInput");
  const format = document.getElementById("gptOutputFormatPill")?.getAttribute("data-selected-value") || "png";
  if (String(format).toLowerCase() === "png") {
    localStorage.removeItem(GPT_IMAGE_OUTPUT_COMPRESSION_KEY);
    if (input) input.value = "";
    return;
  }

  const trimmed = String(value || "").trim();
  if (!trimmed) {
    localStorage.removeItem(GPT_IMAGE_OUTPUT_COMPRESSION_KEY);
    if (input) input.value = "";
    return;
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return;
  const normalized = Math.max(0, Math.min(100, Math.round(parsed)));
  localStorage.setItem(GPT_IMAGE_OUTPUT_COMPRESSION_KEY, String(normalized));
  if (input) input.value = String(normalized);
}

function updateClassicGptCompressionState() {
  const input = document.getElementById("gptOutputCompressionInput");
  const format = String(
    document.getElementById("gptOutputFormatPill")?.getAttribute("data-selected-value") || GPT_IMAGE_DEFAULTS.outputFormat,
  ).toLowerCase();
  if (!input) return;

  const disabled = format === "png";
  input.disabled = disabled;
  if (disabled) {
    input.value = "";
  } else {
    const compression = getClassicGptSettings().outputCompression;
    input.value = compression === null ? "" : String(compression);
  }
}

function updateClassicRefUploadHint() {
  const limit = getCurrentRefImageLimit();
  const hint = document.getElementById("uploadHintText");
  if (hint) {
    hint.textContent = `最多${limit}张`;
  }
  if (typeof syncRefAddTile === "function") syncRefAddTile();
  updateRefCountBadge();
}

function enforceCurrentRefImageLimit() {
  if (["higgsfield-soul-2", "higgsfield-soul-cinema"].includes(getClassicSelectedModelId())) return false;
  const limit = getCurrentRefImageLimit();
  if (!Array.isArray(refImages) || refImages.length <= limit) {
    updateClassicRefUploadHint();
    return false;
  }
  refImages = refImages.slice(0, limit);
  renderThumbs();
  showSoftToast(`当前模型最多支持 ${limit} 张参考图，已保留前 ${limit} 张`);
  return true;
}

function updateClassicGptSettingsUi() {
  // Quality is a GPT-only fourth cell in the main parameter row.
  const qualityModule = document.getElementById("gptImageSettingsRow");
  const isVisible = isClassicGptImageModel() && window.ClassicImageQualityPolicy.shouldShowQualitySelector(getClassicSelectedModelId());
  if (qualityModule) {
    qualityModule.style.display = isVisible ? "" : "none";
    qualityModule.closest(".params-row")?.classList.toggle("has-quality", isVisible);
  }

  const settings = getClassicGptSettings();
  const animation = getClassicSelectedRoute()?.id === 'gpt-image-2.6-sunburst-osodm-1k';
  const animationModule = document.getElementById('gptAnimationSettings');
  if (animationModule) animationModule.hidden = !animation;
  if (animation) {
    const controls = { animationFormat: settings.outputFormat, animationComplexity: settings.complexity,
      animationFrames: settings.frameCount, animationDuration: settings.frameDurationMs };
    Object.entries(controls).forEach(([id, value]) => {
      const input = document.getElementById(id);
      if (input) input.value = String(value);
    });
    document.querySelectorAll('[data-gif-control]').forEach(control => { control.hidden = settings.outputFormat !== 'gif'; });
  }
  const supportedQualities = getClassicSupportedGptQualities();
  const storedQuality = String(
    localStorage.getItem(GPT_IMAGE_QUALITY_KEY) || GPT_IMAGE_DEFAULTS.quality,
  ).trim().toLowerCase();
  const qualityPill = document.getElementById("gptQualityPill");
  const formatPill = document.getElementById("gptOutputFormatPill");
  const moderationPill = document.getElementById("gptModerationPill");
  const compressionInput = document.getElementById("gptOutputCompressionInput");

  if (!supportedQualities.includes(storedQuality)) {
    localStorage.setItem(GPT_IMAGE_QUALITY_KEY, settings.quality);
  }
  qualityPill?.querySelectorAll(".dropdown-item").forEach((item) => {
    const value = String(item.getAttribute("data-value") || "").trim().toLowerCase();
    item.style.display = supportedQualities.includes(value) ? "" : "none";
  });

  const syncPill = (pill, value) => {
    if (!pill) return;
    const target = pill.querySelector(`.dropdown-item[data-value="${value}"]`);
    if (!target) return;
    pill.querySelectorAll(".dropdown-item").forEach((item) => item.classList.remove("active"));
    target.classList.add("active");
    pill.setAttribute("data-selected-value", value);
    const triggerLabel = pill.querySelector(".trigger-label");
    if (triggerLabel) {
      triggerLabel.innerText = target.querySelector("span")?.innerText || target.innerText;
    }
  };

  syncPill(qualityPill, settings.quality);
  syncPill(formatPill, settings.outputFormat);
  syncPill(moderationPill, settings.moderation);
  if (compressionInput) {
    compressionInput.value = settings.outputCompression === null ? "" : String(settings.outputCompression);
  }
  updateClassicGptCompressionState();
  // Fast transfer availability follows the selected line.
  window.syncClassicTransferToggle?.();
}

window.getClassicGptSettings = getClassicGptSettings;
window.setClassicGptCompression = setClassicGptCompression;
window.updateClassicGptSettingsUi = updateClassicGptSettingsUi;
window.updateClassicRefUploadHint = updateClassicRefUploadHint;

function buildGrokSizeInstruction(size, ratioValue, smartRatioValue) {
  const qualityBase = { "1K": 1024, "2K": 2048, "4K": 3840 }[size] || 1024;
  const ratioRaw = ratioValue === "auto" ? (smartRatioValue || "1:1") : ratioValue;
  const ratio = parseAspectRatio(ratioRaw);

  let width;
  let height;
  if (ratio.w >= ratio.h) {
    height = qualityBase;
    width = Math.round((qualityBase * ratio.w) / ratio.h);
  } else {
    width = qualityBase;
    height = Math.round((qualityBase * ratio.h) / ratio.w);
  }

  // 统一到 64 的倍数，减少模型端尺寸归整误差
  width = Math.max(512, Math.round(width / 64) * 64);
  height = Math.max(512, Math.round(height / 64) * 64);

  // 上游兼容保护：避免分辨率过大导致任务失败
  const maxEdge = size === "4K" ? 4096 : size === "2K" ? 2304 : 1344;
  const currentMax = Math.max(width, height);
  if (currentMax > maxEdge) {
    const scale = maxEdge / currentMax;
    width = Math.max(512, Math.round((width * scale) / 64) * 64);
    height = Math.max(512, Math.round((height * scale) / 64) * 64);
  }

  return {
    ratioText: ratio.text,
    sizeText: size,
    width,
    height,
  };
}

function setHistoryCacheBadge(cardEl, status) {
  if (!cardEl) return;
  const badge = cardEl.querySelector(".history-cache-badge");
  if (!badge) return;
  const tone = status === "local" || status === "cloud" ? status : "syncing";
  const label = tone === "local" ? "已本地保存" : tone === "cloud" ? "云端链接" : "缓存中";
  if (typeof window.renderClassicCacheBadge === "function") {
    window.renderClassicCacheBadge(badge, tone, label);
    return;
  }
  badge.className = "history-cache-badge " + tone;
  badge.textContent = label;
}

// 并发控制变量
let activeTasksCount = 0;
let completedTasksCount = 0;
let totalBatchSize = 0;
let currentRunSize = "1K";
let loadedImageCount = 0;
let activeRunToken = 0;
let mentionOptions = [];
let mentionActiveIndex = 0;
let promptTagUiInited = false;
let hoveredRefThumbIndex = -1;
let noticeItems = [];

function canUpdateMainUi(runToken, trackUi = true) {
  if (!trackUi) return false;
  if (!runToken) return true;
  return runToken === activeRunToken;
}

function showSoftToast(message, ms = 2200) {
  const el = document.getElementById("softToast");
  if (!el || !message) return;
  el.textContent = String(message);
  el.style.display = "block";
  clearTimeout(showSoftToast._timer);
  showSoftToast._timer = setTimeout(() => {
    el.style.display = "none";
  }, ms);
}

function getPromptInput() {
  return document.getElementById("prompt");
}

function parsePromptTagState() {
  if (!PromptTagsUtil) {
    return {
      hasAnyTag: false,
      rawTags: [],
      referenceIndices: [],
      duplicateIndices: [],
      invalidIndices: [],
      promptWithoutTags: getPromptInput()?.value?.trim() || "",
    };
  }
  const promptVal = getPromptInput()?.value || "";
  return PromptTagsUtil.parsePromptReferenceTags(promptVal, refImages.length);
}

function updateRefCountBadge() {
  if (imageModel === "nano-banana-3") updateCurrentPriceCard();
  const badge = document.getElementById("refCountBadge");
  if (!badge) return;
  const current = Array.isArray(refImages) ? refImages.length : 0;
  badge.textContent = `${current}/${getCurrentRefImageLimit()}`;
}

function updateRefMentionSummary(state) {
  const summaryEl = document.getElementById("refMentionSummary");
  if (!summaryEl) return;
  const parsed = state || parsePromptTagState();
  const referenced = Array.isArray(parsed.referenceIndices) ? parsed.referenceIndices : [];
  const invalid = Array.isArray(parsed.invalidIndices) ? parsed.invalidIndices : [];

  if (referenced.length === 0 && invalid.length === 0) {
    summaryEl.style.display = "none";
    summaryEl.textContent = "";
    summaryEl.classList.remove("warn");
    return;
  }

  const parts = [];
  if (referenced.length > 0) {
    parts.push(`已引用：${referenced.map((n) => `图${n}`).join("、")}`);
  }
  if (invalid.length > 0) {
    const invalidText = invalid
      .map((item) => Number(item?.index))
      .filter((n) => Number.isFinite(n) && n > 0)
      .map((n) => `图${n}`)
      .join("、");
    if (invalidText) parts.push(`越界：${invalidText}`);
  }

  summaryEl.textContent = parts.join("  |  ");
  summaryEl.style.display = "block";
  summaryEl.classList.toggle("warn", invalid.length > 0);
}

function refreshReferencedThumbHighlight() {
  const state = parsePromptTagState();
  const set = new Set(state.referenceIndices || []);
  document.querySelectorAll("#thumbGrid .thumb-wrapper").forEach((el) => {
    const idx = Number(el.getAttribute("data-ref-index"));
    if (!idx) return;
    if (set.has(idx)) el.classList.add("ref-tag-active");
    else el.classList.remove("ref-tag-active");
  });
  updateRefMentionSummary(state);
}

function syncRefThumbHoverState() {
  const wrappers = document.querySelectorAll("#thumbGrid .thumb-wrapper");
  wrappers.forEach((el, idx) => {
    if (idx === hoveredRefThumbIndex) {
      el.classList.add("thumb-hover-active");
    } else {
      el.classList.remove("thumb-hover-active");
    }
  });
}

function setPromptMentionOpenState(isOpen) {
  const promptModule = document.querySelector(".prompt-module");
  if (!promptModule) return;
  promptModule.classList.toggle("mention-open", !!isOpen);
}

function autoFillFigureAfterAt(prompt, evt) {
  if (!prompt || !evt) return false;
  if (evt.isComposing) return false;
  if (evt.inputType !== "insertText") return false;
  const ch = String(evt.data || "");
  if (ch !== "@" && ch !== "＠") return false;

  const caret = prompt.selectionStart || 0;
  const val = prompt.value || "";
  const atPos = caret - 1;
  if (atPos < 0) return false;

  const currentChar = val[atPos];
  if (currentChar !== "@" && currentChar !== "＠") return false;
  const prev = atPos > 0 ? val[atPos - 1] : "";
  const next = atPos + 1 < val.length ? val[atPos + 1] : "";

  // 避免邮箱等英文场景误触发（如 abc@）
  if (/[A-Za-z0-9._-]/.test(prev) && !next) return false;

  const normalizedAt = "@";
  const nextVal =
    val.slice(0, atPos) +
    normalizedAt +
    "图" +
    val.slice(atPos + 1);

  prompt.value = nextVal;
  const nextCaret = atPos + 2;
  prompt.setSelectionRange(nextCaret, nextCaret);
  return true;
}

function hidePromptMentionMenu() {
  const menu = document.getElementById("promptMentionMenu");
  if (!menu) return;
  menu.style.display = "none";
  setPromptMentionOpenState(false);
  mentionOptions = [];
  mentionActiveIndex = 0;
}

function renderPromptMentionMenu() {
  const prompt = getPromptInput();
  const menu = document.getElementById("promptMentionMenu");
  if (!prompt || !menu || !PromptTagsUtil) return;

  const caret = prompt.selectionStart || 0;
  const context = PromptTagsUtil.getMentionContext(prompt.value, caret);
  if (!context) {
    hidePromptMentionMenu();
    return;
  }

  const options = PromptTagsUtil.getMentionOptions(refImages.length, context.query);
  if (!options.length) {
    hidePromptMentionMenu();
    return;
  }

  mentionOptions = options;
  if (mentionActiveIndex >= mentionOptions.length) mentionActiveIndex = 0;

  menu.innerHTML = mentionOptions
    .map((opt, idx) => {
      const activeClass = idx === mentionActiveIndex ? "active" : "";
      return `<div class="prompt-mention-item ${activeClass}" data-ref-index="${opt.index}">@引用 ${opt.label}</div>`;
    })
    .join("");

  menu.querySelectorAll(".prompt-mention-item").forEach((item) => {
    item.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const idx = Number(item.getAttribute("data-ref-index"));
      if (!idx) return;
      insertPromptReferenceTag(idx);
      hidePromptMentionMenu();
    });
  });

  menu.style.display = "block";
  setPromptMentionOpenState(true);
}

function insertPromptReferenceTag(refIndex) {
  const prompt = getPromptInput();
  if (!prompt || !PromptTagsUtil) return;
  const caret = prompt.selectionStart || 0;
  const next = PromptTagsUtil.buildPromptWithInsertedTag(prompt.value, caret, refIndex);
  prompt.value = next.text;
  const nextCaret = Math.max(0, Math.min(next.text.length, next.caret));
  prompt.focus();
  prompt.setSelectionRange(nextCaret, nextCaret);
  refreshReferencedThumbHighlight();
}

function hideRefContextMenu() {
  const menu = document.getElementById("refContextMenu");
  if (!menu) return;
  menu.style.display = "none";
  menu.innerHTML = "";
}

function openRefContextMenu(event, refIndex) {
  event.preventDefault();
  const menu = document.getElementById("refContextMenu");
  if (!menu) return;
  menu.innerHTML = `<button type="button" class="ref-context-item">@引用 图${refIndex}</button>`;
  const btn = menu.querySelector(".ref-context-item");
  btn?.addEventListener("click", () => {
    insertPromptReferenceTag(refIndex);
    hideRefContextMenu();
  });
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  menu.style.display = "block";
  const rect = menu.getBoundingClientRect();
  const left = Math.min(event.clientX, vw - rect.width - 8);
  const top = Math.min(event.clientY, vh - rect.height - 8);
  menu.style.left = `${Math.max(8, left)}px`;
  menu.style.top = `${Math.max(8, top)}px`;
}

function initPromptTagUi() {
  if (promptTagUiInited) return;
  promptTagUiInited = true;
  const prompt = getPromptInput();
  if (!prompt) return;

  const syncUi = (e) => {
    if (e?.type === "input") {
      autoFillFigureAfterAt(prompt, e);
    }
    refreshReferencedThumbHighlight();
    renderPromptMentionMenu();
  };

  prompt.addEventListener("input", syncUi);
  // The clear button is only shown when there is something to clear.
  const clearBtn = document.getElementById("classicClearPromptBtn");
  const syncClearBtn = () => { if (clearBtn) clearBtn.hidden = !prompt.value; };
  prompt.addEventListener("input", syncClearBtn);
  syncClearBtn();
  window.syncClassicClearPromptBtn = syncClearBtn;
  prompt.addEventListener("click", syncUi);
  prompt.addEventListener("keyup", syncUi);
  prompt.addEventListener("blur", () => setTimeout(hidePromptMentionMenu, 120));
  prompt.addEventListener("keydown", (e) => {
    const menu = document.getElementById("promptMentionMenu");
    const isOpen = !!menu && menu.style.display !== "none" && mentionOptions.length > 0;
    if (!isOpen) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      mentionActiveIndex = (mentionActiveIndex + 1) % mentionOptions.length;
      renderPromptMentionMenu();
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      mentionActiveIndex = (mentionActiveIndex - 1 + mentionOptions.length) % mentionOptions.length;
      renderPromptMentionMenu();
      return;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      const active = mentionOptions[mentionActiveIndex];
      if (active) insertPromptReferenceTag(active.index);
      hidePromptMentionMenu();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      hidePromptMentionMenu();
    }
  });

  document.addEventListener("click", (e) => {
    const menu = document.getElementById("promptMentionMenu");
    if (!menu) return;
    if (menu.contains(e.target) || e.target === prompt) return;
    hidePromptMentionMenu();
  });
  window.addEventListener("scroll", hideRefContextMenu, true);
  window.addEventListener("resize", hideRefContextMenu);
}

// --- [New] 通用药丸下拉框控件 ---
window.togglePill = function(event, pillId) {
  event.stopPropagation();
  const pill = document.getElementById(pillId);
  const menu = pill.querySelector('.dropdown-menu');
  const arrow = pill.querySelector('.arrow');
  const module = pill.closest('.tech-module');
  if (module) module.classList.toggle('dropdown-open');
  
  // 关闭其他所有下拉框
  document.querySelectorAll('.dropdown-menu').forEach(m => {
    if (m !== menu) m.classList.remove('show');
  });
  document.querySelectorAll('.tech-module.dropdown-open').forEach(mod => {
    if (mod !== module) mod.classList.remove('dropdown-open');
  });
  document.querySelectorAll('.pill-trigger .arrow').forEach(a => {
    if (a !== arrow) a.style.transform = '';
  });

  const isOpen = menu.classList.toggle('show');
  if (!isOpen && module) module.classList.remove('dropdown-open');
  updateDropdownOpenState();
  if (arrow) arrow.style.transform = isOpen ? 'rotate(180deg)' : '';
};

window.selectPill = function(pillId, element, costLabel = null) {
  const pill = document.getElementById(pillId);
  const triggerLabel = pill.querySelector('.trigger-label');
  const triggerVal = pill.querySelector('.trigger-val');
  const val = element.getAttribute('data-value');

  // 更新选中态
  pill.querySelectorAll('.dropdown-item').forEach(item => item.classList.remove('active'));
  element.classList.add('active');

  // 更新 Trigger 显示 (支持图标)
  const itemContent = element.querySelector('div')?.innerHTML || element.innerHTML;
  if (pillId === 'ratioPill') {
    // 比例专门处理，保持图标文字结构
    pill.querySelector('.trigger-left').innerHTML = itemContent;
  } else {
    triggerLabel.innerText = element.querySelector('span:not(.item-cost)')?.innerText || element.innerText;
  }
  if (triggerVal) {
    triggerVal.innerText = costLabel || "";
    triggerVal.style.display = costLabel ? "inline" : "none";
  }

  // 将值写回组件属性便于后续读取
  pill.setAttribute('data-selected-value', val);

  // 触发特定联动逻辑
  if (pillId === 'modelPill') {
    imageModel = val;
    localStorage.setItem('nb_image_model', val);
    selectClassicLineSilently(getLowestClassicRouteForModel(val));
    updateModelUI();
  } else if (pillId === 'linePill') {
    localStorage.setItem('nb_line', normalizeClassicLine(val));
  } else if (pillId === 'grokRefModePill') {
    const mode = val === "classic_multi" ? "classic_multi" : "stable_fusion";
    localStorage.setItem(GROK_REF_MODE_KEY, mode);
  } else if (pillId === 'gptQualityPill') {
    localStorage.setItem(GPT_IMAGE_QUALITY_KEY, val);
  } else if (pillId === 'gptOutputFormatPill') {
    localStorage.setItem(GPT_IMAGE_OUTPUT_FORMAT_KEY, val);
    updateClassicGptCompressionState();
  } else if (pillId === 'gptModerationPill') {
    localStorage.setItem(GPT_IMAGE_MODERATION_KEY, val);
  }

  if (pillId === 'modelPill' || pillId === 'linePill' || pillId === 'sizePill' || pillId === 'qtyPill') {
    if (typeof window.refreshClassicCatalogUi === 'function') {
      window.refreshClassicCatalogUi();
    }
    updateClassicGptSettingsUi();
  }

  // 关闭菜单
  const menu = pill.querySelector('.dropdown-menu');
  const arrow = pill.querySelector('.arrow');
  menu.classList.remove('show');
  const module = pill.closest('.tech-module');
  if (module) module.classList.remove('dropdown-open');
  updateDropdownOpenState();
  if (arrow) arrow.style.transform = '';
};

// 全局点击关闭下拉
document.addEventListener('click', () => {
  document.querySelectorAll('.dropdown-menu').forEach(m => m.classList.remove('show'));
  document.querySelectorAll('.tech-module.dropdown-open').forEach(mod => mod.classList.remove('dropdown-open'));
  updateDropdownOpenState();
  document.querySelectorAll('.pill-trigger .arrow').forEach(a => a.style.transform = '');
  hideRefContextMenu();
});

function updateDropdownOpenState() {
  const hasOpenDropdown = !!document.querySelector('.dropdown-menu.show');
  document.body.classList.toggle('dropdown-open-active', hasOpenDropdown);
  document.querySelectorAll('.params-row.dropdown-open-row').forEach((row) =>
    row.classList.remove('dropdown-open-row'),
  );
  document.querySelectorAll('.right-column.dropdown-open-column').forEach((column) =>
    column.classList.remove('dropdown-open-column'),
  );

  if (!hasOpenDropdown) return;
  const openMenu = document.querySelector('.dropdown-menu.show');
  const openRow = openMenu ? openMenu.closest('.params-row') : null;
  if (openRow) openRow.classList.add('dropdown-open-row');
  const openColumn = openMenu ? openMenu.closest('.right-column') : null;
  if (openColumn) openColumn.classList.add('dropdown-open-column');
}

function updateModelUI() {
  const modelPill = document.getElementById('modelPill');
  if (!modelPill) return;
  const items = modelPill.querySelectorAll('.dropdown-item');
  
  items.forEach(item => {
    if (item.dataset.value === imageModel) {
      item.classList.add('active');
      const triggerLabel = modelPill.querySelector('.trigger-label');
      const triggerVal = modelPill.querySelector('.trigger-val');
      if (triggerLabel) {
        triggerLabel.innerText = item.querySelector('span:not(.item-cost)')?.innerText || item.innerText;
      }
      if (triggerVal) {
        triggerVal.innerText = item.querySelector('.item-cost')?.innerText || "";
      }
      modelPill.setAttribute('data-selected-value', imageModel);
    } else {
      item.classList.remove('active');
    }
  });

  const titleEl = document.getElementById('brandTitleText');
  const subEl = document.getElementById('brandSubText');
  const badge4k = document.getElementById('brandBadge4k');
  const lineModule = document.getElementById('lineModule');
  const grokRefModeModule = document.getElementById('grokRefModeModule');

  // 根据后台返回的线路数量切换显示，避免旧模型名判断隐藏真实线路。
  if (lineModule) {
    const currentModel = getClassicModelConfig(imageModel);
    const routeCount = getClassicRoutesForModel(currentModel).length;
    if (routeCount > 1) {
      lineModule.hidden = false;
      lineModule.removeAttribute('hidden');
      lineModule.style.setProperty('display', 'flex', 'important');
    } else {
      lineModule.style.display = 'none';
    }
  }
  if (grokRefModeModule) {
    grokRefModeModule.style.display = String(imageModel).startsWith("grok-") ? "flex" : "none";
  }

  const ratioPill = document.getElementById('ratioPill');
  if (ratioPill) {
    const restrictedRatios = ['4:1', '1:4', '8:1', '1:8'];
    ratioPill.querySelectorAll('.gemini-only-ratio').forEach(opt => {
      opt.style.display = (imageModel === 'nano-banana') ? 'none' : 'flex';
    });

    const currentRatio = ratioPill.getAttribute('data-selected-value');
    if (imageModel === 'nano-banana' && restrictedRatios.includes(currentRatio)) {
      const defaultItem = ratioPill.querySelector('[data-value="16:9"]');
      if (defaultItem) selectPill('ratioPill', defaultItem);
    }
  }

  updateClassicRefUploadHint();
  updateClassicGptSettingsUi();
  enforceCurrentRefImageLimit();
  updateCurrentPriceCard();
}

function formatClassicPoint(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toFixed(1) : "0.0";
}

function normalizeClassicSize(value) {
  const normalized = String(value || "").trim().toLowerCase();
  return normalized || "1k";
}

function formatClassicSizeLabel(value) {
  const normalized = normalizeClassicSize(value);
  return normalized === "auto" ? "自动" : normalized.toUpperCase();
}

function normalizeClassicLine(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (/^\d+$/.test(raw)) return `line${raw}`;
  return raw || "default";
}

function getClassicLineDomValue(line) {
  const normalized = normalizeClassicLine(line);
  const match = normalized.match(/^line([0-9]+)$/);
  return match?.[1] || normalized;
}

function getClassicLineLabel(line, fallback = "") {
  const normalized = normalizeClassicLine(line);
  const match = normalized.match(/^line([0-9]+)$/);
  if (match?.[1]) return `线路 ${match[1]}`;
  if (normalized === "default") return "默认线路";
  return String(fallback || line || "线路").trim();
}

function getClassicModelAlias(modelId = imageModel) {
  const value = String(modelId || "").trim();
  return value;
}

function snapToClassicFixedRatio(width, height) {
  const sourceWidth = Number(width);
  const sourceHeight = Number(height);
  if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) || sourceWidth <= 0 || sourceHeight <= 0) {
    return "1:1";
  }

  const sourceRatio = sourceWidth / sourceHeight;
  let bestRatio = SMART_RATIO_OPTIONS[0] || "1:1";
  let bestDistance = Number.POSITIVE_INFINITY;

  SMART_RATIO_OPTIONS.forEach((ratioText) => {
    const parsed = parseAspectRatio(ratioText);
    const candidateRatio = parsed.w / parsed.h;
    const distance = Math.abs(Math.log(sourceRatio / candidateRatio));
    if (distance < bestDistance) {
      bestDistance = distance;
      bestRatio = parsed.text;
    }
  });

  return bestRatio;
}

function getClassicModels() {
  return Array.isArray(classicPricingCatalog?.models)
    ? classicPricingCatalog.models.filter((model) => model?.isActive !== false)
    : [];
}

function getClassicRoutes() {
  return Array.isArray(classicPricingCatalog?.routes)
    ? classicPricingCatalog.routes.filter((route) => route?.isActive !== false)
    : [];
}

function getClassicModelConfig(modelId = imageModel) {
  const alias = getClassicModelAlias(modelId);
  return (
    getClassicModels().find((model) => model.id === alias) ||
    getClassicModels().find((model) => model.id === modelId) ||
    getClassicModels()[0] ||
    null
  );
}

function getClassicRoutesForModel(model) {
  if (!model) return [];
  const family = String(model.routeFamily || model.modelFamily || model.id || "").trim();
  return getClassicRoutes().filter((route) => String(route.modelFamily || "").trim() === family);
}

function getClassicSelectedRoute(model = getClassicModelConfig()) {
  const routes = getClassicRoutesForModel(model);
  if (!routes.length) return null;
  const selectedLine =
    normalizeClassicLine(
      localStorage.getItem("nb_line") ||
      document.getElementById("linePill")?.getAttribute("data-selected-value") ||
      "",
    );
  return (
    routes.find((route) => normalizeClassicLine(route.line) === selectedLine) ||
    routes.find((route) => route.isDefaultRoute) ||
    routes[0]
  );
}

function getLowestClassicRouteForModel(modelId = imageModel, size = null) {
  const model = getClassicModelConfig(modelId);
  if (!model) return null;
  const currentSize = size || getClassicCurrentSize(model);
  const routes = getClassicRoutesForModel(model);
  if (!routes.length) return null;
  return [...routes].sort((left, right) => {
    const leftCost = getClassicRouteCost(left, currentSize, model.selectorCost || 0);
    const rightCost = getClassicRouteCost(right, currentSize, model.selectorCost || 0);
    if (leftCost !== rightCost) return leftCost - rightCost;

    const leftDefault = left.isDefaultRoute || left.isDefaultNanoBananaLine ? 1 : 0;
    const rightDefault = right.isDefaultRoute || right.isDefaultNanoBananaLine ? 1 : 0;
    if (leftDefault !== rightDefault) return rightDefault - leftDefault;

    if ((left.sortOrder || 0) !== (right.sortOrder || 0)) {
      return (left.sortOrder || 0) - (right.sortOrder || 0);
    }

    return String(left.label || "").localeCompare(String(right.label || ""));
  })[0];
}

function selectClassicLineSilently(route) {
  const linePill = document.getElementById("linePill");
  if (!linePill || !route) return;
  const storedLineValue = normalizeClassicLine(route.line);
  const candidateValues = Array.from(new Set([
    String(route.line || "").trim(),
    storedLineValue,
    getClassicLineDomValue(route.line),
  ].filter(Boolean)));
  let lineItem = candidateValues
    .map((value) => linePill.querySelector(`.dropdown-item[data-value="${value}"]`))
    .find(Boolean);
  if (!lineItem) {
    lineItem = document.createElement("div");
    lineItem.className = "dropdown-item";
    lineItem.dataset.value = storedLineValue;
    lineItem.textContent = getClassicLineLabel(route.line, route.label);
    lineItem.onclick = function () { selectPill("linePill", this); };
    linePill.querySelector(".dropdown-menu")?.appendChild(lineItem);
  }

  linePill.querySelectorAll(".dropdown-item").forEach((item) => item.classList.remove("active"));
  lineItem.classList.add("active");
  linePill.setAttribute("data-selected-value", lineItem.getAttribute("data-value") || storedLineValue);
  const triggerLabel = linePill.querySelector(".trigger-label");
  if (triggerLabel) triggerLabel.innerText = getClassicLineLabel(route.line, route.label);
  localStorage.setItem("nb_line", storedLineValue);
}

function getClassicSizeOptions(model, route = null) {
  const raw = Array.isArray(model?.sizeOptions) && model.sizeOptions.length
    ? model.sizeOptions
    : [model?.defaultSize || "1k"];
  const modelOptions = Array.from(new Set(raw.map((size) => normalizeClassicSize(size)).filter(Boolean)));
  const overrideKeys = route?.sizeOverrides && typeof route.sizeOverrides === "object"
    ? Object.keys(route.sizeOverrides).map((size) => normalizeClassicSize(size)).filter(Boolean)
    : [];
  if (!overrideKeys.length) return modelOptions;
  const filtered = modelOptions.filter((size) => overrideKeys.includes(size));
  return filtered.length ? filtered : overrideKeys;
}

function getClassicCurrentSize(model = getClassicModelConfig()) {
  const selected = normalizeClassicSize(document.getElementById("sizePill")?.getAttribute("data-selected-value") || "1K");
  const route = getClassicSelectedRoute(model);
  const options = getClassicSizeOptions(model, route);
  return options.includes(selected) ? selected : normalizeClassicSize(model?.defaultSize || options[0] || selected);
}

function getClassicRouteCost(route, size, fallback = 0) {
  const key = normalizeClassicSize(size);
  const override = route?.sizeOverrides?.[key];
  const value = override && Number.isFinite(Number(override.pointCost))
    ? Number(override.pointCost)
    : Number(route?.pointCost ?? fallback);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

function getClassicNanoSettings(model, route, size, referenceCount) {
  const panel = document.getElementById("nb3Settings");
  if (!panel) return null;
  panel.hidden = model?.id !== "nano-banana-3";
  if (panel.hidden) return null;
  const background = document.getElementById("nb3Background").value;
  const thinking = document.getElementById("nb3Thinking");
  const layers = document.getElementById("nb3Layers");
  const line = String(route?.line || "").toLowerCase();
  const routeK = line === "routek";
  const allowLow = !routeK && (background === "AUTO" || line === "mouxi-official");
  for (const option of thinking.options) {
    option.hidden = option.value === "MINIMAL" ? !routeK : option.value === "LOW" && routeK;
    option.disabled = option.hidden || (option.value === "LOW" && !allowLow);
  }
  if (!thinking.selectedOptions[0] || thinking.selectedOptions[0].disabled) thinking.value = "MEDIUM";
  const is8k = String(size).toLowerCase() === "8k";
  layers.disabled = is8k || !referenceCount;
  if (layers.disabled) layers.checked = false;
  const surcharge = line === "directapi" && layers.checked ? 3 : 0;
  document.getElementById("nb3Hint").textContent = is8k ? "8K 不支持分层输出"
    : !referenceCount ? "上传参考图后可开启分层输出"
    : line === "directapi" ? "分层输出每张加收 3 点" : "";
  return { background, thinking: thinking.value, search: document.getElementById("nb3Search").checked,
    layers: layers.checked, surcharge, routeK };
}

function getClassicQuantity() {
  const value = Number.parseInt(
    document.getElementById("qtyPill")?.getAttribute("data-selected-value") || "1",
    10,
  );
  return [1, 2, 4, 8, 16].includes(value) ? value : 1;
}

function getClassicCurrentPricing() {
  const model = getClassicModelConfig();
  const route = getClassicSelectedRoute(model);
  const size = getClassicCurrentSize(model);
  const quantity = getClassicQuantity();
  const nano = getClassicNanoSettings(model, route, size, refImages.length);
  const active = window.getClassicSubmitRoute?.();
  const unitCost = active?.modelFamily === 'midjourney-v9'
    ? (document.getElementById('mj9Mode')?.value === 'hd' && active.mj9Prices?.hd || active.pointCost)
    : getClassicRouteCost(route, size, model?.selectorCost || 0) + (nano?.surcharge || 0);
  return {
    model,
    route,
    size,
    quantity,
    unitCost,
    totalCost: unitCost * quantity,
  };
}

function updateCurrentPriceCard() {
  const meta = document.getElementById("currentPriceMeta");
  const total = document.getElementById("currentPriceTotal");
  if (!meta || !total) return;
  const pricing = getClassicCurrentPricing();
  const modelLabel = pricing.model?.label || "当前模型";
  const routeLabel = getClassicLineLabel(pricing.route?.line || "", pricing.route?.label || "");
  const midjourney = isClassicMidjourneyModel(pricing.model?.id);
  meta.textContent = `${modelLabel} / ${routeLabel} / ${formatClassicSizeLabel(pricing.size)} / ${midjourney ? `${pricing.quantity} 组（${pricing.quantity * 4} 张），每张 ${formatClassicPoint(pricing.unitCost / 4)} 金币` : `${pricing.quantity} 张`}`;
  total.textContent = `${formatClassicPoint(pricing.totalCost)} 🪙`;

  if (pricing.model?.id === 'midjourney-v9') {
    const mode = document.getElementById('mj9Mode')?.value === 'hd' ? 'HD' : '标准';
    meta.textContent = [modelLabel, routeLabel, mode, pricing.quantity + ' 组（每组 4 张）', formatClassicPoint(pricing.unitCost) + ' 点 / 组'].join(' / ');
  }

  const modalMeta = document.getElementById("priceCurrentMeta");
  const modalTotal = document.getElementById("priceCurrentTotal");
  if (modalMeta) {
    modalMeta.textContent = `${modelLabel} / ${routeLabel} / ${formatClassicSizeLabel(pricing.size)} / ${midjourney ? `每组四张 ${formatClassicPoint(pricing.unitCost)}，每张 ${formatClassicPoint(pricing.unitCost / 4)}` : `单张 ${formatClassicPoint(pricing.unitCost)}`}`;
  }
  if (modalTotal) {
    modalTotal.textContent = `${formatClassicPoint(pricing.totalCost)} 🪙`;
  }
}

async function loadClassicPricingCatalog() {
  try {
    const [modelRes, routeRes] = await Promise.all([
      fetch("/api/image-models/catalog"),
      fetch("/api/image-routes/catalog"),
    ]);
    if (!modelRes.ok || !routeRes.ok) return;
    const modelCatalog = await modelRes.json();
    const routeCatalog = await routeRes.json();
    const models = Array.isArray(modelCatalog?.models) ? modelCatalog.models : [];
    const routes = Array.isArray(routeCatalog?.routes) ? routeCatalog.routes : [];
    if (!models.length || !routes.length) return;
    classicPricingCatalog = { models, routes };
    renderPriceLineFilter();
    const model = getClassicModelConfig(imageModel);
    const storedLine = normalizeClassicLine(localStorage.getItem("nb_line") || "");
    const storedRoute = storedLine
      ? getClassicRoutesForModel(model).find((route) => normalizeClassicLine(route.line) === storedLine)
      : null;
    selectClassicLineSilently(storedRoute || getLowestClassicRouteForModel(imageModel));
    updateCurrentPriceCard();
    updateClassicGptSettingsUi();
  } catch (error) {
    console.warn("加载价格表失败，使用本地价格兜底", error);
  }
}

function renderPriceLineFilter() {
  const select = document.getElementById("priceLineFilter");
  if (!select) return;
  const previous = select.value || PRICE_LINE_ALL;
  const lines = new Map();
  getClassicRoutes().forEach((route) => {
    lines.set(normalizeClassicLine(route.line), getClassicLineLabel(route.line, route.label));
  });
  select.innerHTML = `<option value="${PRICE_LINE_ALL}">全部线路</option>`;
  lines.forEach((label, value) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    select.appendChild(option);
  });
  select.value = Array.from(lines.keys()).includes(previous) ? previous : PRICE_LINE_ALL;
}

function renderPriceTable() {
  const list = document.getElementById("priceTableList");
  if (!list) return;
  const current = getClassicCurrentPricing();
  const lineFilter = document.getElementById("priceLineFilter")?.value || PRICE_LINE_ALL;
  const rows = [];

  getClassicModels().forEach((model) => {
    getClassicRoutesForModel(model)
      .filter((route) => lineFilter === PRICE_LINE_ALL || normalizeClassicLine(route.line) === lineFilter)
      .forEach((route) => {
        rows.push({ model, route, sizes: getClassicSizeOptions(model) });
      });
  });

  if (!rows.length) {
    list.innerHTML = `<div class="notice-empty">暂无价格数据</div>`;
    renderLowestPriceList();
    updateCurrentPriceCard();
    return;
  }

  list.innerHTML = rows.map(({ model, route, sizes }) => {
    const isCurrent = current.model?.id === model.id && current.route?.id === route.id;
    const cells = sizes.map((size) => {
      const isCurrentSize = isCurrent && normalizeClassicSize(size) === current.size;
      return `
        <div class="price-size-cell ${isCurrentSize ? "is-current" : ""}">
          <div class="price-size-label">${formatClassicSizeLabel(size)}</div>
          <div class="price-size-cost">${formatClassicPoint(getClassicRouteCost(route, size, model.selectorCost || 0))} 🪙</div>
        </div>
      `;
    }).join("");

    return `
      <div class="price-row-card ${isCurrent ? "is-current" : ""}">
        <div class="price-row-head">
          <div>
            <div class="price-row-name">${escapeHtml(model.label || model.id || "模型")}</div>
            <div class="price-row-route">${escapeHtml(getClassicLineLabel(route.line, route.label))}</div>
          </div>
          ${isCurrent ? '<div class="price-current-badge">当前使用</div>' : ""}
        </div>
        <div class="price-size-grid">${cells}</div>
      </div>
    `;
  }).join("");

  renderLowestPriceList();
  updateCurrentPriceCard();
}

function getClassicLowestPrices() {
  return getClassicModels()
    .map((model) => {
      const candidates = getClassicRoutesForModel(model).flatMap((route) =>
        getClassicSizeOptions(model).map((size) => ({
          model,
          route,
          size,
          cost: getClassicRouteCost(route, size, model.selectorCost || 0),
        })),
      );
      return candidates.sort((left, right) => left.cost - right.cost)[0] || null;
    })
    .filter(Boolean);
}

function renderLowestPriceList() {
  const root = document.getElementById("priceLowestList");
  if (!root) return;
  const items = getClassicLowestPrices();
  if (!items.length) {
    root.innerHTML = `<div class="notice-empty">暂无可用价格</div>`;
    return;
  }
  root.innerHTML = items.map((item) => `
    <div class="price-lowest-card">
      <div class="price-lowest-model">${escapeHtml(item.model?.label || item.model?.id || "模型")}</div>
      <div class="price-lowest-cost">${formatClassicPoint(item.cost)} 🪙</div>
      <div class="price-lowest-meta">${escapeHtml(getClassicLineLabel(item.route?.line, item.route?.label))} / ${formatClassicSizeLabel(item.size)}</div>
    </div>
  `).join("");
}

window.refreshClassicCatalogUi = function () {
  updateCurrentPriceCard();
  renderPriceTable();
};
window.updateCurrentPriceCard = updateCurrentPriceCard;
window.renderPriceTable = renderPriceTable;

window.openPriceCenter = function () {
  const overlay = document.getElementById("priceOverlay");
  if (!overlay) return;
  renderPriceLineFilter();
  renderPriceTable();
  overlay.style.display = "flex";
};

window.closePriceCenter = function () {
  const overlay = document.getElementById("priceOverlay");
  if (overlay) overlay.style.display = "none";
};

window.togglePriceCenter = function (event) {
  if (event) event.stopPropagation();
  const overlay = document.getElementById("priceOverlay");
  if (!overlay || overlay.style.display === "flex") {
    closePriceCenter();
  } else {
    openPriceCenter();
  }
};

window.handlePriceOverlayClick = function (event) {
  if (event.target?.id === "priceOverlay") {
    closePriceCenter();
  }
};

function getClassicAuthSessionToken() {
  try {
    return String(localStorage.getItem(AUTH_SESSION_STORAGE_KEY) || "").trim();
  } catch (_) {
    return "";
  }
}

function setClassicTopAccountText(text, icon = "👤") {
  const label = document.getElementById("classicTopAccountText");
  const iconEl = document.querySelector("#classicTopAccountBtn .classic-top-account-icon");
  if (label) label.textContent = text;
  if (iconEl) iconEl.textContent = icon;
}

async function refreshClassicTopAccount() {
  const token = getClassicAuthSessionToken();
  if (!token) {
    setClassicTopAccountText("登录 / 账户", "👤");
    return;
  }

  try {
    const res = await fetch("/api/account/me?ledgerPage=1&ledgerPageSize=1", {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
        "X-Auth-Session": token,
      },
    });
    if (!res.ok) throw new Error(`account status ${res.status}`);
    const data = await res.json();
    const points = Number(data?.account?.points || 0);
    setClassicTopAccountText(`${formatClassicPoint(points)} 点`, "💰");
  } catch (_) {
    setClassicTopAccountText("登录 / 账户", "👤");
  }
}

window.openClassicAccountPanel = function () {
  if (typeof switchTab === "function") {
    switchTab("profile");
  } else {
    window.location.href = "/billing";
  }
};

function getGrokRefMode() {
  const mode = localStorage.getItem(GROK_REF_MODE_KEY) || "stable_fusion";
  return mode === "classic_multi" ? "classic_multi" : "stable_fusion";
}

function initGrokRefModeUI() {
  const pill = document.getElementById("grokRefModePill");
  if (!pill) return;
  const mode = getGrokRefMode();
  const item = pill.querySelector(`.dropdown-item[data-value="${mode}"]`);
  if (item) {
    selectPill("grokRefModePill", item);
  } else {
    const fallback = pill.querySelector('.dropdown-item[data-value="stable_fusion"]');
    if (fallback) selectPill("grokRefModePill", fallback);
  }
}

// 页面加载时初始化保存状态
document.addEventListener('DOMContentLoaded', () => {
  // 初始化模型显示
  updateModelUI();
  renderPriceLineFilter();
  updateCurrentPriceCard();
  loadClassicPricingCatalog();
  refreshClassicTopAccount();
  initGrokRefModeUI();
  updateClassicRefUploadHint();
  updateClassicGptSettingsUi();

  const compressionInput = document.getElementById("gptOutputCompressionInput");
  if (compressionInput) {
    compressionInput.addEventListener("change", (event) => {
      setClassicGptCompression(event.target.value);
    });
    compressionInput.addEventListener("blur", (event) => {
      setClassicGptCompression(event.target.value);
    });
  }

  // 同步已保存的线路值
  const savedLine = localStorage.getItem('nb_line') || '1';
  const linePill = document.getElementById('linePill');
  const lineItem = linePill?.querySelector(`[data-value="${savedLine}"]`);
  if (lineItem) {
    selectPill('linePill', lineItem);
  } else {
    selectClassicLineSilently(getLowestClassicRouteForModel(imageModel));
  }
});

// --- Theme Logic ---
function initTheme() {
  const saved = localStorage.getItem("nb_theme") || "dark";
  applyTheme(saved);
}
function toggleTheme() {
  const current =
    document.documentElement.getAttribute("data-theme") === "light"
      ? "light"
      : "dark";
  applyTheme(current === "dark" ? "light" : "dark");
}
function applyTheme(theme) {
  const btn = document.getElementById("themeBtn");
  if (theme === "light") {
    document.documentElement.setAttribute("data-theme", "light");
    btn.innerHTML = "☀️";
    btn.style.background = "#fff";
  } else {
    document.documentElement.removeAttribute("data-theme");
    btn.innerHTML = "🌙";
    btn.style.background = "rgba(30,30,35,0.6)";
  }
  localStorage.setItem("nb_theme", theme);
}

// --- 切换 Key 显示/隐藏 ---
function toggleKeyVisibility() {
  const input = document.getElementById("apiKey");
  const btn = document.getElementById("eyeBtn");
  const eyeOpenPath = `<svg viewBox="0 0 24 24"><path d="M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/></svg>`;
  const eyeClosedPath = `<svg viewBox="0 0 24 24"><path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"/></svg>`;

  if (input.type === "password") {
    input.type = "text";
    btn.innerHTML = eyeClosedPath;
    btn.style.color = "var(--accent-blue)";
  } else {
    input.type = "password";
    btn.innerHTML = eyeOpenPath;
    btn.style.color = "";
  }
}

window.addEventListener("load", () => {
  initTheme();
  loadHistory();
  updateModelUI(); // 初始化模型 UI 状态
  updateCurrentPriceCard();
  refreshClassicTopAccount();
  initPromptTagUi();
  refreshReferencedThumbHighlight();
  const savedKey = localStorage.getItem("nb_key");
  if (savedKey) {
    document.getElementById("apiKey").value = savedKey;
    document.getElementById("apiStatus").classList.add("active");
  }
});

document.getElementById("apiKey").addEventListener("input", (e) => {
  const val = e.target.value;
  localStorage.setItem("nb_key", val);
  const status = document.getElementById("apiStatus");
  val.length > 10
    ? status.classList.add("active")
    : status.classList.remove("active");

});


function clearPrompt() {
  const promptArea = document.getElementById("prompt");
  if (!promptArea.value) return;
  showApiGuideModal({
    title: "清空提示词？",
    desc: "当前输入的提示词将被清空。",
    primaryText: "确认清空",
    secondaryText: "取消",
    action: "custom",
    onPrimary: () => {
      promptArea.value = "";
      window.syncClassicClearPromptBtn?.();
      closeApiGuideModal();
    },
  });
}

function clearRefImages() {
  if (refImages.length === 0) return;
  showApiGuideModal({
    title: "清空参考图？",
    desc: "确定要清空所有参考图吗？",
    primaryText: "确认清空",
    secondaryText: "取消",
    action: "custom",
    onPrimary: () => {
      refImages = [];
      smartRatio = null;
      updateRatioOptions();
      renderThumbs();
      syncRefAddTile();
      closeApiGuideModal();
    },
  });
}

// 余额查询逻辑
async function checkBalance() {
  let keyRaw = document.getElementById("apiKey").value;
  const apiKey = keyRaw.replace(/[^\x00-\x7F]/g, "").trim();

  if (!apiKey) {
    showApiGuideModal({
      title: "请先输入 API 密钥",
      desc: "请先在输入框填写密钥，再进行余额查询。",
      primaryText: "去输入密钥",
      secondaryText: "稍后",
      action: "key",
    });
    return;
  }

  const btn = document.getElementById("checkBalanceBtn");
  const originalText = btn.innerHTML;
  btn.innerText = "查询中...";
  btn.disabled = true;
  btn.style.opacity = "0.7";

  try {
    const res = await fetch(`/api/balance/info`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
    });

    if (!res.ok) {
      const errorData = await res.json();
      const rawMsg = errorData?.error || errorData?.message || "API 请求失败";
      const msg =
        typeof rawMsg === "string"
          ? rawMsg
          : JSON.stringify(rawMsg, null, 0) || "API 请求失败";
      throw new Error(msg);
    }
    
    const data = await res.json();
    showBalanceModal(data);
  } catch (error) {
    console.error(error);
    const rawMsg = error?.message || "查询失败，请稍后重试";
    const msg =
      typeof rawMsg === "string"
        ? rawMsg
        : JSON.stringify(rawMsg, null, 0) || "查询失败，请稍后重试";
    showApiGuideModal({
      title: "查询失败",
      desc: msg,
      primaryText: "我知道了",
      showSecondary: false,
      action: "close",
    });
  } finally {
    btn.innerHTML = originalText;
    btn.disabled = false;
    btn.style.opacity = "1";
  }
}

function saveApiKeyAndBack() {
  let keyRaw = document.getElementById("apiKey").value;
  const key = keyRaw.replace(/[^\x00-\x7F]/g, "").trim();
  if (keyRaw !== key) document.getElementById("apiKey").value = key;

  if (!key) {
    showApiGuideModal({
      title: "请先输入 API Key",
      desc: "密钥不能为空，请输入后再保存。",
      primaryText: "去输入密钥",
      secondaryText: "稍后",
      action: "key",
    });
    return;
  }

  localStorage.setItem("nb_key", key);
  updateApiStatusUI(true);
  switchTab("create");
  showApiGuideModal({
    title: "保存成功",
    desc: "密钥已保存，已返回创作页面。",
    primaryText: "开始创作",
    showSecondary: false,
    action: "close",
  });
}

function showBalanceModal(data) {
  const modal = document.getElementById("balanceModal");
  const card = document.getElementById("balanceCard");

  const remainingPoints = data.remaining_points || 0;
  const usedPoints = data.used_points || 0;
  const totalPoints = data.total_points || 0;

  document.getElementById("b_status").innerText =
    remainingPoints > 1 ? "已激活" : "额度不足";
  document.getElementById("b_status").style.color =
    remainingPoints > 1 ? "#34C759" : "#FF3B30";
    
  document.getElementById("b_remain").innerText = `${remainingPoints} 🪙`;
  document.getElementById("b_used").innerText = `${usedPoints} 🪙`;
  document.getElementById("b_total").innerText = `${totalPoints} 🪙`;

  // 同步刷新“我的”页上的可见内容
  const pRemain = document.getElementById("p_remain");
  const pUsed = document.getElementById("p_used");
  const balanceArea = document.getElementById("balanceDisplayArea");
  
  if (pRemain) pRemain.innerText = `${remainingPoints} 🪙`;
  if (pUsed) pUsed.innerText = `${usedPoints} 🪙`;
  if (balanceArea) balanceArea.style.display = "block";

  modal.style.display = "flex";
  setTimeout(() => card.classList.add("show"), 10);
}

function closeBalanceModal(e) {
  if (e.target.id === "balanceModal") {
    const card = document.getElementById("balanceCard");
    card.classList.remove("show");
    setTimeout(() => {
      document.getElementById("balanceModal").style.display = "none";
    }, 300);
  }
}

function openSupportModal() {
  const modal = document.getElementById("supportModal");
  if (modal) modal.style.display = "flex";
}

function closeSupportModal() {
  const modal = document.getElementById("supportModal");
  if (modal) modal.style.display = "none";
}

// 图片压缩与上传逻辑
async function compressImage(file) {
  const runtime = window.ClassicImageRuntime;
  if (!classicReferenceDecodeQueue) classicReferenceDecodeQueue = runtime.createPreviewDecodeQueue(1);
  const preview = await classicReferenceDecodeQueue.run(() => runtime.makeBrowserPreview(file, { maxEdge: 1024, mimeType: "image/jpeg" }));
  return runtime.withTimeout(() => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => resolve(event.target.result);
    reader.onerror = () => reject(reader.error || new Error("参考图读取失败"));
    reader.readAsDataURL(preview.blob);
  }), 15000);
}

async function buildGrokReferenceFusionImage(imageList) {
  const loaded = await Promise.all(
    imageList.map(
      (src) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = src;
        }),
    ),
  );

  const base = loaded[0];
  const baseW = Math.max(768, Math.min(1536, base.width || 1024));
  const baseH = Math.max(768, Math.min(1536, base.height || 1024));

  const canvas = document.createElement("canvas");
  canvas.width = baseW;
  canvas.height = baseH;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#0b0b0f";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const drawCover = (img, x, y, w, h, alpha = 1) => {
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    const dx = x + (w - dw) / 2;
    const dy = y + (h - dh) / 2;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  };

  // 主构图：第一张全幅铺底
  drawCover(loaded[0], 0, 0, baseW, baseH, 1);

  // 其余参考图：融合到边角区域，避免明显拼贴感
  const slotW = Math.round(baseW * 0.36);
  const slotH = Math.round(baseH * 0.36);
  const gap = Math.round(Math.min(baseW, baseH) * 0.03);
  const slots = [
    { x: gap, y: gap },
    { x: baseW - slotW - gap, y: gap },
    { x: gap, y: baseH - slotH - gap },
    { x: baseW - slotW - gap, y: baseH - slotH - gap },
    { x: Math.round((baseW - slotW) / 2), y: gap },
    { x: Math.round((baseW - slotW) / 2), y: baseH - slotH - gap },
  ];

  for (let i = 1; i < loaded.length; i++) {
    const img = loaded[i];
    const slot = slots[(i - 1) % slots.length];
    const alpha = 0.72 - Math.min(i - 1, 3) * 0.08;
    drawCover(img, slot.x, slot.y, slotW, slotH, Math.max(0.45, alpha));
  }

  // 轻微暗角统一融合
  const vignette = ctx.createRadialGradient(
    baseW / 2,
    baseH / 2,
    Math.min(baseW, baseH) * 0.25,
    baseW / 2,
    baseH / 2,
    Math.max(baseW, baseH) * 0.8,
  );
  vignette.addColorStop(0, "rgba(0,0,0,0)");
  vignette.addColorStop(1, "rgba(0,0,0,0.18)");
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, baseW, baseH);

  return canvas.toDataURL("image/jpeg", 0.9);
}

const dropZone = document.getElementById("dropZone");
const fileInput = document.getElementById("fileInput");

function openFilePicker(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  const fi = document.getElementById("fileInput");
  if (!fi) return;
  // 每次点击前清空，确保同一文件也能触发 change
  fi.value = "";
  fi.click();
}

dropZone.addEventListener("click", (e) => {
  const target = e.target;
  // Avoid opening file picker when user is interacting with existing thumbnails.
  // The add tile opens the picker itself, so it is skipped here too.
  if (target.closest(".thumb-close") || target.closest(".thumb-wrapper") || target.closest(".ref-add-tile")) return;
  openFilePicker(e);
});

dropZone.addEventListener("dragover", (e) => {
  e.preventDefault();
  dropZone.classList.add("drag-over");
});
dropZone.addEventListener("dragleave", () =>
  dropZone.classList.remove("drag-over"),
);
dropZone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropZone.classList.remove("drag-over");
  handleFiles(e.dataTransfer.files);
});
fileInput.addEventListener("change", (e) => handleFiles(e.target.files));
fileInput.addEventListener("click", (e) => e.stopPropagation());

// Paste upload support: paste image from clipboard directly into REF area workflow.
document.addEventListener("paste", (e) => {
  const active = document.activeElement;
  const isTyping =
    active &&
    (active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.isContentEditable);
  if (isTyping) return;
  // On the 8K超清 page a pasted picture is for upscaling, not a reference image.
  if (document.getElementById("classicUpscaleArea")?.hidden === false) return;

  const items = Array.from(e.clipboardData?.items || []);
  const imageFiles = items
    .filter((item) => item.type && item.type.startsWith("image/"))
    .map((item) => item.getAsFile())
    .filter(Boolean);

  if (imageFiles.length === 0) return;
  e.preventDefault();
  handleFiles(imageFiles);
});

// --- 补回丢失的触发上传函数 ---
window.triggerUpload = openFilePicker;

async function handleFiles(files) {
  console.log("handleFiles -> files count:", files.length);
  const placeholder = document.getElementById("uploadPlaceholder");
  const isFirstBatch = refImages.length === 0;
  const allFiles = Array.from(files || []).filter(
    (f) => !!f && typeof f.type === "string" && f.type.startsWith("image/"),
  );
  const maxRefImages = getCurrentRefImageLimit();
  const remainingSlots = maxRefImages - refImages.length;

  if (remainingSlots <= 0) {
    showSoftToast(`参考图最多 ${maxRefImages} 张`);
    return;
  }
  if (allFiles.length === 0) {
    return;
  }
  const acceptedFiles = allFiles.slice(0, remainingSlots);
  const ignoredCount = allFiles.length - acceptedFiles.length;

  try {
    for (let i = 0; i < acceptedFiles.length; i++) {
      const file = acceptedFiles[i];
      console.log(`Processing file [${i}]:`, file.name);
      try {
        const compressedBase64 = await compressImage(file);
        if (compressedBase64) {
          refImages.push(compressedBase64);
          console.log(`Successfully compressed file [${i}]`);
        } else {
          console.error(`Compression failed for file [${i}]: returned null`);
        }
      } catch (e) {
        console.error(`Error processing file [${i}]:`, e);
      }
    }

    // 再次清理无效值，确保数据纯净
    refImages = refImages.filter(img => img !== null && img !== undefined);
    console.log("Final refImages count after processing:", refImages.length);

    if (ignoredCount > 0) {
      showSoftToast(`最多 ${maxRefImages} 张，已忽略 ${ignoredCount} 张`);
    }

    if (isFirstBatch && refImages.length > 0) {
      console.log("Triggering smart ratio detection for first image...");
      await detectAndSetSmartRatio(refImages[0]);
    } else {
      updateRatioOptions();
    }

    console.log("Current refImages count:", refImages.length);
    renderThumbs();
    if (placeholder) {
      syncRefAddTile();
    }
  } catch (err) {
    console.error("handleFiles Error:", err);
  } finally {
    const fileInput = document.getElementById("fileInput");
    if (fileInput) fileInput.value = "";
  }
}

// --- 【新增核心函数】检测首张图比例并更新 UI ---
async function detectAndSetSmartRatio(base64) {
  return new Promise((resolve) => {
    const img = new Image();
    const timeout = setTimeout(() => {
      console.warn("Smart Ratio Detection Timeout");
      resolve();
    }, 3000);

    img.onload = () => {
      clearTimeout(timeout);
      const w = img.width;
      const h = img.height;
      smartRatio = snapToClassicFixedRatio(w, h);
      console.log("Detected Smart Ratio:", smartRatio, "from", `${w}:${h}`);
      updateRatioOptions(true);
      resolve();
    };
    img.onerror = () => {
      clearTimeout(timeout);
      console.error("Smart Ratio Detection Error");
      resolve();
    };
    img.src = base64;
  });
}

// --- 【新增核心函数】更新比例下拉框 ---
function updateRatioOptions(forceSelectSmart = false) {
  const ratioPill = document.getElementById("ratioPill");
  if (!ratioPill) return;
  const menu = ratioPill.querySelector('.dropdown-menu');
  let autoItem = menu.querySelector('.dropdown-item[data-value="auto"]');
  const getRatioIconClass = (ratioText) => {
    const normalized = String(ratioText || "").trim().replace(/\s+/g, "");
    const ratioClassMap = {
      "1:1": "r-1-1",
      "16:9": "r-16-9",
      "9:16": "r-9-16",
      "21:9": "r-21-9",
      "9:21": "r-9-21",
      "4:3": "r-4-3",
      "3:4": "r-3-4",
      "3:2": "r-3-2",
      "2:3": "r-2-3",
      "5:4": "r-5-4",
      "4:5": "r-4-5",
      "4:1": "r-4-1",
      "1:4": "r-1-4",
    };
    return ratioClassMap[normalized] || "r-1-1";
  };

  if (refImages.length > 0 && smartRatio) {
    if (!autoItem) {
      autoItem = document.createElement("div");
      autoItem.className = "dropdown-item";
      autoItem.setAttribute("data-value", "auto");
      autoItem.onclick = function() { selectPill('ratioPill', this); };
      menu.insertBefore(autoItem, menu.firstChild);
    }
    autoItem.innerHTML = `<div style="display: flex; align-items: center; gap: 10px;">
                            <div class="ratio-icon ${getRatioIconClass(smartRatio)}"></div> 
                            <span>智能 (${smartRatio})</span>
                          </div>`;
    if (forceSelectSmart) {
      selectPill('ratioPill', autoItem);
    }
  } else {
    if (autoItem) {
      if (ratioPill.getAttribute('data-selected-value') === "auto") {
        const defaultItem = menu.querySelector('[data-value="16:9"]');
        if (defaultItem) selectPill('ratioPill', defaultItem);
      }
      autoItem.remove();
    }
    smartRatio = null;
  }
}

// --- 更新：参考图渲染 (支持点击放大) ---
function syncRefAddTile() {
  const tile = document.getElementById("uploadPlaceholder");
  if (!tile) return;
  tile.hidden = refImages.length >= getCurrentRefImageLimit();
  tile.style.display = "";
  document.getElementById("dropZone")?.classList.toggle("has-refs", refImages.length > 0);
}

function renderThumbs() {
  console.log("renderThumbs -> count:", refImages.length);
  const grid = document.getElementById("thumbGrid");
  const placeholder = document.getElementById("uploadPlaceholder");
  if (!grid) {
    console.error("thumbGrid element not found!");
    return;
  }
  grid.innerHTML = "";
  updateRefCountBadge();
  if (hoveredRefThumbIndex >= refImages.length) {
    hoveredRefThumbIndex = -1;
  }
  const promptState = parsePromptTagState();
  const referencedSet = new Set(promptState.referenceIndices || []);
  updateRefMentionSummary(promptState);

  const applyReorder = async (targetIdx) => {
    if (draggedIdx === null) return;
    if (targetIdx === null || Number.isNaN(targetIdx)) return;
    if (targetIdx < 0 || targetIdx >= refImages.length) return;
    if (draggedIdx === targetIdx) return;

    const item = refImages.splice(draggedIdx, 1)[0];
    refImages.splice(targetIdx, 0, item);

    if (draggedIdx === 0 || targetIdx === 0) {
      await detectAndSetSmartRatio(refImages[0]);
    }
    renderThumbs();
  };

  refImages.forEach((src, idx) => {
    const wrapper = document.createElement("div");
    wrapper.className = "thumb-wrapper";
    wrapper.title = "点击放大预览";
    const refIndex = idx + 1;
    wrapper.setAttribute("data-ref-index", String(refIndex));
    if (referencedSet.has(refIndex)) wrapper.classList.add("ref-tag-active");
    
    // --- 拖拽排序逻辑开始 (高确定性方案) ---
    wrapper.draggable = true;
    wrapper.onmouseenter = () => {
      hoveredRefThumbIndex = idx;
      syncRefThumbHoverState();
    };
    wrapper.onmouseleave = () => {
      if (hoveredRefThumbIndex === idx) {
        hoveredRefThumbIndex = -1;
        syncRefThumbHoverState();
      }
    };
    
    wrapper.ondragstart = (e) => {
      draggedIdx = idx; // 记录全局索引
      wrapper.classList.add("dragging");
      hoveredRefThumbIndex = idx;
      syncRefThumbHoverState();
      e.dataTransfer.effectAllowed = "move";
    };
    
    wrapper.ondragover = (e) => {
      e.preventDefault(); 
      wrapper.classList.add("drag-over");
      e.dataTransfer.dropEffect = "move";
    };
    
    wrapper.ondragleave = () => {
      wrapper.classList.remove("drag-over");
    };
    
    wrapper.ondrop = async (e) => {
      e.preventDefault();
      e.stopPropagation();
      wrapper.classList.remove("drag-over");
      await applyReorder(idx);
      draggedIdx = null;
      suppressThumbPreviewUntil = Date.now() + 180;
    };
    
    wrapper.ondragend = () => {
      wrapper.classList.remove("dragging");
      draggedIdx = null;
      hoveredRefThumbIndex = -1;
      syncRefThumbHoverState();
      suppressThumbPreviewUntil = Date.now() + 180;
    };
    // --- 拖拽排序逻辑结束 ---

    const img = document.createElement("img");
    img.src = src;
    img.className = "mini-thumb";
    img.draggable = false; // 禁用图片的默认拖拽行为，由容器控制
    
    const closeBtn = document.createElement("div");
    closeBtn.className = "thumb-close";
    closeBtn.innerHTML = "×";
    closeBtn.title = "删除此图";
    closeBtn.onclick = async (e) => {
      e.stopPropagation();
      const wasFirst = idx === 0;
      const removedRefIndex = idx + 1;
      const promptEl = getPromptInput();
      hoveredRefThumbIndex = -1;
      refImages.splice(idx, 1);

      if (promptEl && PromptTagsUtil) {
        const remapped = PromptTagsUtil.remapPromptTagsAfterDelete(promptEl.value, removedRefIndex);
        if (remapped !== promptEl.value) {
          promptEl.value = remapped;
          showSoftToast(`已同步更新提示词中的 @图${removedRefIndex} 引用`);
        }
      }

      // 如果删除了第一张，且还有剩余，重新计算比例
      if (wasFirst && refImages.length > 0) {
        await detectAndSetSmartRatio(refImages[0]);
      } else if (refImages.length === 0) {
        smartRatio = null;
        updateRatioOptions();
      }

      renderThumbs();
      syncRefAddTile();
    };
    wrapper.onclick = () => {
      if (Date.now() < suppressThumbPreviewUntil) return;
      openLightbox(src);
    };

    wrapper.oncontextmenu = (e) => {
      openRefContextMenu(e, refIndex);
    };

    const indexBadge = document.createElement("div");
    indexBadge.className = "thumb-index-badge";
    indexBadge.textContent = `图${refIndex}`;

    wrapper.appendChild(img);
    wrapper.appendChild(indexBadge);
    wrapper.appendChild(closeBtn);
    grid.appendChild(wrapper);
  });

  syncRefThumbHoverState();

  grid.ondragover = (e) => {
    e.preventDefault();
    if (draggedIdx === null) return;

    const wrappers = Array.from(grid.querySelectorAll(".thumb-wrapper"));
    if (wrappers.length === 0) return;

    let nearestIdx = 0;
    let minDistance = Number.POSITIVE_INFINITY;

    wrappers.forEach((el, i) => {
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 < minDistance) {
        minDistance = d2;
        nearestIdx = i;
      }
    });

    wrappers.forEach((el) => el.classList.remove("drag-over"));
    wrappers[nearestIdx].classList.add("drag-over");
    grid.dataset.dropIndex = String(nearestIdx);
  };

  grid.ondragleave = () => {
    grid.querySelectorAll(".thumb-wrapper").forEach((el) => el.classList.remove("drag-over"));
  };

  grid.ondrop = async (e) => {
    e.preventDefault();
    if (draggedIdx === null) return;
    const targetIdx = parseInt(grid.dataset.dropIndex || "", 10);
    await applyReorder(targetIdx);
    draggedIdx = null;
    grid.querySelectorAll(".thumb-wrapper").forEach((el) => el.classList.remove("drag-over"));
    suppressThumbPreviewUntil = Date.now() + 180;
  };
  
  // The add tile stays beside the thumbnails until the reference limit.
  syncRefAddTile();
}

// --- 并发生成逻辑 ---
async function runGen() {
  let keyRaw = document.getElementById("apiKey").value;
  const key = keyRaw.replace(/[^\x00-\x7F]/g, "").trim();
  if (keyRaw !== key) document.getElementById("apiKey").value = key;

  const promptInput = document.getElementById("prompt");
  const rawPrompt = promptInput.value.trim();
  const tagState = parsePromptTagState();
  const promptBaseText = String(tagState.promptWithoutTags || rawPrompt || "").trim();
  
  // --- 获取所有药丸参数 ---
  let ratio = document.getElementById('ratioPill')?.getAttribute('data-selected-value') || '16:9';
  const size = document.getElementById('sizePill')?.getAttribute('data-selected-value') || '1K';
  const batchSize = parseInt(document.getElementById('qtyPill')?.getAttribute('data-selected-value')) || 1;

  const btn = document.getElementById("genBtn");
  const statusText = document.getElementById("statusText");
  const bar = document.getElementById("progressBar");
  const fill = document.getElementById("progressFill");
  const imgContainer = document.getElementById("imgContainer");
  const manualBtn = document.getElementById("manualLinkBtn");
  const errPlaceholder = document.getElementById("errorPlaceholder");
  const resultGrid = document.getElementById("resultGrid");

    if (!key) {
    showApiGuideModal({
      title: "请先输入 API Key",
      desc: "你还没有配置可用密钥，请先到“我的”页面填写 API Key，再回来开始生图。",
      primaryText: "去输入密钥",
      action: "key",
    });
    return;
  }
  if (!promptBaseText) {
    showApiGuideModal({
      title: "请先输入提示词",
      desc: "提示词为空时无法开始生成。请先输入你想要的画面描述后再点击开始生产。",
      primaryText: "去填写提示词",
      action: "prompt",
    });
    return;
  }

  // UI 初始化
  if (typeof window.clearClassicLiveTasks === "function") {
    window.clearClassicLiveTasks({ silent: true });
  }
  btn.disabled = true;
  imgContainer.style.display = "none";
  manualBtn.style.display = "none";
  errPlaceholder.style.display = "none";

  // 清空结果
  resultGrid.innerHTML = "";
  resultGrid.className = "result-grid classic-legacy-result-grid";

  // 进度条初始化
  bar.style.display = "block";
  fill.style.width = "0%";
  statusText.innerText = "Initializing Concurrent Tasks...";
  statusText.style.color = "var(--banana)";

  // 运行态变量
  activeRunToken += 1;
  const runToken = activeRunToken;
  currentRunSize = size;

  // 准备基础参数

  let finalPrompt = promptBaseText;
  if (size === "4K")
    finalPrompt +=
      ", (best quality, 4k resolution, ultra detailed, masterpiece)";
  // --- 根据图片模型选择 API model ---
  let selectedModel;
  
  // 模型映射表
  const MODEL_MAP = {
    'nano-banana': 'nano-banana-2',
    'nano-banana-2': 'gemini-3.1-flash-image-preview',
    'grok-4.2': 'grok-4.2-image',
    'grok-4.1': 'grok-4.1-image'
  };

  selectedModel = MODEL_MAP[imageModel] || 'nano-banana-2';
  const isGrokModel = String(selectedModel).startsWith("grok-");
  const expectedRenderCount = isGrokModel ? 2 : batchSize;

  if (expectedRenderCount > 1) resultGrid.classList.add("multi");
  totalBatchSize = expectedRenderCount;
  activeTasksCount = expectedRenderCount;
  completedTasksCount = 0;
  loadedImageCount = 0;
  startFakeProgress();

  if (isGrokModel) {
    let effectiveRatio = ratio;
    if (ratio === "auto") {
      effectiveRatio = smartRatio || "";
      if (!effectiveRatio) {
        const ratioLabel = document.querySelector("#ratioPill .trigger-label")?.innerText || "";
        const m = ratioLabel.match(/(\d+\s*:\s*\d+)/);
        effectiveRatio = m ? m[1].replace(/\s+/g, "") : "1:1";
      }
    }
    finalPrompt = `${promptBaseText}，${effectiveRatio}，超高品质${size}分辨率`;
  }

  let submitRefImages = refImages.slice();
  let submitReferenceIndices = [];
  if (tagState.hasAnyTag) {
    const resolved = PromptTagsUtil
      ? PromptTagsUtil.resolveReferencesByIndices(refImages, tagState.referenceIndices)
      : { selectedImages: refImages.slice(), validIndices: [], ignoredIndices: [] };
    submitReferenceIndices = resolved.validIndices || [];
    if (submitReferenceIndices.length > 0) {
      submitRefImages = resolved.selectedImages || [];
    } else if (refImages.length > 0) {
      submitRefImages = refImages.slice();
      showSoftToast("未匹配到有效 @图N，已回退全量参考图");
    }

    if ((tagState.invalidIndices || []).length > 0) {
      const invalidLabel = tagState.invalidIndices
        .map((x) => `图${x.index}`)
        .filter(Boolean)
        .join("、");
      if (invalidLabel) showSoftToast(`部分引用越界已忽略：${invalidLabel}`);
    } else if ((resolved.ignoredIndices || []).length > 0) {
      showSoftToast(`部分引用越界已忽略：${resolved.ignoredIndices.map((x) => `图${x}`).join("、")}`);
    }
  }

  // 针对 NB Pro (nano-banana-2) 处理画质后缀
  if (selectedModel === 'nano-banana-2') {
    if (size === "2K") selectedModel = "nano-banana-2-2k";
    else if (size === "4K") selectedModel = "nano-banana-2-4k";
  }
  const basePayload = {
    model: selectedModel, // 这里使用动态选择的模型，不再使用 CONFIG.model
    prompt: finalPrompt,
    size: size.toLowerCase(), // 保持原有的转小写逻辑用于 API 参数 (1k/2k/4k)
    aspect_ratio: ratio,
    n: isGrokModel ? 2 : 1,
  };
  if (submitReferenceIndices.length > 0) {
    basePayload.reference_indices = submitReferenceIndices.slice();
  }

  if (submitRefImages.length > 0) {
    const fullImages = submitRefImages.map((imgData) =>
      imgData.startsWith("data:") ? imgData : `data:image/jpeg;base64,${imgData}`,
    );
    const rawBase64Images = submitRefImages.map(
      (imgData) => imgData.split(",")[1] || imgData,
    );

    if (isGrokModel) {
      const grokRefMode = getGrokRefMode();
      // Grok 可切换策略：
      // stable_fusion（推荐）：多图先融合再作为主参考；
      // classic_multi：主图 + 多参考字段直传。
      const grokMainImage = fullImages[0];
      if (grokRefMode === "classic_multi") {
        basePayload.image = grokMainImage;
        basePayload.images = fullImages;
        basePayload.reference_image = grokMainImage;
        basePayload.reference_images = fullImages;
      } else {
        let grokSubmitImage = grokMainImage;
        if (fullImages.length > 1) {
          try {
            grokSubmitImage = await buildGrokReferenceFusionImage(fullImages);
          } catch (e) {
            console.warn("buildGrokReferenceFusionImage failed, fallback to first image:", e);
            grokSubmitImage = grokMainImage;
          }
        }
        basePayload.image = grokSubmitImage;
        basePayload.images = fullImages;
        basePayload.reference_image = grokSubmitImage;
        basePayload.reference_images = fullImages;
      }
      if (fullImages.length > 1) {
        basePayload.prompt +=
          "\n\n要求：以第一张参考图为主体构图，同时融合其余参考图关键元素；输出必须是单张完整画面，禁止拼贴、分屏、九宫格。";
      }
    } else {
      // Nano / Gemini 兼容原有多图数组格式
      basePayload.image = rawBase64Images;
    }
  }

  // 读取线路选择
  const line = (imageModel === 'nano-banana') ? (document.getElementById('linePill')?.getAttribute('data-selected-value') || '1') : '1';
  const classicModelConfig = getClassicModelConfig(imageModel);
  const classicRoute = getClassicSelectedRoute(classicModelConfig);
  if (classicModelConfig?.id) {
    basePayload.modelId = classicModelConfig.id;
  }
  if (classicRoute?.id) {
    basePayload.routeId = classicRoute.id;
  }
  basePayload.imageSize = size.toLowerCase();

  // Grok：单次请求，前端双占位，轮询后映射到2张图
  if (isGrokModel) {
    submitSingleTask(basePayload, key, size, 1, {
      mode: "grok_dual",
      expectedCount: 2,
      model: selectedModel,
      runToken,
      trackUi: true,
    });
    return;
  }

  // 非 Grok：保持原逻辑
  for (let i = 0; i < batchSize; i++) {
    setTimeout(() => {
      if (line === '2' && imageModel === 'nano-banana') {
        const targetModel = 'gemini-3-pro-image-preview';
        submitGeminiTask(basePayload, key, size, i + 1, targetModel, runToken);
      } else if (line === '3' && imageModel === 'nano-banana') {
        let line3Model = 'gemini-3.1-flash-image-preview';
        if (size === "2K") line3Model = 'gemini-3.1-flash-image-preview-2k';
        else if (size === "4K") line3Model = 'gemini-3.1-flash-image-preview-4k';
        const line3Payload = { ...basePayload, model: line3Model };
        submitSingleTask(line3Payload, key, size, i + 1, { runToken, trackUi: true });
      } else {
        submitSingleTask(basePayload, key, size, i + 1, { runToken, trackUi: true });
      }
    }, i * 200);
  }
}

function updateStatus(msg) {
  const statusText = document.getElementById("statusText");
  if (statusText) {
    statusText.innerText = msg;
    statusText.style.color = "#FF3B30"; // 失败时显示红色
  }
}

async function submitGeminiTask(basePayload, key, size, index, targetModel, runToken = 0) {
  try {
    const ratioVal = document.getElementById('ratioPill')?.getAttribute('data-selected-value') || '16:9';
    const parts = [{ text: basePayload.prompt }];
    if (basePayload.image && Array.isArray(basePayload.image)) {
      basePayload.image.forEach(imgData => {
        parts.push({
          inlineData: {
            mimeType: "image/jpeg",
            data: imgData
          }
        });
      });
    }

    const payload = {
      model: targetModel, // 显式传入目标模型
      contents: [{ parts: parts }],
      generationConfig: {
        imageConfig: {
          imageSize: size, // 1K, 2K, 4K
          aspectRatio: ratioVal === "auto" ? smartRatio : ratioVal.split(' ')[0]
        }
      }
    };

    const res = await fetch('/api/gemini-generate', {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(payload),
    });

    let data;
    const contentType = res.headers.get("content-type");
    if (contentType && contentType.includes("application/json")) {
      data = await res.json();
    } else {
      const text = await res.text();
      throw new Error(text.substring(0, 100) || "服务器未返回有效 JSON 响应");
    }

    if (!res.ok) throw new Error(data.error?.message || "Gemini 接口请求失败");

    // 响应处理: 提取同步 Base64
    const base64Data = data.candidates[0].content.parts[0].inlineData.data;
    const imgUrl = `data:image/jpeg;base64,${base64Data}`;
    
    // 将同步返回的图片直接追加到结果区
    if (canUpdateMainUi(runToken, true)) {
      appendImageToGrid(imgUrl, size, null, { runToken, trackUi: true });
    } else {
      saveToHistory(imgUrl, document.getElementById("prompt")?.value?.trim() || "");
    }
    
  } catch (error) {
    console.error(`Gemini Task ${index} Failed:`, error);
    if (canUpdateMainUi(runToken, true)) {
      updateStatus(`线路三任务 ${index} 失败: ` + error.message);
      activeTasksCount--;
      completedTasksCount++;
      checkAllDone(size);
    }
  }
}

function createGrokPlaceholders(taskId, count = 2) {
  const grid = document.getElementById("resultGrid");
  const imgContainer = document.getElementById("imgContainer");
  if (!grid || !imgContainer) return [];

  imgContainer.style.display = "flex";
  if (count > 1) grid.classList.add("multi");

  const nodes = [];
  for (let slot = 1; slot <= count; slot++) {
    const id = `grok-slot-${taskId}-${slot}`;
    let wrapper = document.getElementById(id);
    if (!wrapper) {
      wrapper = document.createElement("div");
      wrapper.id = id;
      wrapper.className = "result-item-wrapper pending-task";
      wrapper.innerHTML = `
        <div class="loader"></div>
        <div>Grok 生成中...</div>
        <div style="font-size:10px; opacity:0.7">Task: ${String(taskId).slice(-6)} · #${slot}</div>
      `;
      grid.appendChild(wrapper);
    }
    nodes.push(wrapper);
  }
  return nodes;
}

function parseStandardImageUrls(rawJson) {
  let root = rawJson;
  if (typeof root === "string") {
    try {
      root = JSON.parse(root);
    } catch (_) {
      root = {};
    }
  }

  let dataNode = root?.data;
  if (typeof dataNode === "string") {
    try {
      dataNode = JSON.parse(dataNode);
    } catch (_) {
      dataNode = {};
    }
  }

  let dataList = Array.isArray(root?.results)
    ? root.results
    : Array.isArray(root?.data)
      ? root.data
      : dataNode?.data;
  if (typeof dataList === "string") {
    try {
      const parsed = JSON.parse(dataList);
      dataList = Array.isArray(parsed) ? parsed : parsed?.data;
    } catch (_) {
      dataList = [];
    }
  }
  if (!Array.isArray(dataList) && Array.isArray(dataList?.data)) {
    dataList = dataList.data;
  }
  if (!Array.isArray(dataList)) {
    dataList = [];
  }

  const rawUrls = dataList
    .map((item) => {
      if (typeof item === "string") return item.trim();
      return String(item?.url || item?.image_url || item?.imageUrl || item?.output || "").trim();
    })
    .filter((u) => !!u);

  const urls = [];
  const seen = new Set();
  rawUrls.forEach((u) => {
    if (!seen.has(u)) {
      seen.add(u);
      urls.push(u);
    }
  });

  return { rawUrls, urls };
}

function logGrokResponseSnippet(taskId, model, rawJson, parsedUrls = [], rawUrls = []) {
  const snippet = {
    taskId,
    model,
    status: rawJson?.status || rawJson?.state || "",
    fail_reason: rawJson?.fail_reason || rawJson?.data?.fail_reason || "",
    urls: parsedUrls,
    rawUrls,
    data_preview: Array.isArray(rawJson?.data?.data) ? rawJson.data.data.slice(0, 3) : rawJson?.data,
  };
  console.warn("[GROK_DUAL_RESPONSE]", snippet);
}

function isMeaningfulClassicFailureText(value) {
  const text = String(value || "").trim();
  if (!text) return false;
  const normalized = text.toLowerCase();
  return !["success", "succeeded", "ok", "completed"].includes(normalized);
}

function extractClassicTaskFailureMessage(rawJson, fallback = "生成失败") {
  if (!rawJson || typeof rawJson !== "object") return fallback;
  const candidates = [
    rawJson.fail_reason,
    rawJson.failReason,
    rawJson.reason,
    rawJson.msg,
    rawJson.error_message,
    rawJson.errorMessage,
    rawJson.data?.fail_reason,
    rawJson.data?.failReason,
    rawJson.data?.reason,
    rawJson.data?.msg,
    rawJson.error?.message,
    typeof rawJson.error === "string" ? rawJson.error : "",
    rawJson.message,
    rawJson.details,
    rawJson.code,
  ];
  const matched = candidates.find((item) => isMeaningfulClassicFailureText(item));
  return matched ? String(matched).trim() : fallback;
}

function markSlotFailed(slotNode, message, size) {
  if (!slotNode) {
    completedTasksCount++;
    activeTasksCount--;
    checkAllDone(size || currentRunSize);
    return;
  }
  slotNode.className = "result-item-wrapper pending-task";
  slotNode.innerHTML = `
    <div style="font-size:24px; line-height:1">⚠️</div>
    <div>${message}</div>
  `;
  completedTasksCount++;
  activeTasksCount--;
  checkAllDone(size || currentRunSize);
}

function handleRenderFailure(msg, size) {
  activeTasksCount--;
  completedTasksCount++;
  checkAllDone(size || currentRunSize);
  const statusText = document.getElementById("statusText");
  if (statusText) {
    statusText.innerText = `Warning: ${msg}`;
    statusText.style.color = "#FFD60A";
  }
}

async function submitSingleTask(payload, key, size, index, options = {}) {
  try {
    const res = await fetch(CONFIG.submitUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok)
      throw new Error(
        data.error?.message || data.message || `任务 ${index} 提交失败`,
      );
    if (data.warning) {
      showSoftToast(String(data.warning));
    }

    const taskId =
      data.task_id || data.id || (data.data ? data.data.task_id : null);
    if (!taskId) throw new Error(`任务 ${index} 未获取到ID`);

    console.log(`Task ${index} Started:`, taskId);

    // [Persistence] Save Task ID
    savePendingTask(taskId, key, size, index, options.mode, payload.model);

    // 【新增】将任务同步到画廊显示（即使是正常创作也显示在画廊）
    addPendingTaskToGallery(taskId, index);

    const pollOptions = { ...options };
    if (options.mode === "grok_dual" && options.trackUi !== false) {
      pollOptions.expectedCount = options.expectedCount || 2;
      pollOptions.slotNodes = createGrokPlaceholders(taskId, pollOptions.expectedCount);
    }
    pollSingleTask(taskId, key, size, index, pollOptions);
  } catch (e) {
    console.error(e);
    if (!canUpdateMainUi(options.runToken, options.trackUi !== false)) {
      return;
    }
    if (options.mode === "grok_dual") {
      const msg = e?.message || "Grok 任务提交失败";
      markSlotFailed(null, msg, size);
      markSlotFailed(null, msg, size);
      updateStatus(`Grok 提交失败: ${msg}`);
    } else {
      handleSingleError(e.message, size);
    }
  }
}

async function pollSingleTask(taskId, key, size, index, options = {}) {
  let errorCount = 0;
  const maxErrors = 5;
  let successNoUrlCount = 0;
  const maxSuccessNoUrlCount = 3;
  const startedAt = Date.now();
  const maxPollMs = 8 * 60 * 1000;
  const trackUi = options.trackUi !== false;

  const checkLoop = setInterval(async () => {
    try {
      if (Date.now() - startedAt > maxPollMs) {
        clearInterval(checkLoop);
        removePendingTask(taskId);
        removePendingTaskFromGallery(taskId);
        const msg = "查询超时，任务状态未收敛";
        if (canUpdateMainUi(options.runToken, trackUi)) {
          if (options.mode === "grok_dual") {
            const slots = options.slotNodes || [];
            markSlotFailed(slots[0] || null, msg, size);
            markSlotFailed(slots[1] || null, msg, size);
          } else {
            handleSingleError(`任务 ${index} ${msg}`, size);
          }
        }
        return;
      }

      const queryUrl =
        CONFIG.queryUrl.replace("{id}", taskId) + `?_t=${Date.now()}`;
      const res = await fetch(queryUrl, {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${key}`,
        },
      });

      // --- [新增] 处理异常状态码 ---
      if (res.status === 404) {
        console.warn(`Task ${taskId} not found (404). Abandoning.`);
        clearInterval(checkLoop);
        removePendingTask(taskId);
        removePendingTaskFromGallery(taskId); // 【新增】从画廊移除占位图
        if (!canUpdateMainUi(options.runToken, trackUi)) {
          return;
        }
        if (options.mode === "grok_dual") {
          const slots = options.slotNodes || [];
          const msg = "任务已失效或未找到 (404)";
          if (slots.length > 0) {
            slots.forEach((slot) => markSlotFailed(slot, msg, size));
          } else {
            markSlotFailed(null, msg, size);
            markSlotFailed(null, msg, size);
          }
          updateStatus(`Grok 任务 ${index} 失败: ${msg}`);
        } else {
          handleSingleError(`任务 ${index} 已失效或未找到 (404)`, size);
        }
        return;
      }

      if (!res.ok) {
        errorCount++;
        if (errorCount >= maxErrors) {
          throw new Error("多次查询失败，任务可能已丢失");
        }
        return; // 等待下次轮询
      }

      const rawJson = await res.json();
      errorCount = 0; // 成功获取 JSON 则重置错误计数
      let statusRaw = (rawJson.status || rawJson.state || "").toUpperCase();
      if (!statusRaw || statusRaw === "UNKNOWN") {
        if (rawJson.data && rawJson.data.status)
          statusRaw = rawJson.data.status.toUpperCase();
      }

      if (options.mode === "grok_dual") {
        const parsed = parseStandardImageUrls(rawJson);
        const imageUrls = parsed.urls;
        const rawUrls = parsed.rawUrls;

        if (rawUrls.length > 1 && imageUrls.length === 1) {
          console.warn(`[GROK_DUAL_DUPLICATE_ONLY] taskId=${taskId} model=${options.model || ""} duplicateUrl=${imageUrls[0] || ""}`);
        }

        if (imageUrls.length > 0) {
          clearInterval(checkLoop);
          removePendingTask(taskId);
          removePendingTaskFromGallery(taskId);
          if (canUpdateMainUi(options.runToken, trackUi)) {
            const slots = options.slotNodes || [];
            const slotA = slots[0] || null;
            const slotB = slots[1] || null;
            appendImageToGrid(imageUrls[0], size, slotA, { runToken: options.runToken, trackUi: true });
            if (imageUrls.length > 1) {
              appendImageToGrid(imageUrls[1], size, slotB, { runToken: options.runToken, trackUi: true });
            } else {
              markSlotFailed(slotB, "仅返回1张图", size);
              logGrokResponseSnippet(taskId, options.model || "", rawJson, imageUrls, rawUrls);
            }
          } else {
            const promptText = document.getElementById("prompt")?.value?.trim() || "";
            if (imageUrls[0]) saveToHistory(imageUrls[0], promptText);
            if (imageUrls[1]) saveToHistory(imageUrls[1], promptText);
          }
          return;
        }

        if (statusRaw === "SUCCESS" || statusRaw === "SUCCEEDED") {
          successNoUrlCount++;
          if (successNoUrlCount < maxSuccessNoUrlCount) {
            return;
          }
          clearInterval(checkLoop);
          removePendingTask(taskId);
          removePendingTaskFromGallery(taskId);
          if (canUpdateMainUi(options.runToken, trackUi)) {
            const slots = options.slotNodes || [];
            markSlotFailed(slots[0] || null, "返回结构异常", size);
            markSlotFailed(slots[1] || null, "返回结构异常", size);
            updateStatus(`Grok 返回结构异常，taskId=${taskId}`);
          }
          logGrokResponseSnippet(taskId, options.model || "", rawJson, imageUrls, rawUrls);
          return;
        }

        if (statusRaw === "FAILURE" || statusRaw === "FAILED") {
          clearInterval(checkLoop);
          removePendingTask(taskId);
          removePendingTaskFromGallery(taskId);
          const failureMessage = extractClassicTaskFailureMessage(rawJson, "生成失败");
          if (canUpdateMainUi(options.runToken, trackUi)) {
            const slots = options.slotNodes || [];
            markSlotFailed(slots[0] || null, failureMessage, size);
            markSlotFailed(slots[1] || null, failureMessage, size);
          }
          logGrokResponseSnippet(taskId, options.model || "", rawJson, imageUrls, rawUrls);
          return;
        }

        return;
      }

      const parsedStandard = parseStandardImageUrls(rawJson);
      const imageUrls = parsedStandard.urls.length > 0
        ? parsedStandard.urls
        : findAllUrlsInObject(rawJson);

      // 成功
      if (imageUrls && imageUrls.length > 0) {
        clearInterval(checkLoop);
        removePendingTask(taskId); // [Persistence] Remove
        removePendingTaskFromGallery(taskId); // 【新增】从画廊移除占位图
        if (canUpdateMainUi(options.runToken, trackUi)) {
          appendImageToGrid(imageUrls[0], size, null, { runToken: options.runToken, trackUi: true });
        } else {
          const promptText = document.getElementById("prompt")?.value?.trim() || "";
          saveToHistory(imageUrls[0], promptText);
        }
        return;
      }

      // 成功但无图：最多再等几轮，避免上游先回 SUCCESS 后补 url
      if (statusRaw === "SUCCESS" || statusRaw === "SUCCEEDED") {
        successNoUrlCount++;
        if (successNoUrlCount >= maxSuccessNoUrlCount) {
          clearInterval(checkLoop);
          removePendingTask(taskId);
          removePendingTaskFromGallery(taskId);
          console.warn(`[TASK_SUCCESS_NO_URL] taskId=${taskId} model=${options.model || ""} urls=${JSON.stringify(parsedStandard.urls || [])}`);
          if (canUpdateMainUi(options.runToken, trackUi)) {
            handleSingleError(`任务 ${index} 返回成功但未提供图片链接`, size);
          }
        }
        return;
      }

      // 失败
      if (statusRaw === "FAILURE" || statusRaw === "FAILED") {
        clearInterval(checkLoop);
        removePendingTask(taskId); // [Persistence] Remove
        removePendingTaskFromGallery(taskId); // 【新增】从画廊移除占位图
        const failureMessage = extractClassicTaskFailureMessage(rawJson, `任务 ${index} 生成失败`);
        if (canUpdateMainUi(options.runToken, trackUi)) {
          handleSingleError(failureMessage, size);
        }
      }
    } catch (err) {
      console.warn(`Poll task ${index} warning:`, err);
      // 累计错误次数
      errorCount++;
      if (errorCount >= maxErrors) {
        clearInterval(checkLoop);
        removePendingTask(taskId);
        removePendingTaskFromGallery(taskId); // 【新增】从画廊移除占位图
        if (!canUpdateMainUi(options.runToken, trackUi)) {
          return;
        }
        if (options.mode === "grok_dual") {
          const slots = options.slotNodes || [];
          const msg = "查询连接持续失败";
          markSlotFailed(slots[0] || null, msg, size);
          markSlotFailed(slots[1] || null, msg, size);
          updateStatus(`Grok 任务 ${index} ${msg}`);
        } else {
          handleSingleError(`任务 ${index} 查询连接持续失败`, size);
        }
      }
    }
  }, 2000);
}

// --- Persistence Helpers ---
function savePendingTask(taskId, key, size, index, mode = "single", model = "") {
  let tasks = JSON.parse(localStorage.getItem("nb_pending_tasks") || "[]");
  // Avoid duplicates
  if (!tasks.find((t) => t.id === taskId)) {
    tasks.push({ id: taskId, key, size, index, time: Date.now(), mode, model });
    localStorage.setItem("nb_pending_tasks", JSON.stringify(tasks));
  }
}

function removePendingTask(taskId) {
  let tasks = JSON.parse(localStorage.getItem("nb_pending_tasks") || "[]");
  tasks = tasks.filter((t) => t.id !== taskId);
  localStorage.setItem("nb_pending_tasks", JSON.stringify(tasks));
}

function restorePendingTasks() {
  let tasks = [];
  try {
    tasks = JSON.parse(localStorage.getItem("nb_pending_tasks") || "[]");
  } catch (e) {
    return;
  }

  // --- 过滤掉超过 10 分钟的任务 (TTL) ---
  const now = Date.now();
  const TTL = 10 * 60 * 1000;
  const validTasks = tasks.filter((t) => now - (t.time || 0) < TTL);

  if (validTasks.length !== tasks.length) {
    localStorage.setItem("nb_pending_tasks", JSON.stringify(validTasks));
  }

  if (validTasks.length > 0) {
    console.log(`Resuming ${validTasks.length} tasks in Gallery...`);

    validTasks.forEach((t) => {
      // 在画廊中恢复占位图
      addPendingTaskToGallery(t.id, t.index);
      if (typeof window.ensureClassicLiveTaskForPending === "function") {
        window.ensureClassicLiveTaskForPending({
          taskId: t.id,
          index: t.index,
          size: t.size,
          modelLabel: t.model || "",
          status: "running",
          createdAt: t.time || Date.now(),
        });
      }
      if (t.mode === "grok_dual") {
        pollSingleTask(t.id, t.key, t.size, t.index, {
          mode: "grok_dual",
          expectedCount: 2,
          model: t.model || "",
          trackUi: false,
        });
      } else {
        pollSingleTask(t.id, t.key, t.size, t.index, { trackUi: false });
      }
    });

    // 提示用户
    console.log("Tasks resumed in Gallery tab.");
  }
}

// --- 【新增UI函数】画廊任务占位符管理 ---
function addPendingTaskToGallery(taskId, index) {
  const container = document.getElementById("pendingTasksContainer");
  const grid = document.getElementById("pendingTasksGrid");
  if (!container || !grid) return;

  // 避免重复添加
  if (document.getElementById(`pending-${taskId}`)) return;

  container.style.display = "block";

  const div = document.createElement("div");
  div.id = `pending-${taskId}`;
  div.className = "result-item history-item pending-task";
  div.innerHTML = `
        <div class="loader"></div>
        <div style="margin-top:5px">任务正在生成...</div>
        <div style="font-size:10px; opacity:0.6">ID: ${taskId.slice(-6)}</div>
    `;
  grid.appendChild(div);
}

function removePendingTaskFromGallery(taskId) {
  const div = document.getElementById(`pending-${taskId}`);
  if (div) {
    div.remove();
  }

  // 没有待处理任务时自动隐藏容器
  const grid = document.getElementById("pendingTasksGrid");
  if (grid && grid.children.length === 0) {
    const container = document.getElementById("pendingTasksContainer");
    if (container) container.style.display = "none";
  }
}

function handleSingleError(msg, size) {
  activeTasksCount--;
  completedTasksCount++;
  checkAllDone(size || currentRunSize);
  const statusText = document.getElementById("statusText");

  // [Fix] Friendly Quota Error
  if (
    msg.includes("token quota is not enough") ||
    msg.includes("insufficient quota")
  ) {
    msg = "你的密钥额度不足，需要充值了";
  }

  statusText.innerText = `Warning: ${msg}`;
  statusText.style.color = "#FFD60A";
}

// --- 新功能：网络图片转 Base64 ---
async function urlToBase64(url) {
  const asset = await getClassicOriginalAsset(url, true);
  if (asset.status !== "ready") throw new Error("原图读取失败");
  try { return await compressImage(asset.blob); }
  finally { asset.release(); }
}

// --- 新功能：一键设为参考图 ---
async function useAsRef(url, btnElement) {
  const hasBtn = !!btnElement;
  const originalText = hasBtn ? btnElement.innerHTML : "";
  if (hasBtn) {
    btnElement.innerHTML = "处理中...";
    btnElement.disabled = true;
  }

  try {
    const base64 = await urlToBase64(url);

    // 核心逻辑：清空旧的，加入新的
    refImages = [base64];
    await detectAndSetSmartRatio(base64);

    // 更新 UI
    renderThumbs();
    syncRefAddTile();

    // 视觉反馈
    if (hasBtn) {
      btnElement.innerHTML = "✓ OK";
      btnElement.style.background = "var(--success-green)";
    } else {
      showApiGuideModal({
        title: "已设为参考图",
        desc: "已将该图片加入参考图区域。",
        primaryText: "我知道了",
        showSecondary: false,
        action: "close",
      });
    }

    // 滚动到参考图区域提示用户
    document
      .querySelector(".upload-box")
      .scrollIntoView({ behavior: "smooth", block: "center" });

    setTimeout(() => {
      if (hasBtn) {
        btnElement.innerHTML = originalText;
        btnElement.disabled = false;
        btnElement.style.background = "";
      }
    }, 2000);
  } catch (e) {
    console.error(e);
    showApiGuideModal({
      title: "设为参考图失败",
      desc: "浏览器安全限制导致失败，请手动下载后上传。",
      primaryText: "我知道了",
      showSecondary: false,
      action: "close",
    });
    if (hasBtn) {
      btnElement.innerHTML = "失败";
      setTimeout(() => {
        btnElement.innerHTML = originalText;
        btnElement.disabled = false;
      }, 2000);
    }
  }
}

// --- 把单张图片插入到网格 ---
function appendImageToGrid(url, size, targetWrapper = null, options = {}) {
  const grid = document.getElementById("resultGrid");
  const imgContainer = document.getElementById("imgContainer");
  const promptVal =
    String(options.promptSnapshot || options.prompt || "").trim() ||
    document.getElementById("prompt")?.value?.trim() ||
    "";
  const trackUi = options.trackUi !== false;
  const runToken = options.runToken || 0;
  const liveTaskKey = String(options.liveTaskId || options.taskId || "").trim();

  if (document.getElementById("classicLiveGrid")) {
    if (liveTaskKey && typeof window.completeClassicLiveTask === "function") {
      window.completeClassicLiveTask(liveTaskKey, url, {
        ...options,
        taskId: options.taskId || liveTaskKey,
        prompt: promptVal,
        size,
        modelLabel: options.modelLabel || "",
        routeLabel: options.routeLabel || "",
        ratio: options.ratio || "",
        quantity: options.quantity || 0,
        referenceCount: options.referenceCount || 0,
      });
    }
    void saveToHistory(url, promptVal, options.previewUrl || "", options);
    if (canUpdateMainUi(runToken, trackUi)) {
      loadedImageCount++;
      completedTasksCount++;
      activeTasksCount--;
      checkAllDone(size);
    }
    if (imgContainer) imgContainer.style.display = "flex";
    return;
  }

  const wrapper = targetWrapper || document.createElement("div");
  wrapper.className = "result-item-wrapper";
  wrapper.innerHTML = "";

  const img = document.createElement("img");
  img.src = url;
  img.loading = "lazy";
  img.decoding = "async";
  img.referrerPolicy = "no-referrer";

  img.onload = () => {
    img.dataset.loaded = "1";
    void saveToHistory(url, promptVal, options.previewUrl || "", options);
    if (!canUpdateMainUi(runToken, trackUi)) return;
    loadedImageCount++;
    completedTasksCount++;
    activeTasksCount--;
    checkAllDone(size);
  };
  img.onerror = () => {
    if (!canUpdateMainUi(runToken, trackUi)) return;
    wrapper.className = "result-item-wrapper pending-task";
    wrapper.innerHTML = `
      <div style="font-size:24px; line-height:1">⚠️</div>
      <div>图片加载失败</div>
      <div style="font-size:11px; opacity:0.8; margin-top:4px;">链接可能已失效，建议重新生成</div>
    `;
    console.warn(`[IMAGE_LOAD_FAILED] size=${size} url=${url}`);
    handleRenderFailure("图片加载失败，可能是返回链接失效，请重试生成", size);
  };

  const overlay = document.createElement("div");
  overlay.className = "item-overlay";

  const zoomBtn = document.createElement("button");
  zoomBtn.className = "overlay-btn";
  zoomBtn.innerHTML = "🔍 放大";
  zoomBtn.onclick = () => openLightbox(url);

  const downBtn = document.createElement("button");
  downBtn.className = "overlay-btn";
  downBtn.innerHTML = "⬇️ 保存";
  downBtn.onclick = () => downloadSingleImg(url);

  // 新增按钮：一键设为参考图
  const reuseBtn = document.createElement("button");
  reuseBtn.className = "overlay-btn";
  reuseBtn.innerHTML = "🎨 垫图";
  reuseBtn.title = "用这张图作为参考图继续修改";
  reuseBtn.onclick = (e) => {
    useAsRef(url, reuseBtn);
  };

  overlay.appendChild(zoomBtn);
  overlay.appendChild(downBtn);
  overlay.appendChild(reuseBtn); // 加入新按钮
  wrapper.appendChild(img);
  wrapper.appendChild(overlay);

  if (!targetWrapper) {
    grid.appendChild(wrapper);
  }
  imgContainer.style.display = "flex";
}

function checkAllDone(size) {
  const statusText = document.getElementById("statusText");
  const bar = document.getElementById("progressBar");
  const fill = document.getElementById("progressFill");
  const btn = document.getElementById("genBtn");

  if (activeTasksCount > 0) {
    statusText.innerText = `Processing... (${completedTasksCount}/${totalBatchSize} Ready)`;
    statusText.style.color = "var(--banana)";
  } else {
    clearInterval(progressInterval);
    fill.style.width = "100%";
    bar.style.display = "none";
    btn.disabled = false;
    btn.innerHTML = "INITIATE // 开始生产";
    if (loadedImageCount > 0) {
      statusText.innerText = `ALL TASKS COMPLETE [${size} x ${totalBatchSize}]`;
      statusText.style.color = "#32c864";
    } else {
      statusText.innerText = `TASK FINISHED, NO IMAGE LOADED [${size} x ${totalBatchSize}]`;
      statusText.style.color = "#FFD60A";
    }
  }
}

function startFakeProgress() {
  if (progressInterval) clearInterval(progressInterval);
  const fill = document.getElementById("progressFill");
  const statusText = document.getElementById("statusText");
  let currentPercent = 0;

  progressInterval = setInterval(() => {
    if (activeTasksCount === 0) return;

    let step = 0;
    if (currentPercent < 50) step = 0.6 + Math.random();
    else if (currentPercent < 80) step = 0.1;
    else if (currentPercent < 95) step = 0.05;
    else step = 0;

    if (currentPercent < 95) {
      currentPercent += step;
      fill.style.width = currentPercent + "%";
      statusText.innerText = `Processing... ${Math.floor(currentPercent)}%`;
    }
  }, 100);
}

function findAllUrlsInObject(obj, foundUrls = []) {
  if (!obj) return foundUrls;
  if (Array.isArray(obj)) {
    obj.forEach((item) => {
      if (typeof item === "string" && (item.startsWith("http") || item.startsWith("data:")))
        foundUrls.push(item);
      else findAllUrlsInObject(item, foundUrls);
    });
    return foundUrls;
  }
  if (typeof obj === "object") {
    if (typeof obj.b64_json === "string" && obj.b64_json.trim()) {
      const b64Json = obj.b64_json.trim();
      foundUrls.push(
        b64Json.startsWith("http") || b64Json.startsWith("data:") || b64Json.startsWith("/")
          ? b64Json
          : `data:image/png;base64,${b64Json}`,
      );
    }
    if (obj.inlineData?.data) {
      foundUrls.push(`data:${obj.inlineData.mimeType || "image/png"};base64,${obj.inlineData.data}`);
    }
    if (obj.inline_data?.data) {
      foundUrls.push(`data:${obj.inline_data.mime_type || "image/png"};base64,${obj.inline_data.data}`);
    }
    for (let key in obj) {
      if (obj.hasOwnProperty(key)) {
        const val = obj[key];
        if (typeof val === "string" && (val.startsWith("http") || val.startsWith("data:"))) {
          const isImageKey = /url|image|output|result/i.test(key);
          const isImageExt = /\.(png|jpg|jpeg|webp|gif)(\?|$)/i.test(val) || val.startsWith("data:image/");
          if (isImageKey || isImageExt) foundUrls.push(val);
        } else if (typeof val === "object") {
          findAllUrlsInObject(val, foundUrls);
        }
      }
    }
  }
  return [...new Set(foundUrls)];
}

function escapeHtml(str = "") {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function saveToHistory(url, promptText = "", previewUrl = "", metadata = {}) {
  const fullUrl = String(url || "").trim();
  if (!fullUrl || (fullUrl.length > 5000 && !fullUrl.startsWith("data:image/"))) return;
  const ownerId = String(metadata.ownerId || window.classicImageJobOwner || "");
  const isCurrent = () => ownerId === String(window.classicImageJobOwner || "") && (!metadata.isCurrent || metadata.isCurrent());
  if (!isCurrent()) return;
  const live = classicLiveTasks.find(task => task.originalUrl === fullUrl && (!ownerId || task.ownerId === ownerId));
  const jobId = String(metadata.jobId || metadata.taskId || live?.jobId || live?.taskId || live?.id || genHistoryId());
  const newRecord = normalizeHistoryRecord({ ...live, ...metadata, ownerId, jobId,
    id: metadata.id || live?.assetId || jobId,
    fullUrl, previewUrl: previewUrl || metadata.previewUrl || live?.previewUrl || getClassicLine4ThumbUrl(fullUrl) || fullUrl,
    prompt: promptText, createdAt: metadata.createdAt || live?.createdAt || Date.now(),
    completedAt: metadata.completedAt || live?.completedAt || Date.now(), autoDownloadEligible: metadata.autoDownloadEligible !== false,
  });
  let records;
  try {
    await migrateLocalStorageHistoryToIndexedDB();
    records = await writeHistoryRecordsToDB([newRecord], { ownerId, isCurrent });
  } catch (error) { console.warn("saveToHistory failed:", error); }
  if (!isCurrent()) return;
  const result = records?.find(record => record.id === newRecord.id) || newRecord;
  const operation = result.autoDownloadEligible ? window.cacheClassicResult?.(result) : window.ClassicResultAssets?.registerResult(result);
  if (operation) void operation.catch(error => console.warn("Original cache preparation failed:", error));
  if (records) {
    if (isClassicHistoryTabActive()) renderClassicHistoryRecords(records);
    return result;
  }
}

function clearHistory() {
  showApiGuideModal({
    title: "清空历史记录？",
    desc: "该操作不可撤销，确定要清空所有历史记录吗？",
    primaryText: "确认清空",
    secondaryText: "取消",
    action: "custom",
    onPrimary: async () => {
      try {
        localStorage.removeItem("nb_history");
        await writeHistoryRecordsToDB([], { replace: true });
      } catch (e) {
        console.warn("clearHistory failed:", e);
      }
      clearHistoryObjectUrlRefs();
      await loadHistory();
      closeApiGuideModal();
    },
  });
}

function renderClassicHistoryRecords(records = [], options = {}) {
  const grid = document.getElementById("historyGrid");
  if (!grid) return;
  const owner = String(window.classicImageJobOwner || "");
  const normalized = records.map(normalizeHistoryRecord).filter(record => record && record.ownerId === owner)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || a.outputIndex - b.outputIndex || a.id.localeCompare(b.id));
  const pageSize = isClassicMobileViewport() ? 12 : 24;
  const prior = grid.classicHistoryState || { owner, page: 1 };
  const page = Math.max(1, Math.min(options.page || (prior.owner === owner ? prior.page : 1), Math.ceil(normalized.length / pageSize) || 1));
  grid.classicHistoryState = { owner, page, records: normalized, hasMore: options.hasMore ?? (prior.owner === owner && prior.hasMore), loadMore: options.loadMore || (prior.owner === owner && prior.loadMore) };
  const existing = new Map(Array.from(grid.querySelectorAll(":scope > .history-item")).map(card => [card.dataset.recordId, card]));
  const wanted = [];
  normalized.slice((page - 1) * pageSize, page * pageSize).forEach(record => {
    let card = existing.get(record.id);
    if (!card) {
      card = document.createElement("div"); card.className = "result-item history-item"; card.dataset.recordId = record.id;
      card.innerHTML = `<img loading="lazy" decoding="async"><div class="history-time-tag"></div><div class="history-cache-badge cloud"></div><div class="history-prompt-tip"></div><div class="item-overlay"></div>`;
      const actions = [["upscale", "8K超清", "✨"], ["zoom", "放大", "🔍"], ["download", "下载原图", "💾"], ["regenerate", "重生", "♻️"], ["reference", "垫图", "🧩"], ["copy", "复制图片", "📋"], ["restore", "从本地恢复", "📂"]];
      for (const [action, label, icon] of actions) {
        const button = document.createElement("button"); button.className = "overlay-btn history-icon-btn";
        button.dataset.action = action; button.dataset.label = label; button.title = label;
        if (action === "upscale") {
          const badge = document.createElement("img"); badge.src = "/8k-ultra-hd.svg"; badge.alt = ""; badge.setAttribute("aria-hidden", "true");
          button.appendChild(badge);
        } else button.textContent = icon;
        card.querySelector(".item-overlay").appendChild(button);
      }
      const action = event => {
        const kind = event.target.closest?.("[data-action]")?.dataset.action || (event.target.tagName === "IMG" ? "zoom" : "");
        const row = card.classicHistoryRecord;
        if (kind === "zoom") openLightbox(row.fullUrl);
        if (kind === "download") downloadSingleImg(row.fullUrl, row.assetId || row.id);
        if (kind === "upscale") window.openClassicUpscale?.(row.fullUrl, row.prompt || "");
        if (kind === "regenerate") regenerateFromHistory(encodeURIComponent(row.prompt));
        if (kind === "reference") useAsRef(row.fullUrl);
        if (kind === "copy") copyClassicImage(row.fullUrl);
        if (kind === "restore") window.restoreClassicLocalFile?.(row.assetId || row.id, row.fullUrl);
      };
      card.addEventListener("click", action);
    }
    card.classicHistoryRecord = record;
    card.dataset.assetId = record.assetId || record.id;
    card.dataset.fullUrl = record.fullUrl;
    card.dataset.displayUrl = record.previewUrl;
    card.title = record.prompt ? `提示词：${record.prompt}` : "提示词：无记录";
    const label = card.querySelector(".history-time-tag"); if (label.textContent !== record.time) label.textContent = record.time;
    const tip = card.querySelector(".history-prompt-tip"); if (tip.textContent !== card.title) tip.textContent = card.title;
    const image = card.querySelector("img");
    const input = { id: record.assetId || record.legacyId || record.id, src: record.fullUrl, previewSrc: record.previewUrl };
    const signature = JSON.stringify(input);
    input.record = record;
    if (card.dataset.imageInput !== signature) {
      if (card.dataset.imageInput) releaseClassicImageTree(card);
      card.dataset.imageInput = signature;
      card.classicPendingImage = input;
    }
    wanted.push(card);
  });
  const keep = new Set(wanted);
  Array.from(grid.children).forEach(card => { if (!keep.has(card)) { if (card.classList.contains("history-item")) releaseClassicImageTree(card); card.remove(); } });
  let next = grid.firstChild;
  for (const card of wanted) {
    if (card !== next) grid.insertBefore(card, next);
    next = card.nextSibling;
    if (card.classicPendingImage) { bindClassicPreviewImage(card.querySelector("img"), card.classicPendingImage); delete card.classicPendingImage; }
    window.refreshClassicCacheBadge?.(card, card.dataset.assetId);
  }
  if (!wanted.length) {
    const empty = document.createElement("div"); empty.className = "classic-history-empty";
    empty.style.cssText = "grid-column:1/-1;text-align:center;padding:20px;font-size:12px"; empty.textContent = "暂无历史记录"; grid.appendChild(empty);
  }
  let pager = document.getElementById("classicHistoryPager");
  if (!pager) { pager = document.createElement("div"); pager.id = "classicHistoryPager"; pager.style.cssText = "display:flex;justify-content:center;gap:16px;padding:16px"; grid.insertAdjacentElement("afterend", pager); }
  const pages = Math.ceil(normalized.length / pageSize) || 1;
  const hasMore = Boolean(grid.classicHistoryState.hasMore);
  pager.hidden = pages <= 1 && !hasMore;
  if (pager.dataset.signature !== `${owner}:${page}:${pages}:${hasMore}`) {
    pager.dataset.signature = `${owner}:${page}:${pages}:${hasMore}`; pager.replaceChildren();
    for (const [label, target] of [["上一页", page - 1], [`${page} / ${pages}`, page], ["下一页", page + 1]]) {
      const button = document.createElement("button"); button.textContent = label; button.disabled = target < 1 || target > pages || target === page;
      button.onclick = () => renderClassicHistoryRecords(grid.classicHistoryState.records, { page: target }); pager.appendChild(button);
    }
    if (hasMore) {
      const button = document.createElement("button"); button.textContent = "加载更多记录";
      button.onclick = async () => {
        button.disabled = true;
        try { await grid.classicHistoryState.loadMore?.(); }
        finally { if (button.isConnected) button.disabled = false; }
      };
      pager.appendChild(button);
    }
  }
}

async function loadHistory() {
  const owner = String(window.classicImageJobOwner || "");
  try {
    await migrateLocalStorageHistoryToIndexedDB();
    const records = await readHistoryRecordsFromDB({ ownerId: owner });
    if (owner !== String(window.classicImageJobOwner || "")) return;
    renderClassicHistoryRecords(records);
    return records;
  } catch (error) { console.warn("loadHistory failed:", error); return []; }
}

function regenerateFromHistory(encodedPrompt) {
  const prompt = decodeURIComponent(encodedPrompt || "");
  switchTab("create");
  const promptInput = document.getElementById("prompt");
  if (promptInput) {
    promptInput.value = prompt;
    promptInput.focus();
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// New Helper: Copy URL (Robust Version)
// Puts the image itself on the clipboard (never an address), so nothing about
// where it is stored can be copied out.
async function copyClassicImage(src) {
  const tell = (title, desc) => showApiGuideModal({ title, desc, primaryText: "我知道了", showSecondary: false, action: "close" });
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("unsupported");
    let blob = await fetchClassicImageBlob(src);
    if (blob.type !== "image/png") {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height;
      canvas.getContext("2d").drawImage(bitmap, 0, 0); bitmap.close?.();
      blob = await new Promise((resolve, reject) => canvas.toBlob(out => out ? resolve(out) : reject(new Error("encode")), "image/png"));
    }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    tell("复制成功", "图片已复制，可以直接粘贴到聊天或设计软件里。");
  } catch (error) {
    tell("暂时无法复制", "当前浏览器不支持复制图片，请使用「下载原图」保存。");
  }
}
window.copyClassicImage = copyClassicImage;

function copyImgUrl(url) {
  if (!url) return;

  // Plan A: Modern API (Secure Context only)
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard
      .writeText(url)
      .then(() => {
        showApiGuideModal({
          title: "复制成功",
          desc: "图片链接已复制到剪贴板。",
          primaryText: "我知道了",
          showSecondary: false,
          action: "close",
        });
      })
      .catch(() => {
        fallbackCopy(url);
      });
  } else {
    // Plan B: Legacy Fallback for HTTP/LAN
    fallbackCopy(url);
  }
}

function fallbackCopy(text) {
  const textArea = document.createElement("textarea");
  textArea.value = text;

  // Ensure it's not visible but part of DOM
  textArea.style.position = "fixed";
  textArea.style.left = "-9999px";
  textArea.style.top = "0";
  document.body.appendChild(textArea);

  textArea.focus();
  textArea.select();

  try {
    const successful = document.execCommand("copy");
    if (successful) {
      showApiGuideModal({
        title: "复制成功",
        desc: "图片链接已复制 (LAN 模式)。",
        primaryText: "我知道了",
        showSecondary: false,
        action: "close",
      });
    } else {
      showApiGuideModal({
        title: "复制失败",
        desc: "当前环境不支持自动复制，请手动复制链接。",
        primaryText: "我知道了",
        showSecondary: false,
        action: "close",
      });
    }
  } catch (err) {
    showApiGuideModal({
      title: "复制失败",
      desc: "当前环境不支持自动复制，请手动复制链接。",
      primaryText: "我知道了",
      showSecondary: false,
      action: "close",
    });
  }

  document.body.removeChild(textArea);
}

// New Helper: Use as Ref (Pad)
function useAsRefByFetch(url) {
  // Switch to Create Tab
  switchTab("create");

  // Create a file object (simulated) or just fetch it
  // For simplicity, we can fetch it and add to the dropZone logic,
  // OR we can just add a visual indicator.
  // Let's try to fetch and add to input if possible, or just open the file dialog.
  // simpler: Fetch blob -> File -> DataTransfer -> Input

  getClassicOriginalAsset(url, true)
    .then((asset) => {
      if (asset.status !== "ready") throw new Error("原图读取失败");
      const blob = asset.blob;
      const file = new File([blob], "ref_image.png", { type: "image/png" });
      asset.release();
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);

      const fileInput = document.getElementById("fileInput");
      if (fileInput) {
        fileInput.files = dataTransfer.files;
        // Trigger change event to reuse existing logic
        const event = new Event("change");
        fileInput.dispatchEvent(event);
      }
    })
    .catch((err) => {
      console.error(err);
      showApiGuideModal({
        title: "垫图失败",
        desc: "请手动下载后上传参考图。",
        primaryText: "我知道了",
        showSecondary: false,
        action: "close",
      });
    });
}

async function openLightbox(src) {
  if (!src) return;
  closeLightbox();
  const generation = classicLightboxGeneration;
  const lightbox = document.getElementById("lightbox");
  const img = document.getElementById("lbImg");
  lightbox.style.display = "flex";
  img.alt = "正在读取原图…";
  const asset = await getClassicOriginalAsset(src, true);
  if (generation !== classicLightboxGeneration || lightbox.style.display === "none") {
    asset.release();
    return;
  }
  if (asset.status !== "ready") {
    img.alt = "原图读取失败，请关闭后重试";
    showSoftToast("原图读取失败，请关闭后重试");
    return;
  }
  classicLightboxLease = asset;
  img.alt = "原图";
  img.src = asset.url;
}
function closeLightbox() {
  classicLightboxGeneration += 1;
  document.getElementById("lightbox").style.display = "none";
  document.getElementById("lbImg").removeAttribute("src");
  if (classicLightboxLease) classicLightboxLease.release();
  classicLightboxLease = null;
}

async function downloadSingleImg(src) {
  let asset;
  try {
    asset = await getClassicOriginalAsset(src, true);
    if (asset.status !== "ready") throw new Error("原图不可用");
    const a = document.createElement("a");
    a.href = asset.url;
    const extension = ({ "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" })[asset.blob.type] || "png";
    a.download = `NanoBanana_${Date.now()}.${extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    const completedAsset = asset;
    asset = null;
    setTimeout(() => completedAsset.release(), 1000);
  } catch {
    window.open(src, "_blank");
  } finally {
    asset?.release();
  }
}

// --- Mobile Navigation Logic ---
function switchTab(tabName) {
  // 1. Switch Tab Content
  document
    .querySelectorAll(".tab-content")
    .forEach((el) => el.classList.remove("active"));

  const target = document.getElementById(`tab-${tabName}`);
  if (target) target.classList.add("active");

  // 2. Update Bottom Nav State
  const navItems = document.querySelectorAll(".nav-item");
  navItems.forEach((item) => item.classList.remove("active"));

  if (tabName === "create") navItems[0].classList.add("active");
  else if (tabName === "gallery") navItems[1].classList.add("active");
  else if (tabName === "profile") navItems[2].classList.add("active");

  // 3. Update Desktop Nav State (New)
  document
    .querySelectorAll(".d-nav-item")
    .forEach((el) => el.classList.remove("active"));
  const dTarget = document.getElementById(`d-nav-${tabName}`);
  if (dTarget) dTarget.classList.add("active");

  // --- [新增] 仅在手机端“我的”页面显示主题切换按钮 ---
  const themeBtn = document.getElementById("themeBtn");
  if (themeBtn) {
    if (window.innerWidth <= 768) {
      if (tabName === "profile") {
        themeBtn.style.display = "flex";
      } else {
        themeBtn.style.display = "none";
      }
    } else {
      // PC 端保持 CSS 默认显示 (flex)
      themeBtn.style.display = "flex";
    }
  }

  // 4. Scroll Top
  window.scrollTo({ top: 0, behavior: "auto" });
}

function hasValidApiKey() {
  const key = (localStorage.getItem("nb_key") || "").trim();
  return key.length > 10;
}

const API_GUIDE_DISMISSED_KEY = "classic-api-guide-dismissed-v1";

function isApiGuideAutoPromptDismissed() {
  try {
    return sessionStorage.getItem(API_GUIDE_DISMISSED_KEY) === "1";
  } catch (_) {
    return false;
  }
}

function setApiGuideAutoPromptDismissed(nextValue) {
  try {
    if (nextValue) {
      sessionStorage.setItem(API_GUIDE_DISMISSED_KEY, "1");
    } else {
      sessionStorage.removeItem(API_GUIDE_DISMISSED_KEY);
    }
  } catch (_) {}
}

let apiGuideAction = "key";
let apiGuideOnPrimary = null;
let apiGuideOnSecondary = null;

function showApiGuideModal(config = {}) {
  const modal = document.getElementById("apiGuideModal");
  if (!modal) return;
  const titleEl = document.getElementById("apiGuideTitle");
  const descEl = document.getElementById("apiGuideDesc");
  const primaryBtn = document.getElementById("apiGuidePrimaryBtn");
  const secondaryBtn = document.getElementById("apiGuideSecondaryBtn");

  const title = config.title || "请先输入 API Key";
  const desc = config.desc || "首次使用请先配置密钥。";
  const primaryText = config.primaryText || "去设置";
  const secondaryText = config.secondaryText || "稍后";
  const showSecondary = config.showSecondary !== false;
  const icon = config.icon || "✨";
  apiGuideAction = config.action || "key";
  apiGuideOnPrimary = typeof config.onPrimary === "function" ? config.onPrimary : null;
  apiGuideOnSecondary = typeof config.onSecondary === "function" ? config.onSecondary : null;
  modal.dataset.autoPrompt = config.autoPrompt === true ? "1" : "0";

  if (titleEl) titleEl.textContent = title;
  if (descEl) descEl.textContent = desc;
  if (primaryBtn) primaryBtn.textContent = primaryText;
  if (secondaryBtn) {
    secondaryBtn.textContent = secondaryText;
    secondaryBtn.style.display = showSecondary ? "inline-flex" : "none";
  }
  const iconEl = modal.querySelector(".api-guide-icon");
  if (iconEl) iconEl.textContent = icon;

  modal.style.display = "flex";
}

function closeApiGuideModal(options = {}) {
  const modal = document.getElementById("apiGuideModal");
  const shouldRememberDismissal =
    options.rememberDismiss === true ||
    (modal?.dataset?.autoPrompt === "1" && options.rememberDismiss !== false);

  if (modal) modal.style.display = "none";
  if (modal) modal.dataset.autoPrompt = "0";
  if (shouldRememberDismissal) {
    setApiGuideAutoPromptDismissed(true);
  }
  apiGuideOnPrimary = null;
  apiGuideOnSecondary = null;
}

function updateApiGuidePrompt(force = false) {
  if (hasValidApiKey()) {
    setApiGuideAutoPromptDismissed(false);
    closeApiGuideModal({ rememberDismiss: false });
    return;
  }
  if (!force && isApiGuideAutoPromptDismissed()) {
    return;
  }
  showApiGuideModal({
    title: "欢迎使用，先完成 1 步配置",
    desc: "检测到你还没有输入 API Key。先在“我的”页填写密钥，完成后即可直接开始生图。",
    primaryText: "去输入密钥",
    action: "key",
    autoPrompt: true,
  });
}

window.goToKeyInput = function () {
  switchTab("profile");
  const input = document.getElementById("apiKey");
  if (input) {
    input.focus();
    input.select();
  }
  closeApiGuideModal({ rememberDismiss: true });
};

window.goToPromptInput = function () {
  switchTab("create");
  const input = document.getElementById("prompt");
  if (input) input.focus();
  closeApiGuideModal({ rememberDismiss: true });
};

window.handleApiGuidePrimary = function () {
  if (apiGuideOnPrimary) {
    apiGuideOnPrimary();
    return;
  }
  if (apiGuideAction === "prompt") {
    window.goToPromptInput();
    return;
  }
  if (apiGuideAction === "close") {
    closeApiGuideModal();
    return;
  }
  window.goToKeyInput();
};

window.handleApiGuideSecondary = function () {
  if (apiGuideOnSecondary) {
    apiGuideOnSecondary();
    return;
  }
  closeApiGuideModal({ rememberDismiss: true });
};

function confirmByModal({ title, desc, primaryText = "确定", secondaryText = "取消" }) {
  return new Promise((resolve) => {
    showApiGuideModal({
      title,
      desc,
      primaryText,
      secondaryText,
      action: "custom",
      onPrimary: () => {
        resolve(true);
        closeApiGuideModal();
      },
      onSecondary: () => {
        resolve(false);
        closeApiGuideModal();
      },
    });
  });
}

window.closeApiGuideModal = closeApiGuideModal;

// 自动跳转与初始化逻辑
window.addEventListener("load", () => {
  initTheme();
  loadHistory();
  initPromptTagUi();
  refreshReferencedThumbHighlight();

  // Sync Key UI
  const savedKey = localStorage.getItem("nb_key");
  if (savedKey) {
    const keyInput = document.getElementById("apiKey");
    if (keyInput) keyInput.value = savedKey;
    updateApiStatusUI(true);
  }

  // 【修改】手机端默认始终进入“创作”(Create) 页面
  if (window.innerWidth <= 768) {
    setTimeout(() => switchTab("create"), 50);
  } else {
    // Desktop default checks could go here
  }

  updateThemeBtn();

  // [Persistence] Check for recovered tasks
  restorePendingTasks();

  // --- [新增] 加载公告 ---
  loadAnnouncement();
  setTimeout(updateApiGuidePrompt, 120);
  // 为旧历史补一次本地缓存（异步后台执行）
  tryBackfillHistoryCache();
});

async function tryBackfillHistoryCache() {
  if (!isClassicHistoryTabActive()) return;
  const generation = classicHistoryRenderGeneration;
  const cards = Array.from(document.querySelectorAll("#historyGrid .history-item")).filter((card) => {
    const bounds = card.getBoundingClientRect();
    return bounds.bottom > 0 && bounds.top < window.innerHeight;
  }).slice(0, 4);
  const work = async () => {
    for (const card of cards) {
      if (generation !== classicHistoryRenderGeneration || !card.isConnected || !isClassicHistoryTabActive()) return;
      const input = classicImageBindings.get(card.querySelector("img"));
      if (!input) continue;
      const preview = await getClassicImageReader().acquire({ ...input, variant: "preview" });
      preview.release();
    }
  };
  if (window.requestIdleCallback) window.requestIdleCallback(() => void work(), { timeout: 2000 });
  else setTimeout(() => void work(), 300);
}

// 监听 API Key 输入
const apiKeyInput = document.getElementById("apiKey");
if (apiKeyInput) {
  apiKeyInput.addEventListener("input", (e) => {
    const val = e.target.value;
    localStorage.setItem("nb_key", val);
    updateApiStatusUI(val.length > 10);
    updateApiGuidePrompt();
  });
}

function updateApiStatusUI(isActive) {
  const status = document.getElementById("apiStatus");
  if (status) {
    if (isActive) status.classList.add("active");
    else status.classList.remove("active");
  }
}


// --- 主题切换辅助逻辑 ---

function updateThemeBtn() {
  const btn = document.getElementById("themeBtnInline");
  const current = document.documentElement.getAttribute("data-theme");
  if (btn) {
    btn.innerHTML = current === "light" ? "☀️" : "🌙";
  }
}

// Override toggleTheme
const originalToggleTheme = toggleTheme;
toggleTheme = function () {
  originalToggleTheme();
  updateThemeBtn();
};

// --- 公告中心逻辑 ---
function normalizeAnnouncementItems(data) {
  let items = [];
  if (Array.isArray(data?.items)) {
    items = data.items.slice();
  } else if (Array.isArray(data?.history)) {
    items = data.history.slice();
  } else if (data && typeof data.content === "string" && data.content.trim()) {
    const rawImages = Array.isArray(data?.images)
      ? data.images
          .map((url) => String(url || "").trim())
          .filter((url) => /^https?:\/\//i.test(url) || url.startsWith("/uploads/"))
      : [];
    const legacyTimeSource = data?.date || data?.time || Date.now();
    const legacyTime = Number.isFinite(Number(legacyTimeSource))
      ? Number(legacyTimeSource)
      : new Date(String(legacyTimeSource)).getTime();
    items = [
      {
        id: data.id || `legacy_${Number(data.time) || Date.now()}`,
        title: data.title || "更新通知",
        content: data.content,
        time: Number.isFinite(legacyTime) && legacyTime > 0 ? legacyTime : Date.now(),
        images: rawImages,
      },
    ];
  }

  const normalized = items
    .map((item, idx) => {
      const content = String(item?.content || "").trim();
      if (!content) return null;
      const ts = Number(item?.time);
      const time = Number.isFinite(ts) && ts > 0 ? ts : Date.now() - idx;
      const idRaw = item?.id;
      const id = String(idRaw || `notice_${time}_${idx}`);
      const title = String(item?.title || "更新通知").trim() || "更新通知";
      const images = Array.isArray(item?.images)
        ? item.images
            .map((url) => String(url || "").trim())
            .filter((url) => /^https?:\/\//i.test(url) || url.startsWith("/uploads/"))
        : [];
      return { id, title, content, time, images };
    })
    .filter(Boolean)
    .sort((a, b) => b.time - a.time);

  const deduped = [];
  const seen = new Set();
  normalized.forEach((item) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    deduped.push(item);
  });
  return deduped;
}

function buildNoticeGalleryKey(rawId = "") {
  const cleaned = String(rawId || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .slice(0, 48);
  return cleaned || `notice_${Date.now()}`;
}

function renderNoticeImagesHtml(images = [], variant = "panel", noticeId = "") {
  const normalizedImages = Array.isArray(images)
    ? images.map((url) => String(url || "").trim()).filter(Boolean)
    : [];
  if (normalizedImages.length === 0) return "";

  const className =
    variant === "bar" ? "announcement-images announcement-images--bar" : "notice-item-images";
  const safeNoticeId = buildNoticeGalleryKey(noticeId);
  const galleryId = `noticeGallery_${variant}_${safeNoticeId}`;
  const primaryUrl = normalizedImages[0];
  const heroImageClass =
    variant === "bar"
      ? "announcement-image notice-gallery-hero"
      : "notice-item-image notice-gallery-hero";

  const thumbnailsHtml =
    normalizedImages.length > 1
      ? `
        <div class="notice-image-strip ${variant === "bar" ? "notice-image-strip--bar" : ""}" role="tablist" aria-label="公告图片缩略图">
          ${normalizedImages
            .map((url, index) => {
              const encodedUrl = encodeURIComponent(url);
              return `
                <button
                  type="button"
                  class="notice-image-thumb ${variant === "bar" ? "notice-image-thumb--bar" : ""} ${index === 0 ? "is-active" : ""}"
                  data-gallery-id="${galleryId}"
                  data-index="${index}"
                  aria-pressed="${index === 0 ? "true" : "false"}"
                  aria-label="查看第${index + 1}张公告图片"
                  onclick="swapNoticeGalleryImage(event, '${galleryId}', '${encodedUrl}', ${index})"
                >
                  <img src="${url}" alt="公告图片缩略图${index + 1}" class="notice-image-thumb-img" loading="lazy" />
                </button>
              `;
            })
            .join("")}
        </div>
      `
      : "";

  return `
    <div class="${className}" data-notice-gallery="${galleryId}">
      <button
        type="button"
        id="${galleryId}_main_btn"
        class="notice-image-button notice-image-main-button"
        data-current-url="${escapeHtml(primaryUrl)}"
        onclick="openNoticeGalleryImage(event, '${galleryId}')"
      >
        <img
          id="${galleryId}_main_img"
          src="${primaryUrl}"
          alt="公告图片"
          class="${heroImageClass}"
          loading="lazy"
        />
      </button>
      ${thumbnailsHtml}
    </div>
  `;
}

window.openNoticeImage = function (event, encodedUrl) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }
  const url = decodeURIComponent(String(encodedUrl || ""));
  if (!url) return;
  if (typeof openLightbox === "function") {
    openLightbox(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
};

window.openNoticeRichImage = function (event) {
  const img = event?.target;
  if (!(img instanceof HTMLImageElement) || !img.dataset.annImg) return;
  window.openNoticeImage(event, encodeURIComponent(img.src));
};

window.openNoticeGalleryImage = function (event, galleryId) {
  const mainButton = document.getElementById(`${galleryId}_main_btn`);
  const currentUrl = String(mainButton?.dataset?.currentUrl || "").trim();
  if (!currentUrl) return;
  window.openNoticeImage(event, encodeURIComponent(currentUrl));
};

window.swapNoticeGalleryImage = function (event, galleryId, encodedUrl, activeIndex) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }

  const url = decodeURIComponent(String(encodedUrl || ""));
  if (!url) return;

  const mainButton = document.getElementById(`${galleryId}_main_btn`);
  const mainImage = document.getElementById(`${galleryId}_main_img`);
  const galleryRoot = document.querySelector(`[data-notice-gallery="${galleryId}"]`);
  if (!mainButton || !mainImage || !galleryRoot) return;

  mainButton.dataset.currentUrl = url;
  mainImage.src = url;
  mainImage.alt = `公告图片${Number(activeIndex) + 1}`;

  galleryRoot.querySelectorAll(".notice-image-thumb").forEach((thumb) => {
    const isActive = Number(thumb.dataset.index) === Number(activeIndex);
    thumb.classList.toggle("is-active", isActive);
    thumb.setAttribute("aria-pressed", isActive ? "true" : "false");
    if (isActive) {
      thumb.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    }
  });
};

function getNoticeLastReadTs() {
  const val = Number(localStorage.getItem(NOTICE_READ_TS_KEY) || 0);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function setNoticeLastReadTs(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return;
  localStorage.setItem(NOTICE_READ_TS_KEY, String(n));
}

function formatNoticeTime(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "";
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

function refreshNoticeUnreadDot() {
  const dot = document.getElementById("noticeUnreadDot");
  if (!dot) return;
  const readTs = getNoticeLastReadTs();
  const hasUnread = noticeItems.some((item) => Number(item.time) > readTs);
  dot.style.display = hasUnread ? "block" : "none";
}

function renderAnnouncementBar() {
  const bar = document.getElementById("announcementBar");
  const text = document.getElementById("announcementText");
  if (!bar || !text) return;
  const noticeOverlay = document.getElementById("noticeOverlay");

  if (!noticeItems.length) {
    bar.style.display = "none";
    return;
  }

  const latest = noticeItems[0];
  const readTs = getNoticeLastReadTs();
  const dismissedId = sessionStorage.getItem(NOTICE_POPUP_DISMISSED_KEY) || "";
  const isUnread = Number(latest?.time) > readTs;
  if (
    !isUnread ||
    dismissedId === latest.id ||
    (noticeOverlay && noticeOverlay.style.display === "flex")
  ) {
    bar.style.display = "none";
    return;
  }

  const title = String(latest?.title || "更新通知").trim() || "更新通知";
  const content = String(latest?.content || "").trim();
  const richHtml = window.AnnouncementMarkup
    ? window.AnnouncementMarkup.toHtml(content)
    : escapeHtml(content).replace(/\n/g, "<br>");
  const imageHtml = renderNoticeImagesHtml(latest.images, "panel", latest.id);
  const timeText = formatNoticeTime(latest.time);

  text.dataset.noticeId = String(latest.id || "");
  text.innerHTML = `
    <div class="announcement-modal-head">
      <div class="announcement-modal-head-main">
        <div class="announcement-modal-icon">📢</div>
        <div class="announcement-modal-meta">
          <div class="announcement-modal-title">${escapeHtml(title)}</div>
          ${timeText ? `<div class="announcement-modal-time">${timeText}</div>` : ""}
        </div>
      </div>
      <button type="button" class="announcement-modal-close" aria-label="关闭公告弹窗" onclick="closeAnnouncement()">×</button>
    </div>
    <div class="announcement-modal-body">
      ${richHtml ? `<div class="announcement-rich" onclick="openNoticeRichImage(event)">${richHtml}</div>` : '<p class="announcement-modal-empty">暂无公告内容</p>'}
      ${imageHtml}
    </div>
  `;
  bar.style.display = "flex";
}

function renderNoticeList() {
  const listEl = document.getElementById("noticeList");
  const markBtn = document.getElementById("noticeMarkAllBtn");
  if (!listEl) return;

  const readTs = getNoticeLastReadTs();
  const hasUnread = noticeItems.some((item) => Number(item.time) > readTs);

  if (!noticeItems.length) {
    listEl.innerHTML = `<div class="notice-empty">暂无公告</div>`;
    if (markBtn) markBtn.disabled = true;
    refreshNoticeUnreadDot();
    renderAnnouncementBar();
    return;
  }

  listEl.innerHTML = noticeItems
    .map((item) => {
      const isUnread = Number(item.time) > readTs;
      const contentHtml = escapeHtml(item.content).replace(/\n/g, "<br>");
      const timeText = formatNoticeTime(item.time);
      const imageHtml = renderNoticeImagesHtml(item.images, "panel", item.id);
      return `
        <div class="notice-item ${isUnread ? "unread" : ""}">
          <div class="notice-item-head">
            <div class="notice-item-title">${escapeHtml(item.title)}</div>
            ${isUnread ? '<span class="notice-item-badge">未读</span>' : ""}
          </div>
          <div class="notice-item-content announcement-rich" onclick="openNoticeRichImage(event)">${contentHtml}</div>
          ${imageHtml}
          ${timeText ? `<div class="notice-item-time">${timeText}</div>` : ""}
        </div>
      `;
    })
    .join("");

  if (markBtn) markBtn.disabled = !hasUnread;
  refreshNoticeUnreadDot();
  renderAnnouncementBar();
}

function openNoticeCenter() {
  const overlay = document.getElementById("noticeOverlay");
  if (!overlay) return;
  overlay.style.display = "flex";
  renderNoticeList();
}

function closeNoticeCenter() {
  const overlay = document.getElementById("noticeOverlay");
  if (!overlay) return;
  overlay.style.display = "none";
}

window.toggleNoticeCenter = function (event) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }
  const overlay = document.getElementById("noticeOverlay");
  if (!overlay) return;
  if (overlay.style.display === "none" || !overlay.style.display) {
    openNoticeCenter();
  } else {
    closeNoticeCenter();
  }
};

window.handleNoticeOverlayClick = function (event) {
  if (!event) return;
  if (event.target?.id === "noticeOverlay") {
    closeNoticeCenter();
  }
};

window.markAllNoticesRead = function () {
  const latest = noticeItems[0]?.time || Date.now();
  setNoticeLastReadTs(latest);
  renderNoticeList();
  closeNoticeCenter();
  closeAnnouncement();
};

window.handleAnnouncementModalClick = function (event) {
  if (!event) return;
  if (event.target?.id === "announcementBar") {
    closeAnnouncement();
  }
};

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeNoticeCenter();
    closeAnnouncement();
  }
});

async function loadAnnouncement() {
  try {
    const res = await fetch("/api/announcement");
    const data = await res.json();
    noticeItems = normalizeAnnouncementItems(data);
    renderNoticeList();
  } catch (e) {
    console.error("加载公告失败", e);
  }
}

function closeAnnouncement() {
  const bar = document.getElementById("announcementBar");
  const text = document.getElementById("announcementText");
  const latestId = String(text?.dataset?.noticeId || "");
  if (latestId) {
    sessionStorage.setItem(NOTICE_POPUP_DISMISSED_KEY, latestId);
  }
  if (bar) bar.style.display = "none";
}

async function publishAnnouncement() {
  const input = document.getElementById("announcementInput");
  const content = input?.value.trim() || "";
  const key = localStorage.getItem("nb_key");

  const confirmed = await confirmByModal({
    title: "发布公告？",
    desc: "确定要发布这条公告吗？所有用户都将看到。",
    primaryText: "确认发布",
    secondaryText: "取消",
  });
  if (!confirmed) return;

  try {
    const res = await fetch("/api/announcement", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({ content }),
    });

    if (res.ok) {
      showApiGuideModal({
        title: "发布成功",
        desc: "公告已发布。",
        primaryText: "我知道了",
        showSecondary: false,
        action: "close",
      });
      if (input) input.value = "";
      loadAnnouncement(); // 立即刷新
    } else {
      const err = await res.json();
      showApiGuideModal({
        title: "发布失败",
        desc: err.error || "未知原因",
        primaryText: "我知道了",
        showSecondary: false,
        action: "close",
      });
    }
  } catch (e) {
    showApiGuideModal({
      title: "发布异常",
      desc: e.message || "请求异常",
      primaryText: "我知道了",
      showSecondary: false,
      action: "close",
    });
  }
}



