// AITTCO Image Upscale: a New API task plugin for fal.ai image upscaling.
//
// Two models, two client protocols:
//   upscale-standard    fal-ai/seedvr/upscale/image   priced by output megapixels
//   upscale-creative    bria/upscale/creative         priced per image
//   POST /v1/images/edits  (openai_image) waits for the picture, up to the host's protocol timeout
//   POST /v1/videos        (openai_video) returns a task id to poll, so a dropped connection loses nothing
//
// The channel is a Task Plugin channel whose Base URL is https://queue.fal.run and whose key is a
// fal key. Results are served from fal's own address and kept for KEEP_SECONDS.
// Billing: the plugin reports quantities only. upscale-standard reserves MAX_OUTPUT_MP and settles
// on the width x height fal returns; the other two models are one image per call.

const ACTION = "upscale";
const KEEP_SECONDS = 5 * 60 * 60;
const MAX_INPUT_BYTES = 30 * 1024 * 1024;
const MAX_OUTPUT_MP = 100;
const FAILED = "图片放大失败，请稍后重试。";
const NOT_READY = "放大渠道配置不完整，请联系管理员。";

const MODELS = {
  "upscale-standard": {
    falModel: "fal-ai/seedvr/upscale/image",
    factors: [1, 2, 3, 4, 5, 6, 7, 8],
    defaultFactor: 2,
    formats: ["png", "jpg", "webp"],
    defaultFormat: "jpg",
    perMegapixel: true,
    buildInput: function (image, factor, format) {
      return { image_url: image, upscale_mode: "factor", upscale_factor: factor, output_format: format, noise_scale: 0.1 };
    },
  },
  "upscale-creative": {
    falModel: "bria/upscale/creative",
    factors: [2],
    defaultFactor: 2,
    formats: [],
    buildInput: function (image) {
      return { image_url: image, preserve_alpha: true };
    },
  },
};

const COUNT_SCHEMA = {
  image_count: {
    type: "number",
    unit: "count",
    unitLabel: { en: "image", zh: "张" },
    description: { en: "Upscaled image unit price", zh: "图片放大单价" },
  },
};
const MEGAPIXEL_SCHEMA = {
  output_mp: {
    type: "number",
    unit: "count",
    unitLabel: { en: "MP", zh: "百万像素" },
    description: { en: "Upscaled output size unit price", zh: "放大输出尺寸单价" },
  },
};

export const meta = {
  apiVersion: 1,
  key: "image-upscale",
  name: "Image Upscale",
  icon: "text:放大",
  version: "1.0.4",
  author: { name: "AITTCO" },
  description: {
    en: "Image upscaling with standard and commercial creative models",
    zh: "图片高清放大，提供标准高清和商用创意两种模型",
  },
  auth: "api_key",
  baseUrl: "https://queue.fal.run",
  // The host only lets a plugin address the channel Base URL host and these. Results are downloaded
  // from the vendor's file hosts, and the output size is read from the first bytes of the file.
  allowedHosts: ["fal.media", "v3.fal.media", "v3b.fal.media", "storage.googleapis.com"],
  models: Object.keys(MODELS),
  fetchMode: "per_task",
  usageSchema: COUNT_SCHEMA,
  usageExamples: [{ label: "1 image", facts: { image_count: 1 } }],
  usageProfiles: [
    {
      models: ["upscale-standard"],
      schema: MEGAPIXEL_SCHEMA,
      examples: [
        { label: "4 MP", facts: { output_mp: 4 } },
        { label: "16.8 MP", facts: { output_mp: 16.8 } },
      ],
    },
  ],
  protocols: ["openai_image", "openai_video"],
};

function trimmed(value) {
  return String(value == null ? "" : value).trim();
}

