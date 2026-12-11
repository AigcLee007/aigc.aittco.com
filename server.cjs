const express = require("express");
const cors = require("cors");
const axios = require("axios");
const path = require("path");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const winston = require("winston");
const fs = require("fs");
const crypto = require("crypto");
const { createImageJobStore } = require("./imageJobStore.cjs");
const { createImageJobService, imageJobContext } = require("./imageJobService.cjs");
const { createImageJobAssets, STORAGE_ROOT: IMAGE_JOB_STORAGE_ROOT } = require("./imageJobAssets.cjs");
const upscaleService = require("./upscaleService.cjs");
const { createOperationsDashboardStore } = require('./operationsDashboardStore.cjs');
const { createOperationsRuntimeMetrics } = require('./operationsRuntimeMetrics.cjs');
const { createOperationsDashboard, registerOperationsRoutes } = require('./operationsDashboard.cjs');
axios.interceptors.request.use(config => {
  const context = imageJobContext.getStore();
  if (context) config.signal = context.signal;
  return config;
});
const FormData = require("form-data");
const https = require("https");
const {
  VIDEO_REFERENCE_UPLOAD_DIR,
  validateVideoReferenceUpload,
} = require("./videoReferenceUpload.cjs");
const { materializeVideoReferenceMedia } = require("./videoReferenceMedia.cjs");
const { normalizePixelHubVideoRequest } = require("./videoRequestPolicy.cjs");
const { extractVideoTaskId, extractVideoTaskStatus } = require("./videoTaskUtils.cjs");
const {
  normalizeVisionaryImageRequest,
  extractVisionarySubmission,
  unwrapVisionaryTask,
} = require("./visionaryImageApi.cjs");
const {
  VISION_ROUTE_IDS,
  normalizeMouxihubGptImageModelName,
  normalizeGptImageRouteQuality,
} = require("./imageRouteCompatibility.cjs");
const { getSeedreamSizeError, getGptImageQualityFields } = require("./seedreamImagePolicy.cjs");
const { isGptImageCompatibleModel } = require("./imageModelCompatibility.cjs");
const { isGptImageAnimationRoute, getGptImageAnimationFields } = require("./gptImageAnimationPolicy.cjs");
const {
  isHiggsfieldImageModel, isHiggsfieldImageRoute, hasHiggsfieldImageKey,
  buildHiggsfieldImageInput, submitHiggsfieldImage, pollHiggsfieldImage,
} = require("./higgsfieldImageApi.cjs");
const {
  MODEL_ID: MIDJOURNEY_IMAGE_MODEL, DISCOUNT_ROUTE_ID, isMidjourneyImageRoute, getMidjourneyApiKey,
  isMidjourneyRouteReady, buildMidjourneyInput, submitMidjourneyImage, pollMidjourneyImage,
} = require("./midjourneyImageApi.cjs");
const {
  MODEL_ID: METASO_IMAGE_MODEL, isMetasoImageRoute, isMetasoRouteReady,
  buildMetasoImageInput, submitMetasoImage, pollMetasoImage,
} = require("./metasoImageApi.cjs");
const { parseGeminiPromptOptions, parseGeminiReversePrompt } = require("./promptToolResponse.cjs");
const {
  parseGeminiNativeResponse,
  summarizeGeminiNativeResponse,
} = require("./geminiNativeResponse.cjs");

const localEnvPath = path.join(__dirname, ".env");
if (typeof process.loadEnvFile === "function" && fs.existsSync(localEnvPath)) {
  process.loadEnvFile(localEnvPath);
}

const {
  AuthError,
  getAdminAuthOverview,
  getAdminUserById,
  getRegistrationStatus,
  getSessionUserFromRequest,
  listAdminUsers,
  changeUserPassword,
  loginWithPassword,
  logoutSession,
  registerWithPassword,
  resetPasswordWithEmailCode,
  requestEmailCode,
  resetUserPasswordByAdmin,
  requireAdminAccess,
  requireAuthUser,
  requireSuperAdminAccess,
  setUserPassword,
  updateAdminUser,
  verifyEmailCode,
} = require("./authStore.cjs");
const {
  BillingError,
  adjustAccountPoints,
  createRedeemCodes,
  ensureBillingIdentity,
  ensureAccountForUser,
  getAdminBillingOverview,
  getAccountByUserId,
  getAccountLedger,
  getAccountLedgerReport,
  getAccountsByUserIds,
  requireBillingAccount,
  getAccountSummary,
  getBillingPricing,
  listPendingTasks,
  listRedeemCodes,
  updateRedeemCodeStatus,
  reservePoints: reservePointsOriginal,
  redeemCode,
  refundPoints: refundPointsOriginal,
  registerPendingTask: registerPendingTaskOriginal,
  settlePendingTask: settlePendingTaskOriginal,
  startBillingMaintenance,
  rechargeAccount,
} = require("./billingStore.cjs");
const {
  attachTaskToGenerationRecord: attachTaskToGenerationRecordOriginal,
  clearGenerationRecordsForUser,
  completeGenerationRecord,
  completeGenerationRecordByTaskId,
  createGenerationRecord,
  getGenerationRecordByTaskId,
  listGenerationRecordsForUser,
  startGenerationRecordMaintenance,
} = require("./generationRecordStore.cjs");
// Worker context binds the existing billing and route logic to its durable outer job.
const reservePoints = async (accountId, points, meta = {}) => {
  const context = imageJobContext.getStore();
  if (context) await context.persist({ accountId, charging: true });
  const charge = await reservePointsOriginal(accountId, points, context ? { ...meta, imageJobId: context.taskId } : meta);
  if (context) {
    try { await context.persist({ accountId, chargeId: charge?.chargeId || null, points: charge?.points || 0, charging: false }); }
    catch (error) { if (charge?.chargeId) await refundPointsOriginal(accountId, charge.chargeId, { reason: "image_job_association_failed", imageJobId: context.taskId }); throw error; }
  }
  return charge;
};
const refundPoints = async (accountId, chargeId, meta = {}) => {
  const context = imageJobContext.getStore();
  if (context?.generationSucceeded) return null;
  return refundPointsOriginal(accountId, chargeId, meta);
};
const registerPendingTask = async (taskId, info) => {
  const context = imageJobContext.getStore();
  if (context) return context.persist({ innerTaskId: taskId, routeId: info?.routeId || null, accountId: info?.accountId || null, chargeId: info?.chargeId || null });
  return registerPendingTaskOriginal(taskId, info);
};
const settlePendingTask = async (taskId, status) => {
  const context = imageJobContext.getStore();
  // Outer jobs own settlement; legacy maintenance must never refund a completed outer job.
  if (context) return null;
  return settlePendingTaskOriginal(taskId, status);
};
const attachTaskToGenerationRecord = async (recordId, taskId) => {
  const context = imageJobContext.getStore();
  if (context) { await context.persist({ innerTaskId: taskId, generationRecordId: recordId }); return attachTaskToGenerationRecordOriginal(recordId, context.taskId); }
  return attachTaskToGenerationRecordOriginal(recordId, taskId);
};
const {
  createManagedImageRoute,
  deleteManagedImageRoute,
  fetchAdminRoutes,
  getImageRouteById,
  getImageRouteCatalog,
  getImageRoutePricing,
  updateManagedImageRoute,
} = require("./imageRouteStore.cjs");
const {
  createManagedImageModel,
  deleteManagedImageModel,
  fetchAdminImageModels,
  getImageModelById,
  getImageModelByRequestModel,
  getImageModelCatalog,
  updateManagedImageModel,
} = require("./imageModelStore.cjs");
const {
  createManagedVideoRoute,
  deleteManagedVideoRoute,
  fetchAdminVideoRoutes,
  getVideoRouteById,
  getVideoRouteCatalog,
  updateManagedVideoRoute,
} = require("./videoRouteStore.cjs");
const {
  createManagedVideoModel,
  deleteManagedVideoModel,
  fetchAdminVideoModels,
  getVideoModelById,
  getVideoModelByRequestModel,
  getVideoModelCatalog,
  updateManagedVideoModel,
} = require("./videoModelStore.cjs");
const {
  listAdminChanges,
  recordAdminChange,
} = require("./adminChangeLogStore.cjs");
const {
  persistGeneratedImageResults,
  LINE4_LOCAL_STORAGE_ROOT,
  cleanupExpiredLocalAssets,
} = require("./generatedAssetService.cjs");
const { toPointNumber } = require("./pointMath.cjs");
const {
  getGeminiSingleImageRequestError,
} = require("./imageRequestCount.cjs");
const { selectDefaultImageRoute } = require("./imageRouteResolution.cjs");

// Logger Configuration
const logger = winston.createLogger({
  level: "info",
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json(),
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: "debug_error.log", maxsize: 10 * 1024 * 1024, maxFiles: 3, tailable: true }),
  ],
});

const app = express();
const PORT = Number.parseInt(String(process.env.PORT || "3355"), 10);
const parsedAdminDashboardCacheTtlMs = Number.parseInt(
  String(process.env.ADMIN_DASHBOARD_CACHE_TTL_MS || "15000"),
  10,
);
const ADMIN_DASHBOARD_CACHE_TTL_MS = Number.isFinite(parsedAdminDashboardCacheTtlMs)
  ? Math.max(0, parsedAdminDashboardCacheTtlMs)
  : 15000;
const DEBUG_TASK_POLLING =
  String(process.env.DEBUG_TASK_POLLING || "").trim().toLowerCase() === "true";
const UPSTREAM_URL = "https://api.bltcy.ai";
const TRUST_PROXY_HOPS = Number.parseInt(String(process.env.TRUST_PROXY_HOPS || "1"), 10);
app.set("trust proxy", Number.isFinite(TRUST_PROXY_HOPS) && TRUST_PROXY_HOPS > 0 ? TRUST_PROXY_HOPS : 1);

// Default upstream kept for balance, video, and prompt helper endpoints.
const SHARED_HTTPS_AGENT = new https.Agent({
  keepAlive: true,
  maxSockets: 100,
  family: 4,
});

