const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
sharp.cache(false);

test('native inline images become one readable original and preview without exposing base64 paths', async t => {
  const root = await fs.mkdtemp(path.join(process.env.IMAGE_JOB_TEST_ROOT || os.tmpdir(), 'native-image-results-'));
  for (const key of Object.keys(process.env).filter(key => key.startsWith('MYSQL_'))) process.env[key] = '';
  process.env.AUTH_STORE_FILE = path.join(root, 'auth.json');
  process.env.BILLING_FILE_PATH = path.join(root, 'billing.json');
  process.env.IMAGE_JOB_STORAGE_ROOT = root;
  process.env.IMAGE_JOB_POLL_INTERVAL_MS = '10';
  let providerResult, upstreamCalls = 0;
  const upstreamBodies = [];
  const upstreamAuthorizations = [];
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    upstreamBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    upstreamAuthorizations.push(req.headers.authorization);
    upstreamCalls++;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(providerResult));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const route = { id: 'native-test', label: 'native test', modelFamily: 'nano-banana-3', transport: 'gemini-native', mode: 'sync',
    baseUrl: `http://127.0.0.1:${upstream.address().port}`, generatePath: '/native/{model}',
    upstreamModel: 'native-test', apiKey: 'test-key', pointCost: 3, line: 'directapi',
    sizeOverrides: { '8k': { pointCost: 10 } }, isActive: true };
  const routes = require('./imageRouteStore.cjs');
  routes.getImageRouteById = async () => route;
  routes.getImageRouteCatalog = async () => ({ defaultRouteId: route.id, routes: [route] });
  const records = new Map(), recordStore = require('./generationRecordStore.cjs');
  recordStore.createGenerationRecord = async value => {
    const record = { ...value, id: `rec-${records.size}` }; records.set(record.id, record); return record;
  };
  recordStore.attachTaskToGenerationRecord = async (id, taskId) => Object.assign(records.get(id), { taskId });
  recordStore.completeGenerationRecord = async (id, value) => Object.assign(records.get(id), value);
  const auth = require('./authStore.cjs'), billing = require('./billingStore.cjs');
  const assetsModule = require('./imageJobAssets.cjs');
  const factory = assetsModule.createImageJobAssets;
  let assets;
  assetsModule.createImageJobAssets = options => (assets = factory(options));
  const app = require('./server.cjs');
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await app.imageJobService?.stop();
    await assets.drain();
    server.closeAllConnections();
    upstream.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => upstream.close(resolve));
    assetsModule.createImageJobAssets = factory;
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 });
  });
  const registration = await auth.registerWithPassword({ email: 'native-owner@example.com', password: 'native-pass-123' });
  const login = await auth.loginWithPassword({ email: registration.user.email, password: 'native-pass-123' });
  const account = await billing.ensureAccountForUser(registration.user);
  await billing.rechargeAccount(account.accountId, 50);
  const request = (url, options = {}) => fetch(`http://127.0.0.1:${server.address().port}${url}`, {
    headers: { 'content-type': 'application/json', 'x-auth-session': login.sessionToken }, ...options,
  });
  const poll = async (id, ready) => {
    for (let i = 0; i < 250; i++) {
      const state = await (await request(`/api/task/${id}`)).json();
      if (ready(state)) return state;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('native result did not settle');
  };
  for (const variant of ['jpeg', 'png', 'webp', 'wrapped-jpeg']) await t.test(variant, async () => {
    const format = variant === 'wrapped-jpeg' ? 'jpeg' : variant;
    const buffer = await sharp({ create: { width: 16, height: 9, channels: 3, background: '#334455' } })[format]().toBuffer();
    const base64 = buffer.toString('base64');
    const data = variant === 'wrapped-jpeg' ? base64.match(/.{1,60}/g).join('\n') : base64;
    const part = format === 'webp' ? { inline_data: { mime_type: `image/${format}`, data } }
      : { inlineData: { mimeType: variant === 'wrapped-jpeg' ? 'image/jpg' : `image/${format}`, data } };
    providerResult = { candidates: [{ content: { parts: [part] } }] };
    const ack = await request('/api/gemini/generate', { method: 'POST', body: JSON.stringify({
      routeId: route.id, model: 'native-test', prompt: 'a pavilion', image_size: '4K', aspect_ratio: '16:9',
      asyncTask: true, clientRequestId: `native-${variant}`, clientLiveTaskIds: [`node-${variant}`],
    }) });
    assert.equal(ack.status, 202);
    const receipt = await ack.json();
    const done = await poll(receipt.task_id, state => ['succeeded', 'failed'].includes(state.status));
    assert.equal(done.status, 'succeeded');
    assert.equal(done.storage_status, 'saved', done.storage_error);
    assert.equal(done.images.length, 1, 'one provider image must not become two outputs');
    assert.match(done.images[0], /^\/api\/image-job-(?:assets|relay)\//);
    assert.equal(JSON.stringify(done).includes(base64), false, 'base64 is never a public URL or persisted payload');
    const original = await request(done.images[0]);
    assert.equal(original.status, 200);
    assert.match(original.headers.get('content-type'), new RegExp(`^image/${format}`));
    assert.deepEqual(Buffer.from(await original.arrayBuffer()), buffer);
    const withPreview = await poll(receipt.task_id, state => !!state.preview_url);
    const preview = await request(withPreview.preview_url);
    assert.equal(preview.status, 200);
    assert.equal((await sharp(Buffer.from(await preview.arrayBuffer())).metadata()).format, 'webp');
    assert.equal(records.get(`rec-${records.size - 1}`).resultUrls.length, 1);
  });
  await t.test('Nano Banana 3 forwards advanced image settings and stores every returned layer', async () => {
    const first = await sharp({ create: { width: 16, height: 9, channels: 4, background: { r: 30, g: 80, b: 120, alpha: 0.5 } } }).png().toBuffer();
    const second = await sharp({ create: { width: 16, height: 9, channels: 4, background: { r: 120, g: 80, b: 30, alpha: 0.5 } } }).png().toBuffer();
    providerResult = { candidates: [{ content: { parts: [
      { inlineData: { mimeType: 'image/png', data: first.toString('base64') } },
      { inlineData: { mimeType: 'image/png', data: second.toString('base64') } },
    ] } }] };
    const pointsBeforeLayers = (await billing.getAccountSummary(account.accountId)).points;
    const ack = await request('/api/gemini/generate', { method: 'POST', body: JSON.stringify({
      routeId: route.id, model: 'gemini-nano-banana-3', modelId: 'nano-banana-3',
      prompt: 'layered product image', image_size: '4K', aspect_ratio: '16:9',
      image_background: 'TRANSPARENT', thinking_level: 'HIGH', layers: true,
      contents: [{ role: 'user', parts: [
        { text: 'layered product image' },
        { inlineData: { mimeType: 'image/png', data: first.toString('base64') } },
      ] }],
      strict_native_config: true, asyncTask: true, clientRequestId: 'nano3-layered',
    }) });
    assert.equal(ack.status, 202);
    const receipt = await ack.json();
    const done = await poll(receipt.task_id, state => ['succeeded', 'failed'].includes(state.status));
    assert.equal(pointsBeforeLayers - (await billing.getAccountSummary(account.accountId)).points, 6,
      '4K base cost plus 3 points per layered image');
    assert.equal(done.status, 'succeeded');
    assert.equal(done.images.length, 2);
    const body = upstreamBodies.at(-1);
    assert.equal(body.generationConfig.imageConfig.imageSize, '4K');
    assert.equal(body.generationConfig.imageConfig.background, 'TRANSPARENT');
    assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, 'HIGH');
    assert.equal(body.layers, true);
    assert.equal(body.contents[0].parts[1].inlineData.data, first.toString('base64'));

    providerResult = { candidates: [{ content: { parts: [
      { inlineData: { mimeType: 'image/png', data: first.toString('base64') } },
    ] } }] };
    const eightK = await request('/api/gemini/generate', { method: 'POST', body: JSON.stringify({
      routeId: route.id, model: 'gemini-nano-banana-3', modelId: 'nano-banana-3',
      prompt: '8K image', image_size: '8K', aspect_ratio: '16:9',
      strict_native_config: true, asyncTask: true, clientRequestId: 'nano3-8k',
    }) });
    assert.equal(eightK.status, 202);
    const eightKReceipt = await eightK.json();
    const eightKDone = await poll(eightKReceipt.task_id, state => ['succeeded', 'failed'].includes(state.status));
    assert.equal(eightKDone.status, 'succeeded');
    assert.equal(upstreamBodies.at(-1).generationConfig.imageConfig.imageSize, '8K');

    const invalidLayers = await request('/api/gemini/generate', { method: 'POST', body: JSON.stringify({
      routeId: route.id, model: 'gemini-nano-banana-3', modelId: 'nano-banana-3',
      prompt: 'invalid 8K layers', image_size: '8K', layers: true,
      contents: [{ role: 'user', parts: [
        { text: 'invalid 8K layers' },
        { inlineData: { mimeType: 'image/png', data: first.toString('base64') } },
      ] }],
      strict_native_config: true, asyncTask: true, clientRequestId: 'nano3-invalid-layers',
    }) });
    assert.equal(invalidLayers.status, 400);
    assert.match((await invalidLayers.json()).error, /8K 不支持分层输出/);

    const invalidBackground = await request('/api/gemini/generate', { method: 'POST', body: JSON.stringify({
      routeId: route.id, model: 'gemini-nano-banana-3', modelId: 'nano-banana-3',
      prompt: 'invalid background', image_size: '2K', image_background: 'BLUE',
      asyncTask: true, clientRequestId: 'nano3-invalid-background',
    }) });
    assert.equal(invalidBackground.status, 400);
    assert.match((await invalidBackground.json()).error, /背景模式/);

    route.id = 'nano-banana-3-routek';
    route.line = 'routek';
    route.baseUrl = `http://127.0.0.1:${upstream.address().port}`;
    route.generatePath = '/native/{model}';
    route.upstreamModel = 'gemini-nano-banana-3';
    route.apiKeyEnv = 'Nanobanana3_routek';
    route.sizeOverrides = {
      '1k': { pointCost: 4 }, '2k': { pointCost: 4.5 }, '4k': { pointCost: 5 }, '8k': { pointCost: 8 },
    };
    providerResult = { candidates: [{ content: { parts: [
      { inlineData: { mimeType: 'image/png', data: first.toString('base64') } },
      { inlineData: { mimeType: 'image/png', data: second.toString('base64') } },
    ] } }] };
    const pointsBeforeRouteK = (await billing.getAccountSummary(account.accountId)).points;
    const routeK = await request('/api/gemini/generate', { method: 'POST', body: JSON.stringify({
      routeId: route.id, model: 'gemini-nano-banana-3', modelId: 'nano-banana-3',
      prompt: 'layered RouteK image', image_size: '2K', aspect_ratio: '1:1',
      image_background: 'TRANSPARENT', thinking_level: 'MINIMAL', layers: true, google_search: true,
      contents: [{ role: 'user', parts: [
        { text: 'layered RouteK image' },
        { inlineData: { mimeType: 'image/png', data: first.toString('base64') } },
      ] }],
      strict_native_config: true, asyncTask: true, clientRequestId: 'nano3-routek-layered',
    }) });
    assert.equal(routeK.status, 202);
    const routeKReceipt = await routeK.json();
    const routeKDone = await poll(routeKReceipt.task_id, state => ['succeeded', 'failed'].includes(state.status));
    assert.equal(routeKDone.status, 'succeeded');
    assert.equal(pointsBeforeRouteK - (await billing.getAccountSummary(account.accountId)).points, 4.5);
    const routeKBody = upstreamBodies.at(-1);
    assert.deepEqual(routeKBody.generationConfig.imageConfig.imageOutputOptions, { mimeType: 'image/png' });
    assert.equal(routeKBody.generationConfig.imageConfig.background, undefined);
    assert.equal(routeKBody.generationConfig.thinkingConfig.thinkingLevel, 'MINIMAL');
    assert.equal(routeKBody.layers, undefined);
    assert.deepEqual(routeKBody.tools, [{ googleSearch: {} }]);
    assert.equal(routeKBody.contents[0].parts[0].inlineData.data, first.toString('base64'));
    assert.match(routeKBody.contents[0].parts[1].text, /layered RouteK image/);
    assert.match(routeKBody.contents[0].parts[1].text, /背景必须透明/);
    assert.match(routeKBody.contents[0].parts[1].text, /透明/);

    const transparentRouteK = await request('/api/gemini/generate', { method: 'POST', body: JSON.stringify({
      routeId: route.id, model: 'gemini-nano-banana-3', modelId: 'nano-banana-3',
      prompt: 'transparent RouteK image', image_size: '1K', aspect_ratio: '1:1',
      image_background: 'TRANSPARENT', thinking_level: 'MEDIUM',
      contents: [{ role: 'user', parts: [{ text: 'transparent RouteK image' }] }],
      strict_native_config: true, asyncTask: true, clientRequestId: 'nano3-routek-transparent',
    }) });
    assert.equal(transparentRouteK.status, 202);
    const transparentReceipt = await transparentRouteK.json();
    const transparentDone = await poll(transparentReceipt.task_id, state => ['succeeded', 'failed'].includes(state.status));
    assert.equal(transparentDone.status, 'succeeded');
    const transparentBody = upstreamBodies.at(-1);
    assert.deepEqual(transparentBody.generationConfig.imageConfig.imageOutputOptions, { mimeType: 'image/png' });
    assert.equal(transparentBody.generationConfig.imageConfig.background, undefined);
    assert.match(transparentBody.contents[0].parts[0].text, /背景必须透明/);

    route.id = 'nano-banana-3-mouxi-official';
    route.line = 'mouxi-official';
    route.baseUrl = `http://127.0.0.1:${upstream.address().port}`;
    route.generatePath = '/nano-banana/v1beta/models/{model}:generateContent';
    route.upstreamModel = 'nano-banana-3';
    route.apiKeyEnv = 'Nanobanana3_mouxi';
    delete route.apiKey;
    route.sizeOverrides = {
      '1k': { pointCost: 5 }, '2k': { pointCost: 6 }, '4k': { pointCost: 8 }, '8k': { pointCost: 10 },
    };
    process.env.Nanobanana3_mouxi = 'mouxi-test-key';
    const pointsBeforeMouxi = (await billing.getAccountSummary(account.accountId)).points;
    const official = await request('/api/gemini/generate', { method: 'POST', body: JSON.stringify({
      routeId: route.id, model: 'nano-banana-3', modelId: 'nano-banana-3',
      prompt: 'official layered search image', image_size: '2K', aspect_ratio: '1:1',
      image_background: 'TRANSPARENT', thinking_level: 'LOW', layers: true, google_search: true,
      contents: [{ role: 'user', parts: [
        { text: 'official layered search image' },
        { inlineData: { mimeType: 'image/png', data: first.toString('base64') } },
      ] }],
      strict_native_config: true, asyncTask: true, clientRequestId: 'nano3-mouxi-official',
    }) });
    assert.equal(official.status, 202, await official.clone().text());
    const officialReceipt = await official.json();
    const officialDone = await poll(officialReceipt.task_id, state => ['succeeded', 'failed'].includes(state.status));
    assert.equal(officialDone.status, 'succeeded');
    assert.equal(officialDone.images.length, 2);
    assert.equal(pointsBeforeMouxi - (await billing.getAccountSummary(account.accountId)).points, 6);
    const officialBody = upstreamBodies.at(-1);
    assert.equal(upstreamAuthorizations.at(-1), 'Bearer mouxi-test-key');
    assert.equal(officialBody.generationConfig.thinkingConfig.thinkingLevel, 'minimal');
    assert.deepEqual(officialBody.tools, [{ googleSearch: {} }]);
    assert.equal(officialBody.transparentBackground, true);
    assert.equal(officialBody.background, 'transparent');
    assert.equal(officialBody.layer_decomposition, true);
    assert.deepEqual(officialBody.layer_decomposition_options, {});
    assert.equal(officialBody.layers, undefined);
    assert.equal(officialBody.generationConfig.imageConfig.background, undefined);
  });
  assert.equal(upstreamCalls, 9);
  assert.equal((await billing.getAccountSummary(account.accountId)).points, 7.5);
});