function isObject(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function modelOf(ctx) {
  const name = trimmed((ctx && (ctx.upstreamModel || ctx.model)) || "");
  return MODELS[name] ? name : "";
}

function numberOf(value, name) {
  if (value === undefined || value === null || trimmed(value) === "") return undefined;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(name + " must be a number");
  return number;
}

function factorOf(model, value) {
  const spec = MODELS[model];
  const factor = numberOf(value, "upscale_factor");
  if (factor === undefined) return spec.defaultFactor;
  if (spec.factors.indexOf(factor) < 0) throw new Error(model + " supports upscale_factor " + spec.factors.join(", "));
  return factor;
}

function formatOf(model, value) {
  const spec = MODELS[model];
  if (!spec.formats.length) return "";
  const raw = trimmed(value).toLowerCase().replace("jpeg", "jpg");
  if (!raw) return spec.defaultFormat;
  if (spec.formats.indexOf(raw) < 0) throw new Error(model + " supports output_format " + spec.formats.join(", "));
  return raw;
}

// Flat view of a request from either protocol: image_url, upscale_factor, output_format.
function normalize(model, req) {
  const body = isObject(req) ? req : {};
  const image = body.image;
  if (!image) throw new Error("image is required");
  if (isObject(image) && !image.__fileRef) throw new Error("image must be an uploaded file or a data URL");
  if (typeof image === "string" && !/^data:image\/(png|jpe?g|webp);base64,/i.test(trimmed(image)) && !/^https:\/\//i.test(trimmed(image))) {
    throw new Error("image must be a data URL or an HTTPS URL");
  }
  return {
    image: typeof image === "string" ? trimmed(image) : image,
    factor: factorOf(model, body.upscale_factor),
    format: formatOf(model, body.output_format),
  };
}

function uploadPlaceholder(file) {
  return {
    __fileRef: file.ref,
    encoding: "dataUrl",
    mimeType: /^image\/(png|jpeg|webp)$/i.test(trimmed(file.mimeType)) ? trimmed(file.mimeType).toLowerCase() : "image/png",
    maxBytes: MAX_INPUT_BYTES,
  };
}

// Reads the fields of a JSON or multipart request into one plain object.
function readRequest(ctx) {
  const body = ctx.body;
  if (body && body.kind === "json") {
    if (!isObject(body.value)) throw new Error("request body must be an object");
    const req = {};
    for (const key of Object.keys(body.value)) req[key] = body.value[key];
    return req;
  }
  if (body && body.kind === "multipart") {
    const req = {};
    const fields = body.fields || {};
    for (const key of Object.keys(fields)) {
      if (fields[key].length > 1) throw new Error(key + " must be provided once");
      req[key] = fields[key][0];
    }
    const files = (body.files || []).filter(function (file) {
      return /^(image|input_reference)(\[\d*\])?$/.test(file.field);
    });
    if (files.length > 1) throw new Error("only one image can be upscaled per request");
    if (files.length) req.image = uploadPlaceholder(files[0]);
    return req;
  }
  throw new Error("JSON or multipart body required");
}

function decode(ctx) {
  const model = trimmed(ctx.model);
  if (!MODELS[model]) throw new Error("model must be one of " + Object.keys(MODELS).join(", "));
  const req = readRequest(ctx);
  if (req.input_reference !== undefined && req.image === undefined) req.image = req.input_reference;
  const flat = normalize(model, req);
  const requestBody = { model: model, image: flat.image, upscale_factor: flat.factor };
  if (flat.format) requestBody.output_format = flat.format;
  return { kind: "submit", model: model, action: ACTION, requestBody: requestBody };
}

function apiRoot(ctx) {
  const base = trimmed(ctx && ctx.baseUrl).replace(/\/+$/, "");
  if (!base) throw new Error(NOT_READY);
  return base;
}

function falHeaders(ctx, extra) {
  const key = trimmed(ctx && ctx.apiKey);
  if (!key) throw new Error(NOT_READY);
  return Object.assign(
    {
      Authorization: "Key " + key,
      Accept: "application/json",
      // Keep generated files for the same window the site promises: 5 hours.
      "X-Fal-Object-Lifecycle-Preference": JSON.stringify({ expiration_duration_seconds: KEEP_SECONDS }),
    },
    extra || {},
  );
}

export function buildSubmitRequest(ctx) {
  const model = modelOf(ctx);
  if (!model) throw new Error("model must be one of " + Object.keys(MODELS).join(", "));
  const flat = normalize(model, ctx.requestBody);
  const spec = MODELS[model];
  return {
    url: apiRoot(ctx) + "/" + spec.falModel,
    method: "POST",
    headers: falHeaders(ctx, { "Content-Type": "application/json" }),
    body: spec.buildInput(flat.image, flat.factor, flat.format),
    action: ACTION,
  };
}

export function parseSubmitResponse(ctx, resp) {
  const code = Number(resp && resp.statusCode);
  const body = isObject(resp && resp.body) ? resp.body : {};
  if (!Number.isInteger(code) || code < 200 || code >= 300) throw new Error(FAILED);
  const requestId = trimmed(body.request_id);
  if (!requestId) throw new Error("放大服务没有返回任务编号。");
  const model = modelOf(ctx);
  const flat = normalize(model, ctx.requestBody);
  // fal's tracking addresses omit the endpoint path, so keep the ones it returned.
  return {
    taskId: requestId,
    taskData: { model: model, factor: flat.factor },
    state: { statusUrl: trimmed(body.status_url), responseUrl: trimmed(body.response_url), model: model, factor: flat.factor },
  };
}

function keyHeaders(ctx) {
  return { Authorization: "Key " + trimmed(ctx.apiKey), Accept: "application/json" };
}

export function buildQueryRequest(ctx) {
  const state = isObject(ctx.state) ? ctx.state : {};
  // Two phases: fal's status address says whether the job is done, then its result address holds the
  // picture. Older hosts have no utils.fetch, so each phase is an ordinary poll.
  const url = trimmed(state.phase === "result" ? state.responseUrl : state.statusUrl);
  if (!url) throw new Error("放大任务信息不完整。");
  return { url: url, method: "GET", headers: keyHeaders(ctx) };
}

// The first image in a fal result, whichever model produced it.
function imageOf(result) {
  const body = isObject(result) ? result : {};
  const candidates = [body.image].concat(Array.isArray(body.images) ? body.images : []);
  for (const item of candidates) {
    if (isObject(item) && /^https:\/\//i.test(trimmed(item.url))) return item;
  }
  return null;
}

function dimension(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number <= 100000 ? number : 0;
}

// What fal said when a job did not produce a picture, trimmed and with addresses removed, so a
// failed task explains itself in the task log. fal's own reason is the only thing shown.
function failureDetail(data, response) {
  const code = Number(response && response.status);
  const raw = data.detail !== undefined ? data.detail : data.error !== undefined ? data.error : data.message;
  let text = "";
  if (raw !== undefined && raw !== null) text = typeof raw === "string" ? raw : JSON.stringify(raw);
  text = text.replace(/\s+/g, " ").replace(/https?:\/\/[^\s"'<>\])}]+/g, "[url]").slice(0, 240);
  return "放大服务没有返回图片" + (code ? "（HTTP " + code + "）" : "") + (text ? "：" + text : "") + "。";
}

export function parseTaskResult(ctx, body, response) {
  const data = isObject(body) ? body : {};
  const state = isObject(ctx.state) ? ctx.state : {};

  // Second phase: this body is fal's finished result, not a status.
  if (state.phase === "result") {
    const image = imageOf(data);
    if (!image) return { status: "FAILURE", progress: "100%", reason: failureDetail(data, response) };
    const next = Object.assign({}, state, {
      imageUrl: trimmed(image.url),
      width: dimension(image.width),
      height: dimension(image.height),
      contentType: trimmed(image.content_type),
    });
    return { status: "SUCCESS", progress: "100%", url: next.imageUrl, remoteUrl: next.imageUrl, state: next };
  }

  const status = trimmed(data.status).toUpperCase();
  if (status === "IN_QUEUE") return { status: "QUEUED", progress: "10%" };
  if (status === "IN_PROGRESS") return { status: "IN_PROGRESS", progress: "50%" };
  if (data.error || status === "FAILED" || status === "ERROR") return { status: "FAILURE", progress: "100%", reason: data.error ? failureDetail(data, response) : FAILED };
  if (status !== "COMPLETED") return { status: "UNKNOWN", reason: "unrecognized status: " + status };
  if (!trimmed(state.responseUrl) && !trimmed(data.response_url)) return { status: "FAILURE", progress: "100%", reason: FAILED };
  // The job is done; the next poll reads the result address.
  return {
    status: "IN_PROGRESS",
    progress: "90%",
    state: Object.assign({}, state, { phase: "result", responseUrl: trimmed(state.responseUrl) || trimmed(data.response_url) }),
  };
}

function megapixels(width, height) {
  // Round up to 0.01 MP so a small image still pays for what it used.
  return Math.ceil(((width * height) / 1000000) * 100) / 100;
}

// Reserved at submission. upscale-standard cannot know the output size here (the host never shows a
// plugin the file's bytes), so it holds the largest the model can return and settles on the real size
// when the job completes. The other two models are one image per call.
export function extractUsage(ctx) {
  const model = modelOf(ctx);
  if (!model) return null;
  normalize(model, ctx.requestBody);
  return MODELS[model].perMegapixel ? { output_mp: MAX_OUTPUT_MP } : { image_count: 1 };
}

export function extractUsageOnComplete(task, result, body) {
  const model = modelOf(task);
  if (!model || !result || result.status !== "SUCCESS") return null;
  if (!MODELS[model].perMegapixel) return { image_count: 1 };
  // The output size is in fal's finished result, which the host passes as the third argument. The task
  // and result it passes may still carry the state from before this poll, so they are only a fallback.
  const fromBody = imageOf(body);
  const state = isObject(result.state) ? result.state : isObject(task.state) ? task.state : {};
  const width = dimension(fromBody && fromBody.width) || dimension(state.width);
  const height = dimension(fromBody && fromBody.height) || dimension(state.height);
  // Without both sizes the reservation stays, rather than guessing a smaller bill.
  if (!width || !height) return null;
  return { output_mp: Math.min(MAX_OUTPUT_MP, megapixels(width, height)) };
}

function resultUrl(source) {
  const state = isObject(source && source.state) ? source.state : {};
  if (trimmed(state.imageUrl)) return trimmed(state.imageUrl);
  const image = imageOf(source && source.data);
  return image ? trimmed(image.url) : "";
}

export function listArtifacts(task) {
  if (task.status !== "SUCCESS" || !resultUrl(task)) return [];
  return [{ key: "image-1", type: "image", mimeType: "image/png" }];
}

export function buildContentRequest(ctx) {
  if (ctx.artifactKey !== "image-1") throw new Error("artifact_not_found");
  const url = resultUrl({ state: ctx.state, data: ctx.data });
  if (!url) throw new Error("artifact_not_found");
  const client = ctx.clientRequest || {};
  if (client.method !== "GET" && client.method !== "HEAD") throw new Error("图片下载仅支持 GET 或 HEAD。");
  return { url: url, method: client.method, credentialless: true };
}

function legacyImage(task) {
  const data = isObject(task.data) ? task.data : {};
  const image = imageOf(data);
  return image ? [{ url: trimmed(image.url) }] : [];
}

const VIDEO_STATUS = { NOT_START: "queued", SUBMITTED: "queued", QUEUED: "queued", IN_PROGRESS: "in_progress", SUCCESS: "completed", FAILURE: "failed" };

export const protocols = {
  // One call, one picture: the host waits for the job (up to its protocol timeout) and returns the image.
  openai_image: {
    decodeRequest: decode,
    render: function (_ctx, task) {
      return { created: task.created_at, data: legacyImage(task) };
    },
  },
  // Submit, then poll: a dropped connection loses nothing. The picture is under content.url when done.
  openai_video: {
    decodeRequest: decode,
    render: function (_ctx, task) {
      const output = {
        id: task.task_id,
        object: "image.upscale",
        status: VIDEO_STATUS[task.status] || "unknown",
        progress: Number(String(task.progress || "0").replace("%", "")),
        created_at: Number(task.created_at || 0),
      };
      if (task.updated_at) output.completed_at = Number(task.updated_at);
      if (task.status === "SUCCESS") output.data = legacyImage(task);
      if (task.status === "FAILURE") output.error = { code: "upscale_failed", message: FAILED };
      return output;
    },
  },
};