const trimTrailingSlash = (value = "") => String(value).replace(/\/+$/, "");
const resolveImageRoute = async (routeId, { includeInactive = false, routeFamily = "" } = {}) => {
  const routeIdValue = String(routeId || "").trim();
  if (routeIdValue) {
    if (!includeInactive && routeIdValue === DISCOUNT_ROUTE_ID) return null;
    const exactRoute = await getImageRouteById(routeIdValue, {
      includeInactive,
      includeSecrets: true,
    });
    if (exactRoute && (includeInactive || exactRoute.isActive !== false)) {
      return exactRoute;
    }
    // A named provider is a user choice, not permission to try the default.
    return null;
  }

  const catalog = await getImageRouteCatalog({ includeInactive });
  const fallbackRoute = selectDefaultImageRoute({
    routes: (catalog.routes || []).filter(route => includeInactive || route.id !== DISCOUNT_ROUTE_ID),
    defaultRouteId: catalog.defaultRouteId,
    routeFamily,
  });
  if (!fallbackRoute?.id) {
    return null;
  }
  if (isHiggsfieldImageModel(routeFamily) && fallbackRoute.modelFamily !== routeFamily) return null;
  if (routeFamily === MIDJOURNEY_IMAGE_MODEL && fallbackRoute.modelFamily !== routeFamily) return null;
  if (routeFamily === METASO_IMAGE_MODEL && !isMetasoImageRoute(fallbackRoute)) return null;

  return getImageRouteById(fallbackRoute.id, {
    includeInactive,
    includeSecrets: true,
  });
};
const resolveVideoRoute = async (routeId, { includeInactive = false } = {}) => {
  const routeIdValue = String(routeId || "").trim();
  if (routeIdValue) {
    const exactRoute = await getVideoRouteById(routeIdValue, {
      includeInactive,
      includeSecrets: true,
    });
    if (exactRoute && (includeInactive || exactRoute.isActive !== false)) {
      return exactRoute;
    }
  }

  const catalog = await getVideoRouteCatalog({ includeInactive });
  const fallbackId = catalog.defaultRouteId || catalog.routes?.[0]?.id || "";
  if (!fallbackId) {
    return null;
  }

  return getVideoRouteById(fallbackId, {
    includeInactive,
    includeSecrets: true,
  });
};
const normalizeAuthorization = (value) => {
  const cleaned = String(value || "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();
  if (!cleaned) return "";

  if (/^Bearer\s+/i.test(cleaned)) {
    const token = cleaned.replace(/^Bearer\s+/i, "").replace(/\s+/g, "");
    return token ? `Bearer ${token}` : "";
  }

  return `Bearer ${cleaned.replace(/\s+/g, "")}`;
};
const allowsDirectUserApiKeyRoute = (route) => {
  return !isHiggsfieldImageRoute(route) && !isMidjourneyImageRoute(route) && !isMetasoImageRoute(route) &&
    route?.allowUserApiKeyWithoutLogin === true;
};
const shouldUseUserProvidedApiKey = (route, fallbackAuthorization) =>
  allowsDirectUserApiKeyRoute(route) &&
  Boolean(normalizeAuthorization(fallbackAuthorization));
const toPublicImageRouteSizeOverrides = (overrides) => {
  if (!overrides || typeof overrides !== "object") {
    return {};
  }

  return Object.entries(overrides).reduce((accumulator, [rawKey, rawValue]) => {
    const key = String(rawKey || "").trim().toLowerCase();
    const upstreamModel = String(rawValue?.upstreamModel || "").trim();
    const hasPointCost =
      rawValue?.pointCost !== undefined &&
      rawValue?.pointCost !== null &&
      rawValue?.pointCost !== "";
    const pointCost = hasPointCost ? toPointNumber(rawValue.pointCost, 0) : null;
    const parsedInputImagePointCost = Number.parseFloat(String(rawValue?.inputImagePointCost ?? ""));
    const inputImagePointCost =
      Number.isFinite(parsedInputImagePointCost) && parsedInputImagePointCost >= 0
        ? parsedInputImagePointCost
        : null;
    if (!normalizeRouteSizeKey(key)) {
      return accumulator;
    }
    const entry = {};
    if (upstreamModel) {
      entry.upstreamModel = upstreamModel;
    }
    if (hasPointCost && Number.isFinite(pointCost) && pointCost >= 0) {
      entry.pointCost = pointCost;
    }
    if (inputImagePointCost !== null) {
      entry.inputImagePointCost = inputImagePointCost;
    }
    if (entry.upstreamModel || Number.isFinite(entry.pointCost) || Number.isFinite(entry.inputImagePointCost)) {
      accumulator[key] = entry;
    }
    return accumulator;
  }, {});
};
const toPublicImageRoute = (route = {}) => ({
  id: String(route.id || "").trim(),
  label: String(route.label || "").trim(),
  modelFamily: String(route.modelFamily || "default").trim(),
  line: String(route.line || "default").trim(),
  transport: String(route.transport || "openai-image").trim(),
  mode: String(route.mode || "async").trim(),
  requiresDataUriReferences: isVisionaryImageRoute(route) || isMidjourneyImageRoute(route) ||
    isMetasoImageRoute(route) || (isHiggsfieldImageRoute(route) && Boolean(route.editPath)),
  ...(isHiggsfieldImageRoute(route) || isMetasoImageRoute(route) ? { editPath: route.editPath || "" } : {}),
  allowUserApiKeyWithoutLogin: allowsDirectUserApiKeyRoute(route),
  pointCost: toPointNumber(route.pointCost || 0),
  sizeOverrides: toPublicImageRouteSizeOverrides(route.sizeOverrides),
  supportedQualities: Array.isArray(route.supportedQualities)
    ? route.supportedQualities
    : undefined,
  // "url" lines can be downloaded straight from the upstream in fast mode.
  resultKind: route.resultKind === "url" ? "url" : "inline",
  sortOrder: Number(route.sortOrder || 0),
  isActive: route.isActive !== false,
  isDefaultRoute: route.isDefaultRoute === true,
  isDefaultNanoBananaLine: route.isDefaultNanoBananaLine === true,
});
const toPublicVideoRoute = (route = {}) => ({
  id: String(route.id || "").trim(),
  label: String(route.label || "").trim(),
  routeFamily: String(route.routeFamily || "default").trim(),
  line: String(route.line || "default").trim(),
  transport: String(route.transport || "openai-video").trim(),
  mode: String(route.mode || "async").trim(),
  allowUserApiKeyWithoutLogin: route.allowUserApiKeyWithoutLogin === true,
  pointCost: toPointNumber(route.pointCost || 0),
  sortOrder: Number(route.sortOrder || 0),
  isActive: route.isActive !== false,
  isDefaultRoute: route.isDefaultRoute === true,
});
const toPublicImageRouteCatalog = (catalog = {}) => ({
  defaultRouteId: String(catalog.defaultRouteId || "").trim(),
  defaultNanoBananaLine: String(catalog.defaultNanoBananaLine || "line1").trim(),
  routes: Array.isArray(catalog.routes) ? catalog.routes
    .filter(route => !isHiggsfieldImageRoute(route) || hasHiggsfieldImageKey())
    .filter(route => !isMidjourneyImageRoute(route) || isMidjourneyRouteReady(route))
    .filter(route => !isMetasoImageRoute(route) || isMetasoRouteReady(route))
    .map(toPublicImageRoute) : [],
});
const toPublicVideoRouteCatalog = (catalog = {}) => ({
  defaultRouteId: String(catalog.defaultRouteId || "").trim(),
  routes: Array.isArray(catalog.routes) ? catalog.routes.map((route) => toPublicVideoRoute(route)) : [],
});
const getRouteAuthorization = (
  route,
  fallbackAuthorization,
  { preferUserProvided = false, imageSize = "" } = {},
) => {
  const normalizedFallback = normalizeAuthorization(fallbackAuthorization);
  if (preferUserProvided && normalizedFallback) return normalizedFallback;

  const normalizedSize = String(imageSize || "").trim().toLowerCase();
  const sizeKey = ["1k", "2k", "4k", "8k"].includes(normalizedSize) ? normalizedSize : "";
  const sizeApiKeyEnv = sizeKey ? String(route?.sizeOverrides?.[sizeKey]?.apiKeyEnv || "").trim() : "";
  if (sizeApiKeyEnv) {
    const sizeConfigured = normalizeAuthorization(process.env[sizeApiKeyEnv]);
    if (sizeConfigured) return sizeConfigured;
    throw new Error(`Missing API key for image route ${route?.id || "unknown"} (${sizeApiKeyEnv})`);
  }

  const isMouxihubRoute = String(route?.transport || '').trim().toLowerCase() === "mouxihub-video";
  if (!isMouxihubRoute) {
    const directApiKey = route?.apiKey ? normalizeAuthorization(route.apiKey) : "";
    if (directApiKey) return directApiKey;
  }
  const configured = route?.apiKeyEnv ? process.env[route.apiKeyEnv] : "";
  const normalizedConfigured = normalizeAuthorization(configured);
  if (normalizedConfigured) return normalizedConfigured;

  if (isMouxihubRoute) {
    const envName = route?.apiKeyEnv || "unknown";
    throw new Error(`Missing API key for video route ${route?.id || "unknown"} (${envName})`);
  }

  if (normalizedFallback) return normalizedFallback;

  const envName = route?.apiKeyEnv || "unknown";
  throw new Error(
    `Missing API key for image route ${route?.id || "unknown"} (${envName})`,
  );
};
const applyRoutePathTemplate = (template, params = {}) =>
  String(template || "").replace(/\{(\w+)\}/g, (_, key) =>
    encodeURIComponent(params[key] ?? ""),
  );
const buildRouteUrl = (route, template, params = {}) =>
  `${trimTrailingSlash(route.baseUrl)}${applyRoutePathTemplate(template, params)}`;
const withVisionaryCompatibilityPrefix = (template = "") => {
  const path = String(template || "");
  if (path.startsWith("/compat/")) return path;
  return `/compat/${path.replace(/^\/+/, "")}`;
};
const buildImageTaskToken = (routeId, upstreamTaskId, imageSize = "") => {
  const normalizedSize = String(imageSize || "").trim().toLowerCase();
  const task = { routeId, upstreamTaskId };
  if (["1k", "2k", "4k", "8k"].includes(normalizedSize)) task.imageSize = normalizedSize;
  return Buffer.from(JSON.stringify(task), "utf8").toString("base64url");
};
const buildVideoTaskToken = (routeId, upstreamTaskId) =>
  Buffer.from(
    JSON.stringify({ routeId, upstreamTaskId }),
    "utf8",
  ).toString("base64url");
const buildLocalVideoContentUrl = (taskId) =>
  `/api/video/task/${encodeURIComponent(String(taskId || "").trim())}/content`;
const parseImageTaskToken = (token) => {
  try {
    const parsed = JSON.parse(
      Buffer.from(String(token || ""), "base64url").toString("utf8"),
    );
    if (parsed?.routeId && parsed?.upstreamTaskId) return parsed;
  } catch (error) {
    return null;
  }
  return null;
};
const fetchVisionaryRecordById = async ({
  route,
  authorization,
  upstreamTaskId,
}) => {
  const taskPath = route.taskPath || "/v1/tasks/{taskId}";
  const response = await requestWithRetry(
    () =>
      axios.get(buildRouteUrl(route, taskPath, { taskId: upstreamTaskId }), {
        headers: {
          Authorization: authorization,
          "Content-Type": "application/json",
        },
        timeout: 15000,
        httpsAgent: SHARED_HTTPS_AGENT,
      }),
    { retries: 1, delayMs: 250, label: `visionary-task-query-${route.id}` },
  );
  return unwrapVisionaryTask(response?.data || {});
};
const LOCAL_IMAGE_JOBS = new Map();
const LOCAL_IMAGE_JOB_TTL_MS = 30 * 60 * 1000;
const createLocalImageJobId = () =>
  `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
const setLocalImageJob = (jobId, patch) => {
  const existing = LOCAL_IMAGE_JOBS.get(jobId) || {};
  const next = {
    ...existing,
    ...patch,
    id: jobId,
    updatedAt: new Date().toISOString(),
  };
  LOCAL_IMAGE_JOBS.set(jobId, next);
  return next;
};
const getLocalImageJob = (jobId) => LOCAL_IMAGE_JOBS.get(jobId) || null;
const scheduleLocalImageJobCleanup = (jobId) => {
  setTimeout(() => {
    LOCAL_IMAGE_JOBS.delete(jobId);
  }, LOCAL_IMAGE_JOB_TTL_MS).unref?.();
};
const toImmediateImagePayload = (payload) => {
  const resultUrls = extractResultUrlsFromPayload(payload);
  return {
    ...payload,
    url: payload?.url || payload?.image_url || resultUrls[0] || null,
    image_url: payload?.image_url || payload?.url || resultUrls[0] || null,
    images: Array.isArray(payload?.images) ? payload.images : resultUrls,
  };
};
const shouldRunGptImage2SyncRouteInBackground = (route, requestBody = {}) => {
  const routeMode = String(route?.mode || "").trim().toLowerCase();
  const routeId = String(route?.id || "").trim();
  return (
    routeMode === "sync" &&
    routeId === "gpt-image-2-line2" &&
    isOpenAiImageRoute(route) &&
    isGptImage2RequestModel(requestBody.model)
  );
};
const createGeminiDataItems = (images = []) =>
  images.map((value) => {
    if (typeof value === "string" && value.startsWith("data:")) {
      const [, data = ""] = value.split(",", 2);
      return { b64_json: data };
    }
    return { url: value };
  });
const normalizeRouteSizeKey = (value = "") => {
  const normalized = String(value || "").trim().toLowerCase();
  return ["1k", "2k", "4k", "8k", "720p", "1080p"].includes(normalized) ? normalized : "";
};
const getRequestedRouteSizeKey = (requestBody = {}) => {
  const rawSize =
    requestBody.image_size ||
    requestBody.imageSize ||
    requestBody.size ||
    requestBody.generationConfig?.imageConfig?.imageSize ||
    requestBody.generationConfig?.image_config?.image_size ||
    "";
  return normalizeRouteSizeKey(rawSize);
};
const getRouteSizeOverride = (route, requestBody = {}) => {
  const sizeKey = getRequestedRouteSizeKey(requestBody);
  if (!route || !sizeKey) return null;
  return route?.sizeOverrides?.[sizeKey] || null;
};
const getRouteModelName = (route, requestBody = {}, fallbackModel = "") => {
  const sizeOverride = getRouteSizeOverride(route, requestBody);
  let modelName;
  if (sizeOverride?.upstreamModel) {
    modelName = sizeOverride.upstreamModel;
  } else if (route?.useRequestModel) {
    modelName = requestBody.model || fallbackModel;
  } else {
    modelName = route?.upstreamModel || requestBody.model || fallbackModel;
  }
  return normalizeMouxihubGptImageModelName(route, modelName, requestBody);
};
const isGeminiNativeStylePath = (route) => {
  const generatePath = String(route?.generatePath || "");
  return generatePath.includes("{model}") || /generatecontent/i.test(generatePath);
};
const isVisionaryImageRoute = (route) => {
  const routeId = String(route?.id || "").trim();
  const baseUrl = String(route?.baseUrl || "").trim().toLowerCase();
  const generatePath = String(route?.generatePath || "").trim().toLowerCase();
  return (
    VISION_ROUTE_IDS.has(routeId) ||
    baseUrl.includes("visionary.beer") ||
    generatePath.includes("/openapi/v1/images/generations")
  );
};
const isVisionarySeedreamRoute = (route) =>
  isVisionaryImageRoute(route) && /^seedream-/i.test(String(route?.modelFamily || "").trim());
const isGeminiNativeRoute = (route) =>
  route?.transport === "gemini-native" || isGeminiNativeStylePath(route);
const isOpenAiImageRoute = (route) =>
  route?.transport === "openai-image" && !isGeminiNativeStylePath(route);
const looksLikeBase64Image = (value = "") => {
  const compact = String(value || "").replace(/\s+/g, "");
  if (!compact || compact.length < 80) return false;
  return /^[A-Za-z0-9+/_-]+={0,2}$/.test(compact);
};
const guessDataUriMimeType = (base64 = "") => {
  const head = String(base64 || "").slice(0, 16);
  if (head.startsWith("iVBOR")) return "image/png";
  if (head.startsWith("/9j/")) return "image/jpeg";
  if (head.startsWith("R0lGOD")) return "image/gif";
  if (head.startsWith("UklGR")) return "image/webp";
  return "image/png";
};
const ensureDataUriImage = (value) => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^data:image\//i.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const compact = trimmed.replace(/\s+/g, "");
  if (!looksLikeBase64Image(compact)) return trimmed;
  const mimeType = guessDataUriMimeType(compact);
  return `data:${mimeType};base64,${compact}`;
};
const unwrapMiswrappedImageUrl = (value = "") => {
  const trimmed = String(value || "").trim();
  const match = trimmed.match(/^data:image\/[^;,]+;base64,(https?:\/\/[\s\S]+)$/i);
  return match ? match[1].trim() : trimmed;
};
const normalizeImageResultValue = (value) => {
  if (typeof value !== "string") return "";
  const trimmed = unwrapMiswrappedImageUrl(value);
  if (!trimmed) return "";
  // JPEG bytes begin with /9j/: normalize bytes before accepting relative URLs.
  const inline = trimmed.match(/^data:image\/[^;,]+;base64,([\s\S]+)$/i);
  const bytes = (inline ? inline[1] : trimmed).replace(/\s+/g, "");
  if (/^(\/9j\/|iVBOR|R0lGOD|UklGR)/.test(bytes) && /^[A-Za-z0-9+/]+={0,2}$/.test(bytes)) {
    return `data:${guessDataUriMimeType(bytes)};base64,${bytes}`;
  }
  if (isUsableResultUrl(trimmed)) return trimmed;
  return `data:image/png;base64,${trimmed}`;
};
const applyVisionaryImageCompat = (requestBody = {}) => {
  const normalizeArray = (value) => {
    if (Array.isArray(value)) {
      return value.map((item) => ensureDataUriImage(item)).filter((item) => String(item || "").trim().length > 0);
    }
    const normalized = ensureDataUriImage(value);
    return normalized ? [normalized] : [];
  };

  const imageArray =
    normalizeArray(requestBody.images).length > 0
      ? normalizeArray(requestBody.images)
      : normalizeArray(requestBody.image);
  if (imageArray.length > 0) {
    requestBody.images = imageArray;
  }
  const normalized = normalizeVisionaryImageRequest(requestBody);
  for (const key of Object.keys(requestBody)) delete requestBody[key];
  Object.assign(requestBody, normalized);
};
const getNanoBananaLayerSurchargePerImage = (route, requestBody = {}) =>
  route?.modelFamily === "nano-banana-3" &&
  String(route?.line || "").toLowerCase() === "directapi" &&
  requestBody.layers === true
    ? 3
    : 0;
const getRoutePointCost = (route, quantity = 1, requestBody = {}) => {
  const sizeOverride = getRouteSizeOverride(route, requestBody);
  const basePointCost = toPointNumber(sizeOverride?.pointCost ?? route?.pointCost ?? 0);
  const pointCost = basePointCost + getNanoBananaLayerSurchargePerImage(route, requestBody);
  return toPointNumber(Math.max(0, pointCost) * Math.max(1, Number(quantity || 1)), 0);
};
const getVideoDurationSeconds = (requestBody = {}, model = null) => {
  const parsed = Number.parseFloat(String(requestBody.duration || model?.defaultDuration || 0));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
};
const getVideoPointCost = (route, model = null, requestBody = {}) => {
  if (model?.pricingMode === "per_second") {
    const durationSeconds = getVideoDurationSeconds(requestBody, model);
    const pointCostPerSecond = toPointNumber(model.pointCostPerSecond || 0);
    if (durationSeconds > 0 && pointCostPerSecond > 0) {
      return toPointNumber(durationSeconds * pointCostPerSecond, 0);
    }
  }
  return getRoutePointCost(route, 1, requestBody);
};
const resolveRequestedImageModel = async (requestBody = {}) => {
  const modelId = String(requestBody?.modelId || "").trim();
  if (modelId) {
    return getImageModelById(modelId, { includeInactive: true });
  }
  if (['Midjourney v8.2-特惠', 'mj-v8.2'].includes(requestBody?.model)) {
    return getImageModelById(MIDJOURNEY_IMAGE_MODEL, { includeInactive: true });
  }
  return getImageModelByRequestModel(requestBody?.model, { includeInactive: true });
};
const resolveRequestedVideoModel = async (requestBody = {}, { includeInactive = false } = {}) => {
  const modelId = String(requestBody?.modelId || "").trim();
  if (modelId) {
    return getVideoModelById(modelId, { includeInactive });
  }
  return getVideoModelByRequestModel(requestBody?.model, { includeInactive });
};
const EMERGENCY_ADMIN_API_KEYS = [
  process.env.BILLING_ADMIN_API_KEY,
  process.env.ANNOUNCEMENT_ADMIN_API_KEY,
]
  .map((value) => String(value || "").trim())
  .filter(Boolean);
const parsePositivePage = (value, fallback = 1) => {
  const parsed = Number.parseInt(String(value ?? fallback), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};
const parsePointValue = (value, fallback = 0) => toPointNumber(value, fallback);
const parsePositivePointValue = (value, fallback = 0) => {
  const point = toPointNumber(value, fallback);
  return point > 0 ? point : 0;
};

const parseBillingFilterText = (value) => String(value || "").trim();
const buildAdminActorMeta = async (req) => {
  const actor =
    req?.authUser ||
    (await getSessionUserFromRequest(req).catch(() => null));
  return {
    actorUserId: String(actor?.userId || "").trim() || null,
    actorEmail: String(actor?.email || "").trim().toLowerCase() || null,
    actorDisplayName: String(actor?.displayName || "").trim() || null,
    actorRole: actor?.isSuperAdmin ? "super_admin" : actor?.isAdmin ? "admin" : "user",
  };
};
const logAdminCatalogChange = async (req, change) => {
  try {
    recordAdminChange({
      ...(await buildAdminActorMeta(req)),
      ...change,
    });
  } catch (error) {
    logger.warn("Failed to write admin change log", {
      message: error?.message || String(error),
      change,
    });
  }
};
const buildAdminUserListPayload = async (result) => {
  const userIds = Array.from(
    new Set(
      [...(result?.users || []), ...(result?.onlineUsers || [])]
        .map((user) => user.userId)
        .filter(Boolean),
    ),
  );
  const accountMap = await getAccountsByUserIds(userIds);
  return {
    success: true,
    total: Number(result?.total || 0),
    page: Number(result?.page || 1),
    pageSize: Number(result?.pageSize || userIds.length || 20),
    totalPages: Number(result?.totalPages || 1),
    onlineTotal: Number(result?.onlineTotal || 0),
    onlineWindowMinutes: Number(result?.onlineWindowMinutes || 5),
    onlineUsers: (result?.onlineUsers || []).map((user) => ({
      ...user,
      account: accountMap[user.userId] || null,
    })),
    users: (result?.users || []).map((user) => ({
      ...user,
      account: accountMap[user.userId] || null,
    })),
  };
};
const buildAdminUserDetailPayload = async (user, { ledgerPage = 1, ledgerPageSize = 20 } = {}) => {
  const account = await getAccountByUserId(user.userId);
  const ledger = account
    ? await getAccountLedger(account.accountId, {
        page: ledgerPage,
        pageSize: ledgerPageSize,
      })
    : {
        total: 0,
        page: parsePositivePage(ledgerPage, 1),
        pageSize: Math.min(100, parsePositivePage(ledgerPageSize, 20)),
        totalPages: 1,
        entries: [],
      };

  return {
    success: true,
    user,
    account,
    ledger,
    pricing: await getImageRoutePricing(),
  };
};
const mergeAdminRouteRuntimeStats = (catalog, stats = []) => {
  const routeCatalog = Array.isArray(catalog?.routes) ? catalog.routes : [];
  const runtimeById = new Map(
    (Array.isArray(stats) ? stats : []).map((item) => [String(item.routeId || "").trim(), item]),
  );
  const merged = routeCatalog.map((route) => {
    const runtime = runtimeById.get(route.id) || {};
    runtimeById.delete(route.id);
    return {
      routeId: route.id,
      label: route.label,
      description: route.description || "",
      mediaType: route.mediaType || "image",
      modelFamily: route.modelFamily || route.routeFamily || "unknown",
      line: route.line,
      mode: route.mode,
      transport: route.transport,
      baseUrl: route.baseUrl,
      pointCost: toPointNumber(route.pointCost || 0),
      isActive: route.isActive !== false,
      isDefaultRoute: route.isDefaultRoute === true,
      isDefaultNanoBananaLine: route.isDefaultNanoBananaLine === true,
      totalCharges: 0,
      successfulCharges: 0,
      failedCharges: 0,
      pendingTasks: 0,
      grossChargePoints: 0,
      refundedPoints: 0,
      netSpentPoints: 0,
      requestsLast24h: 0,
      successfulLast24h: 0,
      failedLast24h: 0,
      requestsLast30m: 0,
      successfulLast30m: 0,
      failedLast30m: 0,
      grossChargePointsLast30m: 0,
      refundedPointsLast30m: 0,
      netSpentPointsLast30m: 0,
      successRateLast30m: 0,
      successRate: 0,
      successRateLast24h: 0,
      lastChargeAt: null,
      ...runtime,
    };
  });

  for (const [routeId, runtime] of runtimeById.entries()) {
    merged.push({
      routeId,
      label: routeId || "Unknown Route",
      description: "",
      mediaType: runtime?.mediaType || "unknown",
      modelFamily: "unknown",
      line: runtime?.line || "unknown",
      mode: "unknown",
      transport: "unknown",
      baseUrl: "",
      pointCost: 0,
      isActive: false,
      isDefaultRoute: false,
      isDefaultNanoBananaLine: false,
      totalCharges: 0,
      successfulCharges: 0,
      failedCharges: 0,
      pendingTasks: 0,
      grossChargePoints: 0,
      refundedPoints: 0,
      netSpentPoints: 0,
      requestsLast24h: 0,
      successfulLast24h: 0,
      failedLast24h: 0,
      requestsLast30m: 0,
      successfulLast30m: 0,
      failedLast30m: 0,
      grossChargePointsLast30m: 0,
      refundedPointsLast30m: 0,
      netSpentPointsLast30m: 0,
      successRateLast30m: 0,
      successRate: 0,
      successRateLast24h: 0,
      lastChargeAt: null,
      ...runtime,
    });
  }

  return merged.sort((left, right) => {
    if (right.requestsLast24h !== left.requestsLast24h) {
      return right.requestsLast24h - left.requestsLast24h;
    }
    if (right.totalCharges !== left.totalCharges) {
      return right.totalCharges - left.totalCharges;
    }
    return String(left.label || left.routeId || "").localeCompare(
      String(right.label || right.routeId || ""),
    );
  });
};
const mergeAdminModelRuntimeStats = (catalog, stats = []) => {
  const modelCatalog = Array.isArray(catalog?.models) ? catalog.models : [];
  const byId = new Map(modelCatalog.map((model) => [String(model.id || "").trim(), model]));
  const byRequestModel = new Map(
    modelCatalog
      .filter((model) => model.requestModel)
      .map((model) => [String(model.requestModel || "").trim(), model]),
  );
  const consumedIds = new Set();
  const mergedFromStats = (Array.isArray(stats) ? stats : []).map((runtime) => {
    const runtimeModelId = String(runtime?.modelId || "").trim();
    const runtimeRequestModel = String(runtime?.requestModel || "").trim();
    const model =
      (runtimeModelId && byId.get(runtimeModelId)) ||
      (runtimeRequestModel && byRequestModel.get(runtimeRequestModel)) ||
      null;
    if (model?.id) consumedIds.add(model.id);
    return {
      modelKey: runtime?.modelKey || model?.id || runtimeRequestModel || "unknown",
      modelId: model?.id || runtimeModelId || null,
      label: model?.label || runtimeRequestModel || runtimeModelId || "Unknown Model",
      description: model?.description || "",
      mediaType: model?.mediaType || runtime?.mediaType || "unknown",
      modelFamily: model?.modelFamily || "unknown",
      routeFamily: model?.routeFamily || "unknown",
      requestModel: model?.requestModel || runtimeRequestModel || "",
      selectorCost: toPointNumber(model?.selectorCost || 0),
      panelLayout: model?.panelLayout || "default",
      sizeBehavior: model?.sizeBehavior || "passthrough",
      isActive: model?.isActive !== false,
      isDefaultModel: model?.isDefaultModel === true,
      totalCharges: 0,
      successfulCharges: 0,
      failedCharges: 0,
      pendingTasks: 0,
      grossChargePoints: 0,
      refundedPoints: 0,
      netSpentPoints: 0,
      requestsLast24h: 0,
      successfulLast24h: 0,
      failedLast24h: 0,
      requestsLast30m: 0,
      successfulLast30m: 0,
      failedLast30m: 0,
      grossChargePointsLast30m: 0,
      refundedPointsLast30m: 0,
      netSpentPointsLast30m: 0,
      successRateLast30m: 0,
      successRate: 0,
      successRateLast24h: 0,
      lastChargeAt: null,
      ...runtime,
    };
  });

  const idleModels = modelCatalog
    .filter((model) => !consumedIds.has(model.id))
    .map((model) => ({
      modelKey: model.id,
      modelId: model.id,
      label: model.label,
      description: model.description || "",
      mediaType: model.mediaType || "image",
      modelFamily: model.modelFamily,
      routeFamily: model.routeFamily,
      requestModel: model.requestModel || "",
      selectorCost: toPointNumber(model.selectorCost || 0),
      panelLayout: model.panelLayout || "default",
      sizeBehavior: model.sizeBehavior || "passthrough",
      isActive: model.isActive !== false,
      isDefaultModel: model.isDefaultModel === true,
      totalCharges: 0,
      successfulCharges: 0,
      failedCharges: 0,
      pendingTasks: 0,
      grossChargePoints: 0,
      refundedPoints: 0,
      netSpentPoints: 0,
      requestsLast24h: 0,
      successfulLast24h: 0,
      failedLast24h: 0,
      requestsLast30m: 0,
      successfulLast30m: 0,
      failedLast30m: 0,
      grossChargePointsLast30m: 0,
      refundedPointsLast30m: 0,
      netSpentPointsLast30m: 0,
      successRateLast30m: 0,
      successRate: 0,
      successRateLast24h: 0,
      lastChargeAt: null,
    }));

  return [...mergedFromStats, ...idleModels].sort((left, right) => {
    if (right.requestsLast24h !== left.requestsLast24h) {
      return right.requestsLast24h - left.requestsLast24h;
    }
    if (right.totalCharges !== left.totalCharges) {
      return right.totalCharges - left.totalCharges;
    }
    return String(left.label || left.modelKey || "").localeCompare(
      String(right.label || right.modelKey || ""),
    );
  });
};
const buildAdminDashboardPayload = async () => {
  const [
    authOverview,
    billingOverview,
    imageRouteCatalog,
    imageModelCatalog,
    videoRouteCatalog,
    videoModelCatalog,
  ] = await Promise.all([
    getAdminAuthOverview({
      onlineWindowMinutes: 5,
      recentWindowDays: 7,
    }),
    getAdminBillingOverview({
      recentWindowHours: 24,
    }),
    getImageRouteCatalog({ includeInactive: true }),
    getImageModelCatalog({ includeInactive: true }),
    getVideoRouteCatalog({ includeInactive: true }),
    getVideoModelCatalog({ includeInactive: true }),
  ]);

  const combinedRouteCatalog = {
    defaultRouteId: imageRouteCatalog?.defaultRouteId || "",
    defaultNanoBananaLine: imageRouteCatalog?.defaultNanoBananaLine || "",
    routes: [
      ...((imageRouteCatalog?.routes || []).map((route) => ({
        ...route,
        mediaType: "image",
      }))),
      ...((videoRouteCatalog?.routes || []).map((route) => ({
        ...route,
        modelFamily: route.routeFamily,
        mediaType: "video",
        isDefaultNanoBananaLine: false,
      }))),
    ],
  };
  const combinedModelCatalog = {
    defaultModelId: imageModelCatalog?.defaultModelId || "",
    models: [
      ...((imageModelCatalog?.models || []).map((model) => ({
        ...model,
        mediaType: "image",
      }))),
      ...((videoModelCatalog?.models || []).map((model) => ({
        ...model,
        mediaType: "video",
        panelLayout: "video",
        sizeBehavior: "video",
      }))),
    ],
  };

  const routeStats = mergeAdminRouteRuntimeStats(
    combinedRouteCatalog,
    billingOverview?.routeStats || [],
  );
  const modelStats = mergeAdminModelRuntimeStats(
    combinedModelCatalog,
    billingOverview?.modelStats || [],
  );
  const imageRouteStats = routeStats.filter((item) => item.mediaType === "image");
  const videoRouteStats = routeStats.filter((item) => item.mediaType === "video");
  const imageModelStats = modelStats.filter((item) => item.mediaType === "image");
  const videoModelStats = modelStats.filter((item) => item.mediaType === "video");

  return {
    success: true,
    generatedAt: new Date().toISOString(),
    windows: {
      onlineWindowMinutes: Number(authOverview?.onlineWindowMinutes || 5),
      recentUserWindowDays: Number(authOverview?.recentWindowDays || 7),
      recentRuntimeWindowHours: Number(billingOverview?.recentWindowHours || 24),
    },
    auth: authOverview,
    billing: billingOverview?.overall || null,
    routeCatalog: {
      defaultRouteId: imageRouteCatalog?.defaultRouteId || "",
      defaultNanoBananaLine: imageRouteCatalog?.defaultNanoBananaLine || "",
      totalRoutes: combinedRouteCatalog.routes.length,
      activeRoutes: combinedRouteCatalog.routes.filter((route) => route.isActive !== false).length,
      imageTotalRoutes: Array.isArray(imageRouteCatalog?.routes) ? imageRouteCatalog.routes.length : 0,
      imageActiveRoutes: Array.isArray(imageRouteCatalog?.routes)
        ? imageRouteCatalog.routes.filter((route) => route.isActive !== false).length
        : 0,
      videoTotalRoutes: Array.isArray(videoRouteCatalog?.routes) ? videoRouteCatalog.routes.length : 0,
      videoActiveRoutes: Array.isArray(videoRouteCatalog?.routes)
        ? videoRouteCatalog.routes.filter((route) => route.isActive !== false).length
        : 0,
    },
    modelCatalog: {
      defaultModelId: imageModelCatalog?.defaultModelId || "",
      totalModels: combinedModelCatalog.models.length,
      activeModels: combinedModelCatalog.models.filter((model) => model.isActive !== false).length,
      imageTotalModels: Array.isArray(imageModelCatalog?.models) ? imageModelCatalog.models.length : 0,
      imageActiveModels: Array.isArray(imageModelCatalog?.models)
        ? imageModelCatalog.models.filter((model) => model.isActive !== false).length
        : 0,
      videoTotalModels: Array.isArray(videoModelCatalog?.models) ? videoModelCatalog.models.length : 0,
      videoActiveModels: Array.isArray(videoModelCatalog?.models)
        ? videoModelCatalog.models.filter((model) => model.isActive !== false).length
        : 0,
    },
    routeStats,
    modelStats,
    imageRouteStats,
    videoRouteStats,
    imageModelStats,
    videoModelStats,
  };
};
let adminDashboardCache = {
  expiresAt: 0,
  payload: null,
};
let adminDashboardInflight = null;
const getCachedAdminDashboardPayload = async ({ force = false } = {}) => {
  const now = Date.now();
  if (
    !force &&
    ADMIN_DASHBOARD_CACHE_TTL_MS > 0 &&
    adminDashboardCache.payload &&
    adminDashboardCache.expiresAt > now
  ) {
    return adminDashboardCache.payload;
  }

  if (!force && adminDashboardInflight) {
    return adminDashboardInflight;
  }

  adminDashboardInflight = buildAdminDashboardPayload()
    .then((payload) => {
      adminDashboardCache = {
        payload,
        expiresAt: Date.now() + ADMIN_DASHBOARD_CACHE_TTL_MS,
      };
      return payload;
    })
    .finally(() => {
      adminDashboardInflight = null;
    });

  return adminDashboardInflight;
};
const sendBillingError = (res, error) => {
  if (error instanceof BillingError) {
    const normalized = normalizeGenerationError(error, 400);
    return res.status(normalized.status).json({
      error: normalized.error,
      code: normalized.code,
      status: normalized.status,
      currentPoints: error.currentPoints,
      requiredPoints: error.requiredPoints,
    });
  }
  return null;
};
const parseVideoTaskToken = (token) => {
  try {
    const parsed = JSON.parse(
      Buffer.from(String(token || ""), "base64url").toString("utf8"),
    );
    if (parsed?.routeId && parsed?.upstreamTaskId) return parsed;
  } catch (error) {
    return null;
  }
  return null;
};
const normalizeGenerationUiMode = (value = "canvas") => {
  const normalized = String(value || "canvas").trim().toLowerCase();
  return normalized === "classic" ? "classic" : "canvas";
};
const normalizeGenerationMediaType = (value = "IMAGE") => {
  const normalized = String(value || "IMAGE").trim().toUpperCase();
  return normalized === "VIDEO" ? "VIDEO" : "IMAGE";
};
const normalizeClientLiveTaskIds = (value) =>
  Array.from(
    new Set(
      (Array.isArray(value) ? value : [value])
        .map((item) => String(item || "").trim())
        .filter(Boolean),
    ),
  );
const dedupeResultUrls = (urls = []) =>
  Array.from(
    new Set(
      (Array.isArray(urls) ? urls : [])
        .map((item) => String(item || "").trim())
        .filter(Boolean),
    ),
  );
const isUsableResultUrl = (value = "") => {
  const trimmed = String(value || "").trim();
  return (
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed.startsWith("data:") ||
    trimmed.startsWith("/")
  );
};
const collectResultUrls = (value, bucket = []) => {
  if (!value) return bucket;

  if (typeof value === "string") {
    const trimmed = /^data:image\//i.test(value) ? normalizeImageResultValue(value) : unwrapMiswrappedImageUrl(value);
    if (isUsableResultUrl(trimmed)) {
      bucket.push(trimmed);
    }
    return bucket;
  }

  if (Array.isArray(value)) {
    value.forEach((item) => collectResultUrls(item, bucket));
    return bucket;
  }

  if (typeof value !== "object") return bucket;

  [
    "url",
    "output",
    "image_url",
    "imageUrl",
    "video_url",
    "videoUrl",
    "src",
  ].forEach((key) => {
    if (value[key]) {
      collectResultUrls(value[key], bucket);
    }
  });

  if (typeof value.b64_json === "string" && value.b64_json.trim()) {
    const normalized = normalizeImageResultValue(value.b64_json);
    if (normalized) bucket.push(normalized);
  }

  Object.keys(value).forEach((key) => {
    const nestedValue = value[key];
    if (nestedValue && typeof nestedValue === "object") {
      collectResultUrls(nestedValue, bucket);
    }
  });

  return bucket;
};
const extractResultUrlsFromPayload = (payload) =>
  dedupeResultUrls(collectResultUrls(payload, []));
const extractResultStatus = (payload) =>
  extractVideoTaskStatus(payload);
const hasExplicitImageTaskId = (payload) =>
  Boolean(
    payload?.task_id ||
      payload?.taskId ||
      payload?.data?.task_id ||
      payload?.data?.taskId,
  );
const isImmediateImageResultPayload = (payload, resultUrls = extractResultUrlsFromPayload(payload)) =>
  resultUrls.length > 0 &&
  (isTaskSuccessStatus(extractResultStatus(payload)) ||
    (!extractResultStatus(payload) && !hasExplicitImageTaskId(payload)));
const buildGenerationRecordPayload = async ({
  req,
  billingAccount = null,
  mediaType = "IMAGE",
  actionName = "",
  prompt = "",
  modelId = null,
  modelName = "",
  route = null,
  quantity = 1,
  aspectRatio = null,
  outputSize = null,
  uiMode = "canvas",
  taskId = null,
  status = "PENDING",
  resultUrls = [],
  previewUrl = null,
  errorMessage = null,
  meta = null,
}) => {
  const authUser = req?.authUser;
  const userId = String(authUser?.userId || "").trim();
  if (!userId) return null;

  const resolvedAccount =
    billingAccount || (await Promise.resolve().then(() => getAccountByUserId(userId)).catch(() => null));

  const jobContext = imageJobContext.getStore();
  const record = await createGenerationRecord({
    userId,
    accountId: resolvedAccount?.accountId || null,
    ownerEmail:
      String(authUser?.email || resolvedAccount?.ownerEmail || "")
        .trim()
        .toLowerCase() || null,
    uiMode: normalizeGenerationUiMode(uiMode),
    mediaType: normalizeGenerationMediaType(mediaType),
    actionName,
    prompt,
    modelId: modelId || null,
    modelName: modelName || null,
    routeId: route?.id || null,
    routeLabel: route?.label || null,
    taskId: jobContext?.taskId || taskId || null,
    status,
    quantity,
    aspectRatio: aspectRatio || null,
    outputSize: outputSize || null,
    previewUrl: previewUrl || null,
    resultUrls,
    errorMessage: errorMessage || null,
    meta: jobContext ? { ...(meta || {}), imageJobId: jobContext.taskId } : meta || null,
  });
  if (jobContext && record?.id) await jobContext.persist({ generationRecordId: record.id, accountId: resolvedAccount?.accountId || null, routeId: route?.id || null, modelId: modelId || null, upstreamStartedAt: new Date().toISOString(),
    generationInfo: { source: 'generated', recordId: record.id, modelId: modelId || undefined, modelName: modelName || undefined,
      routeId: route?.id || undefined, routeLabel: route?.label || undefined, outputSize: outputSize || undefined, aspectRatio: aspectRatio || undefined },
  });
  return record;
};
const completeGenerationRecordSuccessSafe = async ({
  recordId = null,
  taskId = null,
  resultUrls = [],
  previewUrl = null,
  outputSize = null,
  aspectRatio = null,
  meta = null,
}) => {
  if (imageJobContext.getStore()) return;
  const normalizedUrls = dedupeResultUrls(resultUrls);
  const updates = {
    status: "SUCCESS",
    resultUrls: normalizedUrls,
    previewUrl: previewUrl || normalizedUrls[0] || null,
    outputSize: outputSize || null,
    aspectRatio: aspectRatio || null,
    meta: meta || null,
  };

  if (recordId) {
    await completeGenerationRecord(recordId, updates).catch(() => null);
  }
  if (taskId) {
    await completeGenerationRecordByTaskId(taskId, updates).catch(() => null);
  }
};
const buildGeneratedAssetContext = ({
  req = null,
  billingAccount = null,
  generationRecord = null,
  route = null,
  modelId = null,
  taskId = null,
  requestId = null,
} = {}) => ({
  userId:
    req?.authUser?.userId ||
    generationRecord?.userId ||
    billingAccount?.userId ||
    billingAccount?.ownerUserId ||
    "anonymous",
  recordId: generationRecord?.id || null,
  taskId: taskId || generationRecord?.taskId || null,
  routeId: route?.id || null,
  routeLine: route?.line || null,
  routeBaseUrl: route?.baseUrl || null,
  routeGeneratePath: route?.generatePath || null,
  modelId: modelId || generationRecord?.modelId || null,
  requestId,
});
const mergeGeneratedAssetMeta = (meta = null, persisted = null) => {
  if (!persisted?.enabled) return meta || null;
  return {
    ...(meta || {}),
    assetPersistence: {
      enabled: true,
      stored: persisted.assets?.length || 0,
      failed: persisted.errors?.length || 0,
      assets: (persisted.assets || []).map((asset) => ({
        objectKey: asset.objectKey || null,
        storedUrl: asset.storedUrl || null,
        thumbnailUrl: asset.thumbnailUrl || null,
        mimeType: asset.mimeType || null,
        size: asset.size || null,
        skipped: asset.skipped === true,
        reason: asset.reason || null,
      })),
      errors: (persisted.errors || []).map((item) => ({
        error: item.error || "Generated asset persistence failed",
      })),
    },
  };
};
const persistImageResultPayloadSafe = async ({
  payload = null,
  resultUrls = [],
  req = null,
  billingAccount = null,
  generationRecord = null,
  route = null,
  modelId = null,
  taskId = null,
  requestId = null,
} = {}) => {
  const context = imageJobContext.getStore();
  if (context) {
    const urls = dedupeResultUrls(resultUrls);
    if (urls.length && !isTaskFailureStatus(extractResultStatus(payload))) context.generationSucceeded = true;
    return Promise.resolve({ payload, resultUrls: urls, previewUrl: urls[0] || null, enabled: false });
  }
  return persistGeneratedImageResults({
    payload,
    resultUrls,
    context: buildGeneratedAssetContext({
      req,
      billingAccount,
      generationRecord,
      route,
      modelId,
      taskId,
      requestId,
    }),
    logger,
  });
};
const completeGenerationRecordFailureSafe = async ({
  recordId = null,
  taskId = null,
  errorMessage = "",
  outputSize = null,
  aspectRatio = null,
  meta = null,
}) => {
  if (imageJobContext.getStore()) return;
  const updates = {
    status: "FAILED",
    errorMessage: errorMessage || null,
    outputSize: outputSize || null,
    aspectRatio: aspectRatio || null,
    meta: meta || null,
  };

  if (recordId) {
    await completeGenerationRecord(recordId, updates).catch(() => null);
  }
  if (taskId) {
    await completeGenerationRecordByTaskId(taskId, updates).catch(() => null);
  }
};
const sendAuthError = (res, error) => {
  if (error instanceof AuthError) {
    const statusByCode = {
      AUTH_LOGIN_REQUIRED: 401,
      AUTH_INVALID_CREDENTIALS: 401,
      AUTH_INVALID_CURRENT_PASSWORD: 400,
      AUTH_PASSWORD_NOT_SET: 400,
      AUTH_USER_DISABLED: 403,
      ADMIN_REQUIRED: 403,
      SUPER_ADMIN_REQUIRED: 403,
      ADMIN_PASSWORD_RESET_FORBIDDEN: 403,
      EMAIL_DELIVERY_NOT_CONFIGURED: 500,
      EMAIL_ALREADY_EXISTS: 409,
      EMAIL_CODE_COOLDOWN: 429,
      INVALID_EMAIL: 400,
      INVALID_PASSWORD: 400,
      INVALID_EMAIL_CODE: 400,
      INVALID_USER_ROLE: 400,
      INVALID_USER_STATUS: 400,
      LAST_SUPER_ADMIN_PROTECTED: 400,
      EMAIL_CODE_REQUIRED: 400,
      EMAIL_CODE_PURPOSE_MISMATCH: 400,
      EMAIL_CODE_EXPIRED: 400,
      EMAIL_CODE_INVALID: 400,
      EMAIL_CODE_LOCKED: 429,
      PASSWORD_RESET_USER_NOT_FOUND: 404,
      USER_NOT_FOUND: 404,
    };

    return res.status(statusByCode[error.code] || 400).json({
      error: error.message,
      code: error.code,
      waitSeconds: error.waitSeconds,
    });
  }
  return null;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const DEFAULT_GENERATION_ERROR_MESSAGE = "请求失败，未返回错误详情";
const NON_IDEMPOTENT_UPSTREAM_ERROR_MESSAGE =
  "Upstream connection closed after the generation request was sent. Automatic retry is disabled to avoid duplicate billing. Please check the upstream dashboard before retrying manually.";
const isRetryableNetworkError = (error) => {
  if (!error) return false;
  if (error.response) return false;
  const code = String(
    error.code || error.cause?.code || error.cause?.cause?.code || "",
  ).toUpperCase();
  const message = String(error.message || "").toLowerCase();
  const causeMessage = String(
    error.cause?.message || error.cause?.cause?.message || "",
  ).toLowerCase();
  return (
    code === "ECONNRESET" ||
    code === "ECONNABORTED" ||
    code === "ETIMEDOUT" ||
    code === "EPROTO" ||
    code === "UND_ERR_SOCKET" ||
    code === "UND_ERR_CONNECT_TIMEOUT" ||
    code === "EAI_AGAIN" ||
    message.includes("client network socket disconnected before secure tls connection was established") ||
    message.includes("socket hang up") ||
    message.includes("bad record mac") ||
    message.includes("decryption failed") ||
    message.includes("ssl routines") ||
    message.includes("fetch failed") ||
    causeMessage.includes("client network socket disconnected before secure tls connection was established") ||
    causeMessage.includes("socket hang up") ||
    causeMessage.includes("bad record mac") ||
    causeMessage.includes("decryption failed") ||
    causeMessage.includes("ssl routines") ||
    causeMessage.includes("other side closed") ||
    causeMessage.includes("connect timeout")
  );
};
const toSafeHttpStatus = (status, fallbackStatus = 500) => {
  const numeric = Number.parseInt(String(status || fallbackStatus), 10);
  if (!Number.isFinite(numeric)) return fallbackStatus;
  if (numeric < 400 || numeric > 599) return fallbackStatus;
  return numeric;
};
const formatErrorValue = (value) => {
  if (!value) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch (_error) {
    return String(value);
  }
};

const sanitizeErrorText = (value = "", { maxLength = 1000 } = {}) => {
  const cleaned = String(value || "")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\bsk[_-][A-Za-z0-9._-]{8,}\b/g, "sk_[redacted]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "AIza[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  if (!maxLength || cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength)}...`;
};

const extractTraceId = (value = "") => {
  const text = String(value || "");
  const match = text.match(/(?:trace\s*id|traceid|trace_id|request[_\s-]*id)\s*[:：]?\s*([A-Za-z0-9._-]{6,})/i);
  return match?.[1] || "";
};

const stripTraceId = (value = "") =>
  String(value || "")
    .replace(/[（(]\s*(?:trace\s*id|traceid|trace_id|request[_\s-]*id)\s*[:：]?\s*[A-Za-z0-9._-]{6,}\s*[）)]/gi, "")
    .replace(/\s*(?:trace\s*id|traceid|trace_id|request[_\s-]*id)\s*[:：]\s*[A-Za-z0-9._-]{6,}\s*/gi, " ")
    .trim();

const parseJsonLikeErrorString = (value = "") => {
  const text = String(value || "").trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (_error) {
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    try {
      return JSON.parse(jsonMatch[0]);
    } catch (_innerError) {
      return null;
    }
  }
};

const isMeaningfulGenerationErrorText = (value) => {
  const text = String(value || "").trim();
  if (!text) return false;
  return !["success", "succeeded", "ok", "completed", "complete", "done"].includes(
    text.toLowerCase(),
  );
};

const getValueByPath = (obj, path) =>
  String(path || "")
    .split(".")
    .reduce((current, key) => {
      if (!current || typeof current !== "object") return undefined;
      return current[key];
    }, obj);

const GENERATION_ERROR_MESSAGE_PATHS = [
  "fail_reason",
  "failReason",
  "failure_reason",
  "failureReason",
  "error_message",
  "errorMessage",
  "reason",
  "data.fail_reason",
  "data.failReason",
  "data.failure_reason",
  "data.failureReason",
  "data.error_message",
  "data.errorMessage",
  "data.reason",
  "data.error.message",
  "error.fail_reason",
  "error.failReason",
  "error.failure_reason",
  "error.failureReason",
  "error.error_message",
  "error.errorMessage",
  "error.reason",
  "error.message",
  "message",
  "details",
  "msg",
  "data.message",
  "data.details",
  "data.msg",
  "code",
  "data.code",
];

const getGenerationFailureMessageFromData = (data) => {
  if (!data) return "";
  if (typeof data === "string") {
    const parsed = parseJsonLikeErrorString(data);
    if (parsed && parsed !== data) {
      const parsedMessage = getGenerationFailureMessageFromData(parsed);
      if (parsedMessage) return parsedMessage;
    }
    return isMeaningfulGenerationErrorText(data) ? data.trim() : "";
  }
  if (typeof data !== "object") {
    return isMeaningfulGenerationErrorText(data) ? String(data).trim() : "";
  }

  for (const path of GENERATION_ERROR_MESSAGE_PATHS) {
    const value = getValueByPath(data, path);
    if (isMeaningfulGenerationErrorText(value)) return String(value).trim();
  }

  if (isMeaningfulGenerationErrorText(data.error)) return String(data.error).trim();
  return "";
};

const getErrorData = (error) => {
  const data = error?.response?.data;
  if (typeof data === "string") {
    return parseJsonLikeErrorString(data) || data;
  }
  return data;
};

const getNestedErrorValue = (data, key) => {
  if (!data || typeof data !== "object") return "";
  const nested = data.error && typeof data.error === "object" ? data.error : null;
  return data[key] || nested?.[key] || "";
};

const buildGenerationErrorMeta = (error, data) => {
  const parts = [];
  const status = error?.response?.status;
  const geminiNative = error?.geminiNative || null;
  const upstreamType = getNestedErrorValue(data, "type");
  const upstreamParam = getNestedErrorValue(data, "param");

  if (status) parts.push(`upstream_status=${status}`);
  if (geminiNative?.routeId) parts.push(`route=${geminiNative.routeId}`);
  if (geminiNative?.model) parts.push(`model=${geminiNative.model}`);
  if (geminiNative?.imageSize) parts.push(`imageSize=${geminiNative.imageSize}`);
  if (geminiNative?.aspectRatio) parts.push(`aspectRatio=${geminiNative.aspectRatio}`);
  if (upstreamType) parts.push(`type=${upstreamType}`);
  if (upstreamParam) parts.push(`param=${upstreamParam}`);

  return sanitizeErrorText(parts.join("; "), { maxLength: 200 });
};

const getGenerationErrorMessage = (error, data) => {
  const dataMessage = getGenerationFailureMessageFromData(data);
  if (dataMessage) return dataMessage;
  if (isMeaningfulGenerationErrorText(error?.message)) return error.message;
  return DEFAULT_GENERATION_ERROR_MESSAGE;
};

const normalizeGenerationError = (error, fallbackStatus = 500) => {
  const data = getErrorData(error);
  const status = toSafeHttpStatus(error?.response?.status, fallbackStatus);

  if (error instanceof BillingError) {
    const billingStatus =
      error.code === "ACCOUNT_AUTH_REQUIRED" || error.code === "AUTH_LOGIN_REQUIRED" ? 401 : 400;
    const message =
      error.code === "INSUFFICIENT_POINTS" &&
      Number.isFinite(Number(error.currentPoints)) &&
      Number.isFinite(Number(error.requiredPoints))
        ? `金币不足，当前 ${toPointNumber(error.currentPoints, 0)}，需 ${toPointNumber(error.requiredPoints, 0)}`
        : error.message || DEFAULT_GENERATION_ERROR_MESSAGE;
    return {
      error: sanitizeErrorText(message),
      code: error.code || "",
      status: billingStatus,
      details: "",
      traceId: "",
    };
  }

  if (error instanceof AuthError) {
    return {
      error: sanitizeErrorText(error.message || DEFAULT_GENERATION_ERROR_MESSAGE),
      code: error.code || "",
      status: error.code === "AUTH_LOGIN_REQUIRED" ? 401 : 400,
      details: "",
      traceId: "",
    };
  }

  let message = getGenerationErrorMessage(error, data);
  const traceId =
    extractTraceId(message) ||
    extractTraceId(formatErrorValue(data)) ||
    String(error?.response?.headers?.["x-request-id"] || error?.response?.headers?.["x-trace-id"] || "").trim();
  message = stripTraceId(message);

  return {
    error: sanitizeErrorText(message || DEFAULT_GENERATION_ERROR_MESSAGE),
    code: sanitizeErrorText(String(error?.code || getNestedErrorValue(data, "code") || ""), { maxLength: 80 }),
    status,
    details: buildGenerationErrorMeta(error, data),
    traceId: sanitizeErrorText(traceId, { maxLength: 120 }),
  };
};

const buildErrorDetails = (error) => {
  const normalized = normalizeGenerationError(error);
  return [normalized.details, normalized.traceId ? `traceId=${normalized.traceId}` : ""]
    .filter(Boolean)
    .join("; ");
};

const sendUserFacingGenerationError = (res, status = 500, error = null) => {
  const normalized = normalizeGenerationError(error, status);
  const responseStatus = toSafeHttpStatus(normalized.status || status, 500);
  const payload = {
    error: normalized.error,
    status: responseStatus,
  };
  if (normalized.code) payload.code = normalized.code;
  if (normalized.traceId) payload.traceId = normalized.traceId;
  if (normalized.details) payload.details = normalized.details;
  return res.status(responseStatus).json(payload);
};
const respondWithUserFacingGenerationError = (res, error, fallbackStatus = 500) => {
  if (error instanceof BillingError) {
    return sendUserFacingGenerationError(res, fallbackStatus, error);
  }

  if (error instanceof AuthError) {
    return sendUserFacingGenerationError(res, fallbackStatus, error);
  }

  if (error?.status === 400) {
    return sendUserFacingGenerationError(res, 400, error);
  }

  if (error?.response?.status) {
    return sendUserFacingGenerationError(res, error.response.status, error);
  }

  if (error?.code === "ECONNABORTED") {
    return sendUserFacingGenerationError(res, 504, error);
  }

  if (isRetryableNetworkError(error)) {
    return sendUserFacingGenerationError(res, 502, error);
  }

  return sendUserFacingGenerationError(res, fallbackStatus, error);
};
const requestWithRetry = async (
  fn,
  _options = {},
) => {
  if (imageJobContext.getStore()?.signal?.aborted) throw new Error("Image task execution was interrupted");
  return fn();
};

const createTransientHttpsAgent = () =>
  new https.Agent({
    keepAlive: false,
    maxSockets: 1,
    family: 4,
    maxCachedSessions: 0,
  });

const extractAuthorizationToken = (authorization = "") =>
  String(authorization || "")
    .replace(/^Bearer\s+/i, "")
    .trim();

