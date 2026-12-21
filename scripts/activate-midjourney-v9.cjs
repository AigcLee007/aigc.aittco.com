const mj = require('../midjourneyV9.cjs');
const { closePool, isMySqlConfigured } = require('../db.cjs');
const model = {
  id: mj.MODEL, label: 'Midjourney V9', description: '每组 4 张，支持 5 张参考图、HD 及单图操作',
  modelFamily: mj.MODEL, routeFamily: mj.MODEL, requestModel: mj.MODEL, selectorCost: 16,
  iconKind: 'layers', panelLayout: 'default', sizeBehavior: 'passthrough', defaultSize: '1k',
  sizeOptions: ['1k'], extraAspectRatios: ['4:5','9:21'], showSizeSelector: false,
  supportsCustomRatio: false, isActive: true, isDefaultModel: false, sortOrder: 9,
};
const route = {
  id: mj.ROUTE, label: '稳定线路', line: '稳定线路', modelFamily: mj.MODEL,
  transport: 'openai-image', mode: 'async', baseUrl: 'https://api.osodm.com',
  generatePath: mj.PATH, taskPath: mj.TASK, upstreamModel: 'Midjourney-全系列',
  pointCost: 16, mj9Prices: {}, supportedQualities: ['auto'], resultKind: 'url',
  sortOrder: 100, isDefaultRoute: true, isActive: true, allowUserApiKeyWithoutLogin: false,
};

// Manual import only. An administrator's existing rows (including disabled rows) always win.
async function activate({ apply = false, env = process.env,
  store = { ...require('../imageModelStore.cjs'), ...require('../imageRouteStore.cjs') } } = {}) {
  const existingModel = await store.getImageModelById(model.id, {includeInactive:true});
  const existingRoute = await store.getImageRouteById(route.id, {includeInactive:true});
  const result = { model:existingModel?'existing':'would-create', route:existingRoute?'existing':'would-create' };
  let credentials = {};
  if (!existingRoute) {
    if (env.MIDJOURNEY_V9_API_KEY?.trim()) credentials.apiKeyEnv = 'MIDJOURNEY_V9_API_KEY';
    else {
      const stable = await store.getImageRouteById('midjourney-v8.2-osodm-wending',{includeInactive:true,includeSecrets:true});
      if (stable?.baseUrl === route.baseUrl) {
        if (stable.apiKey?.trim()) credentials.apiKey = stable.apiKey;
        else if (stable.apiKeyEnv && env[stable.apiKeyEnv]?.trim()) credentials.apiKeyEnv = stable.apiKeyEnv;
      }
    }
    result.keyReady = !!(credentials.apiKey || credentials.apiKeyEnv);
    if (apply && !result.keyReady) throw new Error('请先配置 MIDJOURNEY_V9_API_KEY 或 V8.2 稳定线路的密钥');
  }
  if (apply && !existingModel) {
    await store.createManagedImageModel(model);
    result.model = 'created';
  }
  if (apply && !existingRoute) {
    await store.createManagedImageRoute({...route,...credentials});
    result.route = 'created';
  }
  return result;
}
if (require.main === module) {
  (async () => {
    if (!isMySqlConfigured()) throw new Error('请在已配置 MySQL 的 app 容器内运行');
    if (process.argv.slice(2).some(arg=>arg!=='--apply')) throw new Error('仅支持 --apply 参数');
    console.log(await activate({apply:process.argv.includes('--apply')}));
  })().catch(error=>{console.error(error.message); process.exitCode=1;}).finally(()=>closePool());
}
module.exports = {activate,model,route};
