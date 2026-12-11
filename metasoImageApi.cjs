const { setTimeout: delay } = require('node:timers/promises');
const { isPublicImageUrl } = require('./imageJobAssets.cjs');

const MODEL_ID = 'minimax-h3-image';
const UPSTREAM_MODEL = 'MiniMax-H3-Image';
const TRANSPORT = 'metaso-image';
const ORIGIN = 'https://metaso.cn';
const GENERATE_PATH = '/api/minimax/v2/image_generation';
const TASK_PATH = '/api/minimax/v2/query/image_generation/{taskId}';
const API_KEY_ENV = 'METASO_H3_IMAGE_API_KEY';
const SIZES = {
  '1:1': ['1024x1024', '2048x2048', '4096x4096'],
  '16:9': ['1376x768', '2720x1536', '5472x3072'],
  '9:16': ['768x1376', '1536x2720', '3072x5472'],
  '4:3': ['1184x896', '2368x1760', '4736x3552'],
  '3:4': ['896x1184', '1760x2368', '3552x4736'],
  '3:2': ['1248x832', '2496x1664', '5024x3360'],
  '2:3': ['832x1248', '1664x2496', '3360x5024'],
  '21:9': ['1568x672', '3136x1344', '6272x2688'],
  '3:1': ['1728x576', '3552x1184', '7104x2368'],
  '1:3': ['576x1728', '1184x3552', '2368x7104'],
};
const TIERS = ['1k', '2k', '4k'];
const MAX_FILE_BYTES = 30 * 1024 * 1024;
const MAX_BODY_BYTES = 64 * 1024 * 1024;
const TASK_ID = /^[a-z\d_-]{1,128}$/i;
const isMetasoImageRoute = route => route?.transport === TRANSPORT;
const getKey = () => String(process.env[API_KEY_ENV] || '').trim();
const hasMetasoImageKey = () => /^[\x21-\x7e]+$/.test(getKey());
const isMetasoRouteReady = route => hasMetasoImageKey() &&
  TIERS.every(tier => (route.sizeOverrides?.[tier]?.pointCost ?? route.pointCost) > 0);
const inputError = message => Object.assign(new Error(message), { status: 400 });

function normalizeReference(value) {
  if (typeof value !== 'string' || !value.trim()) throw inputError('MiniMax H3 参考图格式无效');
  const reference = value.trim();
  if (isPublicImageUrl(reference)) return reference;
  const match = /^data:image\/(png|jpe?g|webp);base64,([a-z\d+/]+={0,2})$/i.exec(reference);
  if (!match) throw inputError('MiniMax H3 参考图须为公开图片链接或 PNG、JPEG、WebP 文件');
  if (Buffer.byteLength(match[2], 'base64') > MAX_FILE_BYTES) throw inputError('MiniMax H3 单张参考图最多 30 MiB');
  const mime = match[1].toLowerCase().replace(/^jpg$/, 'jpeg');
  return `data:image/${mime};base64,${match[2]}`;
}

function buildMetasoImageInput(body) {
  const prompt = String(body.prompt || '').replace(/\s+--ar\s+\d+(?:\.\d+)?:\d+(?:\.\d+)?\s*$/i, '').trim();
  if (!prompt || [...prompt].length > 2000) throw inputError('MiniMax H3 提示词须为 1–2000 字');
  if (Number(body.n ?? 1) !== 1) throw inputError('MiniMax H3 每个任务只能生成一张图片');
  if (body.mask) throw inputError('MiniMax H3 不支持蒙版编辑');
  const tier = String(body.image_size || body.imageSize || body.size || '1k').trim().toLowerCase();
  const tierIndex = TIERS.indexOf(tier);
  if (tierIndex < 0) throw inputError('MiniMax H3 分辨率须为 1K、2K 或 4K');
  const ratio = String(body.aspect_ratio || body.aspectRatio || '1:1').trim().toLowerCase();
  const aspectRatio = ['smart', 'auto'].includes(ratio) ? '1:1' : ratio;
  if (!Object.hasOwn(SIZES, aspectRatio)) throw inputError('MiniMax H3 不支持所选画幅比例');
  const references = Array.isArray(body.images) && body.images.length ? body.images
    : Array.isArray(body.image) ? body.image : body.image ? [body.image] : [];
  if (references.length > 3) throw inputError('MiniMax H3 每次最多使用三张参考图');

  const payload = { model: UPSTREAM_MODEL, prompt, size: SIZES[aspectRatio][tierIndex] };
  if (references.length) payload.images = references.map(value => ({ image_url: normalizeReference(value) }));
  if (payload.images && Buffer.byteLength(JSON.stringify(payload)) > MAX_BODY_BYTES) {
    throw inputError('MiniMax H3 请求体最多 64 MiB，请缩小参考图');
  }
  return { payload, tier, aspectRatio };
}