const buildUpstreamJsonRequestConfig = (
  authorization,
  {
    httpsAgent = SHARED_HTTPS_AGENT,
    closeConnection = false,
    includeGoogleApiKey = false,
  } = {},
) => ({
  headers: {
    Authorization: authorization,
    ...(includeGoogleApiKey
      ? { "x-goog-api-key": extractAuthorizationToken(authorization) }
      : {}),
    "Content-Type": "application/json",
    "Accept-Encoding": "identity",
    ...(closeConnection ? { Connection: "close" } : {}),
  },
  timeout: 600000,
  httpsAgent,
  maxContentLength: Infinity,
  maxBodyLength: Infinity,
});

const createHttpResponseError = (status, data) => {
  const message =
    data?.error?.message ||
    data?.message ||
    (typeof data === "string" ? data : `HTTP Error ${status}`);
  const error = new Error(message);
  error.response = { status, data };
  return error;
};

const postJsonWithFetch = async ({
  endpoint,
  body,
  authorization,
  label,
  closeConnection = false,
  includeGoogleApiKey = false,
}) => {
  const controller = new AbortController();
  const jobSignal = imageJobContext.getStore()?.signal;
  const cancelJob = () => controller.abort();
  if (jobSignal?.aborted) controller.abort();
  else jobSignal?.addEventListener("abort", cancelJob, { once: true });
  const timeoutId = setTimeout(() => controller.abort(), 600000);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: authorization,
        ...(includeGoogleApiKey
          ? { "x-goog-api-key": extractAuthorizationToken(authorization) }
          : {}),
        "Content-Type": "application/json",
        ...(closeConnection ? { Connection: "close" } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const rawText = await response.text();
    let data = null;
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch (_error) {
      data = rawText;
    }

    if (!response.ok) {
      throw createHttpResponseError(response.status, data);
    }

    return {
      status: response.status,
      data,
      headers: Object.fromEntries(response.headers.entries()),
    };
  } catch (error) {
    if (error?.name === "AbortError") {
      const timeoutError = new Error(`Request timed out after 600000ms (${label})`);
      timeoutError.code = "ECONNABORTED";
      throw timeoutError;
    }
    if (!error.response) {
      const causeCode = String(
        error?.cause?.code || error?.cause?.cause?.code || "",
      ).trim();
      const causeMessage = String(
        error?.cause?.message || error?.cause?.cause?.message || "",
      ).trim();
      if (causeCode && !error.code) {
        error.code = causeCode;
      }
      if (causeMessage && String(error.message || "").trim().toLowerCase() === "fetch failed") {
        error.message = `fetch failed: ${causeMessage}`;
      }
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
    jobSignal?.removeEventListener("abort", cancelJob);
  }
};

const postJsonWithTlsFallback = async ({
  endpoint,
  body,
  authorization,
  label,
  includeGoogleApiKey = false,
}) => {
  return requestWithRetry(
    () =>
      axios.post(
        endpoint,
        body,
        buildUpstreamJsonRequestConfig(authorization, {
          httpsAgent: createTransientHttpsAgent(),
          closeConnection: true,
          includeGoogleApiKey,
        }),
      ),
    { retries: 2, delayMs: 900, label },
  );
};

const executeGeminiNativeGenerate = async ({
  route,
  requestBody,
  fallbackAuthorization,
  logTag = "Gemini Generate",
}) => {
  const { aspect_ratio, image_size, thinking_level, output_format } = requestBody;
  const requestedBackground =
    requestBody.image_background ||
    requestBody.background ||
    requestBody.generationConfig?.imageConfig?.background ||
    requestBody.generationConfig?.image_config?.background;
  const requestedThinkingLevel =
    thinking_level ||
    requestBody.generationConfig?.thinkingConfig?.thinkingLevel ||
    requestBody.generationConfig?.thinking_config?.thinking_level;
  const requestedWebSearch = requestBody.google_search === true || requestBody.web_search === true ||
    (Array.isArray(requestBody.tools) && requestBody.tools.some((tool) => tool?.googleSearch || tool?.google_search));
  const wantsLayers = requestBody.layers === true;
  const isRouteKRoute = String(route?.line || '').toLowerCase() === 'routek';
  const isMouxiOfficialRoute = String(route?.line || '').toLowerCase() === 'mouxi-official';
  const strictNativeConfig = requestBody.strict_native_config === true ||
    Boolean(requestedBackground || requestedThinkingLevel || requestedWebSearch || wantsLayers);
  const model = getRouteModelName(route, requestBody, "gemini-3-pro-image-preview");

  let prompt = requestBody.prompt;
  if (!prompt && requestBody.contents?.[0]?.parts) {
    const textPart = requestBody.contents[0].parts.find((part) => !!part.text);
    if (textPart) prompt = textPart.text;
  }

  if (!prompt || !String(prompt).trim()) {
    throw new Error("Prompt is required");
  }

  const processImagePart = (img, { camelCase = false } = {}) => {
    const rawValue =
      typeof img === "string"
        ? img
        : img && typeof img === "object"
          ? String(img.fileUri || img.file_uri || "").trim()
          : "";
    const explicitMimeType =
      typeof img === "object" && img
        ? String(img.mimeType || img.mime_type || "").trim().toLowerCase()
        : "";
    let normalizedValue = String(rawValue || "").trim();
    let mimeType = explicitMimeType || "image/jpeg";

    if (normalizedValue.startsWith("data:")) {
      const match = normalizedValue.match(/^data:(image\/\w+);base64,(.+)$/);
      if (match) {
        mimeType = match[1];
        normalizedValue = match[2];
      }
    }

    if (/^https?:\/\//i.test(normalizedValue)) {
      if (camelCase) {
        return {
          fileData: {
            mimeType,
            fileUri: normalizedValue,
          },
        };
      }

      return {
        file_data: {
          mime_type: mimeType,
          file_uri: normalizedValue,
        },
      };
    }

    if (camelCase) {
      return {
        inlineData: {
          mimeType,
          data: normalizedValue,
        },
      };
    }

    return {
      inline_data: {
        mime_type: mimeType,
        data: normalizedValue,
      },
    };
  };

  const camelParts = [{ text: prompt }];
  const snakeParts = [{ text: prompt }];
  const seenImageParts = new Set();
  const appendImagePart = (img) => {
    if (Array.isArray(img)) {
      img.forEach((item) => appendImagePart(item));
      return;
    }
    const normalized =
      typeof img === "string"
        ? String(img || "").trim()
        : img && typeof img === "object"
          ? String(img.fileUri || img.file_uri || "").trim()
          : "";
    if (!normalized) return;
    const mimeType =
      img && typeof img === "object"
        ? String(img.mimeType || img.mime_type || "").trim().toLowerCase()
        : "";
    const dedupeKey = `${mimeType}|${normalized}`;
    if (seenImageParts.has(dedupeKey)) return;
    seenImageParts.add(dedupeKey);
    const payload = mimeType ? { fileUri: normalized, mimeType } : normalized;
    camelParts.push(processImagePart(payload, { camelCase: true }));
    snakeParts.push(processImagePart(payload));
  };

  if (Array.isArray(requestBody.images)) {
    requestBody.images.forEach((img) => {
      appendImagePart(img);
    });
  }

  if (requestBody.image !== undefined && requestBody.image !== null) {
    appendImagePart(requestBody.image);
  }

  if (requestBody.contents?.[0]?.parts) {
    requestBody.contents[0].parts.forEach((part) => {
      const inlineData = part.inlineData || part.inline_data;
      if (inlineData?.data) {
        appendImagePart(
          `data:${inlineData.mimeType || inlineData.mime_type || "image/jpeg"};base64,${inlineData.data}`,
        );
        return;
      }
      const fileData = part.fileData || part.file_data;
      if (fileData?.fileUri || fileData?.file_uri) {
        appendImagePart({
          fileUri: fileData.fileUri || fileData.file_uri,
          mimeType: fileData.mimeType || fileData.mime_type || "image/jpeg",
        });
      }
    });
  }

  const finalImageSize = (
    requestBody.image_size ||
    requestBody.imageSize ||
    requestBody.size ||
    requestBody.generationConfig?.imageConfig?.imageSize ||
    requestBody.generationConfig?.image_config?.image_size ||
    "1K"
  ).toUpperCase();
  if (wantsLayers && seenImageParts.size === 0) {
    throw Object.assign(new Error("分层输出需要至少一张参考图"), { status: 400 });
  }
  if (wantsLayers && finalImageSize === "8K") {
    throw Object.assign(new Error("8K 不支持分层输出"), { status: 400 });
  }
  const finalAspectRatio =
    requestBody.aspect_ratio ||
    requestBody.aspectRatio ||
    requestBody.generationConfig?.imageConfig?.aspectRatio ||
    requestBody.generationConfig?.image_config?.aspect_ratio ||
    "1:1";
  const candidateCount =
    requestBody.n ||
    requestBody.candidateCount ||
    requestBody.generationConfig?.candidateCount ||
    requestBody.generationConfig?.candidate_count ||
    1;
  const normalizedAspectRatio = finalAspectRatio === "Smart" ? "1:1" : finalAspectRatio;
  const endpoint = buildRouteUrl(route, route.generatePath, { model });
  const authorization = getRouteAuthorization(route, fallbackAuthorization);
  const buildGeminiBodies = (resolvedImageSize) => {
    const imageConfig = {
      aspectRatio: normalizedAspectRatio,
      imageSize: resolvedImageSize,
    };
    if (requestedBackground && !isRouteKRoute && !isMouxiOfficialRoute) {
      imageConfig.background = String(requestedBackground).trim().toUpperCase();
    }
    if (isRouteKRoute && (wantsLayers || requestedBackground === 'TRANSPARENT')) {
      imageConfig.imageOutputOptions = { mimeType: 'image/png' };
    }
    const routeKBackgroundPrompt = isRouteKRoute && !wantsLayers
      ? requestedBackground === 'TRANSPARENT'
        ? '背景必须透明，使用真正的透明 Alpha 通道，不要添加棋盘格、纯色底或其他背景。'
        : requestedBackground === 'OPAQUE'
          ? '背景必须是不透明的，不要输出透明 Alpha 通道。'
          : ''
      : '';
    const routeKPrompt = [
      prompt,
      routeKBackgroundPrompt,
      wantsLayers ? requestedBackground === 'TRANSPARENT'
        ? '背景必须透明。将参考图拆分成多张同尺寸、保留原始画布和元素位置的独立前景图层，每个图层单独输出为带 Alpha 通道的 PNG，不要生成不透明背景层，也不要合成为单张图片。'
        : '将参考图拆分成多张同尺寸、保留原始画布和元素位置的独立图层。按从后到前顺序先输出一张移除前景对象并补全后的不透明背景，再将每个前景元素分别输出为一张 PNG 透明背景图。每个图层单独作为一张图片返回，不要把图层合成为单张图片。'
        : '',
    ].filter(Boolean).join('\n\n');
    const routeKParts = isRouteKRoute && (wantsLayers || routeKBackgroundPrompt)
      ? [...camelParts.slice(1), { text: routeKPrompt }]
      : camelParts;
    const routeKSnakeParts = isRouteKRoute && (wantsLayers || routeKBackgroundPrompt)
      ? [...snakeParts.slice(1), { text: routeKPrompt }]
      : snakeParts;
    const camelBody = {
      contents: [{ role: "user", parts: routeKParts }],
      generationConfig: {
        responseModalities: isRouteKRoute
          ? ["TEXT", "IMAGE"]
          : output_format === "IMAGE_ONLY" ? ["IMAGE"] : ["IMAGE", "TEXT"],
        candidateCount,
        imageConfig,
      },
    };

    if (requestedThinkingLevel) {
      const normalizedThinkingLevel = String(requestedThinkingLevel).trim().toUpperCase();
      camelBody.generationConfig.thinkingConfig = {
        thinkingLevel: isMouxiOfficialRoute
          ? normalizedThinkingLevel === 'LOW' || normalizedThinkingLevel === 'MINIMAL'
            ? 'minimal'
            : normalizedThinkingLevel.toLowerCase()
          : normalizedThinkingLevel,
      };
    }
    if (wantsLayers && !isRouteKRoute) camelBody.layers = true;
    if (requestedWebSearch) camelBody.tools = [{ googleSearch: {} }];
    if (isMouxiOfficialRoute && requestedBackground && requestedBackground !== 'AUTO') {
      camelBody.transparentBackground = String(requestedBackground).trim().toUpperCase() === 'TRANSPARENT';
      camelBody.background = String(requestedBackground).trim().toUpperCase() === 'TRANSPARENT' ? 'transparent' : 'opaque';
    }
    if (isMouxiOfficialRoute && wantsLayers) {
      delete camelBody.layers;
      camelBody.layer_decomposition = true;
      camelBody.layer_decomposition_options = {};
    }

    const snakeBody = {
      contents: [{ role: "user", parts: routeKSnakeParts }],
      generationConfig: {
        response_modalities: isRouteKRoute
          ? ["TEXT", "IMAGE"]
          : output_format === "IMAGE_ONLY" ? ["IMAGE"] : ["IMAGE", "TEXT"],
        candidate_count: candidateCount,
        image_config: {
          aspect_ratio: normalizedAspectRatio,
          image_size: resolvedImageSize,
          ...(requestedBackground && !isRouteKRoute && !isMouxiOfficialRoute ? { background: String(requestedBackground).trim().toUpperCase() } : {}),
          ...(isRouteKRoute && (wantsLayers || requestedBackground === 'TRANSPARENT') ? { image_output_options: { mime_type: 'image/png' } } : {}),
        },
        ...(requestedThinkingLevel ? {
          thinking_config: {
            thinking_level: isMouxiOfficialRoute && String(requestedThinkingLevel).trim().toUpperCase() === 'LOW'
              ? 'minimal'
              : String(requestedThinkingLevel).trim().toLowerCase(),
          },
        } : {}),
      },
      ...(requestedWebSearch ? { tools: [{ google_search: {} }] } : {}),
      ...(isMouxiOfficialRoute && requestedBackground && requestedBackground !== 'AUTO' ? {
        transparent_background: String(requestedBackground).trim().toUpperCase() === 'TRANSPARENT',
        background: String(requestedBackground).trim().toUpperCase() === 'TRANSPARENT' ? 'transparent' : 'opaque',
      } : {}),
      ...(wantsLayers ? isMouxiOfficialRoute
        ? { layer_decomposition: true, layer_decomposition_options: {} }
        : { layers: true }
        : {}),
    };

    const debugBody = JSON.parse(JSON.stringify(camelBody));
    if (debugBody.contents?.[0]?.parts) {
      debugBody.contents[0].parts = debugBody.contents[0].parts.map((part) => {
        if (part.inlineData) {
          return {
            inlineData: {
              mimeType: part.inlineData.mimeType,
              data: "[BASE64...]",
            },
          };
        }
        return part;
      });
    }

    return {
      camelBody,
      snakeBody,
      noConfigBody: { contents: camelBody.contents },
      debugBody,
    };
  };

  const executeGeminiPayloadSequence = async (resolvedImageSize) => {
    const { camelBody, snakeBody, noConfigBody, debugBody } =
      buildGeminiBodies(resolvedImageSize);
    console.log(`[${logTag}] Model: ${model}, Endpoint: ${endpoint}`);
    console.log(
      `[${logTag}] Primary Gemini Payload (camelCase):`,
      JSON.stringify(debugBody, null, 2),
    );

    try {
      return await postJsonWithTlsFallback({
        endpoint,
        body: camelBody,
        authorization,
        label: `${logTag}-${route.id}-camel-${resolvedImageSize}`,
        includeGoogleApiKey: true,
      });
    } catch (firstErr) {
      if (firstErr.response?.status === 400) {
        console.log(
          `[${logTag}] camelCase request failed with 400, trying snake_case Gemini payload...`,
        );

        try {
          return await postJsonWithTlsFallback({
            endpoint,
            body: snakeBody,
            authorization,
            label: `${logTag}-${route.id}-snake-${resolvedImageSize}`,
            includeGoogleApiKey: true,
          });
        } catch (secondErr) {
          if (secondErr.response?.status === 400) {
            if (strictNativeConfig) {
              throw secondErr;
            }

            console.log(
              `[${logTag}] snake_case also failed, trying without generationConfig...`,
            );
            return postJsonWithTlsFallback({
              endpoint,
              body: noConfigBody,
              authorization,
              label: `${logTag}-${route.id}-no-config-${resolvedImageSize}`,
              includeGoogleApiKey: true,
            });
          }
          throw secondErr;
        }
      }
      throw firstErr;
    }
  };

  let response;
  try {
    response = await executeGeminiPayloadSequence(finalImageSize);
  } catch (error) {
    error.geminiNative = {
      routeId: route?.id || null,
      model,
      endpoint,
      imageSize: finalImageSize,
      aspectRatio: normalizedAspectRatio,
    };
    throw error;
  }

  const { images: resultImages, text: resultText } = parseGeminiNativeResponse(response.data);

  if (resultImages.length === 0) {
    const error = new Error(
      response.data?.candidates?.length
        ? "Gemini native response did not include images"
        : "Gemini native response is empty",
    );
    error.resultText = resultText;
    error.geminiNativeResponseSummary = summarizeGeminiNativeResponse(response.data);
    throw error;
  }

  return {
    success: true,
    images: resultImages,
    text: resultText || undefined,
    data: createGeminiDataItems(resultImages),
  };
};

// Security Middleware
// Security Middleware
app.use(
  helmet({
    contentSecurityPolicy: false, // Totally disable CSP to allow blob: and data: images
    crossOriginEmbedderPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: false,
    originAgentCluster: false,
  })
);

// ==================== Rate Limiting Configuration ====================
// For PUBLIC SERVICE: Per-user limits to ensure fair resource distribution

// Import the ipKeyGenerator helper for proper IPv6 support
const { ipKeyGenerator } = rateLimit;

// Helper: Extract user identifier (API Key or IP with proper IPv6 handling)
const getUserKey = (req) => {
  const authSession = String(req.headers["x-auth-session"] || "").trim();
  const apiKey = req.headers['authorization'];
  if (authSession.length > 20) return authSession;
  // Use API key if available, otherwise fall back to IP (with IPv6 support)
  return apiKey && apiKey.length > 10 ? apiKey : ipKeyGenerator(req);
};
const readPositiveIntEnv = (name, fallback) => {
  const value = Number.parseInt(String(process.env[name] || ""), 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};
const buildRateLimitHandler = (code, message) => (req, res) => {
  logger.warn({
    timestamp: new Date().toISOString(),
    type: "Rate Limit",
    code,
    path: req.path,
    userId: req.authUser?.userId || null,
    retryAfter: res.getHeader("Retry-After") || null,
  });
  res.status(429).json({
    error: message,
    code,
    retryAfter: res.getHeader("Retry-After") || null,
  });
};

const GLOBAL_RATE_LIMIT_MAX = readPositiveIntEnv("GLOBAL_RATE_LIMIT_MAX", 5000);
const POLLING_RATE_LIMIT_MAX = readPositiveIntEnv("POLLING_RATE_LIMIT_MAX", 300);
const GENERATE_RATE_LIMIT_MAX = readPositiveIntEnv("GENERATE_RATE_LIMIT_MAX", 80);

// Global fallback limiter (per user)
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  max: GLOBAL_RATE_LIMIT_MAX,
  keyGenerator: getUserKey,
  standardHeaders: true,
  legacyHeaders: false,
  handler: buildRateLimitHandler("GLOBAL_RATE_LIMITED", "请求过于频繁，请稍后再试。"),
});

// Polling endpoints - per user. Supports multi-image batches and restored pending tasks.
const pollingLimiter = rateLimit({
  windowMs: 60 * 1000,       // 1 minute
  max: POLLING_RATE_LIMIT_MAX,
  keyGenerator: getUserKey,
  standardHeaders: true,
  legacyHeaders: false,
  handler: buildRateLimitHandler("POLLING_RATE_LIMITED", "任务查询过于频繁，请稍后再试。"),
});

// Generation endpoints - per user. A single 16-image batch can submit 16 requests.
const generateLimiter = rateLimit({
  windowMs: 60 * 1000,       // 1 minute
  max: GENERATE_RATE_LIMIT_MAX,
  keyGenerator: getUserKey,
  standardHeaders: true,
  legacyHeaders: false,
  handler: buildRateLimitHandler("GENERATE_RATE_LIMITED", "提交过于频繁，请稍后再试。"),
});

// Announcement endpoint - per IP, very lenient (read-only)
const announcementLimiter = rateLimit({
  windowMs: 60 * 1000,       // 1 minute
  max: 100,                   // 100 requests per IP per minute
  keyGenerator: ipKeyGenerator, // Use official helper for IPv6 support
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: "Announcement service temporarily unavailable"
});

// Apply global limiter only to API routes, not static files
app.use("/api", globalLimiter);

app.use(cors());
app.use(express.json({ limit: "50mb" })); // Support large Base64 request payloads.
app.use(async (req, _res, next) => {
  try {
    req.authUser = await getSessionUserFromRequest(req);
  } catch (error) {
    console.error("[Auth] Session middleware error:", error.message);
    req.authUser = null;
  }
  next();
});

app.post("/api/auth/request-email-code", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim();
    const result = await requestEmailCode(email, { purpose: "login" });
    res.json({
      success: true,
      email: result.email,
      expiresInSeconds: result.expiresInSeconds,
      previewCode: result.previewCode,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to send verification code" });
  }
});

