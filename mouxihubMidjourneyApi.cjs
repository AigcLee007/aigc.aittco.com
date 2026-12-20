const { normalizeMidjourneyImageRequest } = require('./midjourneyImagePolicy.cjs');
const ROUTE_ID = 'midjourney-v8.2-mouxihub-fast';
const isMouxihubMidjourneyRoute = route => route?.id === ROUTE_ID;
const { getMidjourneyApiKey, isMidjourneyRouteReady, submitMidjourneyImage, pollMidjourneyImage } = require('./midjourneyImageApi.cjs');

const inputError = message => Object.assign(new Error(message), { status: 400 });

function buildMidjourneyInput(body) {
  const normalized = normalizeMidjourneyImageRequest(body);
  const references = normalized.images || (normalized.image ? [normalized.image] : []);
  const base64Array = [];
  const referenceUrls = [];
  for (const reference of references) {
    if (reference.startsWith('data:')) {
      base64Array.push(reference);
    } else {
      let url;
      try { url = new URL(reference); } catch { throw inputError('Midjourney 参考图 URL 无效'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw inputError('Midjourney 参考图 URL 无效');
      referenceUrls.push(url.href);
    }
  }
  const rawPrompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  const ratioPattern = /(?:^|\s)--(?:ar|aspect)(?:\s+|=)(\d+:\d+)(?=\s|$)/gi;
  const ratio = normalized.size;
  const prompt = rawPrompt
    .replace(ratioPattern, ' ')
    .replace(/(?:^|\s)--(?:v|version|niji)(?:\s+(?!--)\S+|=\S+)?(?=\s|$)/gi, ' ')
    .replace(/(?:^|\s)--(?:fast|relax|turbo)(?=\s|$)/gi, ' ')
    .trim();
  if (!prompt) throw inputError('请输入图片提示词');
  return { aspectRatio: ratio, payload: { prompt: [...referenceUrls, prompt, `--ar ${ratio} --v 8.2`].join(' '), base64Array } };
}

module.exports = { ROUTE_ID, isMouxihubMidjourneyRoute, getMidjourneyApiKey, isMidjourneyRouteReady, buildMidjourneyInput, submitMidjourneyImage, pollMidjourneyImage };
