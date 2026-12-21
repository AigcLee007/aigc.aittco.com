(() => {
  const API_BASE_URL = "/api";
  const AUTH_SESSION_STORAGE_KEY = "auth-session-v1";
  const CLASSIC_CONFIRMED_OWNER_KEY = "classic-confirmed-owner-v1";
  const CLASSIC_AUTH_MODE_KEY = "classic-auth-mode";
  const MODEL_STORAGE_KEY = "nb_image_model";
  const LINE_STORAGE_KEY = "nb_line";
  const KEY_STORAGE_KEY = "nb_key";
  const DEFAULT_CLASSIC_ERROR_MESSAGE = "生成失败，未返回错误详情";
  const SIZE_LABELS = {
    auto: "自动",
    "1k": "1K (标准)",
    "2k": "2K (高清)",
    "3k": "3K (高精)",
    "4k": "4K (超清)",
    "8k": "8K (超高清)",
  };
  const MODEL_ICONS = {
    banana: "🍌🍌",
    "banana-zap": "🍌⚡",
    sparkles: "✨",
    layers: "🧩",
    zap: "⚡",
    none: "",
  };

  const LEDGER_TYPE_LABELS = {
    signup: "注册赠送",
    recharge: "管理员充值",
    charge: "生成扣点",
    prompt_optimize: "提示词优化",
    reverse_prompt: "图片逆推",
    refund: "失败退款",
    admin_credit: "管理员加点",
    admin_debit: "管理员减点",
    redeem_code: "兑换码到账",
  };
  const POSITIVE_LEDGER_TYPES = new Set([
    "signup",
    "recharge",
    "refund",
    "admin_credit",
    "redeem_code",
  ]);
  let bridgeModelCatalog = {
    defaultModelId: "",
    models: [],
  };
  let bridgeRouteCatalog = {
    defaultRouteId: "",
    defaultNanoBananaLine: "line1",
    routes: [],
  };
  let bridgeAuthState = {
    user: null,
    account: null,
    ledger: null,
    redeemedCode: null,
    registrationStatus: null,
    passwordPanelOpen: false,
  };
  const remotePendingPollRegistry = new Set();
  const activeTaskPollers = new Map();
  const HISTORY_INITIAL_PAGE_SIZE = 24;
  const HISTORY_MOBILE_PAGE_SIZE = 12;
  const HISTORY_REFRESH_DEBOUNCE_MS = 2000;
  const HISTORY_REFRESH_MIN_INTERVAL_MS = 10000;
  const REMOTE_PENDING_STALE_MS = 30 * 60 * 1000;
  const TASK_POLL_MAX_MS = 30 * 60 * 1000;
  const getTaskSubmitTimeoutMs = (route) =>
    route?.mode === "sync" && route?.id !== "gpt-image-2-line2"
      ? 25 * 60 * 1000
      : 120 * 1000;
  let remoteHistoryRecordsCache = [];
  let remoteHistoryCursor = {
    sinceCreatedAt: "",
    sinceId: "",
  };
  let historyRefreshTimer = null;
  let lastHistoryRefreshAt = 0;
  let historyLoadInFlight = null;
  let historyRequestGeneration = 0;
  let historyClearGeneration = 0;
  let historyClearInFlight = null;
  let historyCacheSession = "";
  let remoteHistoryNextPage = 1;
  let remoteHistoryTotalPages = 1;
  const assetFinalizationPollers = new Map();
  let assetFinalizationInFlight = 0;
  const recoveredResultSignatures = new Map();
  const classicAssetRecoveryAttempts = new Map();


  const isBridgeMobileViewport = () => {
    try {
      return (
        window.innerWidth <= 768 ||
        window.matchMedia?.("(max-width: 768px)")?.matches === true ||
        /iPhone|iPad|iPod|Android|Mobile/i.test(navigator.userAgent || "")
      );
    } catch (_) {
      return false;
    }
  };

  const getBridgeHistoryPageSize = (incremental = false) =>
    isBridgeMobileViewport() ? HISTORY_MOBILE_PAGE_SIZE : HISTORY_INITIAL_PAGE_SIZE;

  const shouldBridgeCacheHistoryImages = () => {
    if (isBridgeMobileViewport()) return false;
    const historyTab = document.getElementById("tab-gallery");
    return Boolean(historyTab && historyTab.classList.contains("active"));
  };

  const cleanUrl = (url) => String(url || "").replace(/\/$/, "");
  const escapeHtmlText = (value) =>
    String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  const isMeaningfulClassicErrorText = (value) => {
    const text = String(value || "").trim();
    if (!text) return false;
    const normalized = text.toLowerCase();
    return !["success", "succeeded", "ok", "completed"].includes(normalized);
  };
  const extractClassicApiError = (payload, fallback = DEFAULT_CLASSIC_ERROR_MESSAGE) => {
    if (!payload) return fallback;
    if (typeof payload === "string") {
      return isMeaningfulClassicErrorText(payload) ? payload.trim() : fallback;
    }
    if (payload instanceof Error) {
      return isMeaningfulClassicErrorText(payload.message) ? payload.message.trim() : fallback;
    }
    if (typeof payload === "object") {
      const nested = payload.error;
      const candidates = [
        payload.fail_reason,
        payload.failReason,
        payload.reason,
        payload.msg,
        payload.error_message,
        payload.errorMessage,
        nested?.fail_reason,
        nested?.failReason,
        nested?.reason,
        nested?.message,
        typeof nested === "string" ? nested : "",
        payload.message,
        payload.details,
        payload.code,
      ];
      const matched = candidates.find((item) => isMeaningfulClassicErrorText(item));
      if (matched) {
        return String(matched).trim();
      }
    }
    return fallback;
  };
  const sanitizeApiKey = (value) =>
    String(value || "")
      .replace(/[\u0000-\u001F\u007F]/g, "")
      .trim();
  const normalizeAuthorization = (value) => {
    const cleaned = sanitizeApiKey(value);
    if (!cleaned) return "";
    return /^Bearer\s+/i.test(cleaned) ? cleaned : `Bearer ${cleaned}`;
  };
  const toPointNumber = (value, fallback = 0) => {
    const parsed = Number.parseFloat(String(value ?? fallback));
    const numeric = Number.isFinite(parsed) ? parsed : Number.parseFloat(String(fallback || 0));
    if (!Number.isFinite(numeric)) return 0;
    return Math.round(numeric * 10) / 10;
  };
  const formatPointValue = (value) => toPointNumber(value, 0).toFixed(1);
  const formatCoinLabel = (value) => {
    const numeric = toPointNumber(value, 0);
    if (!Number.isFinite(numeric) || numeric <= 0) return "";
    return `${formatPointValue(numeric)} 🪙`;
  };
  const getTaskPollDelayMs = (elapsedMs) => {
    if (elapsedMs < 60 * 1000) return 5000;
    if (elapsedMs < 5 * 60 * 1000) return 10000;
    if (elapsedMs < 15 * 60 * 1000) return 20000;
    return 30000;
  };
  const getStoredSessionToken = () => {
    try {
      return String(localStorage.getItem(AUTH_SESSION_STORAGE_KEY) || "").trim() || null;
    } catch (_) {
      return null;
    }
  };
  const setStoredSessionToken = (token) => {
    try {
      const cleaned = String(token || "").trim();
      if (!cleaned || cleaned !== getStoredSessionToken()) localStorage.removeItem(CLASSIC_CONFIRMED_OWNER_KEY);
      if (cleaned) {
        localStorage.setItem(AUTH_SESSION_STORAGE_KEY, cleaned);
      } else {
        localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
      }
      window.dispatchEvent(new Event("auth-session-change"));
    } catch (_) {}
  };
  const clearStoredSessionToken = () => setStoredSessionToken("");
  const confirmClassicImageOwner = (ownerId, session = getStoredSessionToken()) => {
    const owner = String(ownerId || "");
    if (!session || session !== getStoredSessionToken() || !owner) return false;
    // This receipt selects local bytes only. It never sets authenticated user
    // state or replaces server confirmation before a paid generation request.
    try { localStorage.setItem(CLASSIC_CONFIRMED_OWNER_KEY, JSON.stringify({ session, ownerId: owner })); } catch (_) {}
    window.setClassicImageJobOwner?.(owner);
    return true;
  };
  const restoreConfirmedClassicOwner = () => {
    const session = getStoredSessionToken();
    try {
      const receipt = JSON.parse(localStorage.getItem(CLASSIC_CONFIRMED_OWNER_KEY) || "null");
      if (!session || !receipt?.ownerId || receipt.session !== session) {
        localStorage.removeItem(CLASSIC_CONFIRMED_OWNER_KEY);
        return false;
      }
      window.setClassicImageJobOwner?.(String(receipt.ownerId));
      void loadHistory();
      return true;
    } catch (_) { return false; }
  };
  const getStoredApiKey = () => {
    const input = document.getElementById("apiKey");
    const inputValue = sanitizeApiKey(input?.value || "");
    if (inputValue) return inputValue;
    try {
      return sanitizeApiKey(localStorage.getItem(KEY_STORAGE_KEY) || "");
    } catch (_) {
      return "";
    }
  };
  const setStoredApiKey = (nextValue) => {
    const cleaned = sanitizeApiKey(nextValue);
    const input = document.getElementById("apiKey");
    if (input && input.value !== cleaned) input.value = cleaned;
    try {
      if (cleaned) {
        localStorage.setItem(KEY_STORAGE_KEY, cleaned);
      } else {
        localStorage.removeItem(KEY_STORAGE_KEY);
      }
    } catch (_) {}
    if (typeof updateApiStatusUI === "function") {
      updateApiStatusUI(Boolean(cleaned));
    }
  };
  const buildSessionHeaders = () => {
    const token = getStoredSessionToken();
    return token ? { "X-Auth-Session": token } : {};
  };
  const buildApiKeyHeaders = (apiKey) => {
    const authorization = normalizeAuthorization(apiKey);
    return authorization ? { Authorization: authorization } : {};
  };
  const isSessionAuthenticated = () => Boolean(getStoredSessionToken() && bridgeAuthState.user);
  const isApiKeyCompatibilityMode = () => !isSessionAuthenticated() && Boolean(getStoredApiKey());
  const showAuthStatus = (message, kind = "info") => {
    ["classicAuthStatus", "classicAuthLoggedInStatus"].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.textContent = String(message || "");
      el.classList.remove("is-error", "is-success");
      if (kind === "error") el.classList.add("is-error");
      if (kind === "success") el.classList.add("is-success");
    });
  };
  const clearAuthStatus = () => showAuthStatus("");
  const fetchJson = async (path, options = {}) => {
    const response = await fetch(`${cleanUrl(API_BASE_URL)}${path}`, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw Object.assign(new Error(data?.error || data?.message || "Request failed"), { status: response.status });
    }
    return data;
  };
  const classicPromptToolState = {
    config: {
      model: "gpt-6.3-astra",
      optimizeCost: 0.5,
      reverseCost: 1,
    },
    reverseFile: null,
    reverseResult: null,
    reverseTab: "plain",
  };
  const fileToDataUrl = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("图片读取失败"));
      reader.readAsDataURL(file);
    });
  const getClassicPromptText = () => String(document.getElementById("prompt")?.value || "").trim();
  const setClassicPromptText = (value) => {
    const promptEl = document.getElementById("prompt");
    if (!promptEl) return;
    promptEl.value = String(value || "");
    promptEl.dispatchEvent(new Event("input", { bubbles: true }));
    promptEl.focus();
  };
  const loadClassicPromptToolConfig = async () => {
    try {
      const config = await fetchJson("/prompt-tools/config");
      classicPromptToolState.config = {
        model: String(config.model || "gpt-6.3-astra"),
        optimizeCost: toPointNumber(config.optimizeCost ?? 0.5, 0.5),
        reverseCost: toPointNumber(config.reverseCost ?? 1, 1),
      };
      updateClassicPromptToolLabels();
    } catch (_) {}
  };
  const updateClassicPromptToolLabels = () => {
    const optimizeBtn = document.getElementById("classicOptimizePromptBtn");
    if (optimizeBtn) {
      optimizeBtn.textContent = `✨ 优化 ${formatPointValue(classicPromptToolState.config.optimizeCost)}金币`;
      optimizeBtn.title = `使用 ${classicPromptToolState.config.model} 优化提示词`;
    }
    const reverseBtn = document.getElementById("classicReverseAnalyzeBtn");
    if (reverseBtn) {
      reverseBtn.textContent = `开始分析 · ${formatPointValue(classicPromptToolState.config.reverseCost)}金币`;
    }
    const topReverseBtn = document.getElementById("classicReversePromptBtn");
    if (topReverseBtn) {
      topReverseBtn.title = `图片逆推提示词，${formatPointValue(classicPromptToolState.config.reverseCost)}金币 / 次`;
    }
  };
  const ensureClassicPromptToolSession = () => {
    if (getStoredSessionToken()) return true;
    if (typeof showSoftToast === "function") showSoftToast("请先登录后再使用提示词工具");
    return false;
  };
  const setClassicPromptToolHeader = (title, cost) => {
    const titleEl = document.getElementById("classicPromptToolTitle");
    const subEl = document.getElementById("classicPromptToolSub");
    if (titleEl) titleEl.textContent = title;
    if (subEl) {
      subEl.textContent = `${classicPromptToolState.config.model} · ${formatPointValue(cost)}金币 / 次`;
    }
  };
  const showClassicPromptToolModal = (mode) => {
    const modal = document.getElementById("classicPromptToolModal");
    const optimizePanel = document.getElementById("classicOptimizePanel");
    const reversePanel = document.getElementById("classicReversePanel");
    if (!modal || !optimizePanel || !reversePanel) return;
    optimizePanel.style.display = mode === "optimize" ? "block" : "none";
    reversePanel.style.display = mode === "reverse" ? "block" : "none";
    modal.style.display = "flex";
  };
  window.closeClassicPromptTool = function () {
    const modal = document.getElementById("classicPromptToolModal");
    if (modal) modal.style.display = "none";
  };
  window.handleClassicPromptToolBackdrop = function (event) {
    if (event?.target?.id === "classicPromptToolModal") {
      window.closeClassicPromptTool();
    }
  };
  window.optimizeClassicPrompt = async function () {
    const prompt = getClassicPromptText();
    if (!prompt) {
      if (typeof showSoftToast === "function") showSoftToast("请先输入提示词");
      return;
    }
    if (!ensureClassicPromptToolSession()) return;

    await loadClassicPromptToolConfig();
    setClassicPromptToolHeader("提示词优化", classicPromptToolState.config.optimizeCost);
    showClassicPromptToolModal("optimize");

    const statusEl = document.getElementById("classicOptimizeStatus");
    const optionsEl = document.getElementById("classicOptimizeOptions");
    const btn = document.getElementById("classicOptimizePromptBtn");
    if (statusEl) statusEl.textContent = "正在优化提示词...";
    if (optionsEl) optionsEl.innerHTML = "";
    if (btn) btn.disabled = true;

    try {
      const data = await fetchJson("/optimize-prompt", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildSessionHeaders(),
        },
        body: JSON.stringify({ prompt, type: "IMAGE" }),
      });
      if (!Array.isArray(data.options) || data.options.length === 0) {
        throw new Error("优化失败：未返回结果");
      }
      if (statusEl) {
        statusEl.textContent = `已扣 ${formatPointValue(data.cost ?? classicPromptToolState.config.optimizeCost)} 金币，余额 ${formatPointValue(data.billing?.remainingPoints ?? bridgeAuthState.account?.points ?? 0)} 点`;
      }
      if (optionsEl) {
        optionsEl.innerHTML = "";
        data.options.forEach((option, index) => {
          const card = document.createElement("div");
          card.className = "classic-optimize-card";
          const title = document.createElement("div");
          title.className = "classic-optimize-title";
          title.textContent = option.style || `优化方案 ${index + 1}`;
          const text = document.createElement("pre");
          text.className = "classic-optimize-text";
          text.textContent = option.prompt || "";
          const actions = document.createElement("div");
          actions.className = "classic-optimize-actions";
          const copyBtn = document.createElement("button");
          copyBtn.className = "classic-inline-tool-btn";
          copyBtn.textContent = "复制";
          copyBtn.onclick = () => {
            navigator.clipboard.writeText(option.prompt || "");
            if (typeof showSoftToast === "function") showSoftToast("已复制优化提示词");
          };
          const useBtn = document.createElement("button");
          useBtn.className = "classic-prompt-primary-btn compact";
          useBtn.textContent = "使用此方案";
          useBtn.onclick = () => {
            setClassicPromptText(option.prompt || "");
            window.closeClassicPromptTool();
          };
          actions.append(copyBtn, useBtn);
          card.append(title, text, actions);
          optionsEl.appendChild(card);
        });
      }
      await refreshClassicSession(false);
    } catch (error) {
      if (statusEl) statusEl.textContent = error?.message || "优化失败，请稍后重试";
    } finally {
      if (btn) btn.disabled = false;
      updateClassicPromptToolLabels();
    }
  };
  window.openClassicReversePrompt = async function (event) {
    if (event?.stopPropagation) event.stopPropagation();
    if (!ensureClassicPromptToolSession()) return;
    await loadClassicPromptToolConfig();
    setClassicPromptToolHeader("图片逆推提示词", classicPromptToolState.config.reverseCost);
    showClassicPromptToolModal("reverse");
    updateClassicPromptToolLabels();
  };
  window.handleClassicReverseFileChange = function (event) {
    const file = event?.target?.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      if (typeof showSoftToast === "function") showSoftToast("请上传 JPG、PNG 或 WebP 图片");
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      if (typeof showSoftToast === "function") showSoftToast("图片大小不能超过 4MB");
      return;
    }
    classicPromptToolState.reverseFile = file;
    classicPromptToolState.reverseResult = null;
    const upload = document.getElementById("classicReverseUpload");
    const previewWrap = document.getElementById("classicReversePreviewWrap");
    const preview = document.getElementById("classicReversePreview");
    const analyzeBtn = document.getElementById("classicReverseAnalyzeBtn");
    const result = document.getElementById("classicReverseResult");
    if (upload) upload.style.display = "none";
    if (previewWrap) previewWrap.style.display = "grid";
    if (result) result.style.display = "none";
    if (analyzeBtn) analyzeBtn.disabled = false;
    const reader = new FileReader();
    reader.onload = () => {
      if (preview) preview.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  };
  const getClassicReverseResultText = () => {
    const result = classicPromptToolState.reverseResult;
    if (!result) return "";
    return classicPromptToolState.reverseTab === "json"
      ? JSON.stringify(result.jsonPrompt || {}, null, 2)
      : String(result.plainPrompt || result.prompt || "");
  };
  const renderClassicReverseResult = () => {
    const textEl = document.getElementById("classicReverseResultText");
    const resultWrap = document.getElementById("classicReverseResult");
    const plainTab = document.getElementById("classicPlainPromptTab");
    const jsonTab = document.getElementById("classicJsonPromptTab");
    if (textEl) textEl.textContent = getClassicReverseResultText();
    if (resultWrap) resultWrap.style.display = classicPromptToolState.reverseResult ? "block" : "none";
    if (plainTab) plainTab.classList.toggle("active", classicPromptToolState.reverseTab === "plain");
    if (jsonTab) jsonTab.classList.toggle("active", classicPromptToolState.reverseTab === "json");
  };
  window.setClassicReverseResultTab = function (tab) {
    classicPromptToolState.reverseTab = tab === "json" ? "json" : "plain";
    renderClassicReverseResult();
  };
  window.analyzeClassicReversePrompt = async function () {
    if (!classicPromptToolState.reverseFile) return;
    if (!ensureClassicPromptToolSession()) return;
    const statusEl = document.getElementById("classicReverseStatus");
    const btn = document.getElementById("classicReverseAnalyzeBtn");
    if (statusEl) statusEl.textContent = "正在分析图片...";
    if (btn) btn.disabled = true;
    try {
      const image = await fileToDataUrl(classicPromptToolState.reverseFile);
      const data = await fetchJson("/reverse-prompt", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildSessionHeaders(),
        },
        body: JSON.stringify({ image }),
      });
      const plainPrompt = String(data.plainPrompt || data.prompt || "").trim();
      if (!plainPrompt) throw new Error("逆推失败：未返回结果");
      classicPromptToolState.reverseResult = {
        plainPrompt,
        prompt: plainPrompt,
        jsonPrompt: data.jsonPrompt && typeof data.jsonPrompt === "object" ? data.jsonPrompt : { subject: plainPrompt },
      };
      classicPromptToolState.reverseTab = "plain";
      if (statusEl) {
        statusEl.textContent = `已扣 ${formatPointValue(data.cost ?? classicPromptToolState.config.reverseCost)} 金币，余额 ${formatPointValue(data.billing?.remainingPoints ?? bridgeAuthState.account?.points ?? 0)} 点`;
      }
      renderClassicReverseResult();
      await refreshClassicSession(false);
    } catch (error) {
      if (statusEl) statusEl.textContent = error?.message || "分析失败，请稍后重试";
    } finally {
      if (btn) btn.disabled = false;
      updateClassicPromptToolLabels();
    }
  };
  window.copyClassicReverseResult = function () {
    const text = getClassicReverseResultText();
    if (!text) return;
    navigator.clipboard.writeText(text);
    if (typeof showSoftToast === "function") showSoftToast("已复制提示词");
  };
  window.useClassicReverseResult = function () {
    const text = getClassicReverseResultText();
    if (!text) return;
    setClassicPromptText(text);
    window.closeClassicPromptTool();
  };
  const formatClassicPoints = (value) => `${formatPointValue(value)} 点`;
  const formatClassicDateTime = (value) => {
    if (!value) return "-";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString();
  };
  const isPositiveLedgerType = (type) => POSITIVE_LEDGER_TYPES.has(String(type || "").trim());
  const getClassicLedgerTypeLabel = (type) =>
    LEDGER_TYPE_LABELS[String(type || "").trim()] || String(type || "点数流水").trim() || "点数流水";
  const getClassicLedgerMetaText = (entry) => {
    if (!entry?.meta || typeof entry.meta !== "object") return "";
    const meta = entry.meta;
    return [
      String(meta.note || "").trim(),
      String(meta.code || "").trim(),
      String(meta.routeId || "").trim(),
      String(meta.taskId || "").trim(),
    ]
      .filter(Boolean)
      .join(" / ");
  };
  const setClassicRedeemStatus = (message = "", kind = "info") => {
    const el = document.getElementById("classicRedeemStatus");
    if (!el) return;
    el.textContent = String(message || "");
    el.classList.remove("is-error", "is-success");
    if (kind === "error") el.classList.add("is-error");
    if (kind === "success") el.classList.add("is-success");
  };
  const renderClassicRedeemResult = () => {
    const panel = document.getElementById("classicRedeemResult");
    if (!panel) return;

    const redeemedCode = bridgeAuthState.redeemedCode;
    if (!bridgeAuthState.user || !redeemedCode?.code) {
      panel.style.display = "none";
      panel.textContent = "";
      return;
    }

    panel.style.display = "block";
    panel.textContent = `最近兑换：${formatClassicPoints(redeemedCode.points)} / ${redeemedCode.code} / ${formatClassicDateTime(redeemedCode.redeemedAt)}`;
  };
  const renderClassicLedger = () => {
    const list = document.getElementById("classicLedgerList");
    const emptyState = document.getElementById("classicLedgerEmptyState");
    if (!list || !emptyState) return;

    if (!bridgeAuthState.user) {
      list.innerHTML = "";
      emptyState.style.display = "none";
      return;
    }

    const entries = Array.isArray(bridgeAuthState.ledger?.entries) ? bridgeAuthState.ledger.entries : [];
    if (entries.length === 0) {
      list.innerHTML = "";
      emptyState.style.display = "block";
      return;
    }

    emptyState.style.display = "none";
    list.innerHTML = entries
      .map((entry) => {
        const positive = isPositiveLedgerType(entry.type);
        const metaText = getClassicLedgerMetaText(entry);
        const deltaText = `${positive ? "+" : "-"}${formatPointValue(entry.points || 0)}`;
        return `
          <div class="classic-ledger-item">
            <div class="classic-ledger-top">
              <div class="classic-ledger-title">${escapeHtmlText(getClassicLedgerTypeLabel(entry.type))}</div>
              <div class="classic-ledger-delta ${positive ? "positive" : "negative"}">${escapeHtmlText(deltaText)}</div>
            </div>
            <div class="classic-ledger-bottom">
              <span>${escapeHtmlText(formatClassicDateTime(entry.createdAt))}</span>
              <span>余额 ${escapeHtmlText(formatClassicPoints(entry.balanceAfter))}</span>
            </div>
            ${metaText ? `<div class="classic-ledger-meta">${escapeHtmlText(metaText)}</div>` : ""}
          </div>
        `;
      })
      .join("");
  };
  const normalizeModel = (raw = {}) => ({
    id: String(raw.id || "").trim(),
    label: String(raw.label || raw.id || "Image Model").trim(),
    description: String(raw.description || "").trim(),
    modelFamily: String(raw.modelFamily || raw.id || "default").trim(),
    routeFamily: String(raw.routeFamily || raw.modelFamily || "default").trim(),
    requestModel: String(raw.requestModel || "").trim(),
    selectorCost: toPointNumber(raw.selectorCost || 0, 0),
    iconKind: String(raw.iconKind || "none").trim(),
    panelLayout: String(raw.panelLayout || "default").trim(),
    sizeBehavior: String(raw.sizeBehavior || "passthrough").trim(),
    defaultSize: String(raw.defaultSize || "1k").trim().toLowerCase(),
    sizeOptions: Array.isArray(raw.sizeOptions)
      ? raw.sizeOptions.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean)
      : ["1k"],
    extraAspectRatios: Array.isArray(raw.extraAspectRatios)
      ? raw.extraAspectRatios.map((item) => String(item || "").trim()).filter(Boolean)
      : [],
    showSizeSelector: raw.showSizeSelector !== false,
    supportsCustomRatio: raw.supportsCustomRatio !== false,
    isActive: raw.isActive !== false,
    isDefaultModel: raw.isDefaultModel === true,
    sortOrder: Number(raw.sortOrder || 0),
  });
  const normalizeSizeKey = (value) => {
    const normalized = String(value || "").trim().toLowerCase();
    return ["1k", "2k", "4k", "8k", "720p", "1080p"].includes(normalized) ? normalized : "";
  };
  const normalizeSizeOverrides = (overrides) => {
    const next = {};
    if (!overrides || typeof overrides !== "object") {
      return next;
    }

    Object.entries(overrides).forEach(([rawKey, rawValue]) => {
      const key = normalizeSizeKey(rawKey);
      const upstreamModel = String(rawValue?.upstreamModel || "").trim();
      const parsedPointCost = Number.parseFloat(String(rawValue?.pointCost ?? ""));
      if (!key) {
        return;
      }
      const entry = {};
      if (upstreamModel) {
        entry.upstreamModel = upstreamModel;
      }
      if (Number.isFinite(parsedPointCost) && parsedPointCost >= 0) {
        entry.pointCost = toPointNumber(parsedPointCost, 0);
      }
      if (entry.upstreamModel || Number.isFinite(entry.pointCost)) {
        next[key] = entry;
      }
    });

    return next;
  };
  const normalizeRoute = (raw = {}) => ({
    id: String(raw.id || "").trim(),
    label: String(raw.label || raw.id || "线路").trim(),
    modelFamily: String(raw.modelFamily || "default").trim(),
    line: String(raw.line || "default").trim(),
    transport: String(raw.transport || "openai-image").trim(),
    mode: String(raw.mode || "async").trim(),
    baseUrl: String(raw.baseUrl || "").trim(),
    generatePath: String(raw.generatePath || "").trim(),
    taskPath: String(raw.taskPath || "").trim(),
    editPath: String(raw.editPath || "").trim(),
    chatPath: String(raw.chatPath || "").trim(),
    upstreamModel: String(raw.upstreamModel || "").trim(),
    useRequestModel: raw.useRequestModel === true,
    requiresDataUriReferences: raw.requiresDataUriReferences === true,
    mj9Prices: raw.mj9Prices || {},
    pointCost: toPointNumber(raw.pointCost || 0, 0),
    sizeOverrides: normalizeSizeOverrides(raw.sizeOverrides),
    isActive: raw.isActive !== false,
    isDefaultRoute: raw.isDefaultRoute === true,
    isDefaultNanoBananaLine: raw.isDefaultNanoBananaLine === true,
    allowUserApiKeyWithoutLogin: raw.allowUserApiKeyWithoutLogin === true,
    resultKind: raw.resultKind === "url" ? "url" : "inline",
    sortOrder: Number(raw.sortOrder || 0),
  });
  const getAllModels = () =>
    [...(bridgeModelCatalog.models || [])]
      .filter((model) => model.id && model.isActive !== false)
      .sort((left, right) => {
        if ((left.sortOrder || 0) !== (right.sortOrder || 0)) {
          return (left.sortOrder || 0) - (right.sortOrder || 0);
        }
        return left.label.localeCompare(right.label);
      });
  const getRoutesForModel = (modelId) => {
    const model =
      getAllModels().find((item) => item.id === modelId) ||
      bridgeModelCatalog.models.find((item) => item.id === modelId) ||
      null;
    const family = String(model?.routeFamily || model?.modelFamily || "default").trim() || "default";
    return [...(bridgeRouteCatalog.routes || [])]
      .filter((route) => route.isActive !== false && route.modelFamily === family)
      .sort((left, right) => {
        if ((left.sortOrder || 0) !== (right.sortOrder || 0)) {
          return (left.sortOrder || 0) - (right.sortOrder || 0);
        }
        return left.label.localeCompare(right.label);
      });
  };
  const getVisibleModels = () => {
    const models = getAllModels();
    if (!isApiKeyCompatibilityMode()) return models;
    return models.filter((model) =>
      getRoutesForModel(model.id).some((route) => route.allowUserApiKeyWithoutLogin === true),
    );
  };
  const normalizeRouteLineKey = (value) => {
    const raw = String(value || "").trim();
    const lineMatch = raw.match(/^line\s*([0-9]+)$/i);
    if (lineMatch?.[1]) return `line${lineMatch[1]}`;
    const digitMatch = raw.match(/^([0-9]+)$/);
    if (digitMatch?.[1]) return `line${digitMatch[1]}`;
    return raw.toLowerCase() || "default";
  };
  const getFriendlyRouteLabel = (route) => {
    const line = normalizeRouteLineKey(route?.line);
    const match = line.match(/^line([0-9]+)$/i);
    if (match?.[1]) return `线路 ${match[1]}`;
    if (line.toLowerCase() === "default") return "默认线路";
    return String(route?.label || route?.id || "线路").trim() || "线路";
  };
  const getCurrentModel = () => {
    const visibleModels = getVisibleModels();
    const storedValue =
      String(localStorage.getItem(MODEL_STORAGE_KEY) || imageModel || bridgeModelCatalog.defaultModelId || "").trim();
    const selected =
      visibleModels.find((model) => model.id === storedValue) ||
      visibleModels.find((model) => model.id === bridgeModelCatalog.defaultModelId) ||
      visibleModels[0] ||
      null;
    if (selected) {
      imageModel = selected.id;
      localStorage.setItem(MODEL_STORAGE_KEY, selected.id);
    }
    return selected;
  };
  const getVisibleRoutesForCurrentModel = () => {
    const currentModel = getCurrentModel();
    if (!currentModel) return [];
    const routes = getRoutesForModel(currentModel.id);
    if (!isApiKeyCompatibilityMode()) return routes;
    return routes.filter((route) => route.allowUserApiKeyWithoutLogin === true);
  };
  const getCurrentRoute = () => {
    const visibleRoutes = getVisibleRoutesForCurrentModel();
    if (visibleRoutes.length === 0) return null;
    const storedLine = normalizeRouteLineKey(localStorage.getItem(LINE_STORAGE_KEY) || "");
    const selected =
      visibleRoutes.find((route) => normalizeRouteLineKey(route.line) === storedLine) ||
      visibleRoutes.find((route) => route.isDefaultRoute) ||
      visibleRoutes.find((route) => route.isDefaultNanoBananaLine) ||
      visibleRoutes[0];
    if (selected) {
      localStorage.setItem(LINE_STORAGE_KEY, selected.line);
    }
    return selected;
  };
  const getCurrentSelectedSize = () => {
    const selectedValue = String(
      document.getElementById("sizePill")?.getAttribute("data-selected-value") || "",
    )
      .trim()
      .toLowerCase();
    const model = getCurrentModel();
    const route = getCurrentRoute();
    const options = getRouteSizeOptions(model, route);
    return options.includes(selectedValue) ? selectedValue : options[0] || "1k";
  };
  const getRoutePointCost = (route, size) => {
    const normalizedSize = normalizeSizeKey(size);
    const overrideRaw = normalizedSize ? route?.sizeOverrides?.[normalizedSize]?.pointCost : "";
    const overridePointCost = normalizedSize
      ? Number.parseFloat(String(overrideRaw ?? ""))
      : Number.NaN;
    if (Number.isFinite(overridePointCost) && overridePointCost >= 0) {
      return toPointNumber(overridePointCost, 0);
    }
    return toPointNumber(route?.pointCost || 0, 0);
  };
  const getRouteSizeOverride = (route, size) => {
    const normalizedSize = normalizeSizeKey(size);
    if (!normalizedSize) return null;
    return route?.sizeOverrides?.[normalizedSize] || null;
  };
  const getRouteSizeOptions = (model, route) => {
    const rawOptions =
      Array.isArray(model?.sizeOptions) && model.sizeOptions.length > 0
        ? model.sizeOptions
        : [model?.defaultSize || "1k"];
    const modelOptions = Array.from(
      new Set(
        rawOptions
          .map((size) => String(size || "").trim().toLowerCase())
          .filter(Boolean),
      ),
    );
    const overrideKeys =
      route?.sizeOverrides && typeof route.sizeOverrides === "object"
        ? Object.keys(route.sizeOverrides).map((size) => normalizeSizeKey(size)).filter(Boolean)
        : [];
    if (!overrideKeys.length || route?.transport === "metaso-image") return modelOptions;
    const filtered = modelOptions.filter((size) => overrideKeys.includes(size));
    return filtered.length ? filtered : overrideKeys;
  };
  const getClassicRequestModelForSize = (selectedModel, selectedRoute, size) => {
    const sizeOverride = getRouteSizeOverride(selectedRoute, size);
    if (sizeOverride?.upstreamModel) return sizeOverride.upstreamModel;
    if (selectedRoute?.upstreamModel) return selectedRoute.upstreamModel;
    return selectedModel?.requestModel || selectedModel?.id || "";
  };
  const getDisplayRouteForModel = (modelId, preferredLine = "") => {
    const routes = getRoutesForModel(modelId).filter((route) =>
      isApiKeyCompatibilityMode() ? route.allowUserApiKeyWithoutLogin === true : true,
    );
    if (routes.length === 0) return null;
    const preferredLineKey = normalizeRouteLineKey(preferredLine);
    return (
      routes.find((route) => normalizeRouteLineKey(route.line) === preferredLineKey) ||
      routes.find((route) => route.isDefaultRoute) ||
      routes.find((route) => route.isDefaultNanoBananaLine) ||
      routes[0]
    );
  };
  const getLowestCostRouteForModel = (modelId, size) => {
    const routes = getRoutesForModel(modelId).filter((route) =>
      isApiKeyCompatibilityMode() ? route.allowUserApiKeyWithoutLogin === true : true,
    );
    if (routes.length === 0) return null;
    return [...routes].sort((left, right) => {
      const leftCost = getRoutePointCost(left, size);
      const rightCost = getRoutePointCost(right, size);
      if (leftCost !== rightCost) return leftCost - rightCost;

      const leftDefault = left.isDefaultRoute || left.isDefaultNanoBananaLine ? 1 : 0;
      const rightDefault = right.isDefaultRoute || right.isDefaultNanoBananaLine ? 1 : 0;
      if (leftDefault !== rightDefault) return rightDefault - leftDefault;

      if ((left.sortOrder || 0) !== (right.sortOrder || 0)) {
        return (left.sortOrder || 0) - (right.sortOrder || 0);
      }

      return String(left.label || "").localeCompare(String(right.label || ""));
    })[0];
  };
  const isGptImageCompatibleModel = (model, requestModel = "") => {
    const values = [model?.id, model?.requestModel, requestModel]
      .map((value) => String(value || "").trim())
      .filter(Boolean);
    return values.some(
      (value) =>
        value.toLowerCase().startsWith("seedream-") ||
        /^gpt-image-2(?:$|-|\.[56](?:-|$))/i.test(value),
    );
  };
  const isGptImage2Model = isGptImageCompatibleModel;
  const isGeminiNativeSyncRoute = (route) =>
    String(route?.transport || "").trim() === "gemini-native" &&
    String(route?.mode || "").trim() === "sync";
  const stripAspectRatioSuffix = (promptText) =>
    String(promptText || "")
      .replace(/\s*--ar\s*\d+\s*[:：]\s*\d+/gi, "")
      .trim();
  const GPT_SIZE_PATTERN = /^\s*(\d+)\s*[xX]\s*(\d+)\s*$/;
  const GPT_RATIO_PATTERN = /^\s*(\d+(?:\.\d+)?)\s*[:xX]\s*(\d+(?:\.\d+)?)\s*$/;
  const GPT_IMAGE_SIZE_MULTIPLE = 16;
  const GPT_IMAGE_MAX_EDGE = 3840;
  const GPT_IMAGE_MAX_ASPECT_RATIO = 3;
  const GPT_IMAGE_MIN_PIXELS = 655360;
  const GPT_IMAGE_MAX_PIXELS = 8294400;
  const roundToMultiple = (value, multiple) =>
    Math.max(multiple, Math.round(Number(value || 0) / multiple) * multiple);
  const floorToMultiple = (value, multiple) =>
    Math.max(multiple, Math.floor(Number(value || 0) / multiple) * multiple);
  const ceilToMultiple = (value, multiple) =>
    Math.max(multiple, Math.ceil(Number(value || 0) / multiple) * multiple);
  const normalizeGptImageSize = (size) => {
    const trimmed = String(size || "").trim();
    const match = trimmed.match(GPT_SIZE_PATTERN);
    if (!match) return trimmed;
    const normalized = normalizeGptImageDimensions(Number(match[1]), Number(match[2]));
    return `${normalized.width}x${normalized.height}`;
  };
  const parseGptRatio = (ratio) => {
    const match = String(ratio || "").trim().match(GPT_RATIO_PATTERN);
    if (!match) return null;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return null;
    }
    return { width, height };
  };
  const normalizeGptImageDimensions = (width, height) => {
    let normalizedWidth = roundToMultiple(width, GPT_IMAGE_SIZE_MULTIPLE);
    let normalizedHeight = roundToMultiple(height, GPT_IMAGE_SIZE_MULTIPLE);
    const scaleToFit = (scale) => {
      normalizedWidth = floorToMultiple(normalizedWidth * scale, GPT_IMAGE_SIZE_MULTIPLE);
      normalizedHeight = floorToMultiple(normalizedHeight * scale, GPT_IMAGE_SIZE_MULTIPLE);
    };
    const scaleToFill = (scale) => {
      normalizedWidth = ceilToMultiple(normalizedWidth * scale, GPT_IMAGE_SIZE_MULTIPLE);
      normalizedHeight = ceilToMultiple(normalizedHeight * scale, GPT_IMAGE_SIZE_MULTIPLE);
    };

    for (let i = 0; i < 4; i += 1) {
      const maxEdge = Math.max(normalizedWidth, normalizedHeight);
      if (maxEdge > GPT_IMAGE_MAX_EDGE) {
        scaleToFit(GPT_IMAGE_MAX_EDGE / maxEdge);
      }
      if (normalizedWidth / normalizedHeight > GPT_IMAGE_MAX_ASPECT_RATIO) {
        normalizedWidth = floorToMultiple(normalizedHeight * GPT_IMAGE_MAX_ASPECT_RATIO, GPT_IMAGE_SIZE_MULTIPLE);
      } else if (normalizedHeight / normalizedWidth > GPT_IMAGE_MAX_ASPECT_RATIO) {
        normalizedHeight = floorToMultiple(normalizedWidth * GPT_IMAGE_MAX_ASPECT_RATIO, GPT_IMAGE_SIZE_MULTIPLE);
      }

      const pixels = normalizedWidth * normalizedHeight;
      if (pixels > GPT_IMAGE_MAX_PIXELS) {
        scaleToFit(Math.sqrt(GPT_IMAGE_MAX_PIXELS / pixels));
      } else if (pixels < GPT_IMAGE_MIN_PIXELS) {
        scaleToFill(Math.sqrt(GPT_IMAGE_MIN_PIXELS / pixels));
      }
    }

    return { width: normalizedWidth, height: normalizedHeight };
  };
  const calculateClassicGptImageSize = (size, ratio) => {
    const normalizedSize = String(size || "").trim().toLowerCase();
    if (normalizedSize === "auto") return "auto";
    if (GPT_SIZE_PATTERN.test(normalizedSize)) return normalizeGptImageSize(normalizedSize);

    const tier = normalizedSize === "4k" ? "4k" : normalizedSize === "2k" ? "2k" : "1k";
    const parsedRatio = parseGptRatio(ratio) || { width: 1, height: 1 };
    const ratioWidth = parsedRatio.width;
    const ratioHeight = parsedRatio.height;

    if (ratioWidth === ratioHeight) {
      const side = tier === "1k" ? 1024 : tier === "2k" ? 2048 : 3840;
      const normalized = normalizeGptImageDimensions(side, side);
      return `${normalized.width}x${normalized.height}`;
    }

    let width;
    let height;
    if (tier === "1k") {
      const shortSide = 1024;
      width =
        ratioWidth > ratioHeight
          ? roundToMultiple((shortSide * ratioWidth) / ratioHeight, GPT_IMAGE_SIZE_MULTIPLE)
          : shortSide;
      height =
        ratioWidth > ratioHeight
          ? shortSide
          : roundToMultiple((shortSide * ratioHeight) / ratioWidth, GPT_IMAGE_SIZE_MULTIPLE);
    } else {
      const longSide = tier === "2k" ? 2048 : 3840;
      width =
        ratioWidth > ratioHeight
          ? longSide
          : roundToMultiple((longSide * ratioWidth) / ratioHeight, GPT_IMAGE_SIZE_MULTIPLE);
      height =
        ratioWidth > ratioHeight
          ? roundToMultiple((longSide * ratioHeight) / ratioWidth, GPT_IMAGE_SIZE_MULTIPLE)
          : longSide;
    }

    const normalized = normalizeGptImageDimensions(width, height);
    return `${normalized.width}x${normalized.height}`;
  };
  const getClassicGptSettings = () =>
    typeof window.getClassicGptSettings === "function"
      ? window.getClassicGptSettings()
      : {
          quality: "auto",
          outputFormat: "png",
          outputCompression: null,
          moderation: "auto",
        };
  const getGrokPrompt = (basePrompt, ratio, size, modelName) => {
    if (!String(modelName || "").startsWith("grok-")) return basePrompt;
    return `${basePrompt}，${ratio}，超高品质${String(size || "").toUpperCase()}分辨率`;
  };
  const buildClassicGptPayload = ({
    selectedModel,
    selectedRoute,
    requestModel,
    prompt,
    size,
    ratio,
    n = 1,
    clientLiveTaskId = "",
  }) => {
    const gptSettings = getClassicGptSettings();
    const payload = {
      model: requestModel || getClassicRequestModelForSize(selectedModel, selectedRoute, size),
      modelId: selectedModel.id,
      routeId: selectedRoute.id,
      uiMode: "classic",
      clientLiveTaskId,
      prompt,
      size: calculateClassicGptImageSize(size, ratio),
      image_size: size,
      ...window.ClassicImageQualityPolicy.getQualityPayloadFields(selectedModel.id, gptSettings.quality),
      output_format: gptSettings.outputFormat,
      moderation: gptSettings.moderation,
      n,
    };
    if (gptSettings.outputFormat !== "png" && gptSettings.outputCompression !== null) {
      payload.output_compression = Math.max(
        0,
        Math.min(100, Math.round(Number(gptSettings.outputCompression))),
      );
    }
    if (selectedRoute.id === 'gpt-image-2.6-sunburst-osodm-1k') {
      if (gptSettings.complexity !== 'auto') payload.complexity = gptSettings.complexity;
      if (gptSettings.outputFormat === 'gif') {
        payload.frame_count = gptSettings.frameCount;
        payload.frame_duration_ms = gptSettings.frameDurationMs;
      }
    }
    return payload;
  };
  const buildClassicGeminiPayload = ({
    selectedModel,
    selectedRoute,
    prompt,
    ratio,
    size,
    quantity,
    referenceImages,
    clientLiveTaskIds = [],
  }) => {
    const parts = [{ text: prompt }];
    referenceImages.forEach((imageValue) => {
      const rawValue = String(imageValue || "").trim();
      if (!rawValue) return;
      const match = rawValue.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        parts.push({
          inlineData: {
            mimeType: match[1],
            data: match[2],
          },
        });
      } else {
        parts.push({
          inlineData: {
            mimeType: "image/jpeg",
            data: rawValue,
          },
        });
      }
    });
    const nano = selectedModel.id === "nano-banana-3"
      ? getClassicNanoSettings(selectedModel, selectedRoute, size, parts.length - 1)
      : null;
    return {
      model: String(selectedModel.requestModel || selectedModel.id || "").trim(),
      modelId: selectedModel.id,
      routeId: selectedRoute.id,
      uiMode: "classic",
      clientLiveTaskIds,
      prompt,
      aspect_ratio: ratio,
      image_size: String(size || "1K").trim().toUpperCase(),
      strict_native_config: true,
      ...(nano ? {
        output_format: "IMAGE_ONLY",
        image_background: nano.background,
        thinking_level: nano.thinking,
        ...(nano.search ? { google_search: true } : {}),
        ...(nano.layers ? { layers: true } : {}),
      } : {}),
      n: quantity,
      contents: [
        {
          role: "user",
          parts,
        },
      ],
      generationConfig: {
        imageConfig: {
          aspectRatio: ratio,
          ...(nano && !nano.routeK ? { background: nano.background } : {}),
          imageSize: String(size || "1K").trim().toUpperCase(),
        },
        ...(nano ? { thinkingConfig: { thinkingLevel: nano.thinking } } : {}),
        candidateCount: quantity,
      },
    };
  };
  const createClassicCollageFromSrcs = async (srcs) => {
    if (!Array.isArray(srcs) || srcs.length === 0) return "";
    return new Promise((resolve, reject) => {
      const loadedImages = [];
      let loadedCount = 0;
      let hasError = false;
      srcs.forEach((src) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          if (hasError) return;
          loadedCount += 1;
          if (loadedCount === srcs.length) renderCollage();
        };
        img.onerror = () => {
          hasError = true;
          reject(new Error("加载参考图失败"));
        };
        img.src = src;
        loadedImages.push(img);
      });
      const renderCollage = () => {
        const gap = 10;
        let maxHeight = 0;
        loadedImages.forEach((img) => {
          maxHeight = Math.max(maxHeight, img.height);
        });
        const scale = maxHeight > 1024 ? 1024 / maxHeight : 1;
        let scaledTotalWidth = 0;
        loadedImages.forEach((img) => {
          scaledTotalWidth += img.width * scale + gap;
        });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(scaledTotalWidth - gap));
        canvas.height = Math.max(1, Math.round(maxHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Canvas 创建失败"));
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        let currentX = 0;
        loadedImages.forEach((img) => {
          const width = img.width * scale;
          ctx.drawImage(img, currentX, 0, width, img.height * scale);
          currentX += width + gap;
        });
        resolve(canvas.toDataURL("image/jpeg", 0.9));
      };
    });
  };
  const getModelLabelMarkup = (model) => {
    if (/^gpt(?:-|$)/i.test(String(model.id || '').trim())) {
      return `<span class="classic-model-brand"><img src="/openai.svg" alt="" aria-hidden="true" width="16" height="16" />${escapeHtmlText(model.label)}</span>`;
    }
    if (/^midjourney(?:-|\s)/i.test(String(model.id || '').trim())) {
      return `<span class="classic-model-brand"><img src="/midjourney.svg" alt="" aria-hidden="true" width="16" height="16" style="filter: invert(1)" />${escapeHtmlText(model.label)}</span>`;
    }
    const icon = MODEL_ICONS[model.iconKind] || "";
    return escapeHtmlText(icon ? `${icon} ${model.label}` : model.label);
  };
  const renderModelMenu = () => {
    const pill = document.getElementById("modelPill");
    if (!pill) return;
    const menu = pill.querySelector(".dropdown-menu");
    if (!menu) return;

    const models = getVisibleModels();
    const selectedSize = getCurrentSelectedSize();
    if (models.length === 0) {
      menu.innerHTML = '<div class="dropdown-item active" data-value=""><span>暂无可用模型</span></div>';
      pill.setAttribute("data-selected-value", "");
      const triggerLabel = pill.querySelector(".trigger-label");
      const triggerVal = pill.querySelector(".trigger-val");
      if (triggerLabel) triggerLabel.innerText = "请先登录或保存可用 Key";
      if (triggerVal) {
        triggerVal.innerText = "";
        triggerVal.style.display = "none";
      }
      return;
    }

    const selected = getCurrentModel();
    menu.innerHTML = models
      .map((model) => {
        const displayRoute =
          selected?.id === model.id
            ? getCurrentRoute()
            : getDisplayRouteForModel(model.id, localStorage.getItem(LINE_STORAGE_KEY) || "") ||
              getLowestCostRouteForModel(model.id, selectedSize);
        const costLabel = formatCoinLabel(
          displayRoute ? getRoutePointCost(displayRoute, selectedSize) : model.selectorCost,
        );
        const activeClass = selected?.id === model.id ? " active" : "";
        return `
          <div class="dropdown-item${activeClass}" data-value="${escapeHtmlText(model.id)}" onclick="selectPill('modelPill', this)">
            <span>${getModelLabelMarkup(model)}</span>
            ${costLabel ? `<span class="item-cost">${escapeHtmlText(costLabel)}</span>` : ""}
          </div>
        `;
      })
      .join("");

    pill.setAttribute("data-selected-value", selected?.id || "");
    const triggerLabel = pill.querySelector(".trigger-label");
    const triggerVal = pill.querySelector(".trigger-val");
    if (triggerLabel) {
      triggerLabel.innerHTML = selected ? getModelLabelMarkup(selected) : "暂无可用模型";
    }
    if (triggerVal) {
      const selectedRoute = selected ? getCurrentRoute() : null;
      const selectedCost = formatCoinLabel(
        selectedRoute ? getRoutePointCost(selectedRoute, selectedSize) : selected?.selectorCost || 0,
      );
      triggerVal.innerText = selectedCost;
      triggerVal.style.display = selectedCost ? "inline" : "none";
    }
  };
  const renderLineMenu = () => {
    const lineModule = document.getElementById("lineModule");
    const pill = document.getElementById("linePill");
    if (!lineModule || !pill) return;
    const menu = pill.querySelector(".dropdown-menu");
    if (!menu) return;

    const currentModel = getCurrentModel();
    const routes = currentModel ? getRoutesForModel(currentModel.id) : [];
    if (!routes.length) {
      lineModule.style.display = "none";
      return;
    }

    const selected = getCurrentRoute();
    lineModule.hidden = false;
    lineModule.removeAttribute("hidden");
    lineModule.style.setProperty("display", "flex", "important");
    menu.innerHTML = routes
      .map((route) => {
        const activeClass = selected?.id === route.id ? " active" : "";
        return `
          <div class="dropdown-item${activeClass}" data-value="${escapeHtmlText(route.line)}" onclick="selectPill('linePill', this)">
            <span>${escapeHtmlText(getFriendlyRouteLabel(route))}</span>
          </div>
        `;
      })
      .join("");

    pill.setAttribute("data-selected-value", selected?.line || "");
    const triggerLabel = pill.querySelector(".trigger-label");
    if (triggerLabel) {
      triggerLabel.innerText = selected ? getFriendlyRouteLabel(selected) : "选择线路";
    }
  };
  const renderSizeMenu = () => {
    const pill = document.getElementById("sizePill");
    if (!pill) return;
    const module = pill.closest(".tech-module");
    const menu = pill.querySelector(".dropdown-menu");
    if (!menu || !module) return;

    const model = getCurrentModel();
    const route = getCurrentRoute();
    const options = getRouteSizeOptions(model, route);
    const currentValue = getCurrentSelectedSize();
    const shouldShow = model?.showSizeSelector !== false && options.length > 0;

    module.style.display = shouldShow ? "" : "none";
    menu.innerHTML = options
      .map((sizeOption) => {
        const normalized = String(sizeOption || "").trim().toLowerCase();
        const activeClass = normalized === currentValue ? " active" : "";
        const label = SIZE_LABELS[normalized] || normalized.toUpperCase();
        return `<div class="dropdown-item${activeClass}" data-value="${escapeHtmlText(normalized.toUpperCase())}" onclick="selectPill('sizePill', this)">${escapeHtmlText(label)}</div>`;
      })
      .join("");

    pill.setAttribute("data-selected-value", currentValue.toUpperCase());
    const triggerLabel = pill.querySelector(".trigger-label");
    if (triggerLabel) {
      triggerLabel.innerText = SIZE_LABELS[currentValue] || currentValue.toUpperCase();
    }
  };
  const updateRatioAvailabilityForModel = () => {
    const pill = document.getElementById("ratioPill");
    if (!pill) return;
    const model = getCurrentModel();
    const useModelRatios = ["higgsfield-image", "metaso-image"].includes(getCurrentRoute()?.transport);
    const extraRatios = new Set((model?.extraAspectRatios || []).map((item) => String(item || "").trim()));
    pill.querySelectorAll(".dropdown-item").forEach((option) => {
      const ratio = String(option.getAttribute("data-value") || "").trim();
      const requiresModelRatio = useModelRatios || option.matches(".gemini-only-ratio, .metaso-only-ratio");
      const visible = model?.id === 'midjourney-v9'
        ? ['mj9-auto','auto','1:1','2:3','3:2','3:4','4:3','5:4','4:5','16:9','9:16','21:9','9:21'].includes(ratio)
        : !option.matches('.mj9-only') && (!requiresModelRatio || extraRatios.has(ratio));
      option.style.display = visible ? "" : "none";
    });

    const currentRatio = String(pill.getAttribute("data-selected-value") || "16:9").trim();
    const currentOption = pill.querySelector(`.dropdown-item[data-value="${currentRatio}"]`);
    if (currentOption && currentOption.style.display === "none") {
      const defaultOption = pill.querySelector(useModelRatios ? '.dropdown-item[data-value="1:1"]' : '.dropdown-item[data-value="16:9"]');
      if (defaultOption) {
        selectPill("ratioPill", defaultOption);
      }
    }
  };
  const updateCatalogQuantity = () => {
    const pill = document.getElementById("qtyPill");
    const transport = getCurrentRoute()?.transport;
    const higgsfield = transport === "higgsfield-image";
    const midjourney = transport === "midjourney-proxy";
    if (!pill) return;
    pill.querySelectorAll(".dropdown-item").forEach(option => {
      option.style.display = !higgsfield || ["1", "4"].includes(option.dataset.value) ? "" : "none";
      option.dataset.originalLabel ||= option.textContent;
      option.textContent = midjourney ? `${option.dataset.value} 组` : option.dataset.originalLabel;
    });
    if (higgsfield && !["1", "4"].includes(pill.dataset.selectedValue)) {
      const option = pill.querySelector('.dropdown-item[data-value="1"]');
      if (option) selectPill("qtyPill", option);
    }
    const selected = pill.querySelector(".dropdown-item.active");
    const label = pill.querySelector(".trigger-label");
    if (selected && label) label.textContent = selected.textContent;
  };
  const updateBrandHeader = () => {
    const currentModel = getCurrentModel();
    const titleEl = document.getElementById("brandTitleText");
    const subEl = document.getElementById("brandSubText");
    const badgeEl = document.getElementById("brandBadge4k");

    if (titleEl) {
      titleEl.textContent = currentModel?.label || "Classic Create";
    }
    if (subEl) {
      if (isSessionAuthenticated()) {
        subEl.textContent = "统一账户已连接，当前使用主站登录与点数";
      } else if (getStoredApiKey()) {
        subEl.textContent = "旧 Key 兼容模式已启用，可直连兼容线路";
      } else {
        subEl.textContent = "登录后可使用全部模型；旧 API Key 兼容部分线路";
      }
    }
    if (badgeEl) {
      const sizes = currentModel ? getRouteSizeOptions(currentModel, getCurrentRoute()) : [];
      badgeEl.textContent = sizes.includes("8k") ? "8K" : "4K";
      badgeEl.style.display = sizes.includes("8k") || sizes.includes("4k") ? "inline-flex" : "none";
    }
  };
  const syncClassicPriceUi = () => {
    const updatePriceCard =
      typeof window.updateCurrentPriceCard === "function"
        ? window.updateCurrentPriceCard
        : typeof updateCurrentPriceCard === "function"
          ? updateCurrentPriceCard
          : null;
    if (typeof updatePriceCard === "function") updatePriceCard();

    const priceOverlay = document.getElementById("priceOverlay");
    const isPriceOpen = priceOverlay && priceOverlay.style.display === "flex";
    if (isPriceOpen && typeof window.renderPriceTable === "function") {
      window.renderPriceTable();
    }
  };
  const applyAccountSummaryToProfile = (account) => {
    const balanceArea = document.getElementById("balanceDisplayArea");
    const remainEl = document.getElementById("p_remain");
    const spentEl = document.getElementById("p_used");
    if (!account) {
      if (balanceArea) balanceArea.style.display = "none";
      return;
    }
    if (remainEl) remainEl.innerText = `${formatPointValue(account.points || 0)} 🪙`;
    if (spentEl) spentEl.innerText = `${formatPointValue(account.totalSpent || 0)} 🪙`;
    if (balanceArea) balanceArea.style.display = "block";
  };
  const renderAuthMode = () => {
    const mode = String(localStorage.getItem(CLASSIC_AUTH_MODE_KEY) || "login").trim();
    const displayNameInput = document.getElementById("classicAuthDisplayName");
    const passwordInput = document.getElementById("classicAuthPassword");
    const resetFields = document.getElementById("classicAuthResetFields");
    const hint = document.getElementById("classicAuthHint");
    const submitBtn = document.getElementById("classicAuthSubmitBtn");
    const loginBtn = document.getElementById("classicAuthModeLoginBtn");
    const registerBtn = document.getElementById("classicAuthModeRegisterBtn");
    const forgotBtn = document.getElementById("classicAuthModeForgotBtn");
    if (displayNameInput) {
      displayNameInput.style.display = mode === "register" ? "block" : "none";
      if (mode !== "register") displayNameInput.value = "";
    }
    if (passwordInput) {
      passwordInput.style.display = mode === "forgot" ? "none" : "block";
      if (mode === "forgot") passwordInput.value = "";
    }
    if (resetFields) {
      resetFields.style.display = mode === "forgot" ? "block" : "none";
      if (mode !== "forgot") {
        ["classicAuthResetCode", "classicAuthResetPassword", "classicAuthResetConfirmPassword"].forEach((id) => {
          const field = document.getElementById(id);
          if (field) field.value = "";
        });
      }
    }
    if (hint) {
      hint.textContent =
        mode === "register"
          ? "注册成功后会自动登录，并立即绑定点数账户。"
          : mode === "forgot"
            ? "通过邮箱验证码重置密码，成功后会自动登录当前账号。"
            : "登录后可直接使用站内点数、全部模型与后台配置的全部线路。旧 API Key 仍可兼容部分直连线路。";
    }
    if (submitBtn) {
      submitBtn.innerHTML =
        mode === "register"
          ? '<span style="font-size: 16px">🆕</span> 注册账户'
          : '<span style="font-size: 16px">🔐</span> 密码登录';
    }
    if (submitBtn) {
      submitBtn.innerHTML =
        mode === "register"
          ? '<span style="font-size: 16px">📝</span> 注册账户'
          : mode === "forgot"
            ? '<span style="font-size: 16px">🔑</span> 重置密码'
            : '<span style="font-size: 16px">🔐</span> 密码登录';
    }
    if (loginBtn) loginBtn.classList.toggle("active", mode === "login");
    if (registerBtn) registerBtn.classList.toggle("active", mode === "register");
    if (forgotBtn) forgotBtn.classList.toggle("active", mode === "forgot");
  };
  const renderAuthState = () => {
    const loggedOut = document.getElementById("classicAuthLoggedOut");
    const loggedIn = document.getElementById("classicAuthLoggedIn");
    const adminEntry = document.getElementById("classicAdminEntryBtn");
    const redeemInput = document.getElementById("classicRedeemCodeInput");
    const apiConfigModule = document.getElementById("classicApiConfigModule");
    const passwordTitle = document.getElementById("classicPasswordCardTitle");
    const passwordHint = document.getElementById("classicPasswordCardHint");
    const currentPasswordRow = document.getElementById("classicCurrentPasswordRow");
    const passwordSubmitBtn = document.getElementById("classicPasswordSubmitBtn");
    const passwordToggleBtn = document.getElementById("classicPasswordToggleBtn");
    const passwordPanelBody = document.getElementById("classicPasswordPanelBody");
    const rechargedEl = document.getElementById("classicAuthRecharged");
    const roleBadge = document.getElementById("classicAuthRoleBadge");
    const roleTextEl = document.getElementById("classicAuthRoleText");
    const userIdEl = document.getElementById("classicAuthUserId");
    const lastLoginEl = document.getElementById("classicAuthLastLogin");
    const adminManageCard = document.getElementById("classicAdminManageCard");
    const user = bridgeAuthState.user;
    const account = bridgeAuthState.account;

    if (loggedOut) loggedOut.style.display = user ? "none" : "block";
    if (loggedIn) loggedIn.style.display = user ? "block" : "none";
    if (apiConfigModule) apiConfigModule.style.display = user ? "none" : "block";
    renderAuthMode();

    if (user) {
      const nameEl = document.getElementById("classicAuthUserName");
      const metaEl = document.getElementById("classicAuthUserMeta");
      const remainEl = document.getElementById("classicAuthRemain");
      const spentEl = document.getElementById("classicAuthSpent");
      if (nameEl) nameEl.textContent = user.displayName || user.email || "已登录用户";
      if (metaEl) {
        metaEl.textContent = user.email || "-";
      }
      if (remainEl) remainEl.textContent = `${formatPointValue(account?.points || 0)} 🪙`;
      if (spentEl) spentEl.textContent = `${formatPointValue(account?.totalSpent || 0)} 🪙`;
      if (rechargedEl) rechargedEl.textContent = `${formatPointValue(account?.totalRecharged || 0)} 🪙`;
      const roleText = user.isSuperAdmin ? "超级管理员" : user.isAdmin ? "管理员" : "普通用户";
      if (roleTextEl) roleTextEl.textContent = `角色：${roleText}`;
      if (userIdEl) userIdEl.textContent = `用户 ID：${user.userId || "-"}`;
      if (lastLoginEl) {
        lastLoginEl.textContent = `最近登录：${user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : "首次登录"}`;
      }
      if (roleBadge) {
        roleBadge.textContent = roleText;
        roleBadge.style.display = user.isAdmin || user.isSuperAdmin ? "inline-flex" : "none";
        roleBadge.classList.toggle("is-super", Boolean(user.isSuperAdmin));
      }
      if (adminEntry) {
        adminEntry.style.display = user.isAdmin || user.isSuperAdmin ? "inline-flex" : "none";
      }
      if (adminManageCard) {
        adminManageCard.style.display = user.isAdmin || user.isSuperAdmin ? "block" : "none";
      }
      if (passwordTitle) {
        passwordTitle.textContent = user.passwordConfigured ? "修改密码" : "设置密码";
      }
      if (passwordHint) {
        passwordHint.textContent = user.passwordConfigured
          ? "输入当前密码后即可更新。修改成功后，新密码会立即生效。"
          : "当前账号还没有密码。设置完成后，以后可以直接使用邮箱和密码登录。";
      }
      if (currentPasswordRow) {
        currentPasswordRow.style.display = user.passwordConfigured ? "block" : "none";
      }
      if (passwordSubmitBtn) {
        passwordSubmitBtn.innerHTML = user.passwordConfigured
          ? '<span style="font-size: 16px">🔐</span> 修改密码'
          : '<span style="font-size: 16px">🔐</span> 设置密码';
      }
      if (passwordToggleBtn) {
        passwordToggleBtn.innerHTML = bridgeAuthState.passwordPanelOpen
          ? '<span style="font-size: 16px">🔒</span> 收起'
          : user.passwordConfigured
            ? '<span style="font-size: 16px">🔐</span> 修改密码'
            : '<span style="font-size: 16px">🔐</span> 设置密码';
      }
      if (passwordPanelBody) {
        passwordPanelBody.classList.toggle("is-open", Boolean(bridgeAuthState.passwordPanelOpen));
      }
      if (redeemInput && redeemInput.value && bridgeAuthState.redeemedCode?.code) {
        redeemInput.value = "";
      }
      applyAccountSummaryToProfile(account);
    } else {
      bridgeAuthState.passwordPanelOpen = false;
      if (adminEntry) adminEntry.style.display = "none";
      if (adminManageCard) adminManageCard.style.display = "none";
      if (redeemInput) redeemInput.value = "";
      setClassicRedeemStatus("");
      applyAccountSummaryToProfile(null);
      ["classicCurrentPassword", "classicNewPassword", "classicConfirmPassword"].forEach((id) => {
        const field = document.getElementById(id);
        if (field) field.value = "";
      });
      if (rechargedEl) rechargedEl.textContent = "0 🪙";
      if (roleBadge) {
        roleBadge.style.display = "none";
        roleBadge.classList.remove("is-super");
      }
      if (roleTextEl) roleTextEl.textContent = "角色：-";
      if (userIdEl) userIdEl.textContent = "用户 ID：-";
      if (lastLoginEl) lastLoginEl.textContent = "最近登录：-";
      if (passwordPanelBody) {
        passwordPanelBody.classList.remove("is-open");
      }
      if (passwordToggleBtn) {
        passwordToggleBtn.innerHTML = '<span style="font-size: 16px">🔐</span> 修改密码';
      }
    }
    renderClassicRedeemResult();
    renderClassicLedger();
  };
  toggleClassicPasswordPanel = function (nextState) {
    if (!isSessionAuthenticated()) {
      showAuthStatus("请先登录后再修改密码", "error");
      switchTab("profile");
      return;
    }
    if (typeof nextState === "boolean") {
      bridgeAuthState.passwordPanelOpen = nextState;
    } else {
      bridgeAuthState.passwordPanelOpen = !bridgeAuthState.passwordPanelOpen;
    }
    renderAuthState();
  };
  const renderCatalogUi = () => {
    renderModelMenu();
    renderLineMenu();
    renderSizeMenu();
    const panel = document.getElementById('mj9Settings');
    const mode = document.getElementById('mj9Mode');
    if (panel && mode) {
      const route = getCurrentRoute();
      panel.hidden = getCurrentModel()?.id !== 'midjourney-v9';
      const hd = route?.mj9Prices?.hd;
      mode.options[0].textContent = '标准 · ' + (route?.pointCost || 0) + ' 金币 / 组';
      mode.options[1].textContent = hd ? 'HD · ' + hd + ' 金币 / 组' : 'HD · 未开放';
      mode.options[1].disabled = !hd;
      if (!hd || panel.hidden) mode.value = 'standard';
    }
    const isMidjourney = /^midjourney-/i.test(String(getCurrentModel()?.id || ''));
    const qtyPill = document.getElementById('qtyPill');
    if (qtyPill) {
      qtyPill.querySelectorAll('.dropdown-item').forEach(item => {
        const count = Number(item.getAttribute('data-value') || 1);
        item.textContent = isMidjourney ? `${count} 组（${count * 4} 张）` : `${count} 张`;
      });
      const quantityLabel = qtyPill.querySelector('.trigger-label');
      const count = Number(qtyPill.getAttribute('data-selected-value') || 1);
      if (quantityLabel) quantityLabel.textContent = isMidjourney ? `${count} 组（${count * 4} 张）` : `${count} 张`;
    }
    updateRatioAvailabilityForModel();
    updateCatalogQuantity();
    updateBrandHeader();
    if (typeof window.updateClassicRefUploadHint === "function") {
      window.updateClassicRefUploadHint();
    }
    if (typeof window.updateClassicGptSettingsUi === "function") {
      window.updateClassicGptSettingsUi();
    }
    window.syncClassicTransferToggle?.();
    syncClassicPriceUi();
  };
  window.refreshClassicCatalogUi = renderCatalogUi;
  const loadClassicCatalogs = async () => {
    const [modelsData, routesData] = await Promise.all([
      fetchJson("/image-models/catalog", {
        headers: {
          "Content-Type": "application/json",
        },
      }),
      fetchJson("/image-routes/catalog", {
        headers: {
          "Content-Type": "application/json",
        },
      }),
    ]);

    const fetchedModels = (Array.isArray(modelsData.models) ? modelsData.models : [])
      .map(normalizeModel)
      .filter((model) => model.id && model.isActive !== false);
    const allowedRouteFamilies = new Set(
      fetchedModels
        .map((model) => String(model.routeFamily || model.modelFamily || model.id || "").trim())
        .filter(Boolean),
    );
    const fetchedDefaultModelId = String(modelsData.defaultModelId || "").trim();
    bridgeModelCatalog = {
      defaultModelId: fetchedModels.some((model) => model.id === fetchedDefaultModelId)
        ? fetchedDefaultModelId
        : fetchedModels[0]?.id || "nano-banana",
      models: fetchedModels,
    };
    bridgeRouteCatalog = {
      defaultRouteId: String(routesData.defaultRouteId || "").trim(),
      defaultNanoBananaLine: String(routesData.defaultNanoBananaLine || "line1").trim(),
      routes: (Array.isArray(routesData.routes) ? routesData.routes : [])
        .map(normalizeRoute)
        .filter((route) => allowedRouteFamilies.has(route.modelFamily)),
    };

    renderCatalogUi();
  };
  window.refreshClassicCatalogs = loadClassicCatalogs;
  // The route a submission will use; the transfer toggle follows it.
  window.getClassicSubmitRoute = () => getCurrentRoute();
  const loadRegistrationStatus = async () => {
    try {
      bridgeAuthState.registrationStatus = await fetchJson("/auth/registration-status", {
        headers: { "Content-Type": "application/json" },
      });
    } catch (_) {
      bridgeAuthState.registrationStatus = null;
    }
  };
  const showBalanceFromAccount = (account) => {
    if (!account) return;
    if (typeof showBalanceModal === "function") {
      showBalanceModal({
        remaining_points: toPointNumber(account.points || 0, 0),
        used_points: toPointNumber(account.totalSpent || 0, 0),
        total_points: toPointNumber(account.totalRecharged || account.points || 0, 0),
      });
    }
  };
  switchClassicAuthMode = function (mode) {
    const nextMode = mode === "register" || mode === "forgot" ? mode : "login";
    localStorage.setItem(CLASSIC_AUTH_MODE_KEY, nextMode);
    renderAuthMode();
    clearAuthStatus();
  };
  refreshClassicSession = async function (showToast = false) {
    const token = getStoredSessionToken();
    if (!token) {
      bridgeAuthState.user = null;
      window.setClassicImageJobOwner?.('');
      bridgeAuthState.account = null;
      bridgeAuthState.ledger = null;
      bridgeAuthState.redeemedCode = null;
      renderAuthState();
      renderCatalogUi();
      updateApiGuidePrompt();
      void loadHistory();
      void restorePendingTasks();
      if (showToast) showSoftToast("当前未登录");
      return null;
    }

    try {
      const sessionData = await fetchJson("/auth/session", {
        headers: {
          "Content-Type": "application/json",
          ...buildSessionHeaders(),
        },
      });
      if (token !== getStoredSessionToken()) return null;
      bridgeAuthState.user = sessionData.user || null;
      confirmClassicImageOwner(bridgeAuthState.user?.userId || '', token);

      const accountData = await fetchJson("/account/me?ledgerPage=1&ledgerPageSize=20", {
        headers: {
          "Content-Type": "application/json",
          ...buildSessionHeaders(),
        },
      });
      if (token !== getStoredSessionToken()) return null;
      bridgeAuthState.account = accountData.account || null;
      bridgeAuthState.ledger = accountData.ledger || null;
      bridgeAuthState.redeemedCode = accountData.redeemedCode || null;
      renderAuthState();
      renderCatalogUi();
      updateApiGuidePrompt();
      void loadHistory();
      void restorePendingTasks();
      if (showToast) showSoftToast("账户状态已同步");
      return accountData;
    } catch (error) {
      console.warn("[Classic Bridge] refresh session failed:", error);
      if (token !== getStoredSessionToken()) return null;
      // A temporary network failure must not erase the session or abandon its jobs.
      if (window.ClassicImageJobs?.transient(error)) {
        restoreConfirmedClassicOwner();
        return null;
      }
      clearStoredSessionToken();
      window.setClassicImageJobOwner?.('');
      bridgeAuthState.user = null;
      bridgeAuthState.account = null;
      bridgeAuthState.ledger = null;
      bridgeAuthState.redeemedCode = null;
      renderAuthState();
      renderCatalogUi();
      updateApiGuidePrompt();
      void loadHistory();
      void restorePendingTasks();
      if (showToast) showSoftToast("登录状态已失效，请重新登录");
      return null;
    }
  };
  requestClassicPasswordResetCode = async function () {
    const email = String(document.getElementById("classicAuthEmail")?.value || "").trim();
    const requestBtn = document.getElementById("classicAuthSendResetCodeBtn");
    const originalHtml = requestBtn?.innerHTML || "";

    if (!email) {
      showAuthStatus("请输入邮箱地址", "error");
      return;
    }

    clearAuthStatus();
    if (requestBtn) {
      requestBtn.disabled = true;
      requestBtn.innerHTML = '<span style="font-size: 16px">⏳</span> 发送中...';
    }

    try {
      const response = await fetchJson("/auth/password/forgot", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email }),
      });
      showAuthStatus("重置验证码已发送，请检查邮箱", "success");
      if (response.previewCode) {
        showSoftToast(`开发模式验证码：${response.previewCode}`);
      }
    } catch (error) {
      console.error("[Classic Bridge] password reset code request failed:", error);
      showAuthStatus(error?.message || "发送重置验证码失败，请稍后再试", "error");
    } finally {
      if (requestBtn) {
        requestBtn.disabled = false;
        requestBtn.innerHTML = originalHtml;
      }
    }
  };
  submitClassicAuth = async function () {
    const mode = String(localStorage.getItem(CLASSIC_AUTH_MODE_KEY) || "login").trim();
    const email = String(document.getElementById("classicAuthEmail")?.value || "").trim();
    const password = String(document.getElementById("classicAuthPassword")?.value || "");
    const displayName = String(document.getElementById("classicAuthDisplayName")?.value || "").trim();
    const resetCode = String(document.getElementById("classicAuthResetCode")?.value || "").trim();
    const resetPassword = String(document.getElementById("classicAuthResetPassword")?.value || "");
    const resetConfirmPassword = String(document.getElementById("classicAuthResetConfirmPassword")?.value || "");
    const submitBtn = document.getElementById("classicAuthSubmitBtn");
    const originalHtml = submitBtn?.innerHTML || "";
    if (!email) {
      showAuthStatus("请输入邮箱地址", "error");
      return;
    }
    if (mode === "register" && !displayName) {
      showAuthStatus("注册时请填写显示名称", "error");
      return;
    }
    if ((mode === "login" || mode === "register") && !password) {
      showAuthStatus("请输入密码", "error");
      return;
    }
    if (mode === "forgot") {
      if (!resetCode) {
        showAuthStatus("请输入重置验证码", "error");
        return;
      }
      if (!resetPassword) {
        showAuthStatus("请输入新密码", "error");
        return;
      }
      if (resetPassword !== resetConfirmPassword) {
        showAuthStatus("两次输入的新密码不一致", "error");
        return;
      }
      const passwordInput = document.getElementById("classicAuthPassword");
      if (passwordInput) {
        passwordInput.value = resetPassword;
      }
    }

    if (!email) {
      showAuthStatus("请输入邮箱地址", "error");
      return;
    }
    if (!password) {
      showAuthStatus("请输入密码", "error");
      return;
    }
    if (mode === "register" && !displayName) {
      showAuthStatus("注册时请填写显示名称", "error");
      return;
    }

    clearAuthStatus();
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span style="font-size: 16px">⏳</span> 提交中...';
    }

    try {
      const endpoint =
        mode === "register"
          ? "/auth/register"
          : mode === "forgot"
            ? "/auth/password/reset"
            : "/auth/login/password";
      const payload =
        mode === "register"
          ? { email, password, displayName }
          : mode === "forgot"
            ? { email, code: resetCode, password: resetPassword }
            : { email, password };

      const response = await fetchJson(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      setStoredSessionToken(response.sessionToken || "");
      bridgeAuthState.user = response.user || null;
      showAuthStatus(mode === "register" ? "注册成功，正在同步账户..." : "登录成功，正在同步账户...", "success");
      await refreshClassicSession(false);
      switchTab("create");
      showSoftToast(mode === "register" ? "注册成功，已进入经典版创作界面" : "登录成功");
    } catch (error) {
      console.error("[Classic Bridge] auth submit failed:", error);
      showAuthStatus(error?.message || "登录失败，请稍后重试", "error");
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalHtml;
      }
    }
  };
  submitClassicPasswordChange = async function () {
    if (!isSessionAuthenticated()) {
      showAuthStatus("请先登录后再修改密码", "error");
      switchTab("profile");
      return;
    }

    const user = bridgeAuthState.user;
    const currentPassword = String(document.getElementById("classicCurrentPassword")?.value || "");
    const newPassword = String(document.getElementById("classicNewPassword")?.value || "");
    const confirmPassword = String(document.getElementById("classicConfirmPassword")?.value || "");
    const submitBtn = document.getElementById("classicPasswordSubmitBtn");
    const originalHtml = submitBtn?.innerHTML || "";

    if (user?.passwordConfigured && !currentPassword) {
      showAuthStatus("请输入当前密码", "error");
      return;
    }
    if (!newPassword) {
      showAuthStatus("请输入新密码", "error");
      return;
    }
    if (newPassword !== confirmPassword) {
      showAuthStatus("两次输入的新密码不一致", "error");
      return;
    }

    clearAuthStatus();
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span style="font-size: 16px">⏳</span> 保存中...';
    }

    try {
      const response = await fetchJson(
        user?.passwordConfigured ? "/auth/password/change" : "/auth/password",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...buildSessionHeaders(),
          },
          body: JSON.stringify(
            user?.passwordConfigured
              ? { currentPassword, newPassword }
              : { password: newPassword },
          ),
        },
      );

      bridgeAuthState.user = response.user || bridgeAuthState.user;
      bridgeAuthState.passwordPanelOpen = false;
      ["classicCurrentPassword", "classicNewPassword", "classicConfirmPassword"].forEach((id) => {
        const field = document.getElementById(id);
        if (field) field.value = "";
      });
      renderAuthState();
      showAuthStatus(user?.passwordConfigured ? "密码修改成功" : "密码设置成功", "success");
      showSoftToast(user?.passwordConfigured ? "密码修改成功" : "密码设置成功");
    } catch (error) {
      console.error("[Classic Bridge] password change failed:", error);
      showAuthStatus(error?.message || "密码保存失败，请稍后重试", "error");
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalHtml;
      }
    }
  };
  logoutClassicSession = async function () {
    try {
      const token = getStoredSessionToken();
      if (token) {
        await fetch(`${cleanUrl(API_BASE_URL)}/auth/logout`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...buildSessionHeaders(),
          },
        }).catch(() => null);
      }
    } finally {
      clearStoredSessionToken();
      bridgeAuthState.user = null;
      bridgeAuthState.account = null;
      bridgeAuthState.ledger = null;
      bridgeAuthState.redeemedCode = null;
      renderAuthState();
      renderCatalogUi();
      updateApiGuidePrompt();
      void loadHistory();
      void restorePendingTasks();
      showSoftToast("已退出登录");
    }
  };
  redeemClassicCode = async function () {
    if (!isSessionAuthenticated()) {
      setClassicRedeemStatus("请先登录后再兑换点数", "error");
      switchTab("profile");
      return;
    }

    const input = document.getElementById("classicRedeemCodeInput");
    const submitBtn = document.getElementById("classicRedeemSubmitBtn");
    const code = String(input?.value || "").trim();
    const originalHtml = submitBtn?.innerHTML || "";

    if (!code) {
      setClassicRedeemStatus("请输入兑换码", "error");
      return;
    }

    setClassicRedeemStatus("");
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span style="font-size: 16px">⏳</span> 兑换中...';
    }

    try {
      const response = await fetchJson("/account/redeem", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...buildSessionHeaders(),
        },
        body: JSON.stringify({
          code,
          ledgerPage: 1,
          ledgerPageSize: 20,
        }),
      });

      bridgeAuthState.account = response.account || null;
      bridgeAuthState.ledger = response.ledger || null;
      bridgeAuthState.redeemedCode = response.redeemedCode || null;
      renderAuthState();
      if (input) input.value = "";
      setClassicRedeemStatus(
        `兑换成功，已到账 ${formatPointValue(response.redeemedCode?.points || 0)} 点`,
        "success",
      );
      showSoftToast(`兑换成功，已到账 ${formatPointValue(response.redeemedCode?.points || 0)} 点`);
    } catch (error) {
      console.error("[Classic Bridge] redeem code failed:", error);
      setClassicRedeemStatus(error?.message || "兑换失败，请稍后重试", "error");
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = originalHtml;
      }
    }
  };
  updateModelUI = function () {
    renderCatalogUi();
  };
  updateApiGuidePrompt = function (force = false) {
    if (isSessionAuthenticated() || getStoredApiKey()) {
      if (typeof setApiGuideAutoPromptDismissed === "function") {
        setApiGuideAutoPromptDismissed(false);
      }
      if (typeof closeApiGuideModal === "function") closeApiGuideModal({ rememberDismiss: false });
      return;
    }
    if (!force && typeof isApiGuideAutoPromptDismissed === "function" && isApiGuideAutoPromptDismissed()) {
      return;
    }
    if (typeof showApiGuideModal !== "function") return;
    showApiGuideModal({
      title: "先登录或输入旧 API Key",
      desc: "经典版现在已经接入主站账户系统。登录后可使用全部模型；如果你仍想沿用旧 Key，也可以在“我的”页保存后使用兼容线路。",
      primaryText: "去账户中心",
      secondaryText: "稍后",
      action: "custom",
      autoPrompt: true,
      onPrimary: () => {
        switchTab("profile");
        const emailInput = document.getElementById("classicAuthEmail");
        if (emailInput) emailInput.focus();
        if (typeof closeApiGuideModal === "function") closeApiGuideModal({ rememberDismiss: true });
      },
    });
  };
  checkBalance = async function () {
    const apiKey = getStoredApiKey();
    const btn = document.getElementById("checkBalanceBtn");
    const originalText = btn?.innerHTML || "";

    if (!apiKey && !isSessionAuthenticated()) {
      showApiGuideModal({
        title: "请先登录或输入旧 API Key",
        desc: "登录后可以查看站内点数；若你仍想查询旧 Key 的额度，请先在下方保存 API Key。",
        primaryText: "去账户中心",
        secondaryText: "稍后",
        action: "custom",
        onPrimary: () => {
          switchTab("profile");
          const emailInput = document.getElementById("classicAuthEmail");
          const keyInput = document.getElementById("apiKey");
          if (emailInput) emailInput.focus();
          else if (keyInput) keyInput.focus();
          closeApiGuideModal();
        },
      });
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerText = "查询中...";
      btn.style.opacity = "0.7";
    }

    try {
      if (isSessionAuthenticated()) {
        const accountData = await refreshClassicSession(false);
        if (!accountData?.account) {
          throw new Error("Unable to read the current account balance");
        }
        showBalanceFromAccount(accountData.account);
      } else if (apiKey) {
        const response = await fetch(`/api/balance/info`, {
          headers: {
            "Content-Type": "application/json",
            ...buildApiKeyHeaders(apiKey),
          },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(data?.error || data?.message || "API 请求失败");
        }
        showBalanceModal(data);
      } else {
        const accountData = await refreshClassicSession(false);
        if (!accountData?.account) {
          throw new Error("无法读取当前账户点数");
        }
        showBalanceFromAccount(accountData.account);
      }
    } catch (error) {
      console.error("[Classic Bridge] check balance failed:", error);
      showApiGuideModal({
        title: "查询失败",
        desc: error?.message || "查询失败，请稍后重试",
        primaryText: "我知道了",
        showSecondary: false,
        action: "close",
      });
    } finally {
      if (btn) {
        btn.innerHTML = originalText;
        btn.disabled = false;
        btn.style.opacity = "1";
      }
    }
  };
  saveApiKeyAndBack = function () {
    const keyInput = document.getElementById("apiKey");
    const cleanedKey = sanitizeApiKey(keyInput?.value || "");
    if (keyInput && keyInput.value !== cleanedKey) keyInput.value = cleanedKey;
    setStoredApiKey(cleanedKey);
    if (typeof setApiGuideAutoPromptDismissed === "function") {
      setApiGuideAutoPromptDismissed(false);
    }
    renderCatalogUi();
    updateApiGuidePrompt();
    switchTab("create");
    showApiGuideModal({
      title: cleanedKey ? "保存成功" : "已清空旧 Key",
      desc: cleanedKey
        ? "旧 API Key 已保存。系统会优先展示可兼容这把 Key 的线路。"
        : "旧 API Key 已清空。你现在可以改用登录账户和站内点数。",
      primaryText: "返回创作",
      showSecondary: false,
      action: "close",
    });
  };
  const shouldUseDirectApiKeyForRoute = (route, apiKey) =>
    !isSessionAuthenticated() && route?.allowUserApiKeyWithoutLogin === true && Boolean(apiKey);
  const buildGenerateHeaders = (route, apiKey) => {
    if (isSessionAuthenticated()) {
      return {
        "Content-Type": "application/json",
        ...buildSessionHeaders(),
      };
    }

    if (shouldUseDirectApiKeyForRoute(route, apiKey)) {
      return {
        "Content-Type": "application/json",
        ...buildApiKeyHeaders(apiKey),
      };
    }

    return {
      "Content-Type": "application/json",
    };
  };
  const extractImmediateImageUrls = (payload) => {
    const directUrls = [];
    const isUsableImageUrl = (value) => {
      const text = String(value || "").trim();
      return /^https?:\/\//i.test(text) || /^data:image\//i.test(text) || text.startsWith("/");
    };
    const pushUrl = (value) => {
      if (typeof value === "string" && isUsableImageUrl(value)) {
        directUrls.push(value.trim());
      }
    };
    pushUrl(payload?.url);
    pushUrl(payload?.image_url);
    if (Array.isArray(payload?.images)) {
      payload.images.forEach(pushUrl);
    }
    if (Array.isArray(payload?.data)) {
      payload.data.forEach((item) => {
        pushUrl(item?.url);
        pushUrl(item?.image_url);
      });
    }
    if (typeof findAllUrlsInObject === "function") {
      findAllUrlsInObject(payload, directUrls);
    }
    return Array.from(new Set(directUrls.filter(Boolean)));
  };
  const fetchGenerationRecords = async ({
    mediaType = "all",
    status = "all",
    page = 1,
    pageSize = HISTORY_INITIAL_PAGE_SIZE,
    sinceCreatedAt = "",
    sinceId = "",
    taskIds = [],
  } = {}) => {
    const params = new URLSearchParams();
    params.set("mediaType", String(mediaType || "all"));
    params.set("status", String(status || "all"));
    params.set("page", String(page || 1));
    params.set("pageSize", String(pageSize || HISTORY_INITIAL_PAGE_SIZE));
    if (sinceCreatedAt) params.set("sinceCreatedAt", String(sinceCreatedAt));
    if (sinceId) params.set("sinceId", String(sinceId));
    if (taskIds.length) params.set("taskIds", taskIds.slice(0, 100).join(','));
    return fetchJson(`/generation-records?${params.toString()}`, {
      headers: {
        "Content-Type": "application/json",
        ...buildSessionHeaders(),
      },
    });
  };
  const deleteGenerationRecords = async ({ mediaType = "all" } = {}) =>
    fetchJson(`/generation-records?mediaType=${encodeURIComponent(mediaType)}`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        ...buildSessionHeaders(),
      },
    });
  const expandRemoteHistoryRecords = (records = [], ownerId = String(window.classicImageJobOwner || "")) => {
    const outputs = [];
    for (const record of records) {
      const originals = Array.isArray(record.resultUrls) ? record.resultUrls : record.fullUrl ? [record.fullUrl] : [];
      const urls = originals.length ? originals : Array.from({ length: Math.max(1, record.meta?.previewUrls?.length || record.previewUrls?.length || 0) }, () => '');
      const jobId = String(record.jobId || record.meta?.imageJobId || record.taskId || record.id || "");
      const owner = String(record.ownerId || ownerId);
      urls.forEach((fullUrl, slot) => {
        if (typeof fullUrl !== "string") return;
        const outputIndex = record.outputIndex !== undefined && urls.length === 1 ? Number(record.outputIndex) : slot;
        const assetId = owner && jobId ? window.ImageResultStore?.resultId(owner, jobId, outputIndex) || `${owner}:${jobId}:${outputIndex}` : "";
        const completedAt = record.completedAt || record.completed_at || record.createdAt || record.created_at;
        const completedMs = new Date(record.completedAt || record.completed_at || 0).getTime();
        outputs.push(normalizeHistoryRecord({ ...record, id: assetId || record.id, ownerId: owner, jobId, outputIndex, assetId,
          fullUrl, previewUrl: record.previewUrls?.[slot] || record.meta?.previewUrls?.[slot] || (slot === 0 || urls.length === 1 ? record.previewUrl || record.preview_url : "") || getClassicLine4ThumbUrl(fullUrl) || fullUrl,
          createdAt: record.createdAt || record.created_at, completedAt,
          storageStatus: record.storageStatus || record.storage_status || record.meta?.storageStatus || "",
          cloudExpiresAt: record.cloudExpiresAt || (completedMs > 0 ? completedMs + 4 * 60 * 60 * 1000 : 0),
          allowLegacyAssociation: Boolean(fullUrl), autoDownloadEligible: false,
        }));
      });
    }
    return outputs.filter(Boolean);
  };
  const dedupeHistoryRecords = (records = []) => {
    const seen = new Set();
    return records.filter(record => {
      const key = String(record.assetId || record.meta?.imageJobId || record.jobId || record.taskId || record.id || "");
      if (!key || seen.has(key)) return false;
      seen.add(key); return true;
    }).sort((a, b) => new Date(b.createdAt || b.created_at || 0) - new Date(a.createdAt || a.created_at || 0) || Number(a.outputIndex || 0) - Number(b.outputIndex || 0) || String(a.id || "").localeCompare(String(b.id || "")));
  };
  const getHistoryCursorFromRecords = (records = []) => {
    const first = Array.isArray(records) ? records[0] : null;
    return {
      sinceCreatedAt: String(first?.createdAt || "").trim(),
      sinceId: String(first?.id || "").trim(),
    };
  };
  const isHistoryTabVisible = () => {
    const historyTab = document.getElementById("tab-gallery");
    return Boolean(historyTab && historyTab.classList.contains("active"));
  };
  const scheduleRemoteHistoryRefresh = () => {
    if (!isSessionAuthenticated()) return;
    if (!isHistoryTabVisible()) return;
    if (historyRefreshTimer) return;

    historyRefreshTimer = window.setTimeout(async () => {
      historyRefreshTimer = null;
      if (!isSessionAuthenticated() || !isHistoryTabVisible()) return;
      const elapsed = Date.now() - lastHistoryRefreshAt;
      if (elapsed < HISTORY_REFRESH_MIN_INTERVAL_MS) {
        scheduleRemoteHistoryRefresh();
        return;
      }
      await loadHistory({ incremental: true, force: false });
    }, HISTORY_REFRESH_DEBOUNCE_MS);
  };
  const formatHistoryClock = (isoString) => {
    if (!isoString) return "";
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return "";
    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  };
  const readLocalClassicHistoryRecords = async (ownerId = String(window.classicImageJobOwner || "")) => {
    try {
      if (typeof migrateLocalStorageHistoryToIndexedDB === "function") await migrateLocalStorageHistoryToIndexedDB();
      return typeof readHistoryRecordsFromDB === "function" ? await readHistoryRecordsFromDB({ ownerId }) : [];
    } catch (_) { return []; }
  };
  const mergeRemoteAndLocalHistoryRecords = async (records = [], ownerId = String(window.classicImageJobOwner || "")) => {
    const local = await readLocalClassicHistoryRecords(ownerId);
    const localById = new Map(local.map(record => [record.assetId || record.id, record]));
    const remote = expandRemoteHistoryRecords(records, ownerId).map(record => {
      const previous = localById.get(record.assetId || record.id);
      if (!previous) return record;
      return { ...previous, ...record, createdAt: previous.createdAt, completedAt: previous.completedAt,
        time: previous.time, legacyId: previous.legacyId, ownerId: previous.ownerId,
        jobId: previous.jobId, outputIndex: previous.outputIndex, assetId: previous.assetId || record.assetId };
    });
    return dedupeHistoryRecords([...remote, ...local]);
  };
  const renderRemoteHistoryGrid = async (records = [], options = {}) => {
    const ownerId = String(options.ownerId ?? window.classicImageJobOwner ?? "");
    const merged = await mergeRemoteAndLocalHistoryRecords(records, ownerId);
    if (ownerId !== String(window.classicImageJobOwner || "") || (options.isCurrent && !options.isCurrent())) return;
    renderClassicHistoryRecords(merged, { hasMore: remoteHistoryNextPage <= remoteHistoryTotalPages, loadMore: () => loadHistory({ older: true, force: false }) });
    return merged;
  };
  const persistRemoteSuccessRecordsToLocalHistory = async (records = [], options = {}) => {
    if (typeof writeHistoryRecordsToDB !== "function") return [];
    const ownerId = String(options.ownerId ?? window.classicImageJobOwner ?? "");
    const successes = records.filter(record => String(record.status || "").toUpperCase() === "SUCCESS");
    const expanded = expandRemoteHistoryRecords(successes, ownerId).map(record => ({ ...record, autoDownloadEligible: options.autoDownloadEligible === true }));
    if (!expanded.length || (options.isCurrent && !options.isCurrent())) return [];
    try {
      const saved = await writeHistoryRecordsToDB(expanded, { ownerId, isCurrent: options.isCurrent });
      if (ownerId !== String(window.classicImageJobOwner || "") || (options.isCurrent && !options.isCurrent())) return [];
      const ids = new Set(expanded.map(record => record.id));
      const updated = saved.filter(record => ids.has(record.id));
      updated.forEach(record => {
        const operation = options.autoDownloadEligible === true
          ? window.cacheClassicResult?.(record) : window.ClassicResultAssets?.registerResult(record);
        if (operation) void operation.catch(error => console.warn("[Classic Bridge] result cache metadata failed:", error));
      });
      return updated;
    } catch (error) { console.warn("[Classic Bridge] persist remote history locally failed:", error); return []; }
  };
  const renderRemotePendingTasks = (records = []) => {
    const grid = document.getElementById("pendingTasksGrid");
    const container = document.getElementById("pendingTasksContainer");
    if (!grid || !container) return;

    grid.innerHTML = "";

    const tasks = (Array.isArray(records) ? records : []).filter((record) => record?.taskId);
    if (tasks.length === 0) {
      container.style.display = "none";
      return;
    }

    container.style.display = "block";
    tasks.forEach((record, index) => {
      addPendingTaskToGallery(record.taskId, index + 1);
    });
  };
  const legacySaveToHistory =
    typeof saveToHistory === "function" ? saveToHistory.bind(window) : null;
  const legacyClearHistory =
    typeof clearHistory === "function" ? clearHistory.bind(window) : null;
  const legacyLoadHistory =
    typeof loadHistory === "function" ? loadHistory.bind(window) : null;
  const legacySavePendingTask =
    typeof savePendingTask === "function" ? savePendingTask.bind(window) : null;
  const legacyRemovePendingTask =
    typeof removePendingTask === "function" ? removePendingTask.bind(window) : null;
  const legacyRestorePendingTasks =
    typeof restorePendingTasks === "function" ? restorePendingTasks.bind(window) : null;
  const legacySwitchTab =
    typeof switchTab === "function" ? switchTab.bind(window) : null;

  if (legacySwitchTab) {
    switchTab = function (tabName) {
      legacySwitchTab(tabName);
      if (String(tabName || "").trim().toLowerCase() === "gallery") {
        void loadHistory();
      }
    };
  }

  saveToHistory = function (url, promptText = "", previewUrl = "", metadata = {}) {
    return legacySaveToHistory ? legacySaveToHistory(url, promptText, previewUrl, metadata) : undefined;
  };

  clearHistory = function () {
    const session = getStoredSessionToken();
    const ownerId = String(window.classicImageJobOwner || "");
    if (!session) return legacyClearHistory ? legacyClearHistory() : undefined;
    if (historyClearInFlight) return historyClearInFlight.promise;
    const isCurrent = () => session === getStoredSessionToken() && ownerId === String(window.classicImageJobOwner || "");
    showApiGuideModal({
      title: "清空历史记录？",
      desc: "确定清空当前账号的图片历史记录吗？账号图片历史与画布共用，此操作不可撤销，已下载文件和本地原图缓存会保留。",
      primaryText: "确认清空", secondaryText: "取消", action: "custom",
      onPrimary: () => {
        if (!isCurrent()) { closeApiGuideModal(); return; }
        if (historyClearInFlight) return historyClearInFlight.promise;
        const entry = { session, ownerId, promise: null };
        historyClearInFlight = entry;
        historyRequestGeneration++; historyClearGeneration++; historyLoadInFlight = null;
        if (historyRefreshTimer) { window.clearTimeout(historyRefreshTimer); historyRefreshTimer = null; }
        assetFinalizationPollers.forEach(poller => poller.stop());
        entry.promise = (async () => {
          try {
            // Delete the authoritative account rows before clearing any visible
            // or local records. A failed request must remain retryable.
            await deleteGenerationRecords({ mediaType: "image" });
            if (!isCurrent()) return;
            await writeHistoryRecordsToDB([], { replace: true, ownerId, isCurrent });
            if (!isCurrent()) return;
            remoteHistoryRecordsCache = []; remoteHistoryCursor = { sinceCreatedAt: "", sinceId: "" };
            remoteHistoryNextPage = 1; remoteHistoryTotalPages = 0; lastHistoryRefreshAt = 0;
            historyCacheSession = `${session}:${ownerId}`;
            clearHistoryObjectUrlRefs();
            renderClassicHistoryRecords([], { hasMore: false });
            closeApiGuideModal();
          } catch (error) {
            console.warn("[Classic Bridge] clear account history failed:", error);
            if (isCurrent()) showApiGuideModal({ title: "清空失败", desc: error?.message || "请稍后重试，历史记录尚未清空",
              primaryText: "我知道了", showSecondary: false, action: "close" });
          } finally { if (historyClearInFlight === entry) historyClearInFlight = null; }
        })();
        return entry.promise;
      },
    });
  };

  loadHistory = async function (options = {}) {
    const session = getStoredSessionToken();
    const ownerId = String(window.classicImageJobOwner || "");
    if (historyClearInFlight?.session === session && historyClearInFlight.ownerId === ownerId) return remoteHistoryRecordsCache;
    if (historyLoadInFlight?.session === session && historyLoadInFlight.ownerId === ownerId) return historyLoadInFlight.promise;
    if (historyCacheSession !== `${session}:${ownerId}`) {
      remoteHistoryRecordsCache = []; remoteHistoryCursor = { sinceCreatedAt: "", sinceId: "" };
      remoteHistoryNextPage = 1; remoteHistoryTotalPages = 1; historyCacheSession = `${session}:${ownerId}`;
    }
    const generation = ++historyRequestGeneration;
    const isCurrent = () => session === getStoredSessionToken() && ownerId === String(window.classicImageJobOwner || "") && generation === historyRequestGeneration;
    const entry = { session, ownerId, promise: null };
    historyLoadInFlight = entry;
    entry.promise = (async () => {
      // Paint committed local previews before the first network request.
      await renderRemoteHistoryGrid(remoteHistoryRecordsCache, { ownerId, isCurrent });
      if (!isCurrent()) return [];
      if (!isSessionAuthenticated()) return remoteHistoryRecordsCache;
      try {
        const incremental = Boolean(options.incremental) && !options.older;
        const page = options.older ? remoteHistoryNextPage : 1;
        const result = await fetchGenerationRecords({ mediaType: "image", status: "success", page,
          pageSize: getBridgeHistoryPageSize(incremental),
          sinceCreatedAt: incremental ? remoteHistoryCursor.sinceCreatedAt : "",
          sinceId: incremental ? remoteHistoryCursor.sinceId : "",
        });
        if (!isCurrent()) return [];
        const records = Array.isArray(result?.records) ? result.records : [];
        remoteHistoryRecordsCache = dedupeHistoryRecords([...records, ...remoteHistoryRecordsCache]);
        remoteHistoryCursor = getHistoryCursorFromRecords(remoteHistoryRecordsCache);
        if (!incremental) { remoteHistoryNextPage = Number(result.page || page) + 1; remoteHistoryTotalPages = Number(result.totalPages || 1); }
        lastHistoryRefreshAt = Date.now();
        await persistRemoteSuccessRecordsToLocalHistory(records, { ownerId, isCurrent });
        if (!isCurrent()) return [];
        window.reconcileClassicLiveTasksWithGenerationRecords?.(records);
        records.forEach(record => {
          if (record.meta?.imageJobId && String(record.meta?.storageStatus || "").toLowerCase() === "pending") {
            scheduleClassicAssetFinalization(record.meta.imageJobId, { ownerId, session, createdAt: record.createdAt, completedAt: record.completedAt, prompt: record.prompt });
          }
        });
        await renderRemoteHistoryGrid(remoteHistoryRecordsCache, { ownerId, isCurrent });
        return remoteHistoryRecordsCache;
      } catch (error) {
        console.warn("[Classic Bridge] load remote history failed:", error);
        return isCurrent() ? remoteHistoryRecordsCache : [];
      }
    })().finally(() => { if (historyLoadInFlight === entry) historyLoadInFlight = null; });
    return entry.promise;
  };

  savePendingTask = function (taskId, key, size, index, mode = "single", model = "") {
    if (!isSessionAuthenticated()) {
      return legacySavePendingTask
        ? legacySavePendingTask(taskId, key, size, index, mode, model)
        : undefined;
    }
    return undefined;
  };

  removePendingTask = function (taskId) {
    if (!isSessionAuthenticated()) {
      return legacyRemovePendingTask ? legacyRemovePendingTask(taskId) : undefined;
    }
    return undefined;
  };

  const retryMissingClassicResultAssets = async (job, options = {}) => {
    const store = window.ImageResultStore;
    if (!store?.getState || !window.cacheClassicResult) return;
    const ownerId = String(options.ownerId || window.classicImageJobOwner || "");
    const session = options.session ?? getStoredSessionToken();
    const isCurrent = () => session === getStoredSessionToken() && ownerId === String(window.classicImageJobOwner || "");
    const completedAt = new Date(job.completed_at || job.completedAt || options.completedAt || 0).getTime() || 0;
    if (!isCurrent() || options.autoDownloadEligible === false || (completedAt && Date.now() >= completedAt + 4 * 60 * 60 * 1000)) return;
    const jobId = String(job.task_id || job.taskId || job.id || options.jobId || "");
    const images = (job.images || job.results || job.resultUrls || []).filter(url => typeof url === "string");
    for (let outputIndex = 0; outputIndex < images.length; outputIndex++) {
      if (!isCurrent()) return;
      const id = store.resultId(ownerId, jobId, outputIndex);
      const previous = classicAssetRecoveryAttempts.get(id);
      if (previous?.pending || previous?.nextAt > Date.now()) continue;
      const state = await store.getState(id).catch(() => null);
      if (!isCurrent() || (state?.ownerId && state.ownerId !== ownerId)) return;
      if (state?.cloudExpiresAt && state.cloudExpiresAt <= Date.now()) continue;
      const needsDownload = store.getAutoDownloadPreference?.() && !state?.downloadState;
      const skipCache = state?.originalCached || state?.originalCleared || state?.originalCacheError === 'QUOTA' || state?.cacheError === 'QUOTA';
      if (skipCache && !needsDownload) continue;
      const entry = { pending: true, attempts: Number(previous?.attempts || 0) + 1, nextAt: 0 };
      classicAssetRecoveryAttempts.set(id, entry);
      // The existing lifecycle queue owns concurrency and persistent download
      // claims; recovery only reopens work missing after a transient failure.
      try {
        await window.cacheClassicResult({ ownerId, jobId, taskId: jobId, outputIndex, assetId: id, id,
          fullUrl: images[outputIndex], previewUrl: job.preview_urls?.[outputIndex] || (outputIndex === 0 ? job.preview_url || job.previewUrl : '') || '',
          prompt: job.prompt || options.prompt || '', createdAt: job.created_at || job.createdAt || options.createdAt,
          completedAt, cloudExpiresAt: completedAt ? completedAt + 4 * 60 * 60 * 1000 : 0,
          storageStatus: job.storage_status || job.storageStatus || '', autoDownloadEligible: true,
        });
      } catch (error) { console.warn('[Classic Bridge] local original recovery waiting:', error); }
      finally { entry.pending = false; entry.nextAt = Date.now() + Math.min(300000, 30000 * Math.pow(2, Math.min(entry.attempts - 1, 4))); }
      if (classicAssetRecoveryAttempts.size > 500) {
        const oldest = Array.from(classicAssetRecoveryAttempts).find(([, attempt]) => !attempt.pending);
        if (oldest) classicAssetRecoveryAttempts.delete(oldest[0]);
      }
    }
  };

  const applyManagedJobResults = async (job, options = {}) => {
    const ownerId = String(options.ownerId || window.classicImageJobOwner || "");
    const session = options.session ?? getStoredSessionToken();
    if (session !== getStoredSessionToken() || ownerId !== String(window.classicImageJobOwner || "") || (options.isCurrent && !options.isCurrent())) return;
    const jobId = String(job.task_id || job.taskId || job.id || options.jobId || "");
    const requestId = String(job.request_id || job.requestId || job.clientRequestId || "");
    const liveIds = job.clientLiveTaskIds || job.client_live_task_ids || options.liveTaskIds || [];
    const baseId = liveIds[0] || `request-${requestId || jobId}`;
    const images = (job.images || job.results || job.resultUrls || []).filter(url => typeof url === "string");
    const completedAt = new Date(job.completed_at || job.completedAt || options.completedAt || 0).getTime() || 0;
    const createdAt = new Date(job.created_at || job.createdAt || options.createdAt || Date.now()).getTime();
    const signatureKey = `${ownerId}:${jobId}`;
    const signature = JSON.stringify([images, job.preview_url || job.previewUrl, job.preview_urls, job.storage_status || job.storageStatus, completedAt]);
    if (recoveredResultSignatures.get(signatureKey) === signature) {
      void retryMissingClassicResultAssets(job, { ...options, ownerId, session }).catch(error => console.warn('[Classic Bridge] local result recovery deferred:', error));
      return;
    }
    const eligible = options.autoDownloadEligible !== false && (!completedAt || Date.now() - completedAt < 4 * 60 * 60 * 1000);
    await Promise.all(images.map(async (url, outputIndex) => {
      if (options.isCurrent && !options.isCurrent()) return;
      const existing = typeof classicLiveTasks !== "undefined" && classicLiveTasks.find(task => task.ownerId === ownerId && (task.jobId === jobId || task.taskId === jobId) && Number(task.outputIndex || 0) === outputIndex);
      const liveId = existing?.id || liveIds[outputIndex] || (outputIndex ? `${baseId}:output:${outputIndex}` : baseId);
      const meta = { ownerId, jobId, taskId: jobId, clientRequestId: requestId, outputIndex,
        isCurrent: options.isCurrent,
        prompt: job.prompt || options.prompt || "", size: job.outputSize || options.size || "1K", modelLabel: job.model || options.modelLabel || "", routeLabel: job.routeId || options.routeLabel || "",
        createdAt, completedAt, storageStatus: job.storage_status || job.storageStatus || "",
        previewUrl: job.preview_urls?.[outputIndex] || (outputIndex === 0 ? job.preview_url || job.previewUrl : "") || "",
        fastUrl: job.fast_urls?.[outputIndex] || "",
        cloudExpiresAt: completedAt ? completedAt + 4 * 60 * 60 * 1000 : 0, connectionMessage: "", autoDownloadEligible: eligible,
      };
      window.completeClassicLiveTask?.(liveId, url, meta);
      await saveToHistory(url, meta.prompt, meta.previewUrl, meta);
    }));
    if (session !== getStoredSessionToken() || ownerId !== String(window.classicImageJobOwner || "") || (options.isCurrent && !options.isCurrent())) return;
    recoveredResultSignatures.set(signatureKey, signature);
    if (recoveredResultSignatures.size > 300) recoveredResultSignatures.delete(recoveredResultSignatures.keys().next().value);
  };
  const scheduleClassicAssetFinalization = (jobId, options = {}) => {
    if (!jobId || assetFinalizationPollers.has(jobId) || assetFinalizationPollers.size >= 100) return;
    const ownerId = String(options.ownerId || window.classicImageJobOwner || "");
    const session = options.session ?? getStoredSessionToken();
    const clearGeneration = historyClearGeneration;
    const completedAt = new Date(options.completedAt || 0).getTime() || 0;
    const expiresAt = completedAt ? completedAt + 4 * 60 * 60 * 1000 : Date.now() + 30 * 60 * 1000;
    if (expiresAt <= Date.now()) return;
    const entry = { timer: null, attempts: 0, stop() { if (entry.timer) clearTimeout(entry.timer); assetFinalizationPollers.delete(jobId); } };
    const isCurrent = () => session === getStoredSessionToken() && ownerId === String(window.classicImageJobOwner || "") && clearGeneration === historyClearGeneration;
    const schedule = () => { entry.timer = setTimeout(run, Math.min(30000, 5000 + entry.attempts * 2000)); };
    const run = async () => {
      if (!isCurrent() || Date.now() >= expiresAt || entry.attempts >= 480) { entry.stop(); return; }
      if (assetFinalizationInFlight >= 2) { schedule(); return; }
      assetFinalizationInFlight++;
      entry.attempts++;
      try {
        const job = await window.ClassicImageJobs.query(jobId, buildSessionHeaders(), "", ownerId);
        if (!isCurrent()) { entry.stop(); return; }
        await applyManagedJobResults(job, { ...options, ownerId, session, jobId, isCurrent });
        if (!isCurrent()) { entry.stop(); return; }
        const status = String(job.storage_status || job.storageStatus || "").toLowerCase();
        if (["saved", "failed", "external", "expired"].includes(status)) { entry.stop(); return; }
      } catch (error) { console.warn("[Classic Bridge] image storage query waiting:", error); }
      finally { assetFinalizationInFlight--; }
      if (!isCurrent()) { entry.stop(); return; }
      schedule();
    };
    assetFinalizationPollers.set(jobId, entry); schedule();
  };

  restorePendingTasks = async function () {
    if (historyClearInFlight) return;
    if (!isSessionAuthenticated()) {
      return legacyRestorePendingTasks ? legacyRestorePendingTasks() : undefined;
    }

    try {
      const session = getStoredSessionToken();
      const clearGeneration = historyClearGeneration;
      const isCurrent = () => session === getStoredSessionToken() && clearGeneration === historyClearGeneration;
      const identity = await window.ClassicImageJobs.request('/api/auth/session', { headers: buildSessionHeaders() });
      if (!isCurrent()) return;
      const ownerId = String(identity.user?.userId || '');
      if (!ownerId) return;
      confirmClassicImageOwner(ownerId, session);
      bridgeAuthState.user = identity.user;
      const jobsResult = await window.ClassicImageJobs.request('/api/image-jobs?uiMode=classic&limit=100', { headers: buildSessionHeaders() });
      if (!isCurrent()) return;
      const completedJobIds = (jobsResult.jobs || []).filter(job => String(job.status).toLowerCase() === 'succeeded')
        .map(job => String(job.task_id || job.taskId || job.id || '')).filter(Boolean);
      const retainedJobIds = new Set();
      if (completedJobIds.length) {
        const history = await fetchGenerationRecords({ mediaType: 'image', status: 'success', pageSize: 100, taskIds: completedJobIds })
          .catch(error => { console.warn('[Classic Bridge] completed history lookup deferred:', error); return null; });
        if (!isCurrent()) return;
        for (const record of history?.records || []) retainedJobIds.add(String(record.meta?.imageJobId || record.taskId || ''));
      }
      for (const job of jobsResult.jobs || []) {
        if (!isCurrent()) return;
        const id = job.task_id || job.taskId || job.id;
        const requestId = job.request_id || job.requestId || job.clientRequestId;
        const liveIds = job.clientLiveTaskIds || job.client_live_task_ids || [];
        const liveId = liveIds[0] || `request-${requestId}`;
        const meta = { taskId: id, jobId: id, clientRequestId: requestId, ownerId, prompt: job.prompt || '', size: job.outputSize || '1K', modelLabel: job.model || '', routeLabel: job.routeId || '', createdAt: Date.parse(job.created_at || job.createdAt) || Date.now() };
        if (String(job.status).toLowerCase() === 'succeeded') {
          // Completed task receipts outlive an explicit history deletion. Only
          // an existing account history row may restore one to the gallery.
          if (!retainedJobIds.has(id)) continue;
          // Results older than the live window belong to the gallery only.
          const finishedAt = Date.parse(job.completed_at || job.completedAt || job.created_at || '') || 0;
          if (finishedAt && window.isClassicLiveTaskCurrent && !window.isClassicLiveTaskCurrent({ status: 'success', completedAt: finishedAt })) continue;
          if (job.images?.length || job.results?.length) {
            await applyManagedJobResults(job, { ...meta, session, isCurrent });
            if (!isCurrent()) return;
            if (String(job.storage_status || '').toLowerCase() === 'pending') scheduleClassicAssetFinalization(id, { ...meta, session, completedAt: job.completed_at });
          }
          else window.promoteClassicLiveTask?.(liveId, id, { ...meta, status: 'result-unavailable', connectionMessage: '生成已完成，但图片保存失败，请联系管理员核对' });
        } else if (String(job.status).toLowerCase() === 'failed') {
          const failedAt = Date.parse(job.completed_at || job.completedAt || job.created_at || '') || 0;
          if (failedAt && window.isClassicLiveTaskCurrent && !window.isClassicLiveTaskCurrent({ status: 'failed', completedAt: failedAt })) continue;
          window.failClassicLiveTask?.(liveId, extractClassicApiError(job, '生成失败'), meta);
        } else {
          window.promoteClassicLiveTask?.(liveId, id, { ...meta, connectionMessage: '', status: 'running' });
          pollSingleTask(id, '', meta.size, 1, { trackUi: false, liveTaskId: liveId, promptSnapshot: meta.prompt, modelLabel: meta.modelLabel, routeLabel: meta.routeLabel });
        }
      }
      // Requests whose acknowledgement was lost are persisted before POST, without reference data.
      if (typeof classicLiveTasks !== 'undefined') for (const task of classicLiveTasks) {
        if (task.ownerId === ownerId && task.clientRequestId && ['running', 'submitting'].includes(task.status) && task.taskId.startsWith('request-')) {
          pollSingleTask(task.taskId, '', task.size, task.index, { trackUi: false, liveTaskId: task.id, promptSnapshot: task.prompt });
        }
      }
      const result = await fetchGenerationRecords({
        mediaType: "image",
        status: "pending",
        page: 1,
        pageSize: 100,
      });
      if (!isCurrent()) return;
      const records = (Array.isArray(result?.records) ? result.records : []).filter(record => !record?.meta?.imageJobId);
      renderRemotePendingTasks(records);
      const recentResult = await fetchGenerationRecords({
        mediaType: "image",
        status: "all",
        page: 1,
        pageSize: 100,
      }).catch(() => null);
      if (!isCurrent()) return;
      const recentRecords = (Array.isArray(recentResult?.records) ? recentResult.records : []).filter(record => !record?.meta?.imageJobId);
      if (typeof window.reconcileClassicLiveTasksWithGenerationRecords === "function") {
        window.reconcileClassicLiveTasksWithGenerationRecords(recentRecords);
      }
      await persistRemoteSuccessRecordsToLocalHistory(recentRecords, { ownerId, isCurrent });
      records
        .filter((record) => record?.taskId)
        .forEach((record, index) => {
          const createdAtMs = record.createdAt ? new Date(record.createdAt).getTime() : Date.now();
          const isStalePending =
            Number.isFinite(createdAtMs) && Date.now() - createdAtMs > REMOTE_PENDING_STALE_MS;
          if (isStalePending) {
            if (typeof window.failClassicLiveTask === "function") {
              window.failClassicLiveTask(record.taskId, "任务长时间未返回结果，已自动标记为失败", {
                taskId: record.taskId,
                prompt: record.prompt || "",
                size: String(record.outputSize || "1K"),
                modelLabel: record.modelId || record.model || "",
                routeLabel: record.routeId || record.route || "",
                index: index + 1,
              });
            }
            return;
          }
          if (typeof window.ensureClassicLiveTaskForPending === "function") {
            window.ensureClassicLiveTaskForPending({
              taskId: record.taskId,
              prompt: record.prompt || "",
              size: String(record.outputSize || "1K"),
              modelLabel: record.modelId || record.model || "",
              routeLabel: record.routeId || record.route || "",
              index: index + 1,
              status: "running",
              createdAt: createdAtMs,
            });
          }
          if (remotePendingPollRegistry.has(record.taskId)) return;
          remotePendingPollRegistry.add(record.taskId);
          pollSingleTask(record.taskId, "", String(record.outputSize || "1K"), index + 1, {
            trackUi: false,
            route: getCurrentRoute(),
            taskId: record.taskId,
            promptSnapshot: record.prompt || "",
            modelLabel: record.modelId || record.model || "",
            routeLabel: record.routeId || record.route || "",
          });
        });
    } catch (error) {
      console.warn("[Classic Bridge] restore remote pending tasks failed:", error);
    }
  };
  submitSingleTask = async function (payload, key, size, index, options = {}) {
    const submittingSession = getStoredSessionToken();
    const liveTaskIds = Array.isArray(options.liveTaskIds)
      ? options.liveTaskIds.filter(Boolean)
      : options.liveTaskId
        ? [options.liveTaskId]
        : [];
    const liveTaskForSlot = (slot = 0) => liveTaskIds[slot] || liveTaskIds[0] || "";
    const promptSnapshot = String(
      options.promptSnapshot || document.getElementById("prompt")?.value?.trim() || "",
    );
    const failLiveTasks = (message) => {
      if (typeof window.failClassicLiveTask !== "function") return;
      const ids = liveTaskIds.length > 0 ? liveTaskIds : [options.taskId].filter(Boolean);
      ids.forEach((liveId) => {
        window.failClassicLiveTask(liveId, message, {
          prompt: promptSnapshot,
          size,
          modelLabel: options.modelLabel || "",
          routeLabel: options.routeLabel || "",
        });
      });
    };
    try {
      const route = options.route || getCurrentRoute();
      const endpoint = String(options.endpoint || CONFIG.submitUrl || "/api/generate").trim();
      const session = getStoredSessionToken();
      const requestId = window.ClassicImageJobs.newId();
      const identity = session ? await window.ClassicImageJobs.request('/api/auth/session', { headers: buildSessionHeaders() }) : null;
      if (session !== getStoredSessionToken()) return;
      const ownerId = String(identity?.user?.userId || '');
      if (session && ownerId !== String(bridgeAuthState.user?.userId || '')) {
        confirmClassicImageOwner(ownerId, session);
        bridgeAuthState.user = identity.user;
      }
      if (session) liveTaskIds.forEach(id => window.promoteClassicLiveTask?.(id, `request-${requestId}`, { clientRequestId: requestId, ownerId, status: 'submitting' }));
      const data = session
        ? await window.ClassicImageJobs.submit(endpoint, { ...payload, uiMode: 'classic', clientLiveTaskIds: liveTaskIds }, buildGenerateHeaders(route, key), requestId, ownerId)
        : await window.ClassicImageJobs.request(endpoint, { method: 'POST', headers: buildGenerateHeaders(route, key), body: JSON.stringify(payload) }, getTaskSubmitTimeoutMs(route));
      if (session !== getStoredSessionToken()) return;
      if (data.warning) {
        showSoftToast(String(data.warning));
      }

      const taskId = data.task_id || data.id || data.data?.task_id || "";
      const isManagedJob = /^(job-|request-)/.test(String(taskId));
      const directImageUrls = extractImmediateImageUrls(data);
      if (directImageUrls.length > 0 && !isManagedJob) {
        const promptText = promptSnapshot;
        const expectedCount = Math.max(1, Number(options.expectedCount || directImageUrls.length || 1));
        directImageUrls.forEach((imageUrl, imageIndex) => {
          const liveTaskId = liveTaskForSlot(imageIndex);
          if (liveTaskId && typeof window.completeClassicLiveTask === "function") {
            window.completeClassicLiveTask(liveTaskId, imageUrl, {
              prompt: promptText,
              size,
              modelLabel: options.modelLabel || "",
              routeLabel: options.routeLabel || "",
            });
          }
          if (canUpdateMainUi(options.runToken, options.trackUi !== false)) {
            appendImageToGrid(imageUrl, size, null, {
              runToken: options.runToken,
              trackUi: options.trackUi !== false,
              liveTaskId,
              promptSnapshot: promptText,
              modelLabel: options.modelLabel || "",
              routeLabel: options.routeLabel || "",
            });
          } else {
            saveToHistory(imageUrl, promptText);
          }
        });
        const missingCount = Math.max(0, expectedCount - directImageUrls.length);
        for (let missingIndex = 0; missingIndex < missingCount; missingIndex += 1) {
          const liveTaskId = liveTaskForSlot(directImageUrls.length + missingIndex);
          if (liveTaskId && typeof window.failClassicLiveTask === "function") {
            window.failClassicLiveTask(liveTaskId, DEFAULT_CLASSIC_ERROR_MESSAGE, {
              prompt: promptText,
              size,
              modelLabel: options.modelLabel || "",
              routeLabel: options.routeLabel || "",
            });
          }
          if (!canUpdateMainUi(options.runToken, options.trackUi !== false)) break;
          handleSingleError(DEFAULT_CLASSIC_ERROR_MESSAGE, size);
        }
        return;
      }

      if (!taskId) {
        throw new Error(`任务 ${index} 未获取到ID`);
      }

      const directKeyForTask = shouldUseDirectApiKeyForRoute(route, key) ? key : "";
      const liveTaskId = liveTaskForSlot(0);
      if (typeof window.promoteClassicLiveTask === "function") {
        const ids = liveTaskIds.length ? liveTaskIds : [taskId];
        ids.forEach((id, outputIndex) => window.promoteClassicLiveTask(id, taskId, {
          prompt: promptSnapshot,
          size,
          modelLabel: options.modelLabel || "",
          routeLabel: options.routeLabel || "",
          status: "running",
          outputIndex,
          connectionMessage: data.connection_status ? '连接中断，正在核对任务' : '',
        }));
      }
      savePendingTask(
        taskId,
        directKeyForTask,
        size,
        index,
        options.mode,
        payload.model,
      );
      addPendingTaskToGallery(taskId, index);
      pollSingleTask(taskId, directKeyForTask, size, index, {
        ...options,
        route,
        liveTaskIds,
        liveTaskId,
        taskId,
      });
    } catch (error) {
      console.error("[Classic Bridge] submit task failed:", error);
      if (submittingSession !== getStoredSessionToken()) return;
      const errorMessage = extractClassicApiError(error);
      failLiveTasks(errorMessage);
      if (!canUpdateMainUi(options.runToken, options.trackUi !== false)) return;
      const expectedCount = Math.max(1, Number(options.expectedCount || 1));
      for (let failureIndex = 0; failureIndex < expectedCount; failureIndex += 1) {
        handleSingleError(errorMessage, size);
      }
    } finally {
      if (typeof options.onSubmitSettled === "function") {
        try {
          options.onSubmitSettled();
        } catch (_) {}
      }
    }
  };
  pollSingleTask = async function (taskId, key, size, index, options = {}) {
    const normalizedTaskId = String(taskId || "").trim();
    if (!normalizedTaskId) return;
    if (activeTaskPollers.has(normalizedTaskId)) {
      activeTaskPollers.get(normalizedTaskId).adoptUi?.(options);
      return;
    }
    let errorCount = 0;
    const maxErrors = 5;
    let successNoUrlCount = 0;
    const maxSuccessNoUrlCount = 3;
    const startedAt = Date.now();
    const maxPollMs = TASK_POLL_MAX_MS;
    let pollTimer = null;
    let deadlineTimer = null;
    let stopped = false;
    const sessionAtStart = getStoredSessionToken();
    const isManagedJob = /^(job-|request-)/.test(normalizedTaskId);
    let trackUi = options.trackUi !== false;
    let liveTaskIds = Array.isArray(options.liveTaskIds)
      ? options.liveTaskIds.filter(Boolean)
      : options.liveTaskId
        ? [options.liveTaskId]
        : [];
    let promptSnapshot = String(
      options.promptSnapshot || document.getElementById("prompt")?.value?.trim() || "",
    );
    const liveTaskForSlot = (slot = 0) => liveTaskIds[slot] || (slot > 0 ? `${liveTaskIds[0] || taskId}:output:${slot}` : liveTaskIds[0] || taskId);
    const completeLiveTask = (imageUrl, slot = 0, previewUrl = '', resultTaskId = taskId, resultMeta = {}) => {
      if (typeof window.completeClassicLiveTask !== "function") return;
      window.completeClassicLiveTask(liveTaskForSlot(slot), imageUrl, {
        ...resultMeta,
        ownerId: window.classicImageJobOwner || '',
        jobId: resultTaskId,
        taskId: resultTaskId,
        outputIndex: slot,
        previewUrl,
        connectionMessage: '',
        prompt: promptSnapshot,
        size,
        modelLabel: options.modelLabel || "",
        routeLabel: options.routeLabel || "",
      });
    };
    const expectedCount = Math.max(1, Number(options.expectedCount || 1));
    const failLiveTask = (message, fromSlot = 0) => {
      if (typeof window.failClassicLiveTask !== "function") return;
      const ids = liveTaskIds.length > 0 ? liveTaskIds : [taskId];
      ids.slice(fromSlot).forEach((liveId) => {
        window.failClassicLiveTask(liveId, message, {
          taskId,
          prompt: promptSnapshot,
          size,
          modelLabel: options.modelLabel || "",
          routeLabel: options.routeLabel || "",
        });
      });
    };

    const stopPolling = () => {
      stopped = true;
      clearTimeout(deadlineTimer);
      deadlineTimer = null;
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      activeTaskPollers.delete(normalizedTaskId);
      remotePendingPollRegistry.delete(normalizedTaskId);
    };
    const settleAsFailed = (message) => {
      stopPolling();
      removePendingTask(normalizedTaskId);
      removePendingTaskFromGallery(normalizedTaskId);
      failLiveTask(message);
      if (canUpdateMainUi(options.runToken, trackUi)) {
        for (let slot = 0; slot < expectedCount; slot++) handleSingleError(message, size);
      }
    };
    const scheduleNextPoll = () => {
      if (stopped) return;
      const elapsedMs = Date.now() - startedAt;
      pollTimer = setTimeout(runPoll, getTaskPollDelayMs(elapsedMs));
    };
    const runPoll = async () => {
      try {
        if (sessionAtStart !== getStoredSessionToken()) { stopPolling(); return; }
        if (!isManagedJob && Date.now() - startedAt > maxPollMs) {
          settleAsFailed("等待结果超时，结果未确认。请先查看画廊记录，避免重复提交扣点。");
          return;
        }

        // Invalidate only this query's history writes when a clear overlaps it.
        // Pending tasks keep polling and may save results from later queries.
        const clearGeneration = historyClearGeneration;
        const ownerId = String(window.classicImageJobOwner || '');
        const historyWasClearing = Boolean(historyClearInFlight);
        const isHistoryCurrent = () => !historyWasClearing && clearGeneration === historyClearGeneration &&
          sessionAtStart === getStoredSessionToken() && ownerId === String(window.classicImageJobOwner || '');
        const queryUrl = CONFIG.queryUrl.replace("{id}", normalizedTaskId) + `?_t=${Date.now()}`;
        const rawJson = await window.ClassicImageJobs.query(normalizedTaskId, {
            "Content-Type": "application/json",
            ...(isSessionAuthenticated() ? buildSessionHeaders() : buildApiKeyHeaders(key)),
        }, queryUrl, window.classicImageJobOwner || '');
        if (stopped) return;
        if (sessionAtStart !== getStoredSessionToken()) { stopPolling(); return; }
        errorCount = 0;
        window.updateClassicLiveTask?.(liveTaskForSlot(0), { connectionMessage: rawJson.connection_status === 'unconfirmed' ? '尚未确认受理，请核对记录后再提交' : '' });
        const statusRaw = String(
          rawJson.status || rawJson.state || rawJson.data?.status || "",
        ).toUpperCase();

        const imageUrls = isManagedJob ? (rawJson.images || rawJson.results || []).filter(url => typeof url === 'string') : extractImmediateImageUrls(rawJson);
        if (imageUrls.length > 0) {
          stopPolling();
          removePendingTask(normalizedTaskId);
          removePendingTaskFromGallery(normalizedTaskId);
          const resultTaskId = rawJson.task_id || normalizedTaskId;
          const completedAt = Date.parse(rawJson.completed_at || rawJson.completedAt || '') || 0;
          const resultMeta = { createdAt: Date.parse(rawJson.created_at || rawJson.createdAt || '') || undefined, completedAt,
            storageStatus: rawJson.storage_status || '', cloudExpiresAt: completedAt ? completedAt + 4 * 60 * 60 * 1000 : 0 };
          const uiSettlements = window.classicImageJobUiSettlements || (window.classicImageJobUiSettlements = new Map());
          const slotCountKey = `${sessionAtStart}:${resultTaskId}:outputs:${options.runToken || 0}`;
          const multiOutput = rawJson.modelId === "midjourney-v8.2" ||
            (rawJson.modelId === "nano-banana-3" && rawJson.layers === true);
          if (multiOutput && imageUrls.length > expectedCount &&
            canUpdateMainUi(options.runToken, trackUi) && !uiSettlements.has(slotCountKey)) {
            const extra = imageUrls.length - expectedCount;
            totalBatchSize += extra;
            activeTasksCount += extra;
            uiSettlements.set(slotCountKey, Date.now());
          }
          imageUrls.forEach((imageUrl, slot) => {
            const liveId = liveTaskForSlot(slot);
            const previous = typeof classicLiveTasks !== 'undefined' && classicLiveTasks.find(task =>
              (task.id === liveId || task.taskId === resultTaskId || task.taskId === normalizedTaskId) && Number(task.outputIndex || 0) === slot);
            const wasCompleted = previous?.status === 'success';
            const previewUrl = rawJson.preview_urls?.[slot] || (slot === 0 ? rawJson.preview_url || '' : '');
            const sourceChanged = wasCompleted && (previous.originalUrl !== imageUrl || (previewUrl && previous.previewUrl !== previewUrl));
            completeLiveTask(imageUrl, slot, previewUrl, resultTaskId, resultMeta);
            const metadata = { ...resultMeta, ownerId, isCurrent: isHistoryCurrent, jobId: resultTaskId, taskId: resultTaskId, outputIndex: slot,
              runToken: options.runToken, trackUi, liveTaskId: liveId, promptSnapshot, modelLabel: options.modelLabel || '', routeLabel: options.routeLabel || '', previewUrl };
            const settlementKey = `${sessionAtStart}:${resultTaskId}:${slot}:${options.runToken || 0}`;
            const shouldSettle = canUpdateMainUi(options.runToken, trackUi) && !uiSettlements.has(settlementKey);
            if (shouldSettle) {
              uiSettlements.set(settlementKey, Date.now());
              if (uiSettlements.size > 1000) uiSettlements.delete(uiSettlements.keys().next().value);
            }
            if (wasCompleted) {
              if (sourceChanged) void saveToHistory(imageUrl, promptSnapshot, previewUrl, metadata);
              if (shouldSettle) { loadedImageCount++; completedTasksCount++; activeTasksCount--; checkAllDone(size); }
            } else if (shouldSettle) {
              appendImageToGrid(imageUrl, size, null, metadata);
            } else {
              void saveToHistory(imageUrl, promptSnapshot, previewUrl, metadata);
            }
          });
          if (imageUrls.length < expectedCount) {
            const message = "任务未返回全部图片";
            failLiveTask(message, imageUrls.length);
            if (canUpdateMainUi(options.runToken, trackUi)) {
              for (let slot = imageUrls.length; slot < expectedCount; slot++) handleSingleError(message, size);
            }
          }
          if (isHistoryCurrent() && isManagedJob && String(rawJson.storage_status || '').toLowerCase() === 'pending' && typeof scheduleClassicAssetFinalization === 'function') {
            scheduleClassicAssetFinalization(resultTaskId, { ownerId: window.classicImageJobOwner || '', session: sessionAtStart,
              liveTaskIds, prompt: promptSnapshot, size, modelLabel: options.modelLabel, routeLabel: options.routeLabel, completedAt: rawJson.completed_at, createdAt: rawJson.created_at });
          }
          return;
        }

        if (statusRaw === "SUCCESS" || statusRaw === "SUCCEEDED" || statusRaw === "COMPLETED") {
          if (isManagedJob) {
            window.updateClassicLiveTask?.(liveTaskForSlot(0), { status: 'result-unavailable', connectionMessage: '生成已完成，但图片保存失败，请联系管理员核对' });
            stopPolling();
            return;
          }
          successNoUrlCount += 1;
          if (successNoUrlCount >= maxSuccessNoUrlCount) {
            settleAsFailed("任务成功但未返回图片链接");
            return;
          }
          scheduleNextPoll();
          return;
        }

        if (statusRaw === "FAILURE" || statusRaw === "FAILED" || statusRaw === "ERROR" || statusRaw === "CANCELLED" || statusRaw === "CANCELED") {
          const failureMessage = extractClassicApiError(rawJson, "生成失败");
          settleAsFailed(failureMessage);
          return;
        }
        scheduleNextPoll();
      } catch (error) {
        if (stopped) return;
        console.warn(`[Classic Bridge] Poll task ${index} warning:`, error);
        errorCount += 1;
        if (sessionAtStart !== getStoredSessionToken()) { stopPolling(); return; }
        if (normalizedTaskId.startsWith('request-') && error.code === 'USER_QUEUE_FULL') {
          settleAsFailed(extractClassicApiError(error, '排队数量已达上限，请等待部分完成后再提交'));
          return;
        }
        window.updateClassicLiveTask?.(liveTaskForSlot(0), { connectionMessage: error.status === 401 ? '请重新登录后恢复任务' : error.status === 404 ? '暂未查到任务，请在历史记录核对' : '连接中断，联网后自动恢复' });
        scheduleNextPoll();
      }
    };
    activeTaskPollers.set(normalizedTaskId, {
      startedAt,
      stop: stopPolling,
      adoptUi: incoming => {
        if (incoming.trackUi === false || !canUpdateMainUi(incoming.runToken, true)) return;
        options = { ...options, ...incoming };
        trackUi = true;
        const incomingIds = Array.isArray(incoming.liveTaskIds) ? incoming.liveTaskIds.filter(Boolean) : incoming.liveTaskId ? [incoming.liveTaskId] : [];
        if (incomingIds.length) liveTaskIds = incomingIds;
        if (incoming.promptSnapshot) promptSnapshot = String(incoming.promptSnapshot);
      },
    });
    if (!isManagedJob) deadlineTimer = setTimeout(() => {
      settleAsFailed("等待结果超时，结果未确认。请先查看画廊记录，避免重复提交扣点。");
    }, maxPollMs);
    scheduleNextPoll();
  };
  runGen = async function () {
    const key = getStoredApiKey();
    const promptInput = document.getElementById("prompt");
    const rawPrompt = String(promptInput?.value || "").trim();
    const tagState = typeof parsePromptTagState === "function" ? parsePromptTagState() : null;
    const promptBaseText = String(tagState?.promptWithoutTags || rawPrompt || "").trim();
    let ratio = String(document.getElementById("ratioPill")?.getAttribute("data-selected-value") || "16:9").trim();
    if (ratio === "mj9-auto") ratio = "auto";
    else if (ratio === "auto") {
      ratio = smartRatio || "1:1";
    }
    const size = String(document.getElementById("sizePill")?.getAttribute("data-selected-value") || "1K")
      .trim()
      .toUpperCase();
    const batchSize =
      Number.parseInt(String(document.getElementById("qtyPill")?.getAttribute("data-selected-value") || "1"), 10) || 1;

    const btn = document.getElementById("genBtn");
    const statusText = document.getElementById("statusText");
    const bar = document.getElementById("progressBar");
    const fill = document.getElementById("progressFill");
    const imgContainer = document.getElementById("imgContainer");
    const manualBtn = document.getElementById("manualLinkBtn");
    const errPlaceholder = document.getElementById("errorPlaceholder");
    const resultGrid = document.getElementById("resultGrid");
    let submitUnlockTimer = null;
    const releaseSubmitButton = (message = "任务已提交，可继续创作下一组") => {
      if (submitUnlockTimer) {
        clearTimeout(submitUnlockTimer);
        submitUnlockTimer = null;
      }
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = "INITIATE // 开始生产";
      }
      if (statusText && message) {
        statusText.innerText = message;
        statusText.style.color = "var(--banana)";
      }
    };
    const armSubmitUnlockFailsafe = () => {
      if (submitUnlockTimer) clearTimeout(submitUnlockTimer);
      submitUnlockTimer = setTimeout(() => {
        releaseSubmitButton("任务提交状态超时，已恢复按钮，可继续提交新任务");
      }, 45000);
    };

    const selectedModel = getCurrentModel();
    const selectedRoute = getCurrentRoute();
    const hasSession = isSessionAuthenticated();
    const usingDirectKey = shouldUseDirectApiKeyForRoute(selectedRoute, key);

    if (!usingDirectKey && !hasSession) {
      showApiGuideModal({
        title: "请先登录或输入旧 API Key",
        desc: "当前所选模型或线路需要使用站内账户。你可以先登录，也可以在“我的”页保存旧 API Key 后使用兼容线路。",
        primaryText: "去账户中心",
        secondaryText: "稍后",
        action: "custom",
        onPrimary: () => {
          switchTab("profile");
          const emailInput = document.getElementById("classicAuthEmail");
          const keyInput = document.getElementById("apiKey");
          if (emailInput) emailInput.focus();
          else if (keyInput) keyInput.focus();
          closeApiGuideModal();
        },
      });
      return;
    }

    if (!selectedModel || !selectedRoute) {
      showApiGuideModal({
        title: "暂无可用模型",
        desc: "当前访问方式下没有可用的模型或线路，请先登录，或改用兼容旧 Key 的线路。",
        primaryText: "我知道了",
        showSecondary: false,
        action: "close",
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

    btn.disabled = true;
    btn.innerHTML = "提交中...";
    armSubmitUnlockFailsafe();
    imgContainer.style.display = "flex";
    manualBtn.style.display = "none";
    errPlaceholder.style.display = "none";
    resultGrid.innerHTML = "";
    resultGrid.className = "result-grid classic-legacy-result-grid";
    bar.style.display = "block";
    fill.style.width = "0%";
    statusText.innerText = "Initializing Unified Tasks...";
    statusText.style.color = "var(--banana)";

    activeRunToken += 1;
    const runToken = activeRunToken;
    currentRunSize = size;
    totalBatchSize = batchSize * (/^midjourney-/i.test(String(selectedModel.id)) ? 4 : 1);
    activeTasksCount = totalBatchSize;
    completedTasksCount = 0;
    loadedImageCount = 0;
    if (progressInterval) clearInterval(progressInterval);
    fill.style.width = '0%';
    statusText.innerText = '正在提交任务，受理后在下方显示生成状态';

    let submitRefImages = refImages.slice();
    let submitReferenceIndices = [];
    if (tagState?.hasAnyTag && PromptTagsUtil) {
      const resolved = PromptTagsUtil.resolveReferencesByIndices(refImages, tagState.referenceIndices);
      submitReferenceIndices = resolved.validIndices || [];
      if (submitReferenceIndices.length > 0) {
        submitRefImages = resolved.selectedImages || [];
      }
    }

    const requestModel = getClassicRequestModelForSize(selectedModel, selectedRoute, size);
    const normalizedRequestSize = String(size || "1K").trim().toLowerCase();
    const promptWithoutAr = stripAspectRatioSuffix(promptBaseText);
    const gptImage2Model = isGptImage2Model(selectedModel, requestModel);
    const midjourneyModel = /^midjourney-/i.test(String(selectedModel.id));
    const currentPrompt = gptImage2Model || midjourneyModel ? promptWithoutAr : `${promptWithoutAr} --ar ${ratio}`.trim();

    if (submitReferenceIndices.length > 0) {
      submitReferenceIndices = submitReferenceIndices.slice();
    }

    const normalizedRefImages = submitRefImages
      .map((imgData) => String(imgData || "").trim())
      .filter((imgData) => imgData.length > 0);
    const rawBase64Images = normalizedRefImages.map((imgData) =>
      imgData.includes(",") ? imgData.split(",")[1] : imgData,
    );

    const modelLabel = selectedModel.label || selectedModel.name || selectedModel.id || requestModel;
    const routeLabel =
      typeof getClassicLineLabel === "function"
        ? getClassicLineLabel(selectedRoute.line, selectedRoute.label)
        : selectedRoute.label || selectedRoute.name || selectedRoute.id || "";
    const createSubmitSettledTracker = (total) => {
      const expectedTotal = Math.max(1, Number(total || 1));
      let settledCount = 0;
      let released = false;
      return () => {
        settledCount += 1;
        if (!released && settledCount >= expectedTotal) {
          released = true;
          releaseSubmitButton();
        }
      };
    };
    const createLiveTask = (taskIndex) => {
      if (typeof window.createClassicLiveTask !== "function") return "";
      return window.createClassicLiveTask({
        prompt: promptBaseText,
        modelLabel,
        routeLabel,
        size,
        ratio,
        index: taskIndex,
        quantity: totalBatchSize,
        referenceCount: normalizedRefImages.length,
        status: "submitting",
      });
    };

    if (selectedRoute.transport === "metaso-image" && normalizedRefImages.length > 3) {
      showSoftToast("MiniMax H3 每次最多使用三张参考图");
      activeTasksCount = 0;
      clearInterval(progressInterval);
      if (bar) bar.style.display = "none";
      releaseSubmitButton("");
      return;
    }

    if (selectedRoute.transport === "higgsfield-image") {
      const referenceLimit = selectedModel.id === "higgsfield-soul-2" ? 1 : 0;
      if (normalizedRefImages.length > referenceLimit) {
        showSoftToast(referenceLimit ? "Higgsfield Soul 2.0 每次仅支持一张参考图" : "请移除参考图后使用 Higgsfield Soul Cinema");
        activeTasksCount = 0;
        clearInterval(progressInterval);
        if (bar) bar.style.display = "none";
        releaseSubmitButton("");
        return;
      }
      const liveTaskIds = Array.from({ length: batchSize }, (_, index) => createLiveTask(index + 1)).filter(Boolean);
      const editing = normalizedRefImages.length > 0;
      submitSingleTask({
        model: requestModel,
        modelId: selectedModel.id,
        routeId: selectedRoute.id,
        prompt: promptWithoutAr,
        aspect_ratio: ratio,
        image_size: normalizedRequestSize,
        n: batchSize,
        ...(editing ? { images: normalizedRefImages } : {}),
      }, key, size, 1, {
        route: selectedRoute,
        modelId: selectedModel.id,
        model: requestModel,
        endpoint: editing ? "/api/edit" : CONFIG.submitUrl,
        expectedCount: batchSize,
        liveTaskIds,
        runToken,
        trackUi: true,
        promptSnapshot: promptBaseText,
        modelLabel,
        routeLabel,
        onSubmitSettled: createSubmitSettledTracker(1),
      });
      return;
    }

    if (isGeminiNativeSyncRoute(selectedRoute)) {
      const markSubmitSettled = createSubmitSettledTracker(batchSize);
      for (let taskIndex = 0; taskIndex < batchSize; taskIndex++) {
      const liveTaskIds = [createLiveTask(taskIndex + 1)].filter(Boolean);
      submitSingleTask(
        buildClassicGeminiPayload({
          selectedModel,
          selectedRoute,
          prompt: currentPrompt,
          ratio,
          size,
          quantity: 1,
          referenceImages: normalizedRefImages,
          clientLiveTaskIds: liveTaskIds,
        }),
        key,
        size,
        1,
        {
          route: selectedRoute,
          modelId: selectedModel.id,
          model: requestModel,
          runToken,
          trackUi: true,
          endpoint: "/api/gemini/generate",
          expectedCount: 1,
          liveTaskIds,
          clientLiveTaskIds: liveTaskIds,
          promptSnapshot: promptBaseText,
          modelLabel,
          routeLabel,
          onSubmitSettled: markSubmitSettled,
        },
      );
      }
      return;
    }

    if (gptImage2Model) {
      const markSubmitSettled = createSubmitSettledTracker(batchSize);
      for (let i = 0; i < batchSize; i += 1) {
        const liveTaskId = createLiveTask(i + 1);
        setTimeout(() => {
          const payload = buildClassicGptPayload({
            selectedModel,
            selectedRoute,
            requestModel,
            prompt: currentPrompt,
            size,
            ratio,
            n: 1,
            clientLiveTaskId: liveTaskId,
          });
          if (submitReferenceIndices.length > 0) {
            payload.reference_indices = submitReferenceIndices.slice();
          }
          if (normalizedRefImages.length > 0) {
            payload.images = normalizedRefImages.slice();
          }
          submitSingleTask(payload, key, size, i + 1, {
            route: selectedRoute,
            modelId: selectedModel.id,
            model: requestModel,
            runToken,
            trackUi: true,
            endpoint: normalizedRefImages.length > 0 ? "/api/edit" : CONFIG.submitUrl,
            expectedCount: 1,
            liveTaskId,
            liveTaskIds: liveTaskId ? [liveTaskId] : [],
            promptSnapshot: promptBaseText,
            modelLabel,
            routeLabel,
            onSubmitSettled: markSubmitSettled,
          });
        }, i * 180);
      }
      return;
    }

    const isV9 = selectedModel.id === 'midjourney-v9';
    const groupedMidjourney = isV9 || selectedModel.id === 'midjourney-v8.2-tehui';
    const hd = isV9 && document.getElementById('mj9Mode')?.value === 'hd';
    const promptForRequest = getGrokPrompt(currentPrompt, ratio, size, requestModel);
    const payloadBase = {
      modelId: selectedModel.id,
      routeId: selectedRoute.id,
      uiMode: "classic",
      model: requestModel,
      prompt: promptForRequest,
      ...(isV9 ? { hd, expectedPoints:hd ? selectedRoute.mj9Prices.hd : selectedRoute.pointCost } : {}),
      size: normalizedRequestSize,
      aspect_ratio: ratio,
      n: 1,
    };
    if (submitReferenceIndices.length > 0) {
      payloadBase.reference_indices = submitReferenceIndices.slice();
    }
    if (normalizedRefImages.length > 0) {
      const isDoubaoModel = String(selectedModel?.sizeBehavior || "").startsWith("doubao");
      const isGrokModel = String(requestModel || "").startsWith("grok-");
      // Both V8.2 routes validate individual URLs/data URLs before provider submission.
      if (groupedMidjourney || ["midjourney-proxy", "metaso-image"].includes(selectedRoute.transport)) {
        payloadBase.images = normalizedRefImages;
      } else if (isDoubaoModel) {
        payloadBase.image = rawBase64Images.slice();
      } else if (isGrokModel) {
        const grokRefMode =
          typeof getGrokRefMode === "function" ? getGrokRefMode() : "stable_fusion";
        const rawPrimaryImage = rawBase64Images[0];
        const isMultiRef = rawBase64Images.length > 1;
        payloadBase.reference_mode = grokRefMode;
        payloadBase.image =
          grokRefMode === "classic_multi" && isMultiRef
            ? rawBase64Images.slice()
            : rawPrimaryImage;
        payloadBase.images = rawBase64Images.slice();
        payloadBase.reference_image = rawPrimaryImage;
        payloadBase.reference_images = rawBase64Images.slice();
      } else {
        let collageBase64 = "";
        try {
          collageBase64 = await createClassicCollageFromSrcs(normalizedRefImages);
        } catch (error) {
          console.error("[Classic Bridge] create reference collage failed:", error);
          activeTasksCount = 0;
          clearInterval(progressInterval);
          if (bar) bar.style.display = "none";
          if (statusText) {
            statusText.innerText = "参考图处理失败，请重新上传后再试";
            statusText.style.color = "#FFD60A";
          }
          releaseSubmitButton();
          return;
        }
        const collageRaw = collageBase64.includes(",") ? collageBase64.split(",")[1] : collageBase64;
        payloadBase.prompt =
          normalizedRefImages.length > 1
            ? `[多图参考] 输入是 ${normalizedRefImages.length} 张图片的拼贴。${currentPrompt}`
            : currentPrompt;
        payloadBase.image = collageRaw;
        payloadBase.images = [collageRaw];
      }
    }

    const markSubmitSettled = createSubmitSettledTracker(batchSize);
    for (let i = 0; i < batchSize; i += 1) {
      const groupIds = groupedMidjourney ? Array.from({length:4}, (_, slot) => createLiveTask(i * 4 + slot + 1)) : [];
      const liveTaskId = groupedMidjourney ? groupIds[0] : createLiveTask(i + 1);
      setTimeout(() => {
        submitSingleTask(
          {
            ...payloadBase,
            n: 1,
            clientLiveTaskId: liveTaskId,
          },
          key,
          size,
          i + 1,
          {
            route: selectedRoute,
            modelId: selectedModel.id,
            model: requestModel,
            runToken,
            trackUi: true,
            liveTaskId,
            expectedCount: groupedMidjourney ? 4 : 1,
            liveTaskIds: groupedMidjourney ? groupIds : liveTaskId ? [liveTaskId] : [],
            promptSnapshot: promptBaseText,
            modelLabel,
            routeLabel,
            onSubmitSettled: markSubmitSettled,
          },
        );
      }, i * 180);
    }
  };

  const initClassicBridge = async () => {
    try {
      CONFIG.queryUrl = "/api/task/{id}";
    } catch (_) {}

    renderAuthMode();
    renderAuthState();
    setStoredApiKey(getStoredApiKey());

    const authInputs = [
      document.getElementById("classicAuthDisplayName"),
      document.getElementById("classicAuthEmail"),
      document.getElementById("classicAuthPassword"),
      document.getElementById("classicAuthResetCode"),
      document.getElementById("classicAuthResetPassword"),
      document.getElementById("classicAuthResetConfirmPassword"),
    ].filter(Boolean);
    authInputs.forEach((input) => {
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          submitClassicAuth();
        }
      });
    });
    ["classicCurrentPassword", "classicNewPassword", "classicConfirmPassword"].forEach((id) => {
      const input = document.getElementById(id);
      if (!input) return;
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          submitClassicPasswordChange();
        }
      });
    });

    const apiKeyInput = document.getElementById("apiKey");
    if (apiKeyInput) {
      apiKeyInput.addEventListener("input", () => {
        setStoredApiKey(apiKeyInput.value);
        renderCatalogUi();
        updateApiGuidePrompt();
      });
    }

    const redeemInput = document.getElementById("classicRedeemCodeInput");
    if (redeemInput) {
      redeemInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          redeemClassicCode();
        }
      });
    }

    const resetImageJobOwner = () => {
      activeTaskPollers.forEach(poller => poller.stop());
      assetFinalizationPollers.forEach(poller => poller.stop());
      historyRequestGeneration++; historyLoadInFlight = null; recoveredResultSignatures.clear(); classicAssetRecoveryAttempts.clear();
      bridgeAuthState.user = null;
      window.setClassicImageJobOwner?.('');
      restoreConfirmedClassicOwner();
      void refreshClassicSession(false);
    };
    window.addEventListener("auth-session-change", resetImageJobOwner);
    window.addEventListener('storage', event => { if (event.key === AUTH_SESSION_STORAGE_KEY) resetImageJobOwner(); });
    const resumeImageJobs = () => {
      if (getStoredSessionToken() && !bridgeAuthState.user) void refreshClassicSession(false);
      else if (isSessionAuthenticated()) void restorePendingTasks();
    };
    window.addEventListener('online', resumeImageJobs);
    window.addEventListener('focus', resumeImageJobs);
    setInterval(resumeImageJobs, 30000);

    await Promise.allSettled([
      loadRegistrationStatus(),
      loadClassicCatalogs(),
      loadClassicPromptToolConfig(),
      refreshClassicSession(false),
    ]);

    // Shows which build the page is running, so operators can match it to a commit.
    const renderAppVersionBadge = () => {
      if (document.querySelector(".app-version-badge")) return;
      const placeholder = /-placeholder$/;
      const commit = window.appCommit && !placeholder.test(window.appCommit) ? window.appCommit : "dev";
      const builtAtDate = window.appBuiltAt && !placeholder.test(window.appBuiltAt) ? new Date(window.appBuiltAt) : null;
      const pad = (part) => String(part).padStart(2, "0");
      const builtAt = builtAtDate && !Number.isNaN(builtAtDate.getTime())
        ? `${builtAtDate.getFullYear()}-${pad(builtAtDate.getMonth() + 1)}-${pad(builtAtDate.getDate())} ${pad(builtAtDate.getHours())}:${pad(builtAtDate.getMinutes())}`
        : "";
      const badge = document.createElement("div");
      badge.className = "app-version-badge";
      badge.textContent = commit;
      badge.title = builtAt ? `版本 ${commit} · 构建于 ${builtAt}` : `版本 ${commit}`;
      badge.setAttribute("aria-label", badge.title);
      document.body.appendChild(badge);
    };

    let lastCatalogVersion = "";
    let versionNotice = null;
    const checkAppVersion = async () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      try {
        const response = await fetch(`${cleanUrl(API_BASE_URL)}/version`, { cache: "no-store" });
        if (!response.ok) return;
        const version = await response.json();
        if (version.buildId && version.buildId !== window.appBuildId && !versionNotice) {
          versionNotice = document.createElement("div");
          versionNotice.className = "app-version-notice";
          versionNotice.innerHTML = '<span>发现新版本，刷新后生效</span><button type="button">立即更新</button>';
          versionNotice.querySelector("button").addEventListener("click", () => window.location.reload());
          document.body.appendChild(versionNotice);
        }
        if (lastCatalogVersion && version.catalogVersion !== lastCatalogVersion) {
          await loadClassicCatalogs();
        }
        lastCatalogVersion = version.catalogVersion || lastCatalogVersion;
      } catch (error) {
        console.warn("[Classic Bridge] version check failed:", error);
      }
    };
    const scheduleVersionCheck = () => {
      clearInterval(versionTimer);
      versionTimer = setInterval(() => void checkAppVersion(), 60000);
      void checkAppVersion();
    };
    let versionTimer;
    renderAppVersionBadge();
    scheduleVersionCheck();
    window.addEventListener("focus", scheduleVersionCheck);
    window.addEventListener("online", scheduleVersionCheck);
    document.addEventListener("visibilitychange", scheduleVersionCheck);

    renderAuthState();
    renderCatalogUi();
    updateApiGuidePrompt();
    await loadHistory();
    await restorePendingTasks();
  };

  restoreConfirmedClassicOwner();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      void initClassicBridge();
    });
  } else {
    void initClassicBridge();
  }
})();

