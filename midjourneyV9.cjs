const crypto = require('node:crypto');
const { MODEL_ID: V82_GROUP, RATIOS, UPSTREAM_MODEL, normalizeMidjourneyImageRequest } = require('./midjourneyImagePolicy.cjs');
const MODEL = 'midjourney-v9';
const ROUTE = 'midjourney-v9-osodm-wending';
const PATH = '/v1/images/midjourney/generations';
const TASK = '/v1/images/midjourney/tasks/{taskId}';
const names = {
  imagine: '标准生成', hd: 'HD 生成', extract: '单图提取', subtle: '4K 保真放大', creative: '4K 创意放大',
  variation: '普通变体', low_variation: '弱变体', high_variation: '强变体', reroll: '重新生成',
};
const groupActions = ['extract','variation','low_variation','high_variation','reroll'];
const modes = ['subtle','creative'];
const invalid = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
function prices(value) {
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return {}; } }
  const out = {};
  for (const k of Object.keys(names)) {
    const n = Number(value?.[k]);
    if (k !== 'imagine' && Number.isFinite(n) && n > 0 && n <= 99999999) out[k] = Math.round(n * 10) / 10;
  }
  return out;
}
function cost(route, action) {
  const points = action === 'imagine' ? route.pointCost : prices(route.mj9Prices)[action];
  if (!(points > 0)) invalid('该操作尚未配置积分，暂未开放');
  return Number(points);
}
function initial(body, route) {
  if ((body.version != null && body.version !== '9') || body.operation || body.task_id || body.niji_version ||
      (body.hd != null && typeof body.hd !== 'boolean')) invalid('Midjourney V9 生成参数无效');
  if (/(?:^|\s)--(?:4k|v|version|niji|hd)(?=\s|=|$)/i.test(body.prompt)) invalid('请通过 V9 面板选择高清模式，不要在提示词中填写版本或高清参数');
  const ratio = String(body.aspect_ratio || body.aspectRatio || '1:1').trim();
  if (![...RATIOS, '9:21', 'auto'].includes(ratio)) invalid('Midjourney V9 不支持该比例');
  const hd = body.hd === true;
  const action = hd ? 'hd' : 'imagine';
  // Reuse only the shared reference, quality and input validation contract.
  const payload = normalizeMidjourneyImageRequest({ ...body, aspect_ratio:'1:1', hd:false });
  return { action, hd, size:'1K', count:4, points:cost(route,action), payload:{ ...payload, size:ratio, version:'9', hd } };
}
function actions(parent) {
  if (parent.action === 'extract') return modes;
  return ['imagine','hd','variation','high_variation','low_variation','reroll'].includes(parent.action) ? groupActions : [];
}
function follow(parent, action, index, route) {
  if (!parent.upstream || !actions(parent).includes(action) || !Number.isInteger(index) ||
      index < 1 || index > Math.min(parent.count,4)) invalid('当前图片不支持此操作');
  const four = modes.includes(action);
  const extract = action === 'extract';
  const payload = { model:UPSTREAM_MODEL, operation:four ? 'upscale_4k' : extract ? 'upscale' : action, task_id:parent.upstream, n:1 };
  if (four) payload.mode = action;
  else if (action !== 'reroll') payload.index = index;
  return { action, hd:parent.hd, points:cost(route,action), payload,
    size:four ? '4K' : extract && parent.hd ? '2K' : '1K', count:four || extract ? 1 : 4 };
}
const stamp = key => crypto.createHash('sha256').update(key).digest('hex');
function validateRoute(route) {
  if (!route || route.id !== ROUTE || route.modelFamily !== MODEL || route.baseUrl !== 'https://api.osodm.com' ||
      route.transport !== 'openai-image' || route.generatePath !== PATH || route.taskPath !== TASK || route.mode !== 'async' ||
      route.allowUserApiKeyWithoutLogin) invalid('V9 稳定线路未启用或配置错误');
}
// Both clients sort the public catalog again. Use display ranks for this response
// only when the stored order needs adjusting. Keep managed sort values intact.
function orderForDisplay(models) {
  const v9 = models.find(model => model.id === MODEL);
  if (!v9) return models;
  const anchor = models.find(model => model.id === V82_GROUP) ||
    models.find(model => model.id === 'midjourney-v8.2');
  if (!anchor) return models;
  const ordered = models.filter(model => model !== v9);
  const index = ordered.indexOf(anchor);
  const previous = ordered[index - 1];
  if (!previous || previous.sortOrder < anchor.sortOrder) {
    const sortOrder = (!previous || previous.sortOrder < v9.sortOrder) && v9.sortOrder < anchor.sortOrder
      ? v9.sortOrder : anchor.sortOrder - 0.5;
    ordered.splice(index, 0, {...v9, sortOrder});
    return ordered;
  }
  // Equal admin ranks leave no numeric gap before V8.2.
  ordered.splice(index, 0, v9);
  return ordered.map((model, sortOrder) => ({...model, sortOrder}));
}
function available(route) {
  try { validateRoute(route); } catch { return false; }
  return route.isActive !== false && route.pointCost > 0 &&
    Boolean(route.hasApiKey || route.apiKey || (route.apiKeyEnv && process.env[route.apiKeyEnv]?.trim()));
}
async function request(route, key, signal, payload, upstream) {
  validateRoute(route);
  const url = route.baseUrl + (payload ? PATH : TASK.replace('{taskId}',encodeURIComponent(upstream)));
  const response = await fetch(url, {method:payload?'POST':'GET', redirect:'error', signal,
    headers:{Authorization:key,'Content-Type':'application/json'}, ...(payload?{body:JSON.stringify(payload)}:{})});
  if (!response.ok) {
    if (!payload && (response.status >= 500 || [408,429].includes(response.status))) throw new Error('V9 查询暂不可用');
    return {status:'failed',error:response.status===404 ? '上游任务不存在或已过期' : 'V9 上游请求失败 HTTP '+response.status};
  }
  const data = await response.json();
  const status = String(data?.status || '').toUpperCase();
  if (['FAILED','FAILURE','CANCELED','CANCELLED','ERROR'].includes(status) || data.error) {
    const message = data.error?.message || data.error || data.failure_reason || 'V9 任务失败';
    return {status:'failed',error:String(message).split(key.replace(/^Bearer /i,'')).join('[隐藏]').slice(0,300)};
  }
  if (payload) {
    const id = data.task_id || data.id || data.taskId || data.result?.task_id;
    if (typeof id !== 'string' || !/^[\w-]{1,200}$/.test(id)) invalid('V9 上游未返回有效任务 ID，请核实上游记录');
    return {upstream:id};
  }
  if (['SUCCESS','SUCCEEDED','COMPLETED'].includes(status)) {
    const images = data.result?.data || data.data;
    if (!Array.isArray(images) || !images.length || images.some(x=>!/^https:\/\//i.test(x?.url))) return {status:'failed',error:'V9 图片结果不完整'};
    return {status:'success',results:images.map(x=>x.url)};
  }
  return {status:'processing',progress:data.progress};
}
module.exports = { MODEL, ROUTE, PATH, TASK, names, prices, initial, actions, follow, cost, stamp, validateRoute, available, orderForDisplay, request };