const HTTP_ERRORS = {
  400: '秘塔未接受生图参数',
  401: '秘塔 H3 API Key 无效，请联系管理员',
  402: '秘塔生图额度已用完，请联系管理员',
  403: '秘塔拒绝了访问，请检查账号权限和 IP 白名单',
  404: '秘塔生图任务不存在',
  409: '秘塔任务的重试参数已变更',
  422: '秘塔未接受图片或请求大小',
  429: '秘塔生图并发已满，请稍后重试',
};

async function requestMetaso(path, { body, idempotencyKey, signal } = {}) {
  if (!hasMetasoImageKey()) throw Object.assign(new Error('秘塔 H3 服务端密钥尚未配置'), { status: 503 });
  const timeout = AbortSignal.timeout(30000);
  const response = await fetch(`${ORIGIN}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${getKey()}`,
      ...(body ? { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey } : {}),
    },
    body,
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error(HTTP_ERRORS[response.status] || '秘塔生图服务暂不可用'), { status: response.status });
  }
  return response.json();
}

async function submitMetasoImage(payload, jobId, signal) {
  // Durable job IDs contain 128 random bits. Use the same UUID for every retry.
  const [, a, b, c, d, e] = /^job-([a-f\d]{8})([a-f\d]{4})([a-f\d]{4})([a-f\d]{4})([a-f\d]{12})$/.exec(jobId);
  const idempotencyKey = `${a}-${b}-4${c.slice(1)}-8${d.slice(1)}-${e}`;
  const body = JSON.stringify(payload);
  let transientRetries = 0;
  for (const wait of [1000, 2000, 4000, 8000, 10000, 10000, 10000, 10000, null]) {
    try {
      const { task_id: taskId } = await requestMetaso(GENERATE_PATH, { body, idempotencyKey, signal });
      if (typeof taskId !== 'string' || !TASK_ID.test(taskId)) throw new Error('秘塔未返回有效的任务编号');
      return taskId;
    } catch (error) {
      if (wait === null || signal?.aborted) throw error;
      if (error.status !== 429 && ((error.status && error.status < 500) || transientRetries++ >= 1)) throw error;
      await delay(wait, undefined, { signal });
    }
  }
}

async function pollMetasoImage(taskId, signal) {
  if (typeof taskId !== 'string' || !TASK_ID.test(taskId)) return { status: 'failed', error: '秘塔任务编号无效' };
  let task;
  try {
    ({ task } = await requestMetaso(TASK_PATH.replace('{taskId}', taskId), { signal }));
  } catch (error) {
    if (!hasMetasoImageKey() || (error.status >= 400 && error.status < 500 && error.status !== 429)) {
      return { status: 'failed', error: error.message, httpStatus: error.status };
    }
    throw error;
  }
  switch (task?.status) {
    case 'queued': return { status: 'queued' };
    case 'running': return { status: 'processing' };
    case 'failed': return { status: 'failed', error: String(task.error_message || '秘塔图片生成失败').slice(0, 500) };
    case 'succeeded': {
      const url = task.content?.url;
      return isPublicImageUrl(url) ? { status: 'succeeded', results: [url] }
        : { status: 'failed', error: '秘塔未返回可用的图片地址' };
    }
    default: throw new Error('秘塔返回了无法识别的任务状态');
  }
}

module.exports = {
  MODEL_ID, UPSTREAM_MODEL, TRANSPORT, ORIGIN, GENERATE_PATH, TASK_PATH, API_KEY_ENV,
  hasMetasoImageKey, isMetasoImageRoute, isMetasoRouteReady, buildMetasoImageInput, submitMetasoImage, pollMetasoImage,
};