app.get("/api/auth/registration-status", async (_req, res) => {
  try {
    const status = await getRegistrationStatus();
    res.json({
      success: true,
      ...status,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to load registration status" });
  }
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim();
    const password = String(req.body?.password || "");
    const displayName = String(req.body?.displayName || "").trim();
    const registerResult = await registerWithPassword({
      email,
      password,
      displayName,
    });
    await ensureAccountForUser(registerResult.user);
    res.json({
      success: true,
      sessionToken: registerResult.sessionToken,
      user: registerResult.user,
      createdSuperAdmin: registerResult.createdSuperAdmin === true,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to register account" });
  }
});

app.post("/api/auth/login/password", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim();
    const password = String(req.body?.password || "");
    const loginResult = await loginWithPassword({ email, password });
    await ensureAccountForUser(loginResult.user);
    res.json({
      success: true,
      sessionToken: loginResult.sessionToken,
      user: loginResult.user,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to sign in" });
  }
});

app.post("/api/auth/login/email", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim();
    const code = String(req.body?.code || "").trim();
    const loginResult = await verifyEmailCode(email, code, { purpose: "login" });
    await ensureAccountForUser(loginResult.user);
    res.json({
      success: true,
      sessionToken: loginResult.sessionToken,
      user: loginResult.user,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to sign in" });
  }
});

app.post("/api/auth/password/forgot", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim();
    const result = await requestEmailCode(email, { purpose: "password_reset" });
    res.json({
      success: true,
      email: result.email,
      expiresInSeconds: result.expiresInSeconds,
      previewCode: result.previewCode,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to send password reset code" });
  }
});

app.post("/api/auth/password/reset", async (req, res) => {
  try {
    const email = String(req.body?.email || "").trim();
    const code = String(req.body?.code || "").trim();
    const password = String(req.body?.password || "");
    const resetResult = await resetPasswordWithEmailCode(email, code, password);
    await ensureAccountForUser(resetResult.user);
    res.json({
      success: true,
      sessionToken: resetResult.sessionToken,
      user: resetResult.user,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to reset password" });
  }
});

app.get("/api/auth/session", async (req, res) => {
  try {
    const user = await requireAuthUser(req);
    res.json({
      success: true,
      authenticated: true,
      user,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to fetch session" });
  }
});

app.post("/api/auth/logout", async (req, res) => {
  try {
    await logoutSession(req);
    res.json({ success: true });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to sign out" });
  }
});

app.post("/api/auth/password", async (req, res) => {
  try {
    const user = await requireAuthUser(req);
    const password = String(req.body?.password || "");
    const nextUser = await setUserPassword(user, password);
    req.authUser = nextUser;
    res.json({
      success: true,
      user: nextUser,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to set password" });
  }
});

app.post("/api/auth/password/change", async (req, res) => {
  try {
    const user = await requireAuthUser(req);
    const currentPassword = String(req.body?.currentPassword || "");
    const newPassword = String(req.body?.newPassword || "");
    const nextUser = await changeUserPassword(user, currentPassword, newPassword);
    req.authUser = nextUser;
    res.json({
      success: true,
      user: nextUser,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to change password" });
  }
});

app.post("/api/account/ensure", async (req, res) => {
  try {
    const identity = await ensureBillingIdentity(req);
    const user = await requireAuthUser(req);
    res.json({
      success: true,
      account: identity.account,
      user,
      pricing: await getImageRoutePricing(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to initialize billing account" });
  }
});

app.get("/api/account/me", async (req, res) => {
  try {
    const user = await requireAuthUser(req);
    const account = await requireBillingAccount(req);
    const accountSummary = await getAccountSummary(account.accountId);
    res.json({
      success: true,
      user,
      account: accountSummary,
      ledger: await getAccountLedger(accountSummary.accountId, {
        page: parsePositivePage(req.query?.ledgerPage, 1),
        pageSize: parsePositivePage(req.query?.ledgerPageSize, 20),
      }),
      pricing: await getImageRoutePricing(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to fetch billing account" });
  }
});

app.get("/api/account/billing-center", async (req, res) => {
  try {
    const user = await requireAuthUser(req);
    const account = await requireBillingAccount(req);
    const accountSummary = await getAccountSummary(account.accountId);
    const report = await getAccountLedgerReport(accountSummary.accountId, {
      page: parsePositivePage(req.query?.page, 1),
      pageSize: parsePositivePage(req.query?.pageSize, 20),
      startDate: parseBillingFilterText(req.query?.startDate),
      endDate: parseBillingFilterText(req.query?.endDate),
      type: parseBillingFilterText(req.query?.type),
      modelId: parseBillingFilterText(req.query?.modelId),
      routeId: parseBillingFilterText(req.query?.routeId),
    });

    res.json({
      success: true,
      user,
      account: accountSummary,
      summary: report.summary,
      ledger: report.ledger,
      filters: report.filters,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to fetch billing center data" });
  }
});

app.get("/api/generation-records", async (req, res) => {
  try {
    const user = await requireAuthUser(req);
    const mediaType = String(req.query?.mediaType || "all").trim().toUpperCase();
    const status = String(req.query?.status || "all").trim().toUpperCase();
    const page = parsePositivePage(req.query?.page, 1);
    const pageSize = Math.min(100, parsePositivePage(req.query?.pageSize, 50));
    const sinceCreatedAt = String(req.query?.sinceCreatedAt || "").trim() || null;
    const sinceId = String(req.query?.sinceId || "").trim() || null;
    const taskIds = String(req.query?.taskIds || '').split(',').filter(id => /^[a-zA-Z0-9_-]{1,100}$/.test(id)).slice(0, 100);

    const result = await listGenerationRecordsForUser(user.userId, {
      mediaType,
      status,
      page,
      pageSize,
      sinceCreatedAt,
      sinceId,
      taskIds,
    });

    res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to fetch generation records" });
  }
});

app.delete("/api/generation-records", async (req, res) => {
  try {
    const user = await requireAuthUser(req);
    const mediaType = String(req.query?.mediaType || "all").trim().toUpperCase();
    const result = await clearGenerationRecordsForUser(user.userId, {
      mediaType,
    });
    res.json({
      success: true,
      ...result,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to clear generation records" });
  }
});

app.post("/api/account/recharge", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);

    const accountId = String(req.body?.accountId || "").trim();
    const points = parsePositivePointValue(req.body?.points, 0);
    const note = String(req.body?.note || "").trim();

    if (!accountId) {
      return res.status(400).json({ error: "accountId is required" });
    }
    if (!Number.isFinite(points) || points <= 0) {
      return res.status(400).json({ error: "points must be greater than zero" });
    }

    const account = await rechargeAccount(accountId, points, note);
    res.json({
      success: true,
      account,
      pricing: await getImageRoutePricing(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to recharge account" });
  }
});

app.post("/api/account/adjust", async (req, res) => {
  try {
    const actor = await requireSuperAdminAccess(req);
    const accountId = String(req.body?.accountId || "").trim();
    const delta = parsePointValue(req.body?.delta, 0);
    const note = String(req.body?.note || "").trim();

    if (!accountId) {
      return res.status(400).json({ error: "accountId is required" });
    }
    if (!Number.isFinite(delta) || delta === 0) {
      return res.status(400).json({ error: "delta must be a non-zero number" });
    }

    const account = await adjustAccountPoints(accountId, delta, {
      note,
      reason: "super_admin_adjust",
      actorUserId: actor?.userId,
      actorEmail: actor?.email,
    });

    await logAdminCatalogChange(req, {
      action: "billing.adjust_points",
      entityType: "billing_account",
      entityId: account.accountId,
      summary: `${delta > 0 ? "Added" : "Removed"} ${toPointNumber(Math.abs(delta), 0)} points`,
      detail: {
        accountId: account.accountId,
        delta,
        note,
      },
    });

    res.json({
      success: true,
      account,
      pricing: await getImageRoutePricing(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to adjust account points" });
  }
});

app.post("/api/account/redeem", async (req, res) => {
  try {
    const user = await requireAuthUser(req);
    const account = await requireBillingAccount(req);
    const code = String(req.body?.code || "").trim();

    if (!code) {
      return res.status(400).json({ error: "code is required" });
    }

    const result = await redeemCode(account.accountId, code, {
      userId: user.userId,
      email: user.email,
    });

    res.json({
      success: true,
      user,
      account: result.account,
      redeemedCode: result.redeemCode,
      ledger: await getAccountLedger(result.account.accountId, {
        page: parsePositivePage(req.body?.ledgerPage, 1),
        pageSize: parsePositivePage(req.body?.ledgerPageSize, 20),
      }),
      pricing: await getImageRoutePricing(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to redeem code" });
  }
});

app.get("/api/admin/redeem-codes", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    res.json({
      success: true,
      ...(await listRedeemCodes({
        page: parsePositivePage(req.query?.page, 1),
        pageSize: parsePositivePage(req.query?.pageSize, 20),
        status: String(req.query?.status || "all").trim(),
        search: String(req.query?.search || "").trim().slice(0, 80),
      })),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to load redeem codes" });
  }
});

app.patch("/api/admin/redeem-codes/status", async (req, res) => {
  try {
    const actor = await requireSuperAdminAccess(req);
    const codes = Array.isArray(req.body?.codes) ? req.body.codes : [];
    if (codes.length < 1 || codes.length > 500) return res.status(400).json({ error: "codes must contain between 1 and 500 items" });
    const disabled = req.body?.disabled === true;
    const result = await updateRedeemCodeStatus({ codes, disabled, reason: String(req.body?.reason || "").trim().slice(0, 255), actorUserId: actor?.userId, actorEmail: actor?.email });
    await logAdminCatalogChange(req, { action: "billing.update_redeem_code_status", entityType: "redeem_code_batch", entityId: "batch", summary: `${disabled ? "Disabled" : "Enabled"} ${result.changed} redeem code(s)`, detail: { requestedCount: codes.length, changed: result.changed, unchanged: result.unchanged, skipped: result.skipped, notFound: result.notFound, disabled } });
    return res.json({ success: true, ...result });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    return res.status(500).json({ error: error.message || "Failed to update redeem code status" });
  }
});

app.post("/api/admin/redeem-codes", async (req, res) => {
  try {
    const actor = await requireSuperAdminAccess(req);
    const points = parsePositivePointValue(req.body?.points, 0);
    const quantity = Number.parseInt(String(req.body?.quantity || 1), 10);
    const note = String(req.body?.note || "").trim();

    if (!Number.isFinite(points) || points <= 0) {
      return res.status(400).json({ error: "points must be greater than zero" });
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return res.status(400).json({ error: "quantity must be greater than zero" });
    }

    const codes = await createRedeemCodes({
      points,
      quantity,
      note,
      createdByUserId: actor?.userId,
      createdByEmail: actor?.email,
    });

    await logAdminCatalogChange(req, {
      action: "billing.create_redeem_codes",
      entityType: "redeem_code_batch",
      entityId: codes[0]?.normalizedCode || "batch",
      summary: `Created ${codes.length} redeem code(s) worth ${points} points`,
      detail: {
        quantity: codes.length,
        points,
        note,
        codes: codes.map((item) => item.code),
      },
    });

    res.json({
      success: true,
      codes,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to create redeem codes" });
  }
});

app.get("/api/admin/users", async (req, res) => {
  try {
    const actor = await requireAdminAccess(req, EMERGENCY_ADMIN_API_KEYS);
    const result = await listAdminUsers({
      search: String(req.query?.search || "").trim(),
      page: parsePositivePage(req.query?.page, 1),
      pageSize: parsePositivePage(req.query?.pageSize, 20),
      includeAdminNote: actor?.isSuperAdmin === true,
    });
    res.json(await buildAdminUserListPayload(result));
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to load users" });
  }
});

app.get("/api/admin/users/:userId", async (req, res) => {
  try {
    const actor = await requireAdminAccess(req, EMERGENCY_ADMIN_API_KEYS);
    const userId = String(req.params.userId || "").trim();
    const user = await getAdminUserById(userId, { includeAdminNote: actor?.isSuperAdmin === true });
    if (!user) {
      return res.status(404).json({ error: "User does not exist" });
    }
    res.json(
      await buildAdminUserDetailPayload(user, {
        ledgerPage: parsePositivePage(req.query?.ledgerPage, 1),
        ledgerPageSize: parsePositivePage(req.query?.ledgerPageSize, 20),
      }),
    );
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to load user detail" });
  }
});

app.patch("/api/admin/users/:userId", async (req, res) => {
  try {
    const actor = await requireSuperAdminAccess(req);
    const userId = String(req.params.userId || "").trim();
    const user = await updateAdminUser(actor, userId, {
      displayName: req.body?.displayName,
      role: req.body?.role,
      status: req.body?.status,
      adminNote: req.body?.adminNote,
    });
    res.json(
      await buildAdminUserDetailPayload(user, {
        ledgerPage: parsePositivePage(req.query?.ledgerPage, 1),
        ledgerPageSize: parsePositivePage(req.query?.ledgerPageSize, 20),
      }),
    );
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to update user" });
  }
});

app.post("/api/admin/users/:userId/password", async (req, res) => {
  try {
    const actor = await requireAdminAccess(req, EMERGENCY_ADMIN_API_KEYS);
    const userId = String(req.params.userId || "").trim();
    const user = await resetUserPasswordByAdmin(
      actor,
      userId,
      String(req.body?.password || ""),
    );
    res.json(
      await buildAdminUserDetailPayload(user, {
        ledgerPage: parsePositivePage(req.query?.ledgerPage, 1),
        ledgerPageSize: parsePositivePage(req.query?.ledgerPageSize, 20),
      }),
    );
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to reset user password" });
  }
});

app.get("/api/admin/dashboard", async (req, res) => {
  try {
    await requireAdminAccess(req, EMERGENCY_ADMIN_API_KEYS);
    const forceRefresh = ["1", "true", "yes"].includes(
      String(req.query?.refresh || "").trim().toLowerCase(),
    );
    res.json(await getCachedAdminDashboardPayload({ force: forceRefresh }));
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (sendBillingError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to load admin dashboard" });
  }
});

app.get("/api/admin/change-logs", async (req, res) => {
  try {
    await requireAdminAccess(req, EMERGENCY_ADMIN_API_KEYS);
    res.json({
      success: true,
      entries: listAdminChanges({
        limit: Math.min(100, parsePositivePage(req.query?.limit, 30)),
      }),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to load change logs" });
  }
});

app.get("/api/image-routes/catalog", async (_req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    const catalog = await getImageRouteCatalog();
    res.json({
      success: true,
      ...toPublicImageRouteCatalog(catalog),
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to load image route catalog" });
  }
});

app.get("/api/image-models/catalog", async (_req, res) => {
  try {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    const [catalog, imageRoutes] = await Promise.all([getImageModelCatalog(), getImageRouteCatalog()]);
    const showMidjourney = imageRoutes.routes.some(route => isMidjourneyImageRoute(route) && isMidjourneyRouteReady(route));
    const showMetaso = imageRoutes.routes.some(route => isMetasoImageRoute(route) && isMetasoRouteReady(route));
    const models = catalog.models
      .filter(model => !isHiggsfieldImageModel(model.id) || hasHiggsfieldImageKey())
      .filter(model => model.id !== MIDJOURNEY_IMAGE_MODEL || showMidjourney)
      .filter(model => model.id !== METASO_IMAGE_MODEL || showMetaso);
    res.json({
      success: true,
      ...catalog,
      models,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to load image model catalog" });
  }
});

app.get("/api/video-routes/catalog", async (_req, res) => {
  try {
    const catalog = await getVideoRouteCatalog();
    res.json({
      success: true,
      ...toPublicVideoRouteCatalog(catalog),
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to load video route catalog" });
  }
});

app.get("/api/video-models/catalog", async (_req, res) => {
  try {
    const catalog = await getVideoModelCatalog();
    res.json({
      success: true,
      ...catalog,
    });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to load video model catalog" });
  }
});

app.get("/api/admin/image-models", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const catalog = await getImageModelCatalog({ includeInactive: true });
    res.json({
      success: true,
      defaultModelId: catalog.defaultModelId,
      models: await fetchAdminImageModels(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to load admin image models" });
  }
});

app.post("/api/admin/image-models", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const model = await createManagedImageModel(req.body || {});
    await logAdminCatalogChange(req, {
      action: "create",
      entityType: "image-model",
      entityId: model.id,
      summary: `新增图片模型 ${model.label || model.id}`,
      detail: { after: model },
    });
    const catalog = await getImageModelCatalog({ includeInactive: true });
    res.json({
      success: true,
      model,
      defaultModelId: catalog.defaultModelId,
      models: await fetchAdminImageModels(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to create image model" });
  }
});

app.patch("/api/admin/image-models/:modelId", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const modelId = String(req.params.modelId || "").trim();
    const before = await getImageModelById(modelId, { includeInactive: true });
    const model = await updateManagedImageModel(modelId, req.body || {});
    await logAdminCatalogChange(req, {
      action: "update",
      entityType: "image-model",
      entityId: model.id,
      summary: `更新图片模型 ${model.label || model.id}`,
      detail: {
        before,
        patch: req.body || {},
        after: model,
      },
    });
    const catalog = await getImageModelCatalog({ includeInactive: true });
    res.json({
      success: true,
      model,
      defaultModelId: catalog.defaultModelId,
      models: await fetchAdminImageModels(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to update image model" });
  }
});

app.delete("/api/admin/image-models/:modelId", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const modelId = String(req.params.modelId || "").trim();
    const before = await getImageModelById(modelId, { includeInactive: true });
    await deleteManagedImageModel(modelId);
    await logAdminCatalogChange(req, {
      action: "delete",
      entityType: "image-model",
      entityId: modelId,
      summary: `删除图片模型 ${before?.label || modelId}`,
      detail: { before },
    });
    const catalog = await getImageModelCatalog({ includeInactive: true });
    res.json({
      success: true,
      deletedModelId: modelId,
      defaultModelId: catalog.defaultModelId,
      models: await fetchAdminImageModels(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to delete image model" });
  }
});

app.get("/api/admin/image-routes", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const routes = await fetchAdminRoutes();
    const catalog = await getImageRouteCatalog({ includeInactive: true });
    res.json({
      success: true,
      defaultRouteId: catalog.defaultRouteId,
      defaultNanoBananaLine: catalog.defaultNanoBananaLine,
      routes,
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to load admin image routes" });
  }
});

app.post("/api/admin/image-routes", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const route = await createManagedImageRoute(req.body || {});
    await logAdminCatalogChange(req, {
      action: "create",
      entityType: "image-route",
      entityId: route.id,
      summary: `新增图片线路 ${route.label || route.id}`,
      detail: { after: route },
    });
    const catalog = await getImageRouteCatalog({ includeInactive: true });
    res.json({
      success: true,
      route,
      defaultRouteId: catalog.defaultRouteId,
      defaultNanoBananaLine: catalog.defaultNanoBananaLine,
      routes: await fetchAdminRoutes(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to create image route" });
  }
});

app.patch("/api/admin/image-routes/:routeId", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const routeId = String(req.params.routeId || "").trim();
    const before = await getImageRouteById(routeId, {
      includeInactive: true,
      includeSecrets: false,
    });
    const route = await updateManagedImageRoute(routeId, req.body || {});
    await logAdminCatalogChange(req, {
      action: "update",
      entityType: "image-route",
      entityId: route.id,
      summary: `更新图片线路 ${route.label || route.id}`,
      detail: {
        before,
        patch: req.body || {},
        after: route,
      },
    });
    const catalog = await getImageRouteCatalog({ includeInactive: true });
    res.json({
      success: true,
      route,
      defaultRouteId: catalog.defaultRouteId,
      defaultNanoBananaLine: catalog.defaultNanoBananaLine,
      routes: await fetchAdminRoutes(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to update image route" });
  }
});

app.delete("/api/admin/image-routes/:routeId", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const routeId = String(req.params.routeId || "").trim();
    const before = await getImageRouteById(routeId, {
      includeInactive: true,
      includeSecrets: false,
    });
    await deleteManagedImageRoute(routeId);
    await logAdminCatalogChange(req, {
      action: "delete",
      entityType: "image-route",
      entityId: routeId,
      summary: `删除图片线路 ${before?.label || routeId}`,
      detail: { before },
    });
    const catalog = await getImageRouteCatalog({ includeInactive: true });
    res.json({
      success: true,
      deletedRouteId: routeId,
      defaultRouteId: catalog.defaultRouteId,
      defaultNanoBananaLine: catalog.defaultNanoBananaLine,
      routes: await fetchAdminRoutes(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to delete image route" });
  }
});

app.get("/api/admin/video-models", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const catalog = await getVideoModelCatalog({ includeInactive: true });
    res.json({
      success: true,
      defaultModelId: catalog.defaultModelId,
      models: await fetchAdminVideoModels(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to load admin video models" });
  }
});

app.post("/api/admin/video-models", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const model = await createManagedVideoModel(req.body || {});
    await logAdminCatalogChange(req, {
      action: "create",
      entityType: "video-model",
      entityId: model.id,
      summary: `新增视频模型 ${model.label || model.id}`,
      detail: { after: model },
    });
    const catalog = await getVideoModelCatalog({ includeInactive: true });
    res.json({
      success: true,
      model,
      defaultModelId: catalog.defaultModelId,
      models: await fetchAdminVideoModels(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to create video model" });
  }
});

app.patch("/api/admin/video-models/:modelId", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const modelId = String(req.params.modelId || "").trim();
    const before = await getVideoModelById(modelId, { includeInactive: true });
    const model = await updateManagedVideoModel(modelId, req.body || {});
    await logAdminCatalogChange(req, {
      action: "update",
      entityType: "video-model",
      entityId: model.id,
      summary: `更新视频模型 ${model.label || model.id}`,
      detail: {
        before,
        patch: req.body || {},
        after: model,
      },
    });
    const catalog = await getVideoModelCatalog({ includeInactive: true });
    res.json({
      success: true,
      model,
      defaultModelId: catalog.defaultModelId,
      models: await fetchAdminVideoModels(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to update video model" });
  }
});

app.delete("/api/admin/video-models/:modelId", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const modelId = String(req.params.modelId || "").trim();
    const before = await getVideoModelById(modelId, { includeInactive: true });
    await deleteManagedVideoModel(modelId);
    await logAdminCatalogChange(req, {
      action: "delete",
      entityType: "video-model",
      entityId: modelId,
      summary: `删除视频模型 ${before?.label || modelId}`,
      detail: { before },
    });
    const catalog = await getVideoModelCatalog({ includeInactive: true });
    res.json({
      success: true,
      deletedModelId: modelId,
      defaultModelId: catalog.defaultModelId,
      models: await fetchAdminVideoModels(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to delete video model" });
  }
});

app.get("/api/admin/video-routes", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const catalog = await getVideoRouteCatalog({ includeInactive: true });
    res.json({
      success: true,
      defaultRouteId: catalog.defaultRouteId,
      routes: await fetchAdminVideoRoutes(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(500).json({ error: error.message || "Failed to load admin video routes" });
  }
});

app.post("/api/admin/video-routes", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const route = await createManagedVideoRoute(req.body || {});
    await logAdminCatalogChange(req, {
      action: "create",
      entityType: "video-route",
      entityId: route.id,
      summary: `新增视频线路 ${route.label || route.id}`,
      detail: { after: route },
    });
    const catalog = await getVideoRouteCatalog({ includeInactive: true });
    res.json({
      success: true,
      route,
      defaultRouteId: catalog.defaultRouteId,
      routes: await fetchAdminVideoRoutes(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to create video route" });
  }
});

app.patch("/api/admin/video-routes/:routeId", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const routeId = String(req.params.routeId || "").trim();
    const before = await getVideoRouteById(routeId, {
      includeInactive: true,
      includeSecrets: false,
    });
    const route = await updateManagedVideoRoute(routeId, req.body || {});
    await logAdminCatalogChange(req, {
      action: "update",
      entityType: "video-route",
      entityId: route.id,
      summary: `更新视频线路 ${route.label || route.id}`,
      detail: {
        before,
        patch: req.body || {},
        after: route,
      },
    });
    const catalog = await getVideoRouteCatalog({ includeInactive: true });
    res.json({
      success: true,
      route,
      defaultRouteId: catalog.defaultRouteId,
      routes: await fetchAdminVideoRoutes(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to update video route" });
  }
});

app.delete("/api/admin/video-routes/:routeId", async (req, res) => {
  try {
    await requireSuperAdminAccess(req);
    const routeId = String(req.params.routeId || "").trim();
    const before = await getVideoRouteById(routeId, {
      includeInactive: true,
      includeSecrets: false,
    });
    await deleteManagedVideoRoute(routeId);
    await logAdminCatalogChange(req, {
      action: "delete",
      entityType: "video-route",
      entityId: routeId,
      summary: `删除视频线路 ${before?.label || routeId}`,
      detail: { before },
    });
    const catalog = await getVideoRouteCatalog({ includeInactive: true });
    res.json({
      success: true,
      deletedRouteId: routeId,
      defaultRouteId: catalog.defaultRouteId,
      routes: await fetchAdminVideoRoutes(),
    });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    res.status(400).json({ error: error.message || "Failed to delete video route" });
  }
});

// ==================== Balance API ====================
app.get("/api/balance/info", async (req, res) => {
  try {
    const userKey = req.headers["authorization"];
    if (!userKey || userKey.length < 10) {
      return res.status(401).json({ error: "Invalid API Key" });
    }

    const startDate = "2023-01-01";
    const now = new Date();
    now.setDate(now.getDate() + 1);
    const endDate = now.toISOString().split("T")[0];

    const [subRes, usageRes] = await Promise.all([
      axios.get(`${UPSTREAM_URL}/v1/dashboard/billing/subscription`, {
        headers: { Authorization: userKey },
      }),
      axios.get(
        `${UPSTREAM_URL}/v1/dashboard/billing/usage?start_date=${startDate}&end_date=${endDate}`,
        {
          headers: { Authorization: userKey },
        },
      ),
    ]);

    const subData = subRes.data;
    const usageData = usageRes.data;

    const POINTS_MULTIPLIER = 25;
    let totalQuotaUsd = parseFloat(subData.hard_limit_usd || 0);
    let usedAmountUsd = 0;
    if (usageData && usageData.total_usage !== undefined) {
      usedAmountUsd = parseFloat(usageData.total_usage) / 100;
    }

    let remainingBalanceUsd = totalQuotaUsd - usedAmountUsd;
    if (remainingBalanceUsd < 0) remainingBalanceUsd = 0;

    // Convert upstream balance to internal points.
    const total_points = Math.floor(totalQuotaUsd * POINTS_MULTIPLIER);
    const used_points = Math.floor(usedAmountUsd * POINTS_MULTIPLIER);
    const remaining_points = total_points - used_points;

    res.json({
      success: true,
      status_valid: remainingBalanceUsd > 0.05,
      remaining_points: remaining_points,
      used_points: used_points,
      total_points: total_points,
    });
  } catch (error) {
    console.error("Balance Check Error:", error.message);
    if (error.response && error.response.status === 401) {
      res.status(401).json({ error: "Invalid or expired API Key" });
    } else {
      res.status(500).json({ error: "Failed to fetch balance info" });
    }
  }
});

const GPT_IMAGE2_SIZE_PATTERN = /^\s*(\d+)\s*[xX×]\s*(\d+)\s*$/;
const GPT_IMAGE2_RATIO_PATTERN = /^\s*(\d+(?:\.\d+)?)\s*[:xX×]\s*(\d+(?:\.\d+)?)\s*$/;
const GPT_IMAGE2_SIZE_MULTIPLE = 16;
const GPT_IMAGE2_MAX_EDGE = 3840;
const GPT_IMAGE2_MAX_ASPECT_RATIO = 3;
const GPT_IMAGE2_MIN_PIXELS = 655360;
const GPT_IMAGE2_MAX_PIXELS = 8294400;
const isGptImage2RequestModel = (model = "") =>
  isGptImageCompatibleModel(model);

const roundGptImage2ToMultiple = (value, multiple = GPT_IMAGE2_SIZE_MULTIPLE) =>
  Math.max(multiple, Math.round(Number(value || 0) / multiple) * multiple);

const floorGptImage2ToMultiple = (value, multiple = GPT_IMAGE2_SIZE_MULTIPLE) =>
  Math.max(multiple, Math.floor(Number(value || 0) / multiple) * multiple);

const ceilGptImage2ToMultiple = (value, multiple = GPT_IMAGE2_SIZE_MULTIPLE) =>
  Math.max(multiple, Math.ceil(Number(value || 0) / multiple) * multiple);

const parseGptImage2Ratio = (ratio) => {
  const match = String(ratio || "").trim().match(GPT_IMAGE2_RATIO_PATTERN);
  if (!match) return { width: 1, height: 1 };
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: 1, height: 1 };
  }
  return { width, height };
};

const normalizeGptImage2Dimensions = (width, height) => {
  let normalizedWidth = roundGptImage2ToMultiple(width);
  let normalizedHeight = roundGptImage2ToMultiple(height);
  const scaleToFit = (scale) => {
    normalizedWidth = floorGptImage2ToMultiple(normalizedWidth * scale);
    normalizedHeight = floorGptImage2ToMultiple(normalizedHeight * scale);
  };
  const scaleToFill = (scale) => {
    normalizedWidth = ceilGptImage2ToMultiple(normalizedWidth * scale);
    normalizedHeight = ceilGptImage2ToMultiple(normalizedHeight * scale);
  };

  for (let i = 0; i < 4; i += 1) {
    const maxEdge = Math.max(normalizedWidth, normalizedHeight);
    if (maxEdge > GPT_IMAGE2_MAX_EDGE) {
      scaleToFit(GPT_IMAGE2_MAX_EDGE / maxEdge);
    }

    if (normalizedWidth / normalizedHeight > GPT_IMAGE2_MAX_ASPECT_RATIO) {
      normalizedWidth = floorGptImage2ToMultiple(normalizedHeight * GPT_IMAGE2_MAX_ASPECT_RATIO);
    } else if (normalizedHeight / normalizedWidth > GPT_IMAGE2_MAX_ASPECT_RATIO) {
      normalizedHeight = floorGptImage2ToMultiple(normalizedWidth * GPT_IMAGE2_MAX_ASPECT_RATIO);
    }

    const pixels = normalizedWidth * normalizedHeight;
    if (pixels > GPT_IMAGE2_MAX_PIXELS) {
      scaleToFit(Math.sqrt(GPT_IMAGE2_MAX_PIXELS / pixels));
    } else if (pixels < GPT_IMAGE2_MIN_PIXELS) {
      scaleToFill(Math.sqrt(GPT_IMAGE2_MIN_PIXELS / pixels));
    }
  }

  return { width: normalizedWidth, height: normalizedHeight };
};

const normalizeGptImage2RequestSize = (size, ratio = "1:1") => {
  const normalizedSize = String(size || "auto").trim().toLowerCase();
  if (!normalizedSize || normalizedSize === "auto") return "auto";

  const explicitMatch = normalizedSize.match(GPT_IMAGE2_SIZE_PATTERN);
  if (explicitMatch) {
    const normalized = normalizeGptImage2Dimensions(Number(explicitMatch[1]), Number(explicitMatch[2]));
    return `${normalized.width}x${normalized.height}`;
  }

  const tier = normalizedSize === "4k" ? "4k" : normalizedSize === "2k" ? "2k" : "1k";
  const parsedRatio = parseGptImage2Ratio(ratio);
  const ratioWidth = parsedRatio.width;
  const ratioHeight = parsedRatio.height;
  let width;
  let height;

  if (ratioWidth === ratioHeight) {
    const side = tier === "1k" ? 1024 : tier === "2k" ? 2048 : 3840;
    width = side;
    height = side;
  } else if (tier === "1k") {
    const shortSide = 1024;
    width = ratioWidth > ratioHeight
      ? roundGptImage2ToMultiple((shortSide * ratioWidth) / ratioHeight)
      : shortSide;
    height = ratioWidth > ratioHeight
      ? shortSide
      : roundGptImage2ToMultiple((shortSide * ratioHeight) / ratioWidth);
  } else {
    const longSide = tier === "2k" ? 2048 : 3840;
    width = ratioWidth > ratioHeight
      ? longSide
      : roundGptImage2ToMultiple((longSide * ratioWidth) / ratioHeight);
    height = ratioWidth > ratioHeight
      ? roundGptImage2ToMultiple((longSide * ratioHeight) / ratioWidth)
      : longSide;
  }

  const normalized = normalizeGptImage2Dimensions(width, height);
  return `${normalized.width}x${normalized.height}`;
};

// ==================== Image Generation ====================
const legacyImageGenerateHandler = async (req, res) => {
  let billingAccount = null;
  let billingCharge = null;
  let localTaskId = null;
  let chargeRouteId = null;
  let generationRecord = null;
  try {
    const fallbackAuthorization = req.headers["authorization"];
    const requestBody = { ...(req.body || {}) };
    const uiMode = normalizeGenerationUiMode(requestBody.uiMode);
    const clientLiveTaskIds = normalizeClientLiveTaskIds(
      requestBody.clientLiveTaskIds || requestBody.clientLiveTaskId,
    );
    const requestedImageModel = await resolveRequestedImageModel(requestBody);
    if (requestedImageModel?.id?.toLowerCase().startsWith("seedream-")) {
      delete requestBody.quality;
    }
    const route = await resolveImageRoute(requestBody.routeId, {
      routeFamily: requestedImageModel?.routeFamily,
    });
    const useUserProvidedApiKey = shouldUseUserProvidedApiKey(
      route,
      fallbackAuthorization,
    );
    const shouldUseBilling = !useUserProvidedApiKey;
    if (!route) {
      return sendUserFacingGenerationError(res, 400, new Error("图片线路不存在或已停用，请联系管理员"));
    }
    try { getGptImageAnimationFields(route, requestBody); }
    catch (error) { return sendUserFacingGenerationError(res, 400, error); }
    if (requestedImageModel?.id?.toLowerCase().startsWith("seedream-")) {
      const sizeError = getSeedreamSizeError(requestBody);
      if (sizeError) {
        return sendUserFacingGenerationError(res, 400, new Error(sizeError));
      }
    }
    console.log("[Generate] Request accepted:", {
      routeId: route.id,
      transport: route.transport,
      mode: route.mode,
      baseUrl: route.baseUrl,
      generatePath: route.generatePath,
      hasChatPath: !!String(route.chatPath || "").trim(),
      modelId: requestedImageModel?.id || null,
      bodyBytes: Number(req.headers["content-length"] || 0),
    });

    delete requestBody.uiMode;
    delete requestBody.clientLiveTaskId;
    delete requestBody.clientLiveTaskIds;
    const routeMode = String(route?.mode || "").trim().toLowerCase();
    const geminiMultiImageError = getGeminiSingleImageRequestError(requestBody);
    if (isGeminiNativeRoute(route) && geminiMultiImageError) {
      return res.status(400).json({
        error: geminiMultiImageError,
      });
    }
    const pointCost = shouldUseBilling ? getRoutePointCost(route, requestBody.n, requestBody) : 0;
    if (shouldUseBilling) {
      billingAccount = await requireBillingAccount(req);
      chargeRouteId = route.id;
    }

    delete requestBody.routeId;
    delete requestBody.modelId;
    requestBody.model = getRouteModelName(
      route,
      requestBody,
      requestedImageModel?.requestModel || requestBody.model,
    );

    if (isGeminiNativeRoute(route)) {
      const isAsyncGeminiRoute = routeMode === "async";
      if (shouldUseBilling) {
        billingCharge = await reservePoints(billingAccount.accountId, pointCost, {
          action: "generate",
          routeId: route.id,
          mode: isAsyncGeminiRoute ? "async" : route.mode,
          model: requestBody.model,
          modelId: requestedImageModel?.id || null,
          layers: route.modelFamily === "nano-banana-3" && requestBody.layers === true,
          layerSurchargePerImage: getNanoBananaLayerSurchargePerImage(route, requestBody),
        });
      }

      generationRecord = await buildGenerationRecordPayload({
        req,
        billingAccount,
        mediaType: "IMAGE",
        actionName: "generate",
        prompt: requestBody.prompt,
        modelId: requestedImageModel?.id || null,
        modelName: requestedImageModel?.label || requestBody.model,
        route,
        quantity: requestBody.n,
        aspectRatio: requestBody.aspect_ratio || requestBody.aspectRatio || null,
        outputSize: requestBody.image_size || requestBody.size || null,
        uiMode,
        status: "PENDING",
        meta: {
          transport: route.transport,
          routeMode: isAsyncGeminiRoute ? "async" : route.mode,
          clientLiveTaskIds,
        },
      });

      if (isAsyncGeminiRoute && !imageJobContext.getStore()) {
        const localJobId = createLocalImageJobId();
        localTaskId = buildImageTaskToken(route.id, localJobId, getRequestedRouteSizeKey(requestBody));
        setLocalImageJob(localJobId, {
          localTaskId,
          routeId: route.id,
          status: "processing",
          progress: 0,
          results: [],
        });
        scheduleLocalImageJobCleanup(localJobId);

        if (shouldUseBilling) {
          await registerPendingTask(localTaskId, {
            accountId: billingAccount.accountId,
            chargeId: billingCharge?.chargeId || null,
            points: pointCost,
            routeId: route.id,
            action: "generate",
          });
        }
        if (generationRecord?.id) {
          await attachTaskToGenerationRecord(generationRecord.id, localTaskId);
        }

        (async () => {
          try {
            const result = await executeGeminiNativeGenerate({
              route,
              requestBody,
              fallbackAuthorization,
              logTag: "Generate",
            });
            const resultUrls = extractResultUrlsFromPayload(result);
            let successPayload = {
              ...toImmediateImagePayload(result),
              id: localTaskId,
              task_id: localTaskId,
              status: "succeeded",
            };
            const persistedResult = await persistImageResultPayloadSafe({
              payload: successPayload,
              resultUrls,
              req,
              billingAccount,
              generationRecord,
              route,
              modelId: requestedImageModel?.id || null,
              taskId: localTaskId,
            });
            successPayload = {
              ...persistedResult.payload,
              id: localTaskId,
              task_id: localTaskId,
              status: "succeeded",
            };
            setLocalImageJob(localJobId, {
              status: "succeeded",
              progress: 100,
              responseData: successPayload,
            });
            await settlePendingTask(localTaskId, "SUCCESS");
            await completeGenerationRecordSuccessSafe({
              recordId: generationRecord?.id,
              taskId: localTaskId,
              resultUrls: persistedResult.resultUrls,
              previewUrl: persistedResult.previewUrl,
              outputSize: requestBody.image_size || requestBody.size || null,
              aspectRatio: requestBody.aspect_ratio || requestBody.aspectRatio || null,
              meta: mergeGeneratedAssetMeta({
                transport: route.transport,
                routeMode: "async",
                settled: "gemini_native_background_job",
              }, persistedResult),
            });
          } catch (error) {
            const normalizedError = normalizeGenerationError(error);
            const failureDetails = normalizedError.error;
            setLocalImageJob(localJobId, {
              status: "failed",
              progress: 100,
              responseData: {
                id: localTaskId,
                task_id: localTaskId,
                status: "failed",
                error: failureDetails,
                code: normalizedError.code || undefined,
                statusCode: normalizedError.status,
                traceId: normalizedError.traceId || undefined,
                details: normalizedError.details || undefined,
                failure_reason: failureDetails,
                upstream_status: error.response?.status || null,
                upstream_error: error.response?.data || null,
                upstream_context: error.geminiNative || null,
                upstream_response_shape: error.geminiNativeResponseSummary || null,
                results: [],
              },
            });
            await settlePendingTask(localTaskId, "FAILED");
            if (shouldUseBilling && billingCharge?.chargeId && billingAccount?.accountId) {
              await refundPoints(billingAccount.accountId, billingCharge.chargeId, {
                reason: "request_failed",
                routeId: route.id,
              });
            }
            await completeGenerationRecordFailureSafe({
              recordId: generationRecord?.id,
              taskId: localTaskId,
              errorMessage: failureDetails,
              outputSize: requestBody.image_size || requestBody.size || null,
              aspectRatio: requestBody.aspect_ratio || requestBody.aspectRatio || null,
              meta: {
                transport: route.transport,
                routeMode: "async",
                upstreamStatus: error.response?.status || null,
                upstreamError: error.response?.data || null,
                upstreamContext: error.geminiNative || null,
                upstreamResponseShape: error.geminiNativeResponseSummary || null,
              },
            });
            logger.error({
              timestamp: new Date().toISOString(),
              type: "Gemini Native Background Generate Error",
              message: failureDetails,
              stack: error.stack,
              status: error.response?.status,
              context: error.geminiNative,
              responseShape: error.geminiNativeResponseSummary,
              response: error.response?.data,
            });
          }
        })();

        return res.json(
          shouldUseBilling
            ? {
                id: localTaskId,
                task_id: localTaskId,
                status: "processing",
                progress: 0,
                results: [],
                billing: {
                  deductedPoints: pointCost,
                  remainingPoints: billingCharge?.account?.points,
                },
              }
            : {
                id: localTaskId,
                task_id: localTaskId,
                status: "processing",
                progress: 0,
                results: [],
              },
        );
      }

      try {
        const result = await executeGeminiNativeGenerate({
          route,
          requestBody,
          fallbackAuthorization,
          logTag: "Generate",
        });
        const resultUrls = extractResultUrlsFromPayload(result);
        const persistedResult = await persistImageResultPayloadSafe({
          payload: result,
          resultUrls,
          req,
          billingAccount,
          generationRecord,
          route,
          modelId: requestedImageModel?.id || null,
        });
        await completeGenerationRecordSuccessSafe({
          recordId: generationRecord?.id,
          resultUrls: persistedResult.resultUrls,
          previewUrl: persistedResult.previewUrl,
          outputSize: requestBody.image_size || requestBody.size || null,
          aspectRatio: requestBody.aspect_ratio || requestBody.aspectRatio || null,
          meta: mergeGeneratedAssetMeta({
            transport: route.transport,
            routeMode: "sync",
          }, persistedResult),
        });
        return res.json(
          shouldUseBilling
            ? {
                ...persistedResult.payload,
                billing: {
                  deductedPoints: pointCost,
                  remainingPoints: billingCharge.account.points,
                },
              }
            : persistedResult.payload,
        );
      } catch (error) {
        const normalizedError = normalizeGenerationError(error);
        if (shouldUseBilling && billingCharge?.chargeId) {
          await refundPoints(billingAccount.accountId, billingCharge.chargeId, {
            reason: "request_failed",
            routeId: route.id,
          });
        }
        await completeGenerationRecordFailureSafe({
          recordId: generationRecord?.id,
          errorMessage: normalizedError.error,
          outputSize: requestBody.image_size || requestBody.size || null,
          aspectRatio: requestBody.aspect_ratio || requestBody.aspectRatio || null,
          meta: {
            transport: route.transport,
            routeMode: route.mode,
          },
        });
        throw error;
      }
    }

    if (!isOpenAiImageRoute(route)) {
      return sendUserFacingGenerationError(res, 400, new Error(`图片线路 ${route.id || "unknown"} 不支持 OpenAI 图片请求，请联系管理员`));
    }

    const userKey = getRouteAuthorization(route, fallbackAuthorization, {
      preferUserProvided: useUserProvidedApiKey,
      imageSize: getRequestedRouteSizeKey(requestBody),
    });
    const isGrokModel = requestBody.model?.startsWith("grok");

    const toRawBase64 = (value) => {
      if (typeof value !== "string") return null;
      const trimmed = value.trim();
      if (!trimmed) return null;
      if (trimmed.startsWith("data:")) {
        const commaIndex = trimmed.indexOf(",");
        if (commaIndex > -1) return trimmed.slice(commaIndex + 1);
      }
      if (
        trimmed.startsWith("http://") ||
        trimmed.startsWith("https://") ||
        trimmed.startsWith("blob:")
      ) {
        return null;
      }
      return trimmed;
    };

    const collectNormalizedImages = (body) => {
      const items = [];
      const pushOne = (value) => {
        const normalized = toRawBase64(value);
        if (normalized) items.push(normalized);
      };
      const pushMany = (value) => {
        if (Array.isArray(value)) value.forEach(pushOne);
      };
      pushOne(body.image);
      pushOne(body.reference_image);
      pushOne(body.image_url);
      pushOne(body.reference_image_url);
      pushMany(body.images);
      pushMany(body.reference_images);
      pushMany(body.image_urls);
      pushMany(body.reference_image_urls);
      return Array.from(new Set(items));
    };

    if (isGrokModel) {
      const hasAnyReferenceField = [
        "image",
        "images",
        "reference_image",
        "reference_images",
        "image_url",
        "image_urls",
        "reference_image_url",
        "reference_image_urls",
      ].some((key) => requestBody[key] !== undefined);

      if (hasAnyReferenceField) {
        const normalizedImages = collectNormalizedImages(requestBody);
        if (normalizedImages.length > 0) {
          requestBody.image = normalizedImages[0];
          requestBody.images = normalizedImages;
          requestBody.reference_image = normalizedImages[0];
          requestBody.reference_images = normalizedImages;
          if (!requestBody.reference_mode) {
            requestBody.reference_mode = "stable_fusion";
          }
        }
      }

      delete requestBody.image_url;
      delete requestBody.image_urls;
      delete requestBody.reference_image_url;
      delete requestBody.reference_image_urls;
    }

    const isVisionaryRoute = isVisionaryImageRoute(route);
    if (isVisionaryRoute) {
      applyVisionaryImageCompat(requestBody);
    }

    const DOUBAO_RESOLUTIONS = {
      "1K": {
        "1:1": "1024x1024", "4:3": "1152x864", "3:4": "864x1152", "16:9": "1424x800",
        "9:16": "800x1424", "3:2": "1248x832", "2:3": "832x1248", "21:9": "1568x672"
      },
      "2K": {
        "1:1": "2048x2048", "4:3": "2304x1728", "3:4": "1728x2304", "16:9": "2848x1600",
        "9:16": "1600x2848", "3:2": "2496x1664", "2:3": "1664x2496", "21:9": "3136x1344"
      },
      "3K": {
        "1:1": "3072x3072", "4:3": "3456x2592", "3:4": "2592x3456", "16:9": "4096x2304",
        "9:16": "2304x4096", "2:3": "2496x3744", "3:2": "3744x2496", "21:9": "4704x2016"
      },
      "4K": {
        "1:1": "4096x4096", "4:3": "4704x3520", "3:4": "3520x4704", "16:9": "5504x3040",
        "9:16": "3040x5504", "2:3": "3328x4992", "3:2": "4992x3328", "21:9": "6240x2656"
      }
    };

    const shouldRunVisionaryInBackground = isVisionaryRoute && !imageJobContext.getStore();
    const isSyncLine = requestBody.isSync === true || routeMode === "sync";
    if (isSyncLine) {
      delete requestBody.isSync;
    }

    const sizeBehavior = String(requestedImageModel?.sizeBehavior || "").trim();
    const isDoubaoOrTurbo =
      sizeBehavior === "doubao-v5" ||
      sizeBehavior === "doubao-v45" ||
      sizeBehavior === "z-image-turbo" ||
      requestBody.model?.startsWith("doubao") ||
      requestBody.model === "z-image-turbo";

    if (isDoubaoOrTurbo) {
      if (
        (sizeBehavior === "doubao-v5" ||
          sizeBehavior === "doubao-v45" ||
          requestBody.model?.startsWith("doubao")) &&
        Array.isArray(requestBody.image)
      ) {
        requestBody.sequential_image_generation = "auto";
        requestBody.response_format = "url";
      }

      if (requestBody.size && !requestBody.size.includes("x")) {
        let sizeKey = requestBody.size.toUpperCase();
        const ratio = requestBody.aspect_ratio || "1:1";

        if (sizeBehavior === "doubao-v5" || requestBody.model.includes("5-0")) {
          if (sizeKey === "1K") sizeKey = "2K";
          if (sizeKey === "4K") sizeKey = "3K";
          if (!["2K", "3K"].includes(sizeKey)) sizeKey = "2K";
        } else if (sizeBehavior === "doubao-v45" || requestBody.model.includes("4-5")) {
          if (sizeKey === "1K") sizeKey = "2K";
          if (sizeKey === "3K") sizeKey = "2K";
          if (!["2K", "4K"].includes(sizeKey)) sizeKey = "2K";
        } else if (sizeBehavior === "z-image-turbo" || requestBody.model === "z-image-turbo") {
          sizeKey = "1K";
        }

        if (DOUBAO_RESOLUTIONS[sizeKey] && DOUBAO_RESOLUTIONS[sizeKey][ratio]) {
          requestBody.size = DOUBAO_RESOLUTIONS[sizeKey][ratio];
          console.log(`[Resolution] Mapped ${sizeKey} ${ratio} to ${requestBody.size}`);
        } else {
          requestBody.size = sizeKey;
        }
      }
    }

    if (!isVisionaryRoute && isGptImage2RequestModel(requestBody.model)) {
      const gptImage2Size = requestBody.size || requestBody.image_size;
      if (gptImage2Size) {
        requestBody.size = normalizeGptImage2RequestSize(
          gptImage2Size,
          requestBody.aspect_ratio || requestBody.aspectRatio || "1:1",
        );
      }
    }

    const grokImageDebug = isGrokModel
      ? {
          imageLen: typeof requestBody.image === "string" ? requestBody.image.length : 0,
          imagesCount: Array.isArray(requestBody.images) ? requestBody.images.length : 0,
          referenceImageLen:
            typeof requestBody.reference_image === "string" ? requestBody.reference_image.length : 0,
          referenceImagesCount: Array.isArray(requestBody.reference_images)
            ? requestBody.reference_images.length
            : 0,
          imagePrefix:
            typeof requestBody.image === "string" ? requestBody.image.slice(0, 24) : String(typeof requestBody.image),
        }
      : undefined;

    console.log("[Generate] Proxying request:", {
      routeId: route.id,
      modelId: requestedImageModel?.id || null,
      model: requestBody.model,
      size: requestBody.size,
      ratio: requestBody.aspect_ratio,
      prompt: requestBody.prompt?.substring(0, 50) + "...",
      hasImage: !!requestBody.image,
      isSync: isSyncLine,
      imageType: Array.isArray(requestBody.image) ? "Array" : typeof requestBody.image,
      grokImageDebug,
    });

    const chatPath = String(route?.chatPath || "").trim();
    const shouldUseChatSyncEndpoint =
      isSyncLine && chatPath.length > 0 && !shouldRunVisionaryInBackground;
    const upstreamUrl = shouldUseChatSyncEndpoint
      ? buildRouteUrl(route, chatPath, {
          model: requestBody.model,
        })
      : buildRouteUrl(route, route.generatePath, {
          model: requestBody.model,
        });

    let finalRequestBody = requestBody;
    if (shouldUseChatSyncEndpoint) {
      finalRequestBody = {
        model: requestBody.model,
        messages: [{ role: "user", content: requestBody.prompt }],
        stream: false,
      };
    } else if (!isVisionaryRoute && isGptImage2RequestModel(requestBody.model)) {
      finalRequestBody = {
        model: requestBody.model,
        prompt: requestBody.prompt,
        size: requestBody.size || "auto",
        ...getGptImageQualityFields(requestedImageModel?.id, normalizeGptImageRouteQuality(route, requestBody.quality)),
        output_format: requestBody.output_format || "png",
        moderation: requestBody.moderation || "auto",
      };

      if (requestBody.n) finalRequestBody.n = requestBody.n;
      if (
        requestBody.output_format &&
        requestBody.output_format !== "png" &&
        requestBody.output_compression !== undefined &&
        requestBody.output_compression !== null
      ) {
        finalRequestBody.output_compression = requestBody.output_compression;
      }
    }

    if (isMidjourneyImageRoute(route)) finalRequestBody = normalizeMidjourneyImageRequest(requestBody);
    if (isGptImageAnimationRoute(route)) {
      Object.assign(finalRequestBody, getGptImageAnimationFields(route, requestBody));
      finalRequestBody.size = normalizeAnimationSize(finalRequestBody.size);
      delete finalRequestBody.output_compression;
    }

    if (shouldUseBilling) {
      billingCharge = await reservePoints(billingAccount.accountId, pointCost, {
        action: "generate",
        routeId: route.id,
        mode: shouldRunVisionaryInBackground ? "background" : isSyncLine ? "sync" : route.mode,
        model: requestBody.model,
        modelId: requestedImageModel?.id || null,
        layers: route.modelFamily === "nano-banana-3" && requestBody.layers === true,
        layerSurchargePerImage: getNanoBananaLayerSurchargePerImage(route, requestBody),
      });
    }

    generationRecord = await buildGenerationRecordPayload({
      req,
      billingAccount,
      mediaType: "IMAGE",
      actionName: "generate",
      prompt: requestBody.prompt,
      modelId: requestedImageModel?.id || null,
      modelName: requestedImageModel?.label || requestBody.model,
      route,
      quantity: isMidjourneyImageRoute(route) ? 4 : requestBody.n,
      aspectRatio: requestBody.aspect_ratio || null,
      outputSize: requestBody.size || requestBody.image_size || null,
      uiMode,
      status: "PENDING",
      meta: {
        transport: route.transport,
        routeMode: shouldRunVisionaryInBackground ? "background" : isSyncLine ? "sync" : route.mode,
        clientLiveTaskIds,
      },
    });

    if (shouldRunVisionaryInBackground) {
      console.log("[Generate] Visionary background task mode:", {
        routeId: route.id,
        routeMode: route.mode,
        model: requestBody.model,
      });
      const localJobId = createLocalImageJobId();
      localTaskId = buildImageTaskToken(route.id, localJobId, getRequestedRouteSizeKey(requestBody));
      setLocalImageJob(localJobId, {
        localTaskId,
        routeId: route.id,
        status: "processing",
        progress: 0,
        results: [],
      });
      scheduleLocalImageJobCleanup(localJobId);

      if (shouldUseBilling) {
        await registerPendingTask(localTaskId, {
          accountId: billingAccount.accountId,
          chargeId: billingCharge?.chargeId || null,
          points: pointCost,
          routeId: route.id,
          action: "generate",
        });
      }
      if (generationRecord?.id) {
        await attachTaskToGenerationRecord(generationRecord.id, localTaskId);
      }

      (async () => {
        try {
          const response = await requestWithRetry(
            () =>
              axios.post(upstreamUrl, finalRequestBody, {
                headers: {
                  Authorization: userKey,
                  "Content-Type": "application/json",
                },
                timeout: 600000,
                httpsAgent: SHARED_HTTPS_AGENT,
              }),
            { retries: 1, delayMs: 700, label: `generate-bg-${route.id}` },
          );

          let settledPayload = response.data;
          const visionarySubmission = extractVisionarySubmission(settledPayload);
          let settledStatus = visionarySubmission.status || extractResultStatus(settledPayload);
          let resultUrls = extractResultUrlsFromPayload(settledPayload);
          const upstreamTaskId =
            visionarySubmission.taskId || settledPayload?.id || settledPayload?.task_id || settledPayload?.data?.task_id;

          if (
            upstreamTaskId &&
            resultUrls.length === 0 &&
            ["SUBMITTED", "PROCESSING", "PENDING", "RUNNING", "QUEUED", "IN_PROGRESS", ""].includes(settledStatus)
          ) {
            const startedAt = Date.now();
            while (Date.now() - startedAt < 10 * 60 * 1000) {
              const record = await fetchVisionaryRecordById({
                route,
                authorization: userKey,
                upstreamTaskId,
              });
              if (record) {
                settledPayload = record;
                settledStatus = extractResultStatus(record);
                resultUrls = extractResultUrlsFromPayload(record);
                setLocalImageJob(localJobId, {
                  upstreamTaskId,
                  status: String(record.status || "processing").toLowerCase(),
                  progress: record.progress ?? 0,
                  responseData: {
                    ...record,
                    id: localTaskId,
                    task_id: localTaskId,
                    upstream_id: upstreamTaskId,
                  },
                });
                if (["SUCCEEDED", "SUCCESS", "COMPLETED"].includes(settledStatus)) break;
                if (["FAILED", "FAILURE", "ERROR", "CANCELLED", "CANCELED"].includes(settledStatus)) {
                  throw new Error(
                    getGenerationFailureMessageFromData(record) || "Visionary generation failed",
                  );
                }
              }
              await sleep(2000);
            }
          }

          if (resultUrls.length === 0 || !["SUCCEEDED", "SUCCESS", "COMPLETED"].includes(settledStatus)) {
            throw new Error(
              `Visionary generation did not return an image URL (status: ${settledStatus || "UNKNOWN"})`,
            );
          }

          let successPayload = {
            ...toImmediateImagePayload(settledPayload),
            id: localTaskId,
            task_id: localTaskId,
            upstream_id: upstreamTaskId || settledPayload?.id || null,
            status: "succeeded",
          };
          const persistedResult = await persistImageResultPayloadSafe({
            payload: successPayload,
            resultUrls,
            req,
            billingAccount,
            generationRecord,
            route,
            modelId: requestedImageModel?.id || null,
            taskId: localTaskId,
          });
          successPayload = {
            ...persistedResult.payload,
            id: localTaskId,
            task_id: localTaskId,
            upstream_id: upstreamTaskId || settledPayload?.id || null,
            status: "succeeded",
          };
          setLocalImageJob(localJobId, {
            status: "succeeded",
            progress: 100,
            responseData: successPayload,
          });
          await settlePendingTask(localTaskId, "SUCCESS");
          await completeGenerationRecordSuccessSafe({
            recordId: generationRecord?.id,
            taskId: localTaskId,
            resultUrls: persistedResult.resultUrls,
            previewUrl: persistedResult.previewUrl,
            outputSize: requestBody.size || requestBody.image_size || null,
            aspectRatio: requestBody.aspect_ratio || null,
            meta: mergeGeneratedAssetMeta({
              transport: route.transport,
              routeMode: "background",
              upstreamStatus: settledStatus,
              settled: "visionary_background_job",
            }, persistedResult),
          });
        } catch (error) {
          const normalizedError = normalizeGenerationError(error);
          setLocalImageJob(localJobId, {
            status: "failed",
            progress: 100,
            responseData: {
              id: localTaskId,
              task_id: localTaskId,
              status: "failed",
              error: normalizedError.error,
              code: normalizedError.code || undefined,
              statusCode: normalizedError.status,
              traceId: normalizedError.traceId || undefined,
              details: normalizedError.details || undefined,
              results: [],
            },
          });
          await settlePendingTask(localTaskId, "FAILED");
          if (shouldUseBilling && billingCharge?.chargeId && billingAccount?.accountId) {
            await refundPoints(billingAccount.accountId, billingCharge.chargeId, {
              reason: "request_failed",
              routeId: route.id,
            });
          }
          await completeGenerationRecordFailureSafe({
            recordId: generationRecord?.id,
            taskId: localTaskId,
            errorMessage: normalizedError.error,
          });
          logger.error({
            timestamp: new Date().toISOString(),
            type: "Visionary Background Generate Error",
            message: normalizedError.error,
            stack: error.stack,
            response: error.response?.data,
          });
        }
      })();

      return res.json(
        shouldUseBilling
          ? {
              id: localTaskId,
              task_id: localTaskId,
              status: "processing",
              progress: 0,
              results: [],
              billing: {
                deductedPoints: pointCost,
                remainingPoints: billingCharge?.account?.points,
              },
            }
          : {
              id: localTaskId,
              task_id: localTaskId,
              status: "processing",
              progress: 0,
              results: [],
            },
      );
    }

    if (shouldRunGptImage2SyncRouteInBackground(route, requestBody) && !shouldUseChatSyncEndpoint && !imageJobContext.getStore()) {
      const localJobId = createLocalImageJobId();
      localTaskId = buildImageTaskToken(route.id, localJobId, getRequestedRouteSizeKey(requestBody));
      setLocalImageJob(localJobId, {
        localTaskId,
        routeId: route.id,
        status: "processing",
        progress: 0,
        results: [],
      });
      scheduleLocalImageJobCleanup(localJobId);

      if (shouldUseBilling) {
        await registerPendingTask(localTaskId, {
          accountId: billingAccount.accountId,
          chargeId: billingCharge?.chargeId || null,
          points: pointCost,
          routeId: route.id,
          action: "generate",
        });
      }
      if (generationRecord?.id) {
        await attachTaskToGenerationRecord(generationRecord.id, localTaskId);
      }

      (async () => {
        try {
          const response = await requestWithRetry(
            () =>
              axios.post(
                upstreamUrl,
                finalRequestBody,
                buildUpstreamJsonRequestConfig(userKey, {
                  httpsAgent: createTransientHttpsAgent(),
                  closeConnection: true,
                }),
              ),
            { retries: 2, delayMs: 900, label: `generate-bg-${route.id}` },
          );

          const resultUrls = extractResultUrlsFromPayload(response.data);
          const upstreamStatus = extractResultStatus(response.data);
          if (
            resultUrls.length === 0 ||
            isTaskFailureStatus(upstreamStatus) ||
            ["ERROR", "CANCELLED", "CANCELED"].includes(upstreamStatus)
          ) {
            throw new Error(
              getGenerationFailureMessageFromData(response.data) ||
                `GPT-image-2 sync route did not return an image (status: ${upstreamStatus || "UNKNOWN"})`,
            );
          }

          let successPayload = {
            ...toImmediateImagePayload(response.data),
            id: localTaskId,
            task_id: localTaskId,
            status: "succeeded",
          };
          const persistedResult = await persistImageResultPayloadSafe({
            payload: successPayload,
            resultUrls,
            req,
            billingAccount,
            generationRecord,
            route,
            modelId: requestedImageModel?.id || null,
            taskId: localTaskId,
          });
          successPayload = {
            ...persistedResult.payload,
            id: localTaskId,
            task_id: localTaskId,
            status: "succeeded",
          };
          setLocalImageJob(localJobId, {
            status: "succeeded",
            progress: 100,
            responseData: successPayload,
          });
          await settlePendingTask(localTaskId, "SUCCESS");
          await completeGenerationRecordSuccessSafe({
            recordId: generationRecord?.id,
            taskId: localTaskId,
            resultUrls: persistedResult.resultUrls,
            previewUrl: persistedResult.previewUrl,
            outputSize: requestBody.size || requestBody.image_size || null,
            aspectRatio: requestBody.aspect_ratio || null,
            meta: mergeGeneratedAssetMeta({
              transport: route.transport,
              routeMode: "sync",
              upstreamStatus,
              settled: "gpt_image_2_sync_background_job",
            }, persistedResult),
          });
        } catch (error) {
          const normalizedError = normalizeGenerationError(error);
          setLocalImageJob(localJobId, {
            status: "failed",
            progress: 100,
            responseData: {
              id: localTaskId,
              task_id: localTaskId,
              status: "failed",
              error: normalizedError.error,
              code: normalizedError.code || undefined,
              statusCode: normalizedError.status,
              traceId: normalizedError.traceId || undefined,
              details: normalizedError.details || undefined,
              results: [],
            },
          });
          await settlePendingTask(localTaskId, "FAILED");
          if (shouldUseBilling && billingCharge?.chargeId && billingAccount?.accountId) {
            await refundPoints(billingAccount.accountId, billingCharge.chargeId, {
              reason: "request_failed",
              routeId: route.id,
            });
          }
          await completeGenerationRecordFailureSafe({
            recordId: generationRecord?.id,
            taskId: localTaskId,
            errorMessage: normalizedError.error,
            outputSize: requestBody.size || requestBody.image_size || null,
            aspectRatio: requestBody.aspect_ratio || null,
            meta: {
              transport: route.transport,
              routeMode: "sync",
              settled: "gpt_image_2_sync_background_job",
            },
          });
          logger.error({
            timestamp: new Date().toISOString(),
            type: "GPT-image-2 Sync Background Generate Error",
            message: normalizedError.error,
            stack: error.stack,
            response: error.response?.data,
          });
        }
      })();

      return res.json(
        shouldUseBilling
          ? {
              id: localTaskId,
              task_id: localTaskId,
              status: "processing",
              progress: 0,
              results: [],
              billing: {
                deductedPoints: pointCost,
                remainingPoints: billingCharge?.account?.points,
              },
            }
          : {
              id: localTaskId,
              task_id: localTaskId,
              status: "processing",
              progress: 0,
              results: [],
            },
      );
    }

    const response = await requestWithRetry(
      () =>
        axios.post(upstreamUrl, finalRequestBody, {
          headers: {
            Authorization: userKey,
            "Content-Type": "application/json",
          },
          timeout: 600000,
          httpsAgent: SHARED_HTTPS_AGENT,
        }),
      { retries: 1, delayMs: 700, label: `generate-${route.id}` },
    );

    if (isMidjourneyImageRoute(route)) response.data = normalizeMidjourneyImageTask(response.data);

    if (isSyncLine) {
      const syncImmediateResultUrls = extractResultUrlsFromPayload(response.data);
      const syncUpstreamStatus = extractResultStatus(response.data);
      if (isImmediateImageResultPayload(response.data, syncImmediateResultUrls)) {
        const immediatePayload = {
          ...response.data,
          url:
            response.data?.url ||
            response.data?.image_url ||
            syncImmediateResultUrls[0] ||
            null,
          image_url:
            response.data?.image_url ||
            response.data?.url ||
            syncImmediateResultUrls[0] ||
            null,
          images: Array.isArray(response.data?.images)
            ? response.data.images
            : syncImmediateResultUrls,
        };
        const persistedResult = await persistImageResultPayloadSafe({
          payload: immediatePayload,
          resultUrls: syncImmediateResultUrls,
          req,
          billingAccount,
          generationRecord,
          route,
          modelId: requestedImageModel?.id || null,
        });
        await completeGenerationRecordSuccessSafe({
          recordId: generationRecord?.id,
          resultUrls: persistedResult.resultUrls,
          previewUrl: persistedResult.previewUrl,
          outputSize: requestBody.size || requestBody.image_size || null,
          aspectRatio: requestBody.aspect_ratio || null,
          meta: mergeGeneratedAssetMeta({
            transport: route.transport,
            routeMode: "sync",
            upstreamStatus: syncUpstreamStatus,
            settled: "sync_immediate_result",
          }, persistedResult),
        });
        return res.json(
          shouldUseBilling
            ? {
                ...persistedResult.payload,
                billing: {
                  deductedPoints: pointCost,
                  remainingPoints: billingCharge?.account?.points,
                },
              }
            : persistedResult.payload,
        );
      }

      const syncUpstreamTaskId =
        response.data?.id ||
        response.data?.task_id ||
        response.data?.data?.task_id;
      const shouldTreatSyncAsPendingTask =
        syncUpstreamTaskId &&
        ["PROCESSING", "PENDING", "RUNNING", "QUEUED", "IN_PROGRESS"].includes(syncUpstreamStatus);
      if (shouldTreatSyncAsPendingTask) {
        localTaskId = buildImageTaskToken(route.id, syncUpstreamTaskId, getRequestedRouteSizeKey(requestBody));
        if (shouldUseBilling) {
          await registerPendingTask(localTaskId, {
            accountId: billingAccount.accountId,
            chargeId: billingCharge?.chargeId || null,
            points: pointCost,
            routeId: route.id,
            action: "generate",
          });
        }
        if (generationRecord?.id) {
          await attachTaskToGenerationRecord(generationRecord.id, localTaskId);
        }

        const normalizedResponse = shouldUseBilling
          ? {
              ...response.data,
              id: localTaskId,
              task_id: localTaskId,
              billing: {
                deductedPoints: pointCost,
                remainingPoints: billingCharge?.account?.points,
              },
            }
          : {
              ...response.data,
              id: localTaskId,
              task_id: localTaskId,
            };

        if (normalizedResponse.data && typeof normalizedResponse.data === "object") {
          normalizedResponse.data = {
            ...normalizedResponse.data,
            task_id: localTaskId,
          };
        }

        return res.json(normalizedResponse);
      }

      if (
        isTaskFailureStatus(syncUpstreamStatus) ||
        ["ERROR", "CANCELLED", "CANCELED"].includes(syncUpstreamStatus)
      ) {
        throw new Error(
          getGenerationFailureMessageFromData(response.data) ||
            `Image generation failed (status: ${syncUpstreamStatus || "UNKNOWN"})`,
        );
      }

      const chatContent = response.data.choices?.[0]?.message?.content || "";
      console.log("[Generate] Chat response content:", chatContent.substring(0, 100));

      const urlMatch = chatContent.match(/https?:\/\/[^\s^)^>]+/);
      const syncResultUrl = urlMatch ? urlMatch[0] : chatContent;
      const persistedResult = await persistImageResultPayloadSafe({
        payload: { url: syncResultUrl },
        resultUrls: syncResultUrl ? [syncResultUrl] : [],
        req,
        billingAccount,
        generationRecord,
        route,
        modelId: requestedImageModel?.id || null,
      });
      const persistedSyncResultUrl = persistedResult.previewUrl || syncResultUrl;
      await completeGenerationRecordSuccessSafe({
        recordId: generationRecord?.id,
        resultUrls: persistedResult.resultUrls,
        previewUrl: persistedSyncResultUrl || null,
        outputSize: requestBody.size || requestBody.image_size || null,
        aspectRatio: requestBody.aspect_ratio || null,
        meta: mergeGeneratedAssetMeta({
          transport: route.transport,
          routeMode: "sync",
        }, persistedResult),
      });
      if (urlMatch) {
        return res.json(
          shouldUseBilling
            ? {
                url: persistedSyncResultUrl,
                billing: {
                  deductedPoints: pointCost,
                  remainingPoints: billingCharge?.account?.points,
                },
              }
            : { url: persistedSyncResultUrl },
        );
      }
      return res.json(
        shouldUseBilling
          ? {
              url: persistedSyncResultUrl,
              billing: {
                deductedPoints: pointCost,
                remainingPoints: billingCharge?.account?.points,
              },
            }
          : { url: persistedSyncResultUrl },
      );
    }

    console.log("[Generate] Upstream response:", response.data);
    const immediateResultUrls = extractResultUrlsFromPayload(response.data);
    const upstreamStatus = extractResultStatus(response.data);
    if (
      isTaskFailureStatus(upstreamStatus) ||
      ["ERROR", "CANCELLED", "CANCELED"].includes(upstreamStatus)
    ) {
      throw new Error(
        getGenerationFailureMessageFromData(response.data) ||
          `Image generation failed (status: ${upstreamStatus || "UNKNOWN"})`,
      );
    }
    const shouldTreatAsImmediateResult =
      immediateResultUrls.length > 0 &&
      (
        isVisionaryImageRoute(route) ||
        isImmediateImageResultPayload(response.data, immediateResultUrls)
      );
    if (shouldTreatAsImmediateResult) {
      const immediatePayload = {
        ...response.data,
        url:
          response.data?.url ||
          response.data?.image_url ||
          immediateResultUrls[0] ||
          null,
        image_url:
          response.data?.image_url ||
          response.data?.url ||
          immediateResultUrls[0] ||
          null,
        images: Array.isArray(response.data?.images)
          ? response.data.images
          : immediateResultUrls,
      };
      const persistedResult = await persistImageResultPayloadSafe({
        payload: immediatePayload,
        resultUrls: immediateResultUrls,
        req,
        billingAccount,
        generationRecord,
        route,
        modelId: requestedImageModel?.id || null,
      });
      await completeGenerationRecordSuccessSafe({
        recordId: generationRecord?.id,
        resultUrls: persistedResult.resultUrls,
        previewUrl: persistedResult.previewUrl,
        outputSize: requestBody.size || requestBody.image_size || null,
        aspectRatio: requestBody.aspect_ratio || null,
        meta: mergeGeneratedAssetMeta({
          transport: route.transport,
          routeMode: route.mode,
          upstreamStatus,
          settled: "immediate_result",
          clientLiveTaskIds,
        }, persistedResult),
      });
      return res.json(
        shouldUseBilling
          ? {
              ...persistedResult.payload,
              billing: {
                deductedPoints: pointCost,
                remainingPoints: billingCharge?.account?.points,
              },
            }
          : persistedResult.payload,
      );
    }

    const visionarySubmission = isVisionaryImageRoute(route)
      ? extractVisionarySubmission(response.data)
      : null;
    const upstreamTaskId =
      visionarySubmission?.taskId ||
      response.data?.id ||
      response.data?.task_id ||
      response.data?.data?.task_id;

    if (upstreamTaskId) {
      localTaskId = buildImageTaskToken(route.id, upstreamTaskId, getRequestedRouteSizeKey(requestBody));
      if (shouldUseBilling) {
        await registerPendingTask(localTaskId, {
          accountId: billingAccount.accountId,
          chargeId: billingCharge?.chargeId || null,
          points: pointCost,
          routeId: route.id,
          action: "generate",
        });
      }
      if (generationRecord?.id) {
        await attachTaskToGenerationRecord(generationRecord.id, localTaskId);
      }
      const normalizedResponse = shouldUseBilling
        ? {
            ...response.data,
            id: localTaskId,
            task_id: localTaskId,
            ...(visionarySubmission?.status ? { status: visionarySubmission.status.toLowerCase() } : {}),
            billing: {
              deductedPoints: pointCost,
              remainingPoints: billingCharge?.account?.points,
            },
          }
        : {
            ...response.data,
            id: localTaskId,
            task_id: localTaskId,
            ...(visionarySubmission?.status ? { status: visionarySubmission.status.toLowerCase() } : {}),
          };

      if (Array.isArray(normalizedResponse.data)) {
        normalizedResponse.data = normalizedResponse.data.map((item, index) =>
          index === 0 ? { ...item, task_id: localTaskId } : item,
        );
      } else if (normalizedResponse.data && typeof normalizedResponse.data === "object") {
        normalizedResponse.data = {
          ...normalizedResponse.data,
          task_id: localTaskId,
        };
      }

      return res.json(normalizedResponse);
    }

    const finalResultUrls = extractResultUrlsFromPayload(response.data);
    if (finalResultUrls.length === 0) {
      throw new Error("上游未返回任务 ID，也未返回图片结果");
    }
    const persistedResult = await persistImageResultPayloadSafe({
      payload: response.data,
      resultUrls: finalResultUrls,
      req,
      billingAccount,
      generationRecord,
      route,
      modelId: requestedImageModel?.id || null,
    });
    await completeGenerationRecordSuccessSafe({
      recordId: generationRecord?.id,
      resultUrls: persistedResult.resultUrls,
      previewUrl: persistedResult.previewUrl,
      outputSize: requestBody.size || requestBody.image_size || null,
      aspectRatio: requestBody.aspect_ratio || null,
      meta: mergeGeneratedAssetMeta({
        transport: route.transport,
        routeMode: route.mode,
        clientLiveTaskIds,
      }, persistedResult),
    });

    res.json(
      shouldUseBilling
        ? {
            ...persistedResult.payload,
            billing: {
              deductedPoints: pointCost,
              remainingPoints: billingCharge?.account?.points,
            },
          }
        : persistedResult.payload,
    );
  } catch (error) {
    const normalizedError = normalizeGenerationError(error);
    if (billingCharge?.chargeId && billingAccount?.accountId && !localTaskId) {
      await refundPoints(billingAccount.accountId, billingCharge.chargeId, {
        reason: "request_failed",
        routeId: chargeRouteId,
      });
    }
    await completeGenerationRecordFailureSafe({
      recordId: generationRecord?.id,
      taskId: localTaskId || null,
      errorMessage: normalizedError.error,
    });
    console.error("[Generate] Error:", normalizedError.error);
    logger.error({
      timestamp: new Date().toISOString(),
      type: "Generate Error",
      message: normalizedError.error,
      stack: error.stack,
      response: error.response?.data,
    });
    respondWithUserFacingGenerationError(res, error, 500);
  }
};
const legacyImageEditHandler = async (req, res) => {
  let billingAccount = null;
  let billingCharge = null;
  let localTaskId = null;
  let chargeRouteId = null;
  let generationRecord = null;
  try {
    const fallbackAuthorization = req.headers["authorization"];
    const requestBody = { ...(req.body || {}) };
    const uiMode = normalizeGenerationUiMode(requestBody.uiMode);
    const clientLiveTaskIds = normalizeClientLiveTaskIds(requestBody.clientLiveTaskIds || requestBody.clientLiveTaskId);
    delete requestBody.uiMode;
    delete requestBody.clientLiveTaskIds;
    delete requestBody.clientLiveTaskId;
    const requestedImageModel = await resolveRequestedImageModel(requestBody);
    if (requestedImageModel?.id?.toLowerCase().startsWith("seedream-")) {
      delete requestBody.quality;
    }
    const requestedRoute = await resolveImageRoute(requestBody.routeId, {
      routeFamily: requestedImageModel?.routeFamily,
    });
    const route = requestedRoute;
    const editPath = route?.editPath || "/v1/images/edits?async=true";
    const upstreamEditPath = isVisionarySeedreamRoute(route)
      ? withVisionaryCompatibilityPrefix(editPath)
      : editPath;
    const useUserProvidedApiKey = shouldUseUserProvidedApiKey(
      route,
      fallbackAuthorization,
    );
    const shouldUseBilling = !useUserProvidedApiKey;

    if (!route || (!route.editPath && route.transport !== 'openai-image')) {
      return sendUserFacingGenerationError(res, 400, new Error("图片编辑线路不存在或已停用，请联系管理员"));
    }
    if (isMidjourneyImageRoute(route)) {
      return sendUserFacingGenerationError(res, 400, new Error('Midjourney 参考图请使用生成接口，不支持局部编辑'));
    }
    try { getGptImageAnimationFields(route, requestBody); }
    catch (error) { return sendUserFacingGenerationError(res, 400, error); }
    if (requestedImageModel?.id?.toLowerCase().startsWith("seedream-")) {
      const sizeError = getSeedreamSizeError(requestBody);
      if (sizeError) {
        return sendUserFacingGenerationError(res, 400, new Error(sizeError));
      }
    }

    const pointCost = shouldUseBilling ? getRoutePointCost(route, requestBody.n, requestBody) : 0;
    if (shouldUseBilling) {
      billingAccount = await requireBillingAccount(req);
      chargeRouteId = route.id;
    }

    delete requestBody.routeId;
    delete requestBody.modelId;
    requestBody.model = getRouteModelName(
      route,
      requestBody,
      requestedImageModel?.requestModel || requestBody.model,
    );

    if (isVisionarySeedreamRoute(route)) {
      const aspectRatio = requestBody.aspect_ratio || requestBody.aspectRatio;
      const resolution = requestBody.image_size || requestBody.imageSize;
      if (aspectRatio) requestBody.size = String(aspectRatio).trim();
      if (resolution) requestBody.resolution = String(resolution).trim().toUpperCase();
    }

    if (!isVisionarySeedreamRoute(route) && isGptImage2RequestModel(requestBody.model)) {
      const gptImage2Size = requestBody.size || requestBody.image_size;
      if (gptImage2Size) {
        requestBody.size = normalizeGptImage2RequestSize(
          gptImage2Size,
          requestBody.aspect_ratio || requestBody.aspectRatio || "1:1",
        );
      }
    }

    if (isGptImageAnimationRoute(route)) {
      Object.assign(requestBody, getGptImageAnimationFields(route, requestBody));
      requestBody.size = normalizeAnimationSize(requestBody.size);
      delete requestBody.output_compression;
    }
    console.log("[Edit] Proxying request:", {
      routeId: route.id,
      modelId: requestedImageModel?.id || null,
      model: requestBody.model,
      size: requestBody.size,
      prompt: requestBody.prompt?.substring(0, 50) + "...",
      hasImage: !!requestBody.image,
      hasMask: !!requestBody.mask,
    });

    const parseBase64ImageInput = (value, fallbackExt = "png", fallbackMime = "image/png") => {
      if (typeof value !== "string") return null;
      const trimmed = value.trim();
      if (!trimmed) return null;

      const dataUrlMatch = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
      if (dataUrlMatch) {
        const mime = dataUrlMatch[1].toLowerCase();
        const extMap = {
          "image/png": "png",
          "image/jpeg": "jpg",
          "image/jpg": "jpg",
          "image/webp": "webp",
          "image/gif": "gif",
        };
        const ext = extMap[mime] || fallbackExt;
        const buffer = Buffer.from(dataUrlMatch[2].replace(/\s+/g, ""), "base64");
        return { buffer, mime, ext };
      }

      return {
        buffer: Buffer.from(trimmed, "base64"),
        mime: fallbackMime,
        ext: fallbackExt,
      };
    };

    const appendImageField = (formDataInstance, fieldName, value, index = 0) => {
      const parsedImage = parseBase64ImageInput(value, "png", "image/png");
      if (!parsedImage || parsedImage.buffer.length === 0) return false;
      formDataInstance.append(fieldName, parsedImage.buffer, {
        filename: `input-${index + 1}.${parsedImage.ext}`,
        contentType: parsedImage.mime,
      });
      return true;
    };

    const formData = new FormData();
    formData.append("model", requestBody.model);
    formData.append("prompt", requestBody.prompt);

    const isGptImage2Edit = isGptImage2RequestModel(requestBody.model);
    if (isGptImage2Edit) {
      if (!isVisionarySeedreamRoute(route)) {
        requestBody.quality = normalizeGptImageRouteQuality(route, requestBody.quality);
      }
      if (requestBody.size) formData.append("size", requestBody.size);
      if (isVisionarySeedreamRoute(route) && requestBody.resolution) {
        formData.append("resolution", requestBody.resolution);
      }
      if (!isVisionarySeedreamRoute(route) && requestBody.quality) {
        formData.append("quality", requestBody.quality);
      }
      if (!isVisionarySeedreamRoute(route) && requestBody.output_format) {
        formData.append("output_format", requestBody.output_format);
      }
      if (isGptImageAnimationRoute(route)) {
        const fields = getGptImageAnimationFields(route, requestBody);
        // The format is already appended above. Only animation fields belong here.
        for (const key of ['complexity', 'frame_count', 'frame_duration_ms']) {
          if (fields[key] !== undefined) formData.append(key, String(fields[key]));
        }
      }
      if (!isVisionarySeedreamRoute(route) && requestBody.moderation) {
        formData.append("moderation", requestBody.moderation);
      }
      if (
        !isVisionarySeedreamRoute(route) &&
        requestBody.output_format &&
        requestBody.output_format !== "png" &&
        requestBody.output_compression !== undefined &&
        requestBody.output_compression !== null
      ) {
        formData.append("output_compression", String(requestBody.output_compression));
      }

      const images = Array.isArray(requestBody.images)
        ? requestBody.images
        : requestBody.image
          ? [requestBody.image]
          : [];
      images.forEach((value, index) => {
        appendImageField(formData, "image", value, index);
      });
    } else {
      if (requestBody.n) formData.append("n", String(requestBody.n));
      if (requestBody.size) formData.append("size", requestBody.size);
      if (requestBody.image_size) formData.append("image_size", requestBody.image_size);
      if (requestBody.aspect_ratio) formData.append("aspect_ratio", requestBody.aspect_ratio);
      if (requestBody.image) {
        appendImageField(formData, "image", requestBody.image, 0);
      }
    }

    if (requestBody.mask) {
      const parsedMask = parseBase64ImageInput(requestBody.mask, "png", "image/png");
      if (parsedMask && parsedMask.buffer.length > 0) {
        formData.append("mask", parsedMask.buffer, {
          filename: `mask.${parsedMask.ext}`,
          contentType: parsedMask.mime,
        });
      }
    }

    const authorization = getRouteAuthorization(route, fallbackAuthorization, {
      preferUserProvided: useUserProvidedApiKey,
      imageSize: getRequestedRouteSizeKey(requestBody),
    });
    if (shouldUseBilling) {
      billingCharge = await reservePoints(billingAccount.accountId, pointCost, {
        action: "edit",
        routeId: route.id,
        mode: route.mode,
        model: requestBody.model,
        modelId: requestedImageModel?.id || null,
      });
    }

    generationRecord = await buildGenerationRecordPayload({
      req, billingAccount, mediaType: "IMAGE", actionName: "edit",
      prompt: requestBody.prompt, modelId: requestedImageModel?.id || null,
      modelName: requestedImageModel?.label || requestBody.model, route,
      quantity: requestBody.n, aspectRatio: requestBody.aspect_ratio || requestBody.aspectRatio || null,
      outputSize: requestBody.image_size || requestBody.size || null, uiMode, status: "PENDING",
      meta: { transport: route.transport, routeMode: route.mode, clientLiveTaskIds, chargeId: billingCharge?.chargeId || null },
    });

    if (shouldRunGptImage2SyncRouteInBackground(route, requestBody) && !imageJobContext.getStore()) {
      const localJobId = createLocalImageJobId();
      localTaskId = buildImageTaskToken(route.id, localJobId, getRequestedRouteSizeKey(requestBody));
      setLocalImageJob(localJobId, {
        localTaskId,
        routeId: route.id,
        status: "processing",
        progress: 0,
        results: [],
      });
      scheduleLocalImageJobCleanup(localJobId);

      if (shouldUseBilling) {
        await registerPendingTask(localTaskId, {
          accountId: billingAccount.accountId,
          chargeId: billingCharge?.chargeId || null,
          points: pointCost,
          routeId: route.id,
          action: "edit",
        });
      }

      if (generationRecord?.id) {
        await attachTaskToGenerationRecord(generationRecord.id, localTaskId);
      }

      (async () => {
        try {
          const response = await requestWithRetry(
            () =>
              axios.post(
                buildRouteUrl(route, upstreamEditPath),
                formData,
                {
                  headers: {
                    Authorization: authorization,
                    ...formData.getHeaders(),
                    Connection: "close",
                  },
                  timeout: 600000,
                  httpsAgent: createTransientHttpsAgent(),
                },
              ),
            { retries: 2, delayMs: 900, label: `edit-bg-${route.id}` },
          );

          const resultUrls = extractResultUrlsFromPayload(response.data);
          const upstreamStatus = extractResultStatus(response.data);
          if (
            resultUrls.length === 0 ||
            isTaskFailureStatus(upstreamStatus) ||
            ["ERROR", "CANCELLED", "CANCELED"].includes(upstreamStatus)
          ) {
            throw new Error(
              response.data?.error ||
                response.data?.message ||
                `GPT-image-2 edit route did not return an image (status: ${upstreamStatus || "UNKNOWN"})`,
            );
          }

          let successPayload = {
            ...toImmediateImagePayload(response.data),
            id: localTaskId,
            task_id: localTaskId,
            status: "succeeded",
          };
          const persistedResult = await persistImageResultPayloadSafe({
            payload: successPayload,
            resultUrls,
            req,
            billingAccount,
            generationRecord,
            route,
            modelId: requestedImageModel?.id || null,
            taskId: localTaskId,
          });
          successPayload = {
            ...persistedResult.payload,
            id: localTaskId,
            task_id: localTaskId,
            status: "succeeded",
          };
          setLocalImageJob(localJobId, {
            status: "succeeded",
            progress: 100,
            responseData: successPayload,
          });
          await settlePendingTask(localTaskId, "SUCCESS");
          await completeGenerationRecordSuccessSafe({
            recordId: generationRecord?.id, taskId: localTaskId,
            resultUrls: persistedResult.resultUrls, previewUrl: persistedResult.previewUrl,
            meta: mergeGeneratedAssetMeta({ transport: route.transport, routeMode: route.mode, clientLiveTaskIds, chargeId: billingCharge?.chargeId || null }, persistedResult),
          });
        } catch (error) {
          const normalizedError = normalizeGenerationError(error);
          setLocalImageJob(localJobId, {
            status: "failed",
            progress: 100,
            responseData: {
              id: localTaskId,
              task_id: localTaskId,
              status: "failed",
              error: normalizedError.error,
              code: normalizedError.code || undefined,
              statusCode: normalizedError.status,
              traceId: normalizedError.traceId || undefined,
              details: normalizedError.details || undefined,
              results: [],
            },
          });
          await settlePendingTask(localTaskId, "FAILED");
          if (shouldUseBilling && billingCharge?.chargeId && billingAccount?.accountId) {
            await refundPoints(billingAccount.accountId, billingCharge.chargeId, {
              reason: "request_failed",
              routeId: route.id,
            });
          }
          await completeGenerationRecordFailureSafe({
            recordId: generationRecord?.id, taskId: localTaskId, errorMessage: normalizedError.error,
            meta: { transport: route.transport, routeMode: route.mode, clientLiveTaskIds, chargeId: billingCharge?.chargeId || null },
          });
          logger.error({
            timestamp: new Date().toISOString(),
            type: "GPT-image-2 Sync Background Edit Error",
            message: normalizedError.error,
            stack: error.stack,
            response: error.response?.data,
          });
        }
      })();

      return res.json(
        shouldUseBilling
          ? {
              id: localTaskId,
              task_id: localTaskId,
              status: "processing",
              progress: 0,
              results: [],
              billing: {
                deductedPoints: pointCost,
                remainingPoints: billingCharge?.account?.points,
              },
            }
          : {
              id: localTaskId,
              task_id: localTaskId,
              status: "processing",
              progress: 0,
              results: [],
            },
      );
    }

    const response = await requestWithRetry(
      () =>
        axios.post(
          buildRouteUrl(route, upstreamEditPath),
          formData,
          {
            headers: {
              Authorization: authorization,
              ...formData.getHeaders(),
            },
            timeout: 600000,
            httpsAgent: SHARED_HTTPS_AGENT,
          },
        ),
      { retries: 1, delayMs: 700, label: `edit-${route.id}` },
    );

    console.log("[Edit] Upstream response:", response.data);
    const editResultUrls = extractResultUrlsFromPayload(response.data);
    const shouldTreatEditAsImmediateResult =
      String(route?.mode || "").trim().toLowerCase() === "sync" &&
      isImmediateImageResultPayload(response.data, editResultUrls);
    if (shouldTreatEditAsImmediateResult) {
      const immediatePayload = toImmediateImagePayload(response.data);
      const persistedResult = await persistImageResultPayloadSafe({
        payload: immediatePayload,
        resultUrls: editResultUrls,
        req,
        billingAccount,
        generationRecord,
        route,
        modelId: requestedImageModel?.id || null,
        taskId: localTaskId,
      });
      await completeGenerationRecordSuccessSafe({
        recordId: generationRecord?.id, resultUrls: persistedResult.resultUrls,
        previewUrl: persistedResult.previewUrl,
        meta: mergeGeneratedAssetMeta({ transport: route.transport, routeMode: route.mode, clientLiveTaskIds, chargeId: billingCharge?.chargeId || null }, persistedResult),
      });
      return res.json(
        shouldUseBilling
          ? {
              ...persistedResult.payload,
              billing: {
                deductedPoints: pointCost,
                remainingPoints: billingCharge?.account?.points,
              },
            }
          : persistedResult.payload,
      );
    }

    const upstreamTaskId =
      response.data?.id ||
      response.data?.task_id ||
      response.data?.data?.task_id;

    if (upstreamTaskId) {
      localTaskId = buildImageTaskToken(route.id, upstreamTaskId, getRequestedRouteSizeKey(requestBody));
      if (shouldUseBilling) {
        await registerPendingTask(localTaskId, {
          accountId: billingAccount.accountId,
          chargeId: billingCharge?.chargeId || null,
          points: pointCost,
          routeId: route.id,
          action: "edit",
        });
      }
      if (generationRecord?.id) {
        await attachTaskToGenerationRecord(generationRecord.id, localTaskId);
      }
      const normalizedResponse = shouldUseBilling
        ? {
            ...response.data,
            id: localTaskId,
            task_id: localTaskId,
            billing: {
              deductedPoints: pointCost,
              remainingPoints: billingCharge?.account?.points,
            },
          }
        : {
            ...response.data,
            id: localTaskId,
            task_id: localTaskId,
          };

      if (normalizedResponse.data && typeof normalizedResponse.data === "object") {
        normalizedResponse.data = {
          ...normalizedResponse.data,
          task_id: localTaskId,
        };
      }

      return res.json(normalizedResponse);
    }

    const persistedResult = await persistImageResultPayloadSafe({
      payload: response.data,
      resultUrls: editResultUrls,
      req,
      billingAccount,
      generationRecord,
      route,
      modelId: requestedImageModel?.id || null,
      taskId: localTaskId,
    });
    if (persistedResult.resultUrls.length > 0) {
      await completeGenerationRecordSuccessSafe({
        recordId: generationRecord?.id, resultUrls: persistedResult.resultUrls,
        previewUrl: persistedResult.previewUrl,
        meta: mergeGeneratedAssetMeta({ transport: route.transport, routeMode: route.mode, clientLiveTaskIds, chargeId: billingCharge?.chargeId || null }, persistedResult),
      });
    } else {
      await completeGenerationRecordFailureSafe({
        recordId: generationRecord?.id, errorMessage: "编辑响应未返回任务 ID 或图片结果",
      });
    }
    res.json(
      shouldUseBilling
        ? {
            ...persistedResult.payload,
            billing: {
              deductedPoints: pointCost,
              remainingPoints: billingCharge?.account?.points,
            },
          }
        : persistedResult.payload,
    );
  } catch (error) {
    const normalizedError = normalizeGenerationError(error);
    if (billingCharge?.chargeId && billingAccount?.accountId && !localTaskId) {
      await refundPoints(billingAccount.accountId, billingCharge.chargeId, {
        reason: "request_failed",
        routeId: chargeRouteId,
      });
    }
    await completeGenerationRecordFailureSafe({
      recordId: generationRecord?.id, taskId: localTaskId,
      errorMessage: normalizedError.error,
    });
    console.error("[Edit] Error:", error.message);
    respondWithUserFacingGenerationError(res, error, 500);
  }
};
app.get("/api/proxy/image", async (req, res) => {
  const imageUrl = req.query.url;
  if (!imageUrl) return res.status(400).send("Url is required");

  // Validate URL to prevent arbitrary proxying if possible, or at least check protocol
  if (!String(imageUrl).startsWith('http')) {
    return res.status(400).send("Invalid URL protocol");
  }

  try {
    const targetUrl = String(imageUrl);
    console.log("[Image Proxy] Fetching:", targetUrl.substring(0, 140) + "...");
    const upstream = await requestWithRetry(
      () =>
        axios.get(targetUrl, {
          responseType: "stream",
          timeout: 120000,
          maxRedirects: 5,
          httpsAgent: SHARED_HTTPS_AGENT,
          validateStatus: (status) => status >= 200 && status < 500,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
            Accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
            "Accept-Encoding": "identity",
            Referer: "https://visionary.beer/",
          },
        }),
      { retries: 2, delayMs: 400, label: "image-proxy" },
    );

    if (upstream.status < 200 || upstream.status >= 300) {
      console.error("[Image Proxy] Upstream status:", upstream.status, targetUrl.substring(0, 140));
      return res.status(upstream.status).send(`Failed to proxy image: upstream HTTP ${upstream.status}`);
    }

    const contentType = upstream.headers["content-type"] || "image/jpeg";
    res.setHeader("Content-Type", contentType);
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "private, max-age=600");
    if (upstream.headers["content-length"]) {
      res.setHeader("Content-Length", upstream.headers["content-length"]);
    }
    upstream.data.on("error", (streamError) => {
      console.error("[Image Proxy] Stream error:", streamError.message);
      if (!res.headersSent) res.status(502).end();
      else res.destroy(streamError);
    });
    upstream.data.pipe(res);
  } catch (error) {
    const status = error.response?.status || 500;
    console.error("[Image Proxy] Error:", error.message, "status=", status);
    res.status(status >= 400 && status < 600 ? status : 500).send("Failed to proxy image: " + error.message);
  }
});

// Image upscaling. Runs inside the durable image job queue (same as /api/edit): the
// job reserves points here, and the queue refunds them if this handler throws.
const defaultUpscaleEngine = upscaleService.createFalRunner();
// app.upscaleEngine lets tests swap the provider call; production always uses fal.
const runUpscaleEngine = (args) => (app.upscaleEngine || defaultUpscaleEngine)(args);
const upscaleImageHandler = async (req, res) => {
  let billingAccount = null;
  let billingCharge = null;
  let generationRecord = null;
  try {
    const body = { ...(req.body || {}) };
    const uiMode = normalizeGenerationUiMode(body.uiMode);
    const clientLiveTaskIds = normalizeClientLiveTaskIds(body.clientLiveTaskIds || body.clientLiveTaskId);
    const plan = await upscaleService.planUpscale({
      imageDataUrl: body.image,
      engineId: body.engine,
      factor: body.factor,
      format: body.format,
    });
    billingAccount = await requireBillingAccount(req);
    const route = { id: `upscale-${plan.engine.id}`, label: plan.engine.label, transport: "upscale", mode: "sync" };
    billingCharge = await reservePoints(billingAccount.accountId, plan.points, {
      action: "upscale",
      routeId: route.id,
      mode: route.mode,
      engine: plan.engine.id,
      outputPixels: plan.outputPixels,
    });
    generationRecord = await buildGenerationRecordPayload({
      req, billingAccount, mediaType: "IMAGE", actionName: "upscale",
      prompt: `8K超清 ${plan.factor}x · ${plan.engine.label}`,
      modelId: plan.engine.id, modelName: plan.engine.label, route,
      quantity: 1, outputSize: `${plan.outputWidth}x${plan.outputHeight}`, uiMode, status: "PENDING",
      meta: { transport: route.transport, clientLiveTaskIds, chargeId: billingCharge?.chargeId || null },
    });

    const signal = imageJobContext.getStore()?.signal;
    const output = await runUpscaleEngine({ plan, signal });
    const payload = {
      status: "succeeded",
      images: [output.url],
      results: [output.url],
      data: [{ url: output.url }],
      billing: { deductedPoints: plan.points, remainingPoints: billingCharge?.account?.points },
    };
    // Inside the job queue this only marks success; the queue downloads and stores the file.
    const persisted = await persistImageResultPayloadSafe({
      payload, resultUrls: [output.url], req, billingAccount, generationRecord, route, modelId: plan.engine.id,
    });
    await completeGenerationRecordSuccessSafe({
      recordId: generationRecord?.id, resultUrls: persisted.resultUrls, previewUrl: persisted.previewUrl,
      outputSize: `${plan.outputWidth}x${plan.outputHeight}`,
      meta: mergeGeneratedAssetMeta({ transport: route.transport, clientLiveTaskIds, chargeId: billingCharge?.chargeId || null }, persisted),
    });
    return res.json({ ...persisted.payload, billing: payload.billing });
  } catch (error) {
    if (billingCharge?.chargeId && billingAccount?.accountId) {
      await refundPoints(billingAccount.accountId, billingCharge.chargeId, { reason: "upscale_failed" });
    }
    await completeGenerationRecordFailureSafe({
      recordId: generationRecord?.id,
      errorMessage: normalizeGenerationError(error).error,
    });
    logger.error({ type: "Upscale Error", message: error.message, status: error.status || error.response?.status, requestId: error.requestId });
    if (error instanceof upscaleService.UpscaleError) {
      return res.status(error.status).json({ error: error.message, code: error.code, status: error.status });
    }
    if (error instanceof BillingError || error instanceof AuthError) {
      return respondWithUserFacingGenerationError(res, error, 400);
    }
    // Anything else comes from the upscaling provider; its wording stays in the server log.
    return res.status(502).json({ error: "图片放大失败，本次费用已退回，请稍后重试", code: "UPSCALE_FAILED", status: 502 });
  }
};
// Price list for the picker. Takes image size only, so no upload is needed to see a price.
app.get("/api/upscale/options", pollingLimiter, (req, res) => {
  const width = Number(req.query.width);
  const height = Number(req.query.height);
  const hasSize = Number.isFinite(width) && Number.isFinite(height) && width >= 1 && height >= 1;
  res.json({
    enabled: upscaleService.isUpscaleConfigured(),
    engines: hasSize ? upscaleService.describeEnginesForImage({ width, height }) : upscaleService.listEngines(),
  });
});
app.post("/api/upscale/quote", pollingLimiter, (req, res) => {
  try {
    const { engine, factor, format, width, height } = req.body || {};
    const plan = upscaleService.planFromDimensions({ engineId: engine, factor, format, width, height });
    return res.json(upscaleService.toPublicQuote(plan));
  } catch (error) {
    if (error instanceof upscaleService.UpscaleError) return res.status(error.status).json({ error: error.message, code: error.code });
    return res.status(400).json({ error: "无法计算价格" });
  }
});
app.get("/api/proxy/video", async (req, res) => {
  const videoUrl = req.query.url;
  if (!videoUrl) return res.status(400).send("Url is required");
  if (!String(videoUrl).startsWith("http")) {
    return res.status(400).send("Invalid URL protocol");
  }

  try {
    console.log("[Video Proxy] Fetching:", String(videoUrl).substring(0, 100) + "...");
    const upstream = await axios.get(videoUrl, {
      responseType: "stream",
      timeout: 60000,
      httpsAgent: SHARED_HTTPS_AGENT,
      validateStatus: (status) => status >= 200 && status < 500,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
        ...(req.headers.range ? { Range: req.headers.range } : {}),
      },
    });

    if (upstream.status >= 400) {
      return res.status(upstream.status).send(`Failed to proxy video: upstream ${upstream.status}`);
    }

    res.status(upstream.status === 206 ? 206 : 200);
    res.setHeader("Content-Type", upstream.headers["content-type"] || "video/mp4");
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Accept-Ranges", upstream.headers["accept-ranges"] || "bytes");
    if (upstream.headers["content-length"]) {
      res.setHeader("Content-Length", upstream.headers["content-length"]);
    }
    if (upstream.headers["content-range"]) {
      res.setHeader("Content-Range", upstream.headers["content-range"]);
    }
    upstream.data.on("error", (error) => {
      console.error("[Video Proxy] Stream Error:", error.message);
      if (!res.headersSent) res.status(500);
      res.end();
    });
    upstream.data.pipe(res);
  } catch (error) {
    console.error("[Video Proxy] Error:", error.message);
    if (!res.headersSent) {
      res.status(500).send("Failed to proxy video: " + error.message);
    } else {
      res.end();
    }
  }
});

const isTaskSuccessStatus = (status = "") =>
  ["SUCCESS", "SUCCEEDED", "COMPLETED"].includes(String(status || "").trim().toUpperCase());
const isTaskFailureStatus = (status = "") =>
  ["FAILURE", "FAILED", "ERROR", "CANCELLED", "CANCELED", "EXPIRED", "TIMED_OUT", "TIMEOUT"].includes(
    String(status || "").trim().toUpperCase(),
  );
const isTaskInProgressStatus = (status = "") =>
  ["QUEUED", "IN_PROGRESS", "PROCESSING", "STARTING", "PENDING"].includes(
    String(status || "").trim().toUpperCase(),
  );
const buildImageTaskResponseFromGenerationRecord = (record, taskId) => {
  if (!record) return null;

  const normalizedTaskId =
    String(taskId || record.taskId || "").trim() || null;
  const resultUrls = dedupeResultUrls(record.resultUrls || []);
  const previewUrl =
    String(record.previewUrl || "").trim() || resultUrls[0] || null;
  const normalizedStatus = String(record.status || "").trim().toUpperCase();

  if (normalizedStatus === "SUCCESS") {
    return {
      id: normalizedTaskId,
      task_id: normalizedTaskId,
      status: "succeeded",
      progress: 100,
      results: resultUrls,
      url: previewUrl,
      image_url: previewUrl,
      images: resultUrls,
      error: "",
      failure_reason: "",
    };
  }

  if (normalizedStatus === "FAILED") {
    return {
      id: normalizedTaskId,
      task_id: normalizedTaskId,
      status: "failed",
      progress: 100,
      results: [],
      error: record.errorMessage || "Image task failed",
      failure_reason: record.errorMessage || "Image task failed",
    };
  }

  return {
    id: normalizedTaskId,
    task_id: normalizedTaskId,
    status: "processing",
    progress: 0,
    results: [],
    error: "",
    failure_reason: "",
  };
};
const isVideoPendingTaskEntry = (task = {}) => {
  const actionName = String(task.actionName || "").trim().toLowerCase();
  if (actionName.startsWith("video_")) return true;
  return String(task.routeId || "").trim().toLowerCase().includes("video");
};

const pollImageTaskAndSettle = async ({
  encodedTask,
  fallbackAuthorization = "",
  req = null,
  source = "image_task_poll",
  preferUserProvidedAuth = true,
} = {}) => {
  const normalizedTaskId = String(encodedTask || "").trim();
  if (!normalizedTaskId) {
    throw new Error("Missing image task id");
  }

  const decodedTask = parseImageTaskToken(normalizedTaskId);
  const route =
    (decodedTask?.routeId
      ? await getImageRouteById(decodedTask.routeId, {
          includeInactive: true,
          includeSecrets: true,
        })
      : null) || (await resolveImageRoute(undefined, { includeInactive: true }));
  if (!route) {
    throw new Error("Image route not found for task poll");
  }

  const upstreamTaskId = decodedTask?.upstreamTaskId || normalizedTaskId;
  if (isHiggsfieldImageRoute(route) || isMidjourneyImageRoute(route) || isMetasoImageRoute(route)) {
    throw Object.assign(new Error("Image task not found"), { status: 404 });
  }
  const localJob = getLocalImageJob(upstreamTaskId);
  if (localJob) {
    return (
      localJob.responseData || {
        id: normalizedTaskId,
        task_id: normalizedTaskId,
        status: localJob.status || "processing",
        progress: localJob.progress ?? 0,
        results: localJob.results || [],
      }
    );
  }

  const generationRecord = await getGenerationRecordByTaskId(normalizedTaskId).catch(() => null);
  if (generationRecord && (String(upstreamTaskId).startsWith("local-") || isGeminiNativeRoute(route))) {
    const generationStatus = String(generationRecord.status || "").trim().toUpperCase();
    if (generationStatus === "SUCCESS" || generationStatus === "FAILED") {
      return buildImageTaskResponseFromGenerationRecord(generationRecord, normalizedTaskId);
    }
  }

  if (String(upstreamTaskId).startsWith("local-")) {
    const message = "本地后台任务已失效，请重新提交";
    await settlePendingTask(normalizedTaskId, "FAILED").catch(() => null);
    await completeGenerationRecordFailureSafe({
      taskId: normalizedTaskId,
      errorMessage: message,
      meta: {
        polledAt: new Date().toISOString(),
        source,
        reason: "missing_local_background_job",
      },
    });
    return {
      id: normalizedTaskId,
      task_id: normalizedTaskId,
      status: "failed",
      progress: 100,
      results: [],
      error: message,
      failure_reason: message,
    };
  }

  const authorization = getRouteAuthorization(route, fallbackAuthorization, {
    preferUserProvided: preferUserProvidedAuth && shouldUseUserProvidedApiKey(route, fallbackAuthorization),
    imageSize: decodedTask?.imageSize,
  });
  let responseData = null;

  if (isVisionaryImageRoute(route)) {
    if (String(upstreamTaskId).startsWith("local-")) {
      return {
        id: normalizedTaskId,
        task_id: normalizedTaskId,
        status: "processing",
        progress: 0,
        results: [],
        error: "",
        failure_reason: "",
      };
    }

    const record = await fetchVisionaryRecordById({
      route,
      authorization,
      upstreamTaskId,
    });
    responseData =
      record || {
        id: upstreamTaskId,
        results: [],
        progress: 0,
        status: "processing",
        failure_reason: "",
        error: "",
      };
  } else {
    if (!route.taskPath || !isOpenAiImageRoute(route)) {
      throw new Error("Image route does not support task polling");
    }

    const pollUrl = buildRouteUrl(route, route.taskPath, { taskId: upstreamTaskId });
    const response = await requestWithRetry(
      () =>
        axios.get(pollUrl, {
          headers: {
            Authorization: authorization,
            "Content-Type": "application/json",
          },
          timeout: 10000,
          httpsAgent: SHARED_HTTPS_AGENT,
        }),
      { retries: 2, delayMs: 350, label: `task-poll-${route.id}` },
    );
    responseData = response.data;
  }

  if (isMidjourneyImageRoute(route)) responseData = normalizeMidjourneyImageTask(responseData);
  const taskStatus = extractResultStatus(responseData);
  if (isTaskSuccessStatus(taskStatus)) {
    const latestGenerationRecord =
      generationRecord || (await getGenerationRecordByTaskId(normalizedTaskId).catch(() => null));
    const persistedResult = await persistImageResultPayloadSafe({
      payload: responseData,
      resultUrls: extractResultUrlsFromPayload(responseData),
      req,
      generationRecord: latestGenerationRecord,
      route,
      modelId: latestGenerationRecord?.modelId || null,
      taskId: normalizedTaskId,
    });
    responseData = persistedResult.payload;
    await settlePendingTask(normalizedTaskId, "SUCCESS");
    await completeGenerationRecordSuccessSafe({
      taskId: normalizedTaskId,
      resultUrls: persistedResult.resultUrls,
      previewUrl: persistedResult.previewUrl,
      meta: mergeGeneratedAssetMeta(
        {
          polledAt: new Date().toISOString(),
          source,
        },
        persistedResult,
      ),
    });
  } else if (isTaskFailureStatus(taskStatus)) {
    await settlePendingTask(normalizedTaskId, "FAILED");
    await completeGenerationRecordFailureSafe({
      taskId: normalizedTaskId,
      errorMessage: getGenerationFailureMessageFromData(responseData) || "Image task failed",
      meta: {
        polledAt: new Date().toISOString(),
        source,
      },
    });
  }

  return responseData;
};

const pollVideoTaskAndSettle = async ({
  encodedTaskId,
  fallbackAuthorization = "",
  source = "video_task_poll",
} = {}) => {
  const normalizedTaskId = String(encodedTaskId || "").trim();
  if (!normalizedTaskId) {
    throw new Error("Missing video task id");
  }

  const decodedTask = parseVideoTaskToken(normalizedTaskId);
  const route =
    (decodedTask?.routeId
      ? await getVideoRouteById(decodedTask.routeId, {
          includeInactive: true,
          includeSecrets: true,
        })
      : null) || (await resolveVideoRoute(undefined, { includeInactive: true }));
  if (!route?.taskPath) {
    throw new Error("Video route does not support task polling");
  }

  const userKey = getRouteAuthorization(route, fallbackAuthorization, {
    preferUserProvided: false,
  });
  const upstreamTaskId = decodedTask?.upstreamTaskId || normalizedTaskId;
  const url = buildRouteUrl(route, route.taskPath, { taskId: upstreamTaskId });
  const response = await requestWithRetry(
    () =>
      axios.get(url, {
        headers: {
          Authorization: userKey,
          "Content-Type": "application/json",
        },
        timeout: 10000,
        httpsAgent: SHARED_HTTPS_AGENT,
      }),
    { retries: 2, delayMs: 350, label: `video-task-poll-${route.id}` },
  );

  const responseData = response.data;
  const taskStatus = extractResultStatus(responseData);
  if (isTaskSuccessStatus(taskStatus)) {
    if (route.contentPath) {
      const localContentUrl = buildLocalVideoContentUrl(normalizedTaskId);
      responseData.video_url = localContentUrl;
      responseData.url = localContentUrl;
      if (responseData.data && typeof responseData.data === "object") {
        responseData.data = {
          ...responseData.data,
          video_url: localContentUrl,
          url: localContentUrl,
        };
      }
    }
    const resultUrls = route.contentPath
      ? [buildLocalVideoContentUrl(normalizedTaskId)]
      : extractResultUrlsFromPayload(responseData);
    await settlePendingTask(normalizedTaskId, "SUCCESS");
    await completeGenerationRecordSuccessSafe({
      taskId: normalizedTaskId,
      resultUrls,
      meta: {
        polledAt: new Date().toISOString(),
        source,
      },
    });
  } else if (isTaskFailureStatus(taskStatus)) {
    await settlePendingTask(normalizedTaskId, "FAILED");
    await completeGenerationRecordFailureSafe({
      taskId: normalizedTaskId,
      errorMessage: getGenerationFailureMessageFromData(responseData) || "Video task failed",
      meta: {
        polledAt: new Date().toISOString(),
        source,
      },
    });
  } else if (isTaskInProgressStatus(taskStatus)) {
    // RollDek queued/in_progress responses remain pending until the next poll.
  }

  return responseData;
};

// ==================== Image Task Polling ====================
app.get("/api/task/:taskId", pollingLimiter, async (req, res) => {
  try {
    if (String(req.params.taskId).startsWith("job-")) {
      const user = await requireAuthUser(req);
      return res.json(await imageJobService.get(req.params.taskId, user.userId));
    }
    const responseData = await pollImageTaskAndSettle({
      encodedTask: req.params.taskId,
      fallbackAuthorization: req.headers["authorization"],
      req,
      source: "image_task_poll",
      preferUserProvidedAuth: true,
    });
    res.json(responseData);
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (error.status === 404) return res.status(404).json({ error: "Image task not found" });
    console.error("[Task Poll] Error:", error.message);
    respondWithUserFacingGenerationError(res, error, 500);
  }
});
const legacyGeminiGenerateHandler = async (req, res) => {
  let billingAccount = null;
  let billingCharge = null;
  let chargeRouteId = null;
  let generationRecord = null;
  try {
    const fallbackAuthorization = req.headers["authorization"];
    const requestBody = { ...(req.body || {}) };
    const uiMode = normalizeGenerationUiMode(requestBody.uiMode);
    const clientLiveTaskIds = normalizeClientLiveTaskIds(
      requestBody.clientLiveTaskIds || requestBody.clientLiveTaskId,
    );
    const requestedImageModel = await resolveRequestedImageModel(requestBody);
    const route = await resolveImageRoute(requestBody.routeId, {
      routeFamily: requestedImageModel?.routeFamily,
    });

    if (!route || !isGeminiNativeRoute(route)) {
      return sendUserFacingGenerationError(res, 400, new Error("Gemini 图片线路不存在、已停用或不支持当前请求，请联系管理员"));
    }

    const geminiMultiImageError = getGeminiSingleImageRequestError(requestBody);
    if (geminiMultiImageError) {
      return res.status(400).json({
        error: geminiMultiImageError,
      });
    }

    billingAccount = await requireBillingAccount(req);
    const pointCost = getRoutePointCost(route, requestBody.n, requestBody);
    chargeRouteId = route.id;

    delete requestBody.routeId;
    delete requestBody.modelId;
    delete requestBody.uiMode;
    delete requestBody.clientLiveTaskId;
    delete requestBody.clientLiveTaskIds;
    requestBody.model = getRouteModelName(
      route,
      requestBody,
      requestedImageModel?.requestModel || requestBody.model,
    );
    billingCharge = await reservePoints(billingAccount.accountId, pointCost, {
      action: "gemini_generate",
      routeId: route.id,
      mode: route.mode,
      model: requestBody.model,
      modelId: requestedImageModel?.id || null,
      layers: route.modelFamily === "nano-banana-3" && requestBody.layers === true,
      layerSurchargePerImage: getNanoBananaLayerSurchargePerImage(route, requestBody),
    });

    generationRecord = await buildGenerationRecordPayload({
      req,
      billingAccount,
      mediaType: "IMAGE",
      actionName: "gemini_generate",
      prompt: requestBody.prompt,
      modelId: requestedImageModel?.id || null,
      modelName: requestedImageModel?.label || requestBody.model,
      route,
      quantity: requestBody.n,
      aspectRatio: requestBody.aspect_ratio || requestBody.aspectRatio || null,
      outputSize: requestBody.image_size || requestBody.size || null,
      uiMode,
      status: "PENDING",
      meta: {
        transport: route.transport,
        routeMode: route.mode,
        clientLiveTaskIds,
      },
    });

    const result = await executeGeminiNativeGenerate({
      route,
      requestBody,
      fallbackAuthorization,
      logTag: "Gemini Generate",
    });
    const resultUrls = extractResultUrlsFromPayload(result);
    const persistedResult = await persistImageResultPayloadSafe({
      payload: result,
      resultUrls,
      req,
      billingAccount,
      generationRecord,
      route,
      modelId: requestedImageModel?.id || null,
    });

    await completeGenerationRecordSuccessSafe({
      recordId: generationRecord?.id,
      resultUrls: persistedResult.resultUrls,
      previewUrl: persistedResult.previewUrl,
      outputSize: requestBody.image_size || requestBody.size || null,
      aspectRatio: requestBody.aspect_ratio || requestBody.aspectRatio || null,
      meta: mergeGeneratedAssetMeta({
        transport: route.transport,
        routeMode: route.mode,
        clientLiveTaskIds,
      }, persistedResult),
    });

    res.json({
      ...persistedResult.payload,
      billing: {
        deductedPoints: pointCost,
        remainingPoints: billingCharge?.account?.points,
      },
    });
  } catch (error) {
    const normalizedError = normalizeGenerationError(error);
    if (billingCharge?.chargeId) {
      await refundPoints(billingAccount.accountId, billingCharge.chargeId, {
        reason: "request_failed",
        routeId: chargeRouteId,
      });
    }
    await completeGenerationRecordFailureSafe({
      recordId: generationRecord?.id,
      errorMessage: normalizedError.error,
    });
    console.error("[Gemini Generate] Error:", normalizedError.error);
    if (error.geminiNativeResponseSummary) {
      console.error(
        "[Gemini Generate] Upstream response shape:",
        JSON.stringify(error.geminiNativeResponseSummary),
      );
    }
    if (error.cause) {
      console.error("[Gemini Generate] Error Cause:", {
        message: error.cause.message,
        code: error.cause.code,
        name: error.cause.name,
      });
    }
    if (error.response?.data) {
      console.error(
        "[Gemini Generate] Upstream response:",
        JSON.stringify(error.response.data),
      );
    }
    logger.error({
      timestamp: new Date().toISOString(),
      type: "Gemini Generate Error",
      message: normalizedError.error,
      status: error.response?.status,
      response: error.response?.data,
      responseShape: error.geminiNativeResponseSummary,
    });
    respondWithUserFacingGenerationError(res, error, 500);
  }
};
// ==================== Durable Image Jobs ====================
const imageJobRoot = path.resolve(process.env.IMAGE_JOB_STORAGE_ROOT || IMAGE_JOB_STORAGE_ROOT);
const imageJobStore = createImageJobStore({ root: imageJobRoot });
const imageJobAssets = createImageJobAssets({ root: imageJobRoot, logger });
// A lazy pool facade avoids opening a second connection pool and keeps local file mode explicit.
const operationsDb = require('./db.cjs');
const operationsStore = createOperationsDashboardStore({
  enabled: operationsDb.isMySqlConfigured(),
  pool: { execute: async (...args) => (await operationsDb.getPool()).execute(...args), query: async (...args) => (await operationsDb.getPool()).query(...args) },
  logger,
});
const operationsMetrics = createOperationsRuntimeMetrics({ storageRoot: imageJobRoot });
let operationsDashboard;
const makeWorkerRequest = (body, context) => ({
  body: (() => { const clean = { ...body }; delete clean.asyncTask; delete clean.clientRequestId; delete clean.client_request_id; return clean; })(),
  headers: { authorization: context.headers?.authorization || "" },
  authUser: context.identity || { userId: context.userId },
});
const executeHiggsfieldImage = async (job, req, context) => {
  const route = await resolveImageRoute(job.routeId);
  if (!isHiggsfieldImageRoute(route) || route.modelFamily !== job.modelId) {
    throw new Error("Higgsfield 图片线路不存在或已停用");
  }
  const model = await getImageModelById(job.modelId);
  const { input, reference } = buildHiggsfieldImageInput(job.modelId, req.body);
  const billingAccount = await requireBillingAccount(req);
  const action = reference ? "edit" : "generate";
  const points = getRoutePointCost(route, input.batch_size, { image_size: input.resolution });
  const charge = await reservePoints(billingAccount.accountId, points, {
    action, routeId: route.id, mode: route.mode, model: route.upstreamModel, modelId: job.modelId,
  });
  await buildGenerationRecordPayload({
    req, billingAccount, actionName: action, route, modelId: job.modelId,
    modelName: model?.label || route.upstreamModel, prompt: input.prompt, quantity: input.batch_size,
    aspectRatio: input.aspect_ratio, outputSize: input.resolution, uiMode: req.body.uiMode,
    meta: { transport: route.transport, routeMode: route.mode, clientLiveTaskIds: normalizeClientLiveTaskIds(req.body.clientLiveTaskIds || req.body.clientLiveTaskId) },
  });
  const requestId = await submitHiggsfieldImage(job.modelId, req.body, job.taskId, { signal: context.signal });
  const taskId = buildImageTaskToken(route.id, requestId);
  await registerPendingTask(taskId, { routeId: route.id, accountId: billingAccount.accountId, chargeId: charge?.chargeId || null });
  return { task_id: taskId, status: "queued" };
};
const executeLegacyImageHandler = async (job, body, context) => {
  const handlers = { "/api/generate": legacyImageGenerateHandler, "/api/edit": legacyImageEditHandler, "/api/gemini/generate": legacyGeminiGenerateHandler, "/api/upscale": upscaleImageHandler };
  const req = makeWorkerRequest(body, context);
  if (isHiggsfieldImageModel(job.modelId)) return executeHiggsfieldImage(job, req, context);
  if (job.modelId === METASO_IMAGE_MODEL) {
    const route = await resolveImageRoute(job.routeId);
    if (!isMetasoImageRoute(route) || !isMetasoRouteReady(route)) throw new Error("秘塔生图线路未启用或配置不完整");
    const { payload, tier, aspectRatio } = buildMetasoImageInput(body);
    const billingAccount = await requireBillingAccount(req);
    const action = payload.images ? "edit" : "generate";
    const points = getRoutePointCost(route, 1, { image_size: tier });
    const charge = await reservePoints(billingAccount.accountId, points, {
      action, routeId: route.id, mode: route.mode, model: route.upstreamModel, modelId: job.modelId,
    });
    await buildGenerationRecordPayload({
      req, billingAccount, actionName: action, route, modelId: job.modelId, modelName: route.upstreamModel,
      prompt: payload.prompt, quantity: 1, aspectRatio, outputSize: tier, uiMode: body.uiMode,
      meta: { transport: route.transport, routeMode: route.mode, clientLiveTaskIds: normalizeClientLiveTaskIds(body.clientLiveTaskIds || body.clientLiveTaskId) },
    });
    const upstreamId = await submitMetasoImage(payload, job.taskId, context.signal);
    const taskId = buildImageTaskToken(route.id, upstreamId);
    await registerPendingTask(taskId, { routeId: route.id, accountId: billingAccount.accountId, chargeId: charge?.chargeId || null });
    return { task_id: taskId, status: "queued" };
  }
  if (job.modelId === MIDJOURNEY_IMAGE_MODEL) {
    const route = await resolveImageRoute(job.routeId);
    if (!isMidjourneyImageRoute(route) || !isMidjourneyRouteReady(route)) throw new Error("Midjourney 渠道未启用或配置不完整");
    const { payload, aspectRatio } = buildMidjourneyInput(body);
    const billingAccount = await requireBillingAccount(req);
    const action = payload.base64Array.length ? "edit" : "generate";
    const charge = await reservePoints(billingAccount.accountId, route.pointCost, {
      action, routeId: route.id, mode: route.mode, model: route.upstreamModel, modelId: job.modelId,
    });
    await buildGenerationRecordPayload({
      req, billingAccount, actionName: action, route, modelId: job.modelId, modelName: "Midjourney V8.2",
      prompt: body.prompt, quantity: 1, aspectRatio, uiMode: body.uiMode,
      meta: { transport: route.transport, routeMode: route.mode, clientLiveTaskIds: normalizeClientLiveTaskIds(body.clientLiveTaskIds || body.clientLiveTaskId) },
    });
    const upstreamId = await submitMidjourneyImage(buildRouteUrl(route, route.generatePath), getMidjourneyApiKey(route), payload, context.signal);
    const taskId = buildImageTaskToken(route.id, upstreamId);
    await registerPendingTask(taskId, { routeId: route.id, accountId: billingAccount.accountId, chargeId: charge?.chargeId || null });
    return { task_id: taskId, status: "queued" };
  }
  let result, statusCode = 200;
  const capture = {
    headersSent: false,
    status(code) { statusCode = code; return this; },
    json(payload) { result = payload; this.headersSent = true; return this; },
    send(payload) { result = payload; this.headersSent = true; return this; },
    setHeader() {}, end() { this.headersSent = true; },
  };
  await handlers[job.endpoint](req, capture);
  if (statusCode >= 400) throw Object.assign(new Error(result?.error?.message || result?.error || "图片生成失败"), { status: statusCode, code: result?.code || result?.error?.code });
  if (!capture.headersSent) throw new Error("图片处理器未返回任务或图片结果");
  return result;
};
const recoverJobCharge = async job => {
  if (job.chargeId || !job.accountId || !job.charging) return job;
  // Reservation is idempotently refundable even if the process stopped between
  // the ledger commit and task association write.
  for (let page = 1; page <= 20; page++) {
    const ledger = await getAccountLedger(job.accountId, { page, pageSize: 100 });
    const charge = ledger.entries?.find(entry => entry.type === "charge" && entry.meta?.imageJobId === job.taskId);
    if (charge) return imageJobStore.update(job.taskId, { chargeId: charge.id, charging: false });
    if (page >= (ledger.totalPages || 1)) break;
  }
  return job;
};
const imageJobService = createImageJobService({
  onOperationsEvent: event => operationsDashboard?.record(event),
  store: imageJobStore, assets: {
    ...imageJobAssets,
    cleanup: async () => {
      await imageJobAssets.cleanup();
      await cleanupExpiredLocalAssets();
    },
    getHealth: () => imageJobAssets.getHealth(),
  }, logger,
  extractResultUrls: extractResultUrlsFromPayload,
  forceKeepAsset: job => isHiggsfieldImageModel(job.modelId) || [MIDJOURNEY_IMAGE_MODEL, METASO_IMAGE_MODEL].includes(job.modelId),
  execute: executeLegacyImageHandler,
  poll: async (job, context) => {
    if (job.modelId === METASO_IMAGE_MODEL) {
      return pollMetasoImage(parseImageTaskToken(job.innerTaskId)?.upstreamTaskId, context.signal);
    }
    if (isHiggsfieldImageModel(job.modelId)) {
      return pollHiggsfieldImage(parseImageTaskToken(job.innerTaskId)?.upstreamTaskId, { signal: context.signal });
    }
    if (job.modelId === MIDJOURNEY_IMAGE_MODEL) {
      const task = parseImageTaskToken(job.innerTaskId);
      const route = task && await resolveImageRoute(task.routeId, { includeInactive: true });
      if (!isMidjourneyImageRoute(route) || !getMidjourneyApiKey(route)) return { status: "failed", error: "Midjourney 渠道配置已失效" };
      return pollMidjourneyImage(buildRouteUrl(route, route.taskPath, { taskId: task.upstreamTaskId }), getMidjourneyApiKey(route), context.signal);
    }
    return pollImageTaskAndSettle({
      encodedTask: job.innerTaskId,
      fallbackAuthorization: context.headers?.authorization || "",
      req: makeWorkerRequest({}, context), source: "durable_image_job_poll", preferUserProvidedAuth: true,
    });
  },
  compensate: async original => {
    const job = await recoverJobCharge(original);
    if (job.innerTaskId) await settlePendingTaskOriginal(job.innerTaskId, "FAILED");
    if (job.accountId && job.chargeId) await refundPointsOriginal(job.accountId, job.chargeId, { reason: "image_job_failed", imageJobId: job.taskId });
    if (job.generationRecordId) await completeGenerationRecord(job.generationRecordId, { status: "FAILED", errorMessage: job.error || "Image task failed", meta: { imageJobId: job.taskId } });
  },
  settleSuccess: async job => {
    if (job.innerTaskId) await settlePendingTaskOriginal(job.innerTaskId, "SUCCESS");
    if (job.generationRecordId) await completeGenerationRecord(job.generationRecordId, {
      status: "SUCCESS", resultUrls: job.resultUrls || [], previewUrl: job.previewUrl || job.resultUrls?.[0] || null,
      meta: { imageJobId: job.taskId, storageStatus: job.storageStatus, previewUrls: job.payload?.preview_urls || [] },
    });
  },
});
app.imageJobService = imageJobService;
operationsDashboard = createOperationsDashboard({ store: operationsStore, metrics: operationsMetrics, getRuntime: () => imageJobService.getOperationsSnapshot(), logger });
app.operationsDashboard = operationsDashboard;
registerOperationsRoutes(app, { dashboard: operationsDashboard, requireAdminAccess, adminKeys: EMERGENCY_ADMIN_API_KEYS, sendAuthError });
let imageJobStartPromise;
const ensureImageJobsStarted = () => imageJobStartPromise ||= imageJobService.start().catch(error => { imageJobStartPromise = null; throw error; });
const recoverImageJobsInBackground = (attempt = 0) => {
  void ensureImageJobsStarted().catch(error => {
    logger.error({ type: "Image job recovery failed", message: error.message });
    const timer=setTimeout(() => recoverImageJobsInBackground(attempt + 1),Math.min(60000,5000 * (attempt + 1)));
    timer.unref?.();
  });
};
const validateImageJobRequest = async (req, endpoint, selection = null) => {
  const user = await requireAuthUser(req);
  const body = req.body || {};
  if ((!body.prompt || !String(body.prompt).trim()) && Array.isArray(body.contents?.[0]?.parts)) {
    const nativeText=body.contents[0].parts.find(part=>typeof part?.text === "string" && part.text.trim());
    if(nativeText)body.prompt=nativeText.text;
  }
  if (typeof body.prompt !== "string" || !body.prompt.trim()) throw Object.assign(new Error("请输入图片提示词"), { status: 400 });
  if (body.prompt.length > 32000) throw Object.assign(new Error("图片提示词过长"), { status: 400 });
  if (body.n !== undefined && (!Number.isInteger(Number(body.n)) || Number(body.n) < 1 || Number(body.n) > 12)) throw Object.assign(new Error("图片数量必须介于 1 和 12 之间"), { status: 400 });
  const model = selection ? selection.model : await resolveRequestedImageModel(body);
  const route = selection ? selection.route : await resolveImageRoute(body.routeId, { routeFamily: model?.routeFamily });
  if (!route) throw Object.assign(new Error("图片线路不存在或已停用"), { status: 400 });
  if (isMetasoImageRoute(route) || (model?.id || body.modelId) === METASO_IMAGE_MODEL) {
    if (!isMetasoImageRoute(route) || route.modelFamily !== METASO_IMAGE_MODEL ||
      model?.id !== METASO_IMAGE_MODEL || model.isActive === false || endpoint === "/api/gemini/generate") {
      throw Object.assign(new Error("所选线路、接口与 MiniMax H3 图片模型不匹配"), { status: 400 });
    }
    if (!isMetasoRouteReady(route)) throw Object.assign(new Error("秘塔生图线路尚未配置密钥或积分价格"), { status: 503 });
    const { payload, tier, aspectRatio } = buildMetasoImageInput(body);
    if (endpoint === "/api/edit" && !payload.images) throw Object.assign(new Error("图片编辑需要参考图"), { status: 400 });
    await requireBillingAccount(req);
    Object.assign(body, {
      modelId: METASO_IMAGE_MODEL, routeId: route.id, model: route.upstreamModel, prompt: payload.prompt,
      image_size: tier, aspect_ratio: aspectRatio, n: 1, storageMode: "stable",
    });
    return user;
  }
  if (isMidjourneyImageRoute(route) || (model?.id || body.modelId) === MIDJOURNEY_IMAGE_MODEL) {
    if (!isMidjourneyImageRoute(route) || route.modelFamily !== MIDJOURNEY_IMAGE_MODEL ||
      model?.isActive === false || (body.modelId && body.modelId !== MIDJOURNEY_IMAGE_MODEL) ||
      (model && model.id !== MIDJOURNEY_IMAGE_MODEL) || endpoint === "/api/gemini/generate") {
      throw Object.assign(new Error("所选线路、接口与 Midjourney 模型不匹配"), { status: 400 });
    }
    if (!isMidjourneyRouteReady(route)) throw Object.assign(new Error("Midjourney 渠道尚未配置密钥或积分价格"), { status: 503 });
    const input = buildMidjourneyInput(body);
    if (endpoint === "/api/edit" && !input.payload.base64Array.length) throw Object.assign(new Error("图片编辑需要参考图"), { status: 400 });
    await requireBillingAccount(req);
    delete body.size;
    delete body.image_size;
    Object.assign(body, { modelId: MIDJOURNEY_IMAGE_MODEL, routeId: route.id, model: route.upstreamModel, aspect_ratio: input.aspectRatio, n: 1, storageMode: "stable" });
    return user;
  }
  if (isHiggsfieldImageRoute(route) || isHiggsfieldImageModel(model?.id || body.modelId)) {
    const modelId = route.modelFamily;
    if (!isHiggsfieldImageRoute(route) || (model && (model.id !== modelId || model.isActive === false))) {
      throw Object.assign(new Error("所选线路与 Higgsfield 模型不匹配"), { status: 400 });
    }
    if (endpoint === "/api/gemini/generate") throw Object.assign(new Error("Higgsfield 不支持 Gemini 原生请求"), { status: 400 });
    if (!hasHiggsfieldImageKey()) throw Object.assign(new Error("Higgsfield 服务端密钥尚未配置"), { status: 503 });
    const { input, reference } = buildHiggsfieldImageInput(modelId, body);
    if (endpoint === "/api/edit" && !reference) throw Object.assign(new Error("图片编辑需要参考图"), { status: 400 });
    if (reference && !route.editPath) throw Object.assign(new Error("所选线路不支持参考图"), { status: 400 });
    await requireBillingAccount(req);
    Object.assign(body, {
      modelId, routeId: route.id, model: route.upstreamModel, image_size: input.resolution,
      aspect_ratio: input.aspect_ratio, n: input.batch_size, storageMode: "stable",
    });
    return user;
  }
  if (endpoint === '/api/edit' && !route.editPath && route.transport !== 'openai-image') throw Object.assign(new Error('所选线路不支持图片编辑'), { status: 400 });
  if (endpoint === "/api/gemini/generate" && !isGeminiNativeRoute(route)) throw Object.assign(new Error("Gemini 图片线路不支持当前请求"), { status: 400 });
  if (isGeminiNativeRoute(route)) {
    const countError = getGeminiSingleImageRequestError(body); if (countError) throw Object.assign(new Error(countError), { status: 400 });
    if (model?.id === "nano-banana-3" || route.modelFamily === "nano-banana-3") {
      const isRouteKRoute = String(route.line || '').toLowerCase() === 'routek';
      const isMouxiOfficialRoute = String(route.line || '').toLowerCase() === 'mouxi-official';
      const background = String(
        body.image_background || body.background ||
        body.generationConfig?.imageConfig?.background ||
        body.generationConfig?.image_config?.background || "AUTO",
      ).trim().toUpperCase();
      const thinkingLevel = String(
        body.thinking_level ||
        body.generationConfig?.thinkingConfig?.thinkingLevel ||
        body.generationConfig?.thinking_config?.thinking_level || "MEDIUM",
      ).trim().toUpperCase();
      const requestedSize = String(
        body.image_size || body.imageSize || body.size ||
        body.generationConfig?.imageConfig?.imageSize ||
        body.generationConfig?.image_config?.image_size || "1K",
      ).trim().toUpperCase();
      const parts = body.contents?.[0]?.parts;
      const hasReference = Boolean(body.image || (Array.isArray(body.images) && body.images.some(Boolean))) ||
        (Array.isArray(parts) && parts.some((part) =>
          Boolean(part?.inlineData?.data || part?.inline_data?.data || part?.fileData?.fileUri || part?.file_data?.file_uri),
        ));
      if (!["AUTO", "OPAQUE", "TRANSPARENT"].includes(background)) {
        throw Object.assign(new Error("背景模式必须为 AUTO、OPAQUE 或 TRANSPARENT"), { status: 400 });
      }
      const allowedThinkingLevels = isRouteKRoute ? ["MINIMAL", "MEDIUM", "HIGH"] : ["LOW", "MEDIUM", "HIGH"];
      if (!allowedThinkingLevels.includes(thinkingLevel)) {
        const choices = allowedThinkingLevels.join("、");
        throw Object.assign(new Error(`推理强度必须为 ${choices}`), { status: 400 });
      }
      if (!isRouteKRoute && !isMouxiOfficialRoute && thinkingLevel === "LOW" && background !== "AUTO") {
        throw Object.assign(new Error("LOW 推理强度仅支持 AUTO 背景"), { status: 400 });
      }
      if (body.layers === true && !hasReference) {
        throw Object.assign(new Error("分层输出需要至少一张参考图"), { status: 400 });
      }
      if (body.layers === true && requestedSize === "8K") {
        throw Object.assign(new Error("8K 不支持分层输出"), { status: 400 });
      }
    }
  }
  if (model?.id?.toLowerCase().startsWith("seedream-")) { const error = getSeedreamSizeError(body); if (error) throw Object.assign(new Error(error), { status: 400 }); }
  if (endpoint === "/api/edit" && !(typeof body.image === "string" && body.image.trim()) && !(Array.isArray(body.images) && body.images.some(value => typeof value === "string" && value.trim()))) throw Object.assign(new Error("图片编辑需要参考图"), { status: 400 });
  if (!shouldUseUserProvidedApiKey(route, req.headers.authorization)) await requireBillingAccount(req);
  return user;
};
const imageRouteAdapter = (endpoint, legacy) => async (req, res) => {
  // Never let an unparsed body select the default route and reserve points.
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(415).json({ error: '图片请求必须使用 application/json，并提供有效请求内容', code: 'IMAGE_JSON_REQUIRED' });
  }
  const hasPrompt = typeof req.body.prompt === 'string' && req.body.prompt.trim();
  const hasNativePrompt = Array.isArray(req.body.contents?.[0]?.parts)
    && req.body.contents[0].parts.some(part => typeof part?.text === 'string' && part.text.trim());
  if (!hasPrompt && !hasNativePrompt) {
    return res.status(400).json({ error: '请输入图片提示词', code: 'IMAGE_PROMPT_REQUIRED' });
  }
  try {
    let selection = null;
    if (req.body.asyncTask !== true) {
      const model = await resolveRequestedImageModel(req.body);
      const route = await resolveImageRoute(req.body.routeId, { routeFamily: model?.routeFamily });
      if (!isHiggsfieldImageRoute(route) && !isHiggsfieldImageModel(model?.id || req.body.modelId) &&
        !isMidjourneyImageRoute(route) && !isMetasoImageRoute(route) &&
        ![MIDJOURNEY_IMAGE_MODEL, METASO_IMAGE_MODEL].includes(model?.id || req.body.modelId)) return legacy(req, res);
      selection = { model, route };
      req.body.clientRequestId ||= req.body.client_request_id || crypto.randomUUID();
    }
    // Preserve the legacy key-only route contract; durable recovery belongs to a logged-in owner.
    if (!req.authUser) {
      const requestedImageModel = await resolveRequestedImageModel(req.body);
      const route = await resolveImageRoute(req.body?.routeId, {
        routeFamily: requestedImageModel?.routeFamily,
      });
      if (shouldUseUserProvidedApiKey(route, req.headers.authorization)) {
        const clean = { ...req.body }; delete clean.asyncTask; delete clean.clientRequestId; req.body = clean;
        return legacy(req, res);
      }
    }
    const user = await validateImageJobRequest(req, endpoint, selection);
    await ensureImageJobsStarted();
    const acknowledgement = await imageJobService.submit({ userId: user.userId, endpoint, body: req.body, identity: user, headers: req.headers });
    return res.status(202).json(acknowledgement);
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if ([400,409,413,429,503].includes(error.status)) return res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    return respondWithUserFacingGenerationError(res, error, 500);
  }
};
app.post("/api/generate", generateLimiter, imageRouteAdapter("/api/generate", legacyImageGenerateHandler));
app.post("/api/edit", generateLimiter, imageRouteAdapter("/api/edit", legacyImageEditHandler));
app.post("/api/gemini/generate", generateLimiter, imageRouteAdapter("/api/gemini/generate", legacyGeminiGenerateHandler));
// Upscaling always needs a signed-in account (it is billed) and always runs as a durable job.
app.post("/api/upscale", generateLimiter, async (req, res) => {
  try {
    if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
      return res.status(415).json({ error: "请求必须使用 application/json", code: "UPSCALE_JSON_REQUIRED" });
    }
    if (!upscaleService.isUpscaleConfigured()) {
      return res.status(503).json({ error: "8K超清暂未开通，请联系管理员", code: "UPSCALE_NOT_CONFIGURED" });
    }
    const user = await requireAuthUser(req);
    // Refuse early with a clear reason instead of queueing a job that is bound to fail.
    const plan = await upscaleService.planUpscale({ imageDataUrl: req.body.image, engineId: req.body.engine, factor: req.body.factor, format: req.body.format });
    const account = await requireBillingAccount(req);
    if (Number(account.points) < plan.points) {
      return res.status(400).json({ error: `金币不足，当前 ${toPointNumber(account.points, 0)}，需 ${plan.points}`, code: "INSUFFICIENT_POINTS" });
    }
    const body = {
      ...req.body,
      engine: plan.engine.id,
      factor: plan.factor,
      format: plan.format,
      // Fields the job list shows; the image itself stays in the stored request.
      prompt: `8K超清 ${plan.factor}x · ${plan.engine.label}`,
      modelId: plan.engine.id,
      model: plan.engine.label,
      routeId: `upscale-${plan.engine.id}`,
      size: `${plan.outputWidth}x${plan.outputHeight}`,
    };
    await ensureImageJobsStarted();
    const acknowledgement = await imageJobService.submit({ userId: user.userId, endpoint: "/api/upscale", body, identity: user, headers: req.headers });
    return res.status(202).json({ ...acknowledgement, billing: { quotedPoints: plan.points } });
  } catch (error) {
    if (sendAuthError(res, error)) return;
    if (error instanceof upscaleService.UpscaleError) return res.status(error.status).json({ error: error.message, code: error.code });
    if (error instanceof BillingError) return respondWithUserFacingGenerationError(res, error, 400);
    if ([400, 409, 413, 429].includes(error.status)) return res.status(error.status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
    logger.error({ type: "Upscale submit error", message: error.message });
    return res.status(500).json({ error: "提交失败，请稍后重试", code: "UPSCALE_SUBMIT_FAILED" });
  }
});
app.get("/api/image-jobs/request/:requestId", pollingLimiter, async (req, res) => {
  try { const user = await requireAuthUser(req); return res.json(await imageJobService.lookupRequest(req.params.requestId, user.userId)); }
  catch (error) { if (sendAuthError(res,error)) return; return res.status(error.status || 500).json({ error: error.message }); }
});
app.get("/api/image-jobs", pollingLimiter, async (req, res) => {
  try { const user = await requireAuthUser(req); return res.json({ jobs: await imageJobService.list(user.userId, { uiMode: req.query.uiMode, status: req.query.status, limit: req.query.limit }) }); }
  catch (error) { if (sendAuthError(res,error)) return; return res.status(error.status || 500).json({ error: error.message }); }
});
// Serves a result that is not saved yet from our own address, so the browser
// never sees where it comes from. The signed link carries no source address.
app.get("/api/image-job-relay/:userId/:taskId/:index", async (req, res) => {
  try {
    const { userId, taskId } = req.params;
    const index = Math.max(0, Math.floor(Number(req.params.index) || 0));
    await imageJobAssets.verifyRelay(userId, taskId, index, req.query.token);
    const job = await imageJobService.store.get(taskId);
    if (!job || job.userId !== userId) return res.status(404).json({ error: "Image asset not found" });
    const saved = (job.resultUrls || [])[index];
    // Once saved, the stored copy is the answer.
    if (typeof saved === "string" && saved.startsWith("/api/image-job-assets/")) return res.redirect(302, saved);
    if (typeof saved !== "string" || !/^https?:\/\//i.test(saved)) return res.status(404).json({ error: "Image asset not found" });
    const upstream = await axios.get(saved, { responseType: "stream", timeout: 120000, maxRedirects: 3, httpsAgent: SHARED_HTTPS_AGENT, validateStatus: s => s >= 200 && s < 300, headers: { Accept: "image/*", "Accept-Encoding": "identity" } });
    res.setHeader("Content-Type", upstream.headers["content-type"] || "image/png");
    res.setHeader("Cache-Control", "private, max-age=600");
    if (upstream.headers["content-length"]) res.setHeader("Content-Length", upstream.headers["content-length"]);
    upstream.data.on("error", () => { if (!res.headersSent) res.status(502).end(); else res.destroy(); });
    return upstream.data.pipe(res);
  } catch (error) { return res.status(error.status || 404).json({ error: "Image asset not found" }); }
});
app.get("/api/image-job-assets/:userId/:taskId/:filename", async (req, res) => {
  try {
    const file = await imageJobAssets.resolveAsset({ ...req.params, token: req.query.token });
    res.setHeader("Cache-Control", "private, max-age=3600");
    if (req.query.download === "1") res.attachment(req.params.filename.replace(/\.(fast|preview)\./, "."));
    // With IMAGE_ASSET_ACCEL_PREFIX set, nginx streams the already-authorized file
    // (sendfile, HTTP/2, no Node buffering); the prefix maps to the asset volume.
    const accelPrefix = String(process.env.IMAGE_ASSET_ACCEL_PREFIX || "").replace(/\/+$/, "");
    if (accelPrefix) {
      const relative = path.relative(path.join(imageJobRoot, "assets"), file).split(path.sep).map(encodeURIComponent).join("/");
      res.setHeader("X-Accel-Redirect", `${accelPrefix}/${relative}`);
      return res.end();
    }
    return res.sendFile(file);
  } catch (error) { return res.status(error.status || 404).json({ error: error.status === 410 ? error.message : "Image asset not found" }); }
});

// ==================== Video Generation ====================
app.post("/api/video/generate", generateLimiter, async (req, res) => {
  let billingAccount = null;
  let billingCharge = null;
  let localTaskId = null;
  let chargeRouteId = null;
  let generationRecord = null;
  try {
    const fallbackAuthorization = req.headers["authorization"];
    const requestBody = { ...(req.body || {}) };
    const uiMode = normalizeGenerationUiMode(requestBody?.uiMode);
    const route = await resolveVideoRoute(requestBody?.routeId, { includeInactive: false });
    const requestedVideoModel = await resolveRequestedVideoModel(requestBody, { includeInactive: false });
    if (!route || !requestedVideoModel) {
      return sendUserFacingGenerationError(res, 400, new Error("视频模型或线路不存在、已停用，请联系管理员"));
    }
    if (route.routeFamily !== requestedVideoModel.routeFamily) {
      return sendUserFacingGenerationError(res, 400, new Error("视频线路与所选模型不匹配"));
    }

    const materializedBody = materializeVideoReferenceMedia(requestBody, req);
    const { upstreamBody, providerSummary, pointCost } = normalizePixelHubVideoRequest({
      body: materializedBody,
      model: requestedVideoModel,
      upstreamModel: route.upstreamModel || requestedVideoModel.requestModel || requestedVideoModel.id,
      transport: route.transport,
      route,
    });
    billingAccount = await requireBillingAccount(req);
    chargeRouteId = route.id;

    const userKey = getRouteAuthorization(route, fallbackAuthorization, {
      preferUserProvided: false,
    });

    billingCharge = await reservePoints(billingAccount.accountId, pointCost, {
      action: "video_generate",
      routeId: route.id,
      mode: route.mode,
      model: upstreamBody.model,
      modelId: requestedVideoModel?.id || null,
      duration: providerSummary?.duration ?? requestBody.duration,
      pricingMode: requestedVideoModel?.pricingMode || "fixed",
      pointCostPerSecond: requestedVideoModel?.pointCostPerSecond || null,
    });


    generationRecord = await buildGenerationRecordPayload({
      req,
      billingAccount,
      mediaType: "VIDEO",
      actionName: "video_generate",
      prompt: upstreamBody.prompt,
      modelId: requestedVideoModel?.id || null,
      modelName: requestedVideoModel?.label || upstreamBody.model,
      route,
      quantity: 1,
      aspectRatio: upstreamBody.aspect_ratio,
      outputSize: upstreamBody.resolution,
      uiMode,
      status: "PENDING",
      meta: {
        transport: route.transport,
        routeMode: route.mode,
        duration: providerSummary?.duration ?? requestBody.duration,
        pricingMode: requestedVideoModel?.pricingMode || "fixed",
        pointCostPerSecond: requestedVideoModel?.pointCostPerSecond || null,
        providerSummary,
      },
    });

    const response = await requestWithRetry(
      () =>
        axios.post(
          buildRouteUrl(route, route.generatePath || "/v2/videos/generations"),
          upstreamBody,
          {
            headers: {
              Authorization: userKey,
              "Content-Type": "application/json",
            },
            timeout: 900000, // 900 seconds (15 minutes)
            httpsAgent: SHARED_HTTPS_AGENT,
          },
        ),
      { retries: 1, delayMs: 700, label: `video-generate-${route.id}` },
    );

    console.log("[Video Generate] Upstream response:", response.data);
    const upstreamTaskId = extractVideoTaskId(response.data);

    if (upstreamTaskId) {
      const pendingTaskId = buildVideoTaskToken(route.id, upstreamTaskId);
      await registerPendingTask(pendingTaskId, {
        accountId: billingAccount.accountId,
        chargeId: billingCharge?.chargeId || null,
        points: pointCost,
        routeId: route.id,
        action: "video_generate",
      });
      if (generationRecord?.id) {
        await attachTaskToGenerationRecord(generationRecord.id, pendingTaskId);
      }
      localTaskId = pendingTaskId;
      const normalizedResponse = {
        ...response.data,
        id: localTaskId,
        task_id: localTaskId,
        billing: {
          deductedPoints: pointCost,
          remainingPoints: billingCharge?.account?.points,
        },
      };

      if (normalizedResponse.data && typeof normalizedResponse.data === "object") {
        normalizedResponse.data = {
          ...normalizedResponse.data,
          task_id: localTaskId,
        };
      }

      return res.json(normalizedResponse);
    }

    await completeGenerationRecordSuccessSafe({
      recordId: generationRecord?.id,
      resultUrls: extractResultUrlsFromPayload(response.data),
      outputSize: upstreamBody.resolution,
      aspectRatio: upstreamBody.aspect_ratio,
      meta: {
        transport: route.transport,
        routeMode: route.mode,
        duration: providerSummary?.duration ?? requestBody.duration,
      },
    });

    res.json({
      ...response.data,
      billing: {
        deductedPoints: pointCost,
        remainingPoints: billingCharge?.account?.points,
      },
    });
  } catch (error) {
    const normalizedError = normalizeGenerationError(error);
    if (billingCharge?.chargeId && billingAccount?.accountId && !localTaskId) {
      await refundPoints(billingAccount.accountId, billingCharge.chargeId, {
        reason: "request_failed",
        routeId: chargeRouteId,
      });
    }
    await completeGenerationRecordFailureSafe({
      recordId: generationRecord?.id,
      taskId: localTaskId || null,
      errorMessage: normalizedError.error,
    });
    console.error("[Video Generate] Error:", normalizedError.error);
    respondWithUserFacingGenerationError(res, error, 500);
  }
});

// ==================== Video Task Polling ====================
app.get("/api/video/task/:taskId", pollingLimiter, async (req, res) => {
  try {
    await requireBillingAccount(req);
    const responseData = await pollVideoTaskAndSettle({
      encodedTaskId: req.params.taskId,
      fallbackAuthorization: req.headers["authorization"],
      source: "video_task_poll",
    });
    const pollStatus = extractResultStatus(responseData);
    if (DEBUG_TASK_POLLING || isTaskSuccessStatus(pollStatus) || isTaskFailureStatus(pollStatus)) {
      logger.info({
        timestamp: new Date().toISOString(),
        type: "Poll Response",
        taskId: String(req.params.taskId || "").trim(),
        status: pollStatus || null,
        responsePreview: JSON.stringify(responseData).substring(0, 1000),
      });
    }
    res.json(responseData);
  } catch (error) {
    console.error("[Video Task Poll] Error:", error.message);
    respondWithUserFacingGenerationError(res, error, 500);
  }
});

app.get("/api/video/task/:taskId/content", pollingLimiter, async (req, res) => {
  try {
    await requireBillingAccount(req);
    const encodedTaskId = String(req.params.taskId || "").trim();
    const decodedTask = parseVideoTaskToken(encodedTaskId);
    if (!decodedTask?.routeId || !decodedTask?.upstreamTaskId) {
      return res.status(400).json({ error: "Invalid video task token" });
    }
    const route = await getVideoRouteById(decodedTask.routeId, {
      includeInactive: true,
      includeSecrets: true,
    });
    if (!route?.contentPath) {
      return res.status(404).json({ error: "Video content is unavailable" });
    }
    const authorization = getRouteAuthorization(route, "", { preferUserProvided: false });
    const upstream = await axios.get(
      buildRouteUrl(route, route.contentPath, { taskId: decodedTask.upstreamTaskId }),
      {
        responseType: "stream",
        timeout: 120000,
        httpsAgent: SHARED_HTTPS_AGENT,
        validateStatus: (status) => status >= 200 && status < 500,
        headers: {
          Authorization: authorization,
          ...(req.headers.range ? { Range: req.headers.range } : {}),
        },
      },
    );
    if (upstream.status >= 400) {
      return res.status(upstream.status).send("Failed to fetch video content");
    }
    res.status(upstream.status === 206 ? 206 : 200);
    res.setHeader("Content-Type", upstream.headers["content-type"] || "video/mp4");
    res.setHeader("Accept-Ranges", upstream.headers["accept-ranges"] || "bytes");
    if (upstream.headers["content-length"]) res.setHeader("Content-Length", upstream.headers["content-length"]);
    if (upstream.headers["content-range"]) res.setHeader("Content-Range", upstream.headers["content-range"]);
    if (upstream.headers["content-disposition"]) res.setHeader("Content-Disposition", upstream.headers["content-disposition"]);
    if (upstream.headers["cache-control"]) res.setHeader("Cache-Control", upstream.headers["cache-control"]);
    upstream.data.on("error", (streamError) => {
      if (!res.headersSent) res.status(502).end();
      else res.destroy(streamError);
    });
    upstream.data.pipe(res);
  } catch (error) {
    const status = error.response?.status || 500;
    console.error("[Video Content Proxy] Error:", error.message, "status=", status);
    if (!res.headersSent) res.status(status >= 400 && status < 600 ? status : 500).send("Failed to proxy video content");
    else res.end();
  }
});

// ==================== Shared Prompt Tool Helpers ====================
const PROMPT_TOOL_DEFAULT_MODEL = "gemini-3.1-pro-preview";
const getPromptToolModel = () =>
  String(process.env.PROMPT_TOOL_MODEL || PROMPT_TOOL_DEFAULT_MODEL).trim() ||
  PROMPT_TOOL_DEFAULT_MODEL;
const getPromptOptimizeCost = () =>
  Math.max(0, toPointNumber(process.env.PROMPT_OPTIMIZE_COST || "0.5", 0.5));
const getReversePromptCost = () =>
  Math.max(0, toPointNumber(process.env.REVERSE_PROMPT_COST || "1", 1));
const getPromptToolAuthorization = () => {
  const authorization = normalizeAuthorization(process.env.GEMINI_API_KEY || "");
  if (!authorization) {
    throw new Error("GEMINI_API_KEY is not configured on the server");
  }
  return authorization;
};

function buildGeminiGenerateEndpoint(model) {
  const baseUrl = trimTrailingSlash(process.env.GEMINI_API_BASE_URL || UPSTREAM_URL);
  return `${baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
}

const parseGeminiJsonText = (rawText) => {
  let cleaned = String(rawText || "").trim();
  if (cleaned.startsWith("```json")) cleaned = cleaned.slice(7);
  else if (cleaned.startsWith("```")) cleaned = cleaned.slice(3);
  if (cleaned.endsWith("```")) cleaned = cleaned.slice(0, -3);
  return JSON.parse(cleaned.trim());
};

const parseDataUrlForPromptTool = (value) => {
  const raw = String(value || "").trim();
  const match = raw.match(/^data:(image\/(?:png|jpe?g|webp));base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (match) {
    const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
    return {
      mimeType,
      data: match[2].replace(/\s+/g, ""),
    };
  }
  return {
    mimeType: "image/jpeg",
    data: raw.replace(/\s+/g, ""),
  };
};

app.get("/api/prompt-tools/config", (req, res) => {
  res.json({
    success: true,
    model: getPromptToolModel(),
    optimizeCost: getPromptOptimizeCost(),
    reverseCost: getReversePromptCost(),
  });
});

async function postGeminiWithModels({
  models,
  payload,
  authorization,
  timeout,
  logTag,
  extraAxiosConfig = {},
}) {
  const model = Array.isArray(models) && models.length > 0 ? models[0] : getPromptToolModel();
  const endpoint = buildGeminiGenerateEndpoint(model);
  const response = await requestWithRetry(
    () =>
      axios.post(
        endpoint,
        payload,
        {
          headers: {
            Authorization: authorization,
            "Content-Type": "application/json",
          },
          timeout,
          httpsAgent: SHARED_HTTPS_AGENT,
          ...extraAxiosConfig,
        },
      ),
    { label: `${logTag}-${model}` },
  );

  return { response, model };
}

app.post("/api/optimize-prompt", async (req, res) => {
  let billingAccount = null;
  let billingCharge = null;
  const pointCost = getPromptOptimizeCost();
  const modelName = getPromptToolModel();
  try {
    const { prompt, type = "IMAGE" } = req.body || {};
    if (!prompt || !String(prompt).trim()) {
      return res.status(400).json({ error: "Prompt is required" });
    }

    billingAccount = await requireBillingAccount(req);
    const authorization = getPromptToolAuthorization();
    billingCharge = await reservePoints(billingAccount.accountId, pointCost, {
      action: "prompt_optimize",
      model: modelName,
      type: String(type || "IMAGE").toUpperCase(),
      prompt: String(prompt).slice(0, 240),
    });

    const isVideo = String(type).toUpperCase() === "VIDEO";
    const systemInstruction = isVideo
      ? "You are a professional video prompt optimizer. Return exactly 3 Chinese prompt options in JSON array format: [{\"style\":\"...\",\"prompt\":\"...\"}]. No markdown."
      : "You are a professional image prompt optimizer. Return exactly 3 Chinese prompt options in JSON array format: [{\"style\":\"...\",\"prompt\":\"...\"}]. No markdown.";

    const { response, model: usedModel } = await postGeminiWithModels({
      models: [modelName],
      payload: {
        contents: [{ parts: [{ text: String(prompt) }] }],
        systemInstruction: { parts: [{ text: systemInstruction }] },
      },
      authorization,
      timeout: 30000,
      logTag: "Optimize",
    });

    const options = parseGeminiPromptOptions(response.data);

    return res.json({
      success: true,
      model: usedModel,
      cost: pointCost,
      billing: {
        deductedPoints: pointCost,
        remainingPoints: billingCharge?.account?.points,
      },
      options,
    });
  } catch (error) {
    console.error("[Optimize] Error:", error.message);
    if (billingCharge?.chargeId && billingAccount?.accountId) {
      await refundPoints(billingAccount.accountId, billingCharge.chargeId, {
        reason: "prompt_optimize_failed",
        model: modelName,
      }).catch((refundError) => {
        console.error("[Optimize] Refund failed:", refundError.message);
      });
    }
    if (sendBillingError(res, error)) return;
    if (error.response) {
      return res
        .status(error.response.status)
        .json({ error: error.response.data?.error?.message || "Optimize request failed" });
    }
    if (error.code === "ECONNABORTED") {
      return res.status(504).json({ error: "Optimize request timeout" });
    }
    return res.status(500).json({ error: error.message || "Optimize request failed" });
  }
});

// ==================== Reverse Prompt API ====================
app.post("/api/reverse-prompt", async (req, res) => {
  let billingAccount = null;
  let billingCharge = null;
  const pointCost = getReversePromptCost();
  const modelName = getPromptToolModel();
  try {
    const image = req.body?.image;
    if (!image) {
      return res.status(400).json({ error: "Image is required" });
    }

    billingAccount = await requireBillingAccount(req);
    const authorization = getPromptToolAuthorization();
    billingCharge = await reservePoints(billingAccount.accountId, pointCost, {
      action: "reverse_prompt",
      model: modelName,
    });

    const parsedImage = parseDataUrlForPromptTool(image);
    const systemInstruction = [
      "You are a professional image prompt engineer for commercial AI image generation.",
      "Your task is not to casually describe the image. You must reverse-engineer it into a production-ready image generation prompt.",
      "Analyze the image through these layers: subject, identity/role, pose/action, expression, clothing, scene, era/location, foreground/background, composition, camera angle, lens/framing, lighting, color palette, texture/materials, artistic medium, rendering style, mood, quality modifiers, and negative prompt.",
      "Return JSON only. Do not use markdown. Do not add explanations outside JSON. Do not reveal your analysis or chain of thought; return only the final JSON object.",
      "The exact JSON shape must be:",
      "{\"plainPrompt\":\"...\",\"jsonPrompt\":{\"subject\":\"...\",\"coreDescription\":\"...\",\"scene\":\"...\",\"composition\":\"...\",\"camera\":\"...\",\"lighting\":\"...\",\"colorPalette\":\"...\",\"style\":\"...\",\"medium\":\"...\",\"textureAndDetails\":[\"...\"],\"qualityModifiers\":[\"...\"],\"negativePrompt\":\"...\",\"englishPrompt\":\"...\"}}",
      "Rules for plainPrompt:",
      "1. Write in Chinese.",
      "2. It must be a fluent professional generation prompt, not a bullet list.",
      "3. Put important visual elements first, then scene, composition, light, style, quality details.",
      "4. Avoid uncertain wording like '可能', '似乎', '看起来'. Use confident prompt language.",
      "5. Keep concrete visual details from the image, but do not identify real people.",
      "6. Include professional image-generation words such as composition, lighting, lens/framing, material texture, art style, high-detail quality where appropriate.",
      "Rules for jsonPrompt:",
      "1. Every field must be useful for generation.",
      "2. textureAndDetails and qualityModifiers must be arrays of concise Chinese phrases.",
      "3. englishPrompt should be an English professional prompt equivalent to plainPrompt for models that perform better in English.",
      "4. negativePrompt should include common visual defects to avoid, adapted to the image style.",
    ].join(" ");

    const { response, model: usedModel } = await postGeminiWithModels({
      models: [modelName],
      payload: {
        contents: [
          {
            parts: [
              {
                text:
                  "请按专业生图提示词结构逆推这张图片。输出必须包含：一段可直接复制使用的中文普通提示词，以及结构化 JSON 提示词。不要只描述画面，要把它改写成高质量生图提示词。",
              },
              {
                inline_data: {
                  mime_type: parsedImage.mimeType,
                  data: parsedImage.data,
                },
              },
            ],
          },
        ],
        systemInstruction: { parts: [{ text: systemInstruction }] },
      },
      authorization,
      timeout: 300000,
      logTag: "Reverse",
      extraAxiosConfig: {
        maxContentLength: Infinity,
        maxBodyLength: Infinity,
      },
    });

    const { plainPrompt, jsonPrompt } = parseGeminiReversePrompt(response.data);

    return res.json({
      success: true,
      model: usedModel,
      cost: pointCost,
      billing: {
        deductedPoints: pointCost,
        remainingPoints: billingCharge?.account?.points,
      },
      prompt: plainPrompt,
      plainPrompt,
      jsonPrompt,
    });
  } catch (error) {
    console.error("[Reverse] Error:", error.message);
    if (billingCharge?.chargeId && billingAccount?.accountId) {
      await refundPoints(billingAccount.accountId, billingCharge.chargeId, {
        reason: "reverse_prompt_failed",
        model: modelName,
      }).catch((refundError) => {
        console.error("[Reverse] Refund failed:", refundError.message);
      });
    }
    if (sendBillingError(res, error)) return;
    if (error.response) {
      return res
        .status(error.response.status)
        .json({ error: error.response.data?.error?.message || "Reverse request failed" });
    }
    if (error.code === "ECONNABORTED") {
      return res.status(504).json({ error: "Reverse request timeout" });
    }
    return res.status(500).json({ error: error.message || "Reverse request failed" });
  }
});

// ==================== Announcement APIs ====================
const ANNOUNCEMENT_UPLOAD_ROOT = path.join(__dirname, 'uploads');
const ANNOUNCEMENT_UPLOAD_DIR = path.join(ANNOUNCEMENT_UPLOAD_ROOT, 'announcements');
const LEGACY_ANNOUNCEMENT_FILE = path.join(__dirname, 'announcement.json');
const ANNOUNCEMENT_FILE = process.env.ANNOUNCEMENT_FILE_PATH
  ? path.resolve(process.env.ANNOUNCEMENT_FILE_PATH)
  : path.join(ANNOUNCEMENT_UPLOAD_ROOT, 'announcement.json');
const sortAnnouncements = (items = []) =>
  [...items].sort((a, b) => {
    const ap = a?.pinned === true ? 1 : 0;
    const bp = b?.pinned === true ? 1 : 0;
    if (ap !== bp) return bp - ap; // pinned first
    return new Date(b?.date || 0).getTime() - new Date(a?.date || 0).getTime();
  });

const normalizeAnnouncement = (item) => {
  const nowIso = new Date().toISOString();
  const imageList = Array.isArray(item?.images)
    ? item.images
        .map((url) => String(url || "").trim())
        .filter((url) => /^https?:\/\//i.test(url) || url.startsWith('/uploads/'))
    : [];
  return {
    id: String(item?.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
    date: item?.date || nowIso,
    title: item?.title || "系统公告",
    content: item?.content || "",
    active: item?.active === true,
    pinned: item?.pinned === true,
    images: imageList
  };
};
const ensureAnnouncementStorage = () => {
  try {
    fs.mkdirSync(path.dirname(ANNOUNCEMENT_FILE), { recursive: true });
    if (
      ANNOUNCEMENT_FILE !== LEGACY_ANNOUNCEMENT_FILE &&
      !fs.existsSync(ANNOUNCEMENT_FILE) &&
      fs.existsSync(LEGACY_ANNOUNCEMENT_FILE)
    ) {
      fs.copyFileSync(LEGACY_ANNOUNCEMENT_FILE, ANNOUNCEMENT_FILE);
    }
  } catch (error) {
    console.warn("[Announcement] Failed to prepare announcement storage", error);
  }
};
const readAnnouncementList = () => {
  ensureAnnouncementStorage();
  if (!fs.existsSync(ANNOUNCEMENT_FILE)) return [];
  const data = fs.readFileSync(ANNOUNCEMENT_FILE, 'utf8').trim();
  if (!data) return [];
  let parsed = null;
  try {
    parsed = JSON.parse(data);
  } catch (error) {
    console.error("[Announcement] Parse Error:", error);
    return [];
  }
  let items = [];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && Array.isArray(parsed.items)) {
    items = parsed.items;
  } else if (parsed && typeof parsed === 'object') {
    items = [parsed];
  }
  return items
    .map(normalizeAnnouncement)
    .filter((item) => item.content && String(item.content).trim().length > 0);
};
const writeAnnouncementList = (items) => {
  ensureAnnouncementStorage();
  const normalized = (Array.isArray(items) ? items : [])
    .map(normalizeAnnouncement);
  const sorted = sortAnnouncements(normalized);
  fs.writeFileSync(ANNOUNCEMENT_FILE, JSON.stringify(sorted, null, 2), 'utf8');
  return sorted;
};
const verifyAnnouncementAdmin = async (req) => {
  try {
    await requireAdminAccess(req, EMERGENCY_ADMIN_API_KEYS);
    return { ok: true };
  } catch (error) {
    if (error instanceof AuthError) {
      return {
        ok: false,
        status: error.code === "AUTH_LOGIN_REQUIRED" ? 401 : 403,
        error: error.message,
      };
    }
    return { ok: false, status: 500, error: "Administrator verification failed" };
  }
};

const parseDataUrlImage = (value) => {
  const raw = String(value || "").trim();
  const m = raw.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (!m) return null;
  const mime = m[1].toLowerCase() === "image/jpg" ? "image/jpeg" : m[1].toLowerCase();
  const extMap = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
  };
  const ext = extMap[mime];
  if (!ext) return null;
  const base64 = m[2].replace(/\s+/g, "");
  const buffer = Buffer.from(base64, "base64");
  if (!buffer.length) return null;
  return { mime, ext, buffer };
};

// Admin image upload for announcements (supports multiple base64 data URLs)
app.post("/api/announcement/images", async (req, res) => {
  try {
    const auth = await verifyAnnouncementAdmin(req);
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const images = Array.isArray(req.body?.images) ? req.body.images : [];
    if (!images.length) {
      return res.status(400).json({ error: "Please upload at least one image" });
    }
    if (images.length > 9) {
      return res.status(400).json({ error: "You can upload up to 9 images" });
    }

    fs.mkdirSync(ANNOUNCEMENT_UPLOAD_DIR, { recursive: true });

    const urls = [];
    for (let i = 0; i < images.length; i++) {
      const parsed = parseDataUrlImage(images[i]);
      if (!parsed) {
        return res.status(400).json({ error: `Image ${i + 1} format is invalid` });
      }
      // 10MB per image
      if (parsed.buffer.length > 10 * 1024 * 1024) {
        return res.status(400).json({ error: `Image ${i + 1} exceeds the 10MB limit` });
      }
      const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${i + 1}.${parsed.ext}`;
      const filePath = path.join(ANNOUNCEMENT_UPLOAD_DIR, filename);
      fs.writeFileSync(filePath, parsed.buffer);
      urls.push(`/uploads/announcements/${filename}`);
    }

    return res.json({ success: true, urls });
  } catch (error) {
    console.error("[Announcement] Upload Image Error:", error);
    return res.status(500).json({ error: "公告图片上传失败" });
  }
});

app.post("/api/video-reference/upload", async (req, res) => {
  try {
    await requireAuthUser(req);

    const parsed = validateVideoReferenceUpload(req.body?.video);
    fs.mkdirSync(VIDEO_REFERENCE_UPLOAD_DIR, { recursive: true });

    const originalName = String(req.body?.filename || '').trim().toLowerCase();
    const safeBase = originalName
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/[^a-z0-9._-]+/gi, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'reference-video';
    const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${safeBase}.${parsed.ext}`;
    const filePath = path.join(VIDEO_REFERENCE_UPLOAD_DIR, filename);

    fs.writeFileSync(filePath, parsed.buffer);

    return res.json({
      success: true,
      url: `/uploads/video-references/${filename}`,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return res.status(error.code === "AUTH_LOGIN_REQUIRED" ? 401 : 403).json({
        error: error.message,
      });
    }
    const message = String(error?.message || '参考视频上传失败').trim();
    const isValidationError =
      message.includes('参考视频格式无效') || message.includes('参考视频不能超过');
    return res.status(isValidationError ? 400 : 500).json({
      error: message || '参考视频上传失败',
    });
  }
});
// Public announcement list returns active items only; admin can request all items with `all=1`.
app.get("/api/announcements", announcementLimiter, async (req, res) => {
  try {
    const allItems = sortAnnouncements(readAnnouncementList());
    const wantsAll = String(req.query?.all || "").toLowerCase() === '1' || String(req.query?.all || "").toLowerCase() === 'true';
    if (wantsAll) {
      const auth = await verifyAnnouncementAdmin(req);
      if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
    }

    const search = String(req.query?.search || "").trim().toLowerCase();
    const pageRaw = Number.parseInt(String(req.query?.page || "1"), 10);
    const pageSizeRaw = Number.parseInt(String(req.query?.pageSize || "10"), 10);
    const page = Number.isNaN(pageRaw) ? 1 : Math.max(1, pageRaw);
    const pageSize = Number.isNaN(pageSizeRaw) ? 10 : Math.min(50, Math.max(1, pageSizeRaw));

    const visibilityFiltered = wantsAll ? allItems : allItems.filter((item) => item.active);
    const searched = search
      ? visibilityFiltered.filter((item) =>
          `${item.title || ""} ${item.content || ""}`.toLowerCase().includes(search)
        )
      : visibilityFiltered;

    const total = searched.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const items = searched.slice(start, start + pageSize);

    return res.json({
      items,
      total,
      page: safePage,
      pageSize,
      totalPages,
      search
    });
  } catch (error) {
    console.error("[Announcement] List Error:", error);
    res.status(500).json({ error: "无法读取公告列表" });
  }
});

// Legacy single announcement endpoint
app.get("/api/announcement", announcementLimiter, (req, res) => {
  try {
    const activeItems = sortAnnouncements(readAnnouncementList().filter((item) => item.active));
    if (activeItems.length === 0) {
      return res.json({ active: false, content: "", id: "", title: "", date: "", pinned: false });
    }
    res.json(activeItems[0]);
  } catch (error) {
    console.error("[Announcement] Read Error:", error);
    res.status(500).json({ error: "无法读取公告数据" });
  }
});
// Create announcement (Admin)
app.post("/api/announcement", async (req, res) => {
  try {
    const auth = await verifyAnnouncementAdmin(req);
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
    const { content, title, active, pinned, images } = req.body;
    const safeContent = String(content || "").trim();
    if (!safeContent) {
      return res.status(400).json({ error: "公告内容不能为空" });
    }
    const newAnnouncement = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      date: new Date().toISOString(),
      title: String(title || "系统公告"),
      content: safeContent,
      active: active === true,
      pinned: pinned === true,
      images: Array.isArray(images) ? images : []
    };
    const allItems = readAnnouncementList();
    const nextItems = writeAnnouncementList([newAnnouncement, ...allItems]);
    console.log("[Announcement] Created:", newAnnouncement.id);
    res.json({ success: true, announcement: newAnnouncement, items: nextItems });
  } catch (error) {
    console.error("[Announcement] Write Error:", error);
    res.status(500).json({ error: "发布公告失败" });
  }
});

// Update announcement fields (Admin) - supports pinned/active/title/content
app.patch("/api/announcement/:id", async (req, res) => {
  try {
    const auth = await verifyAnnouncementAdmin(req);
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });

    const targetId = String(req.params.id || "");
    if (!targetId) {
      return res.status(400).json({ error: "缺少公告 ID" });
    }

    const allItems = readAnnouncementList();
    const idx = allItems.findIndex((item) => item.id === targetId);
    if (idx < 0) {
      return res.status(404).json({ error: "Announcement does not exist or was deleted" });
    }

    const current = normalizeAnnouncement(allItems[idx]);
    const next = { ...current };
    if (Object.prototype.hasOwnProperty.call(req.body || {}, "pinned")) {
      next.pinned = req.body.pinned === true;
    }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, "active")) {
      next.active = req.body.active === true;
    }
    if (typeof req.body?.title === "string") {
      next.title = req.body.title.trim() || current.title;
    }
    if (typeof req.body?.content === "string") {
      const content = req.body.content.trim();
      if (!content) return res.status(400).json({ error: "公告内容不能为空" });
      next.content = content;
    }
    if (Array.isArray(req.body?.images)) {
      next.images = req.body.images;
    }
    // Keep the original date on every edit: the classic layout tracks "read" by date, so bumping it
    // would show an already-read announcement again after a pin toggle or a typo fix.

    const merged = [...allItems];
    merged[idx] = next;
    const items = writeAnnouncementList(merged);

    return res.json({ success: true, announcement: next, items });
  } catch (error) {
    console.error("[Announcement] Patch Error:", error);
    res.status(500).json({ error: "更新公告失败" });
  }
});
// Delete announcement (Admin)
app.delete("/api/announcement/:id", async (req, res) => {
  try {
    const auth = await verifyAnnouncementAdmin(req);
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
    const targetId = String(req.params.id || "");
    if (!targetId) {
      return res.status(400).json({ error: "缺少公告 ID" });
    }
    const allItems = readAnnouncementList();
    const nextItems = allItems.filter((item) => item.id !== targetId);
    if (nextItems.length === allItems.length) {
      return res.status(404).json({ error: "Announcement does not exist or was deleted" });
    }
    writeAnnouncementList(nextItems);
    console.log("[Announcement] Deleted:", targetId);
    res.json({ success: true, deletedId: targetId, items: nextItems });
  } catch (error) {
    console.error("[Announcement] Delete Error:", error);
    res.status(500).json({ error: "删除公告失败" });
  }
});

const BACKGROUND_TASK_SETTLEMENT_ENABLED =
  String(process.env.BACKGROUND_TASK_SETTLEMENT_ENABLED || "true").trim().toLowerCase() !== "false";
const BACKGROUND_TASK_SETTLEMENT_INTERVAL_MS = Math.max(
  5000,
  readPositiveIntEnv("BACKGROUND_TASK_SETTLEMENT_INTERVAL_MS", 300000),
);
const BACKGROUND_TASK_SETTLEMENT_BATCH_SIZE = Math.max(
  1,
  readPositiveIntEnv("BACKGROUND_TASK_SETTLEMENT_BATCH_SIZE", 10),
);
let backgroundTaskSettlementRunning = false;

const runBackgroundTaskSettlement = async () => {
  if (!BACKGROUND_TASK_SETTLEMENT_ENABLED || backgroundTaskSettlementRunning) {
    return;
  }

  backgroundTaskSettlementRunning = true;
  try {
    const pendingTasks = await listPendingTasks({
      status: "PENDING",
      limit: BACKGROUND_TASK_SETTLEMENT_BATCH_SIZE,
    });
    if (!pendingTasks.length) {
      return;
    }
    logger.info({
      timestamp: new Date().toISOString(),
      type: "Background Task Settlement Batch",
      pendingCount: pendingTasks.length,
    });

    for (const task of pendingTasks) {
      if (!task?.taskId) continue;
      try {
        let responseData = null;
        if (isVideoPendingTaskEntry(task)) {
          responseData = await pollVideoTaskAndSettle({
            encodedTaskId: task.taskId,
            source: "background_video_task_poll",
          });
        } else {
          responseData = await pollImageTaskAndSettle({
            encodedTask: task.taskId,
            source: "background_image_task_poll",
            preferUserProvidedAuth: false,
          });
        }
        const settledStatus = extractResultStatus(responseData);
        if (isTaskSuccessStatus(settledStatus) || isTaskFailureStatus(settledStatus)) {
          logger.info({
            timestamp: new Date().toISOString(),
            type: "Background Task Settled",
            taskId: task.taskId,
            routeId: task.routeId || null,
            actionName: task.actionName || null,
            status: settledStatus,
          });
        }
      } catch (error) {
        logger.warn({
          timestamp: new Date().toISOString(),
          type: "Background Task Settlement Warning",
          taskId: task.taskId,
          routeId: task.routeId || null,
          actionName: task.actionName || null,
          message: error.message,
        });
      }
    }
  } finally {
    backgroundTaskSettlementRunning = false;
  }
};

const startBackgroundTaskSettlement = () => {
  if (!BACKGROUND_TASK_SETTLEMENT_ENABLED) {
    console.log("[Background Settlement] Disabled");
    return;
  }

  setTimeout(() => {
    void runBackgroundTaskSettlement();
  }, 5000);
  setInterval(() => {
    void runBackgroundTaskSettlement();
  }, BACKGROUND_TASK_SETTLEMENT_INTERVAL_MS);
  console.log(
    `[Background Settlement] Enabled: every ${BACKGROUND_TASK_SETTLEMENT_INTERVAL_MS}ms, batch ${BACKGROUND_TASK_SETTLEMENT_BATCH_SIZE}`,
  );
};

// ==================== Static Files ====================
app.use(
  "/generated-assets/line4",
  express.static(LINE4_LOCAL_STORAGE_ROOT, {
    maxAge: "72h",
    immutable: false,
    setHeaders: (res) => {
      res.setHeader("Cache-Control", "public, max-age=259200");
    },
  }),
);
app.use('/uploads', express.static(ANNOUNCEMENT_UPLOAD_ROOT));
app.use(express.static(path.join(__dirname, 'dist'), {
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html') || !/-[A-Za-z0-9_-]{8,}\./.test(path.basename(filePath))) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
  },
}));

app.get(['/create/classic', '/create/classic/'], (_req, res) => {
  res.redirect(302, '/vip');
});

app.get(['/vip', '/vip/'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(path.join(__dirname, 'dist', 'classic-app', 'index.html'));
});

app.get(['/create/canvas', '/create/canvas/'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

// ==================== Health Check ====================
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

app.get("/api/version", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  try {
    const [modelCatalog, routeCatalog] = await Promise.all([
      getImageModelCatalog(),
      getImageRouteCatalog(),
    ]);
    const catalogVersion = crypto
      .createHash("sha256")
      .update(JSON.stringify({ models: modelCatalog, routes: toPublicImageRouteCatalog(routeCatalog) }))
      .digest("hex");
    let buildId = "development";
    try {
      buildId = fs.readFileSync(path.join(__dirname, "dist", "build-id.txt"), "utf8").trim() || buildId;
    } catch (_) {}
    let buildInfo = { commit: "unknown", builtAt: null };
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(__dirname, "dist", "build-info.json"), "utf8"));
      buildInfo = { commit: String(parsed.commit || "unknown"), builtAt: parsed.builtAt || null };
    } catch (_) {}
    res.json({ buildId, catalogVersion, ...buildInfo });
  } catch (error) {
    res.status(500).json({ error: error.message || "Failed to read application version" });
  }
});

// Handle React routing, return all requests to React app
// MUST be the last route
app.get("/{*splat}", (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(path.join(__dirname, "dist", "index.html"));
});

if (require.main === module) {
  const startServer = async () => {
    if (operationsDb.isMySqlConfigured()) {
      const { activateMidjourney } = require("./scripts/activate-midjourney-v82-tehui.cjs");
      const result = await activateMidjourney({ apply: true });
      console.log("[Catalog] Midjourney sync:", result);
    }
    const { syncConfiguredMochiaiRoute, syncConfiguredAnimationRoute } = require("./scripts/activate-gpt-image-2-6-sunburst.cjs");
    void operationsDashboard.start();
    recoverImageJobsInBackground();
    void syncConfiguredMochiaiRoute()
      .then(result => {
        if (result) console.log(`[Catalog] MochiAI GPT Image 2.6 sync: ${JSON.stringify(result)}`);
      })
      .catch(error => console.error(`[Catalog] MochiAI GPT Image 2.6 sync failed: ${error.message}`))
      .then(syncConfiguredAnimationRoute)
      .then(result => {
        if (result) console.log(`[Catalog] GPT Image 2.6 animation sync: ${JSON.stringify(result)}`);
      })
      .catch(error => console.error(`[Catalog] GPT Image 2.6 animation sync failed: ${error.message}`));
    app.listen(PORT, () => {
      console.log(`Backend server running on http://localhost:${PORT}`);
      console.log(`   Upstream API: ${UPSTREAM_URL}`);
      startBackgroundTaskSettlement();
      startBillingMaintenance(logger);
      startGenerationRecordMaintenance(logger);
    });
  };
  void startServer().catch(error => {
    console.error("[Catalog] Midjourney startup migration failed:", error.message);
    process.exit(1);
  });
}

module.exports = app;
