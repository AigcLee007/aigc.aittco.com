const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const clientSource = fs.readFileSync('public/classic-app/image-job-client.js', 'utf8');
const bridgeSource = fs.readFileSync('public/classic-app/unified-bridge.js', 'utf8');
function client(fetch, extra = {}) {
  const scope = { fetch, AbortController, setTimeout, clearTimeout, crypto: { randomUUID: () => 'stable' }, ...extra };
  vm.runInNewContext(clientSource, scope);
  return scope.ClassicImageJobs;
}
test('VIP admission recovers a lost acknowledgement without repeating a paid request', async () => {
  const calls = [];
  const api = client(async (url, options) => {
    calls.push({ url, options });
    if (options.method === 'POST') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify({ task_id: 'job-existing', status: 'succeeded', images: ['/image.png'] }));
  });
  assert.equal((await api.submit('/api/edit', { prompt: 'same' }, {}, 'stable')).task_id, 'job-existing');
  assert.equal(calls.filter(call => call.options.method === 'POST').length, 1);
  assert.equal(calls[1].url, '/api/image-jobs/request/stable');
});
test('VIP safely retries the identical body after confirmed missing admission', async () => {
  const calls = [];
  const api = client(async (url, options) => {
    calls.push({ url, options });
    if (calls.length === 1) throw new TypeError('Failed to fetch');
    if (calls.length === 2) return new Response('{}', { status: 404 });
    return new Response('{"task_id":"job-new"}', { status: 202 });
  });
  assert.equal((await api.submit('/api/gemini/generate', { prompt: 'same' }, {}, 'stable')).task_id, 'job-new');
  assert.equal(calls[0].options.body, calls[2].options.body);
});

test('VIP personal queue refusal is shown without retry or lookup', async () => {
  const calls = [];
  const api = client(async (url, options) => {
    calls.push({url, options});
    return new Response('{"error":"请等待部分完成","code":"USER_QUEUE_FULL"}', {status:429});
  });
  await assert.rejects(api.submit('/api/generate', {}, {}, 'full'), error=>error.status===429&&error.code==='USER_QUEUE_FULL');
  assert.equal(calls.length,1);
});
test('VIP reload recovers a never-admitted request from IndexedDB with the same payload', async () => {
  const { indexedDB } = require('fake-indexeddb');
  const extra = { indexedDB, classicImageJobOwner: 'vip-reload-owner', localStorage: { getItem: () => 'vip-reload-session' } };
  const header = { 'X-Auth-Session': 'vip-reload-session' };
  const original = client(async () => { throw new TypeError('Failed to fetch'); }, extra);
  const payload = { uiMode: 'classic', prompt: 'reference', images: ['data:image/png;base64,AA=='] };
  assert.equal((await original.submit('/api/edit', payload, header, 'vip-reload-req', extra.classicImageJobOwner)).connection_status, 'recovering');
  const calls = [];
  const reloaded = client(async (url, options) => {
    calls.push({ url, options });
    if (url.includes('/image-jobs/request/')) return new Response('{}', { status: 404 });
    if (url.includes('/auth/session')) return new Response(JSON.stringify({ user: { userId: extra.classicImageJobOwner } }));
    return new Response('{"task_id":"job-reloaded"}', { status: 202 });
  }, extra);
  assert.equal((await reloaded.query('request-vip-reload-req', header, '', extra.classicImageJobOwner)).task_id, 'job-reloaded');
  // The stored request keeps the transfer mode chosen at submission.
  assert.deepEqual(JSON.parse(calls.at(-1).options.body), { storageMode: 'standard', ...payload, asyncTask: true, clientRequestId: 'vip-reload-req' });
});
test('VIP cached owner cannot resend an old upload with a new account session', async () => {
  const { indexedDB } = require('fake-indexeddb');
  const posts = [];
  const api = client(async (url, options) => {
    if (options.method === 'POST') posts.push(options);
    if (url.includes('/auth/session')) return new Response('{"user":{"userId":"vip-owner-B"}}');
    return new Response('{}', { status: 404 });
  }, { indexedDB, classicImageJobOwner: 'vip-owner-A', localStorage: { getItem: () => 'vip-session-B' } });
  await assert.rejects(api.query('request-old', { 'X-Auth-Session': 'vip-session-B' }, '', 'vip-owner-A'), error => error.status === 401);
  assert.equal(posts.length, 0);
});

test('VIP restored upload drops its receipt when the personal queue refuses admission', async () => {
  const { indexedDB } = require('fake-indexeddb');
  const extra = { indexedDB, classicImageJobOwner: 'vip-full-owner', localStorage: { getItem: () => 'vip-full-session' } };
  const headers = { 'X-Auth-Session': 'vip-full-session' };
  const original = client(async () => { throw new TypeError('Failed to fetch'); }, extra);
  await original.submit('/api/generate', { prompt: 'full' }, headers, 'restored-full', extra.classicImageJobOwner);
  let posts=0;
  const restored = client(async (url, options) => {
    if (url.includes('/auth/session')) return new Response('{"user":{"userId":"vip-full-owner"}}');
    if (options.method==='POST') { posts++;return new Response('{"error":"queue full","code":"USER_QUEUE_FULL"}', {status:429}); }
    return new Response('{}', {status:404});
  }, extra);
  await assert.rejects(restored.query('request-restored-full', headers, '', extra.classicImageJobOwner), error=>error.code==='USER_QUEUE_FULL');
  assert.equal((await restored.query('request-restored-full', headers, '', extra.classicImageJobOwner)).connection_status,'unconfirmed');
  assert.equal(posts,1,'removed receipts cannot automatically resend again');
});
function pollHarness(query) {
  const pending = [], failed = [], completed = [], updates = [], history = [], uiSettles = [];
  const tasks = [];
  let session = 'owner-a';
  const scope = {
    window: { ClassicImageJobs: { query }, updateClassicLiveTask: (...args) => updates.push(args), failClassicLiveTask: (...args) => failed.push(args), completeClassicLiveTask: (...args) => {
      completed.push(args);
      const task = tasks.find(item => item.id === args[0]);
      if (task) Object.assign(task, { status: 'success', originalUrl: args[1] });
    } },
    classicLiveTasks: tasks,
    document: { getElementById: () => null }, Date, console: { warn() {} },
    activeTaskPollers: new Map(), remotePendingPollRegistry: new Set(), TASK_POLL_MAX_MS: 1800000,
    historyClearGeneration: 0, historyClearInFlight: false,
    getStoredSessionToken: () => session, isSessionAuthenticated: () => true, buildSessionHeaders: () => ({}),
    buildApiKeyHeaders: () => ({}), CONFIG: { queryUrl: '/api/task/{id}' },
    setTimeout: fn => { pending.push(fn); return pending.length; }, clearTimeout() {},
    getTaskPollDelayMs: () => 5000, canUpdateMainUi: () => false,
    loadedImageCount: 0, completedTasksCount: 0, activeTasksCount: 1,
    checkAllDone: (...args) => uiSettles.push(args),
    appendImageToGrid: (...args) => {
      history.push(args);
      scope.loadedImageCount++; scope.completedTasksCount++; scope.activeTasksCount--;
      scope.checkAllDone(args[1]);
    },
    removePendingTask() {}, removePendingTaskFromGallery() {}, saveToHistory: (...args) => history.push(args),
    extractClassicApiError: (data, fallback) => data.error || data.message || fallback,
    extractImmediateImageUrls: data => data.images || [],
  };
  const start = bridgeSource.indexOf('  pollSingleTask = async function');
  const end = bridgeSource.indexOf('  runGen = async function', start);
  vm.runInNewContext(bridgeSource.slice(start, end), scope);
  return { scope, pending, failed, completed, updates, history, tasks, uiSettles, switchAccount: () => { session = 'owner-b'; } };
}

test('VIP a recovered managed success acknowledgement joins polling instead of completing twice', async () => {
  const h = pollHarness(async () => ({ status: 'succeeded', images: ['/original.png'] }));
  const polled = [];
  Object.assign(h.scope, {
    bridgeAuthState: { user: { userId: 'owner-a' } },
    getCurrentRoute: () => ({}), buildGenerateHeaders: () => ({}),
    shouldUseDirectApiKeyForRoute: () => false,
    savePendingTask() {}, addPendingTaskToGallery() {},
    pollSingleTask: (...args) => polled.push(args),
  });
  Object.assign(h.scope.window.ClassicImageJobs, {
    newId: () => 'same-request',
    request: async () => ({ user: { userId: 'owner-a' } }),
    submit: async () => ({ task_id: 'job-test', status: 'succeeded', images: ['/original.png'] }),
  });
  const start = bridgeSource.indexOf('  submitSingleTask = async function');
  const end = bridgeSource.indexOf('  pollSingleTask = async function', start);
  vm.runInNewContext(bridgeSource.slice(start, end), h.scope);
  await h.scope.submitSingleTask({ prompt: 'same' }, '', '1K', 1, { liveTaskId: 'live-test' });
  assert.equal(h.completed.length, 0);
  assert.equal(polled.length, 1);
});

test('VIP real and synthetic pollers record one completed live card only once', async () => {
  const h = pollHarness(async () => ({ task_id: 'job-test', status: 'succeeded', images: ['/original.png'] }));
  h.tasks.push({ id: 'live-test', taskId: 'job-test', status: 'running' });
  await h.scope.pollSingleTask('job-test', '', '1K', 1, { liveTaskId: 'live-test' });
  await h.scope.pollSingleTask('request-same-request', '', '1K', 1, { liveTaskId: 'live-test' });
  await h.pending.shift()();
  await h.pending.shift()();
  assert.equal(h.history.length, 1);
});

test('VIP background-first completion settles the active run without recording another result', async () => {
  const h = pollHarness(async () => ({ task_id: 'job-test', status: 'succeeded', images: ['/original.png'] }));
  h.scope.canUpdateMainUi = (_token, tracked) => tracked;
  h.tasks.push({ id: 'live-test', taskId: 'job-test', status: 'running' });
  await h.scope.pollSingleTask('request-same-request', '', '1K', 1, { liveTaskId: 'live-test', trackUi: false });
  await h.scope.pollSingleTask('job-test', '', '1K', 1, { liveTaskId: 'live-test', trackUi: true, runToken: 1 });
  await h.pending.shift()();
  await h.pending.shift()();
  assert.equal(h.history.length, 1);
  assert.equal(h.scope.activeTasksCount, 0);
  assert.equal(h.uiSettles.length, 1);
});

test('VIP a tracked run joins an already polling recovery task and settles its counters', async () => {
  const h = pollHarness(async () => ({ task_id: 'job-test', status: 'succeeded', images: ['/original.png'] }));
  h.scope.canUpdateMainUi = (_token, tracked) => tracked;
  h.tasks.push({ id: 'live-test', taskId: 'job-test', status: 'running' });
  await h.scope.pollSingleTask('job-test', '', '1K', 1, { liveTaskId: 'live-test', trackUi: false });
  await h.scope.pollSingleTask('job-test', '', '1K', 1, { liveTaskId: 'live-test', trackUi: true, runToken: 1 });
  assert.equal(h.pending.length, 1);
  await h.pending.shift()();
  assert.equal(h.scope.activeTasksCount, 0);
  assert.equal(h.uiSettles.length, 1);
});

test('VIP a late acknowledgement cannot move an already completed card back to running', () => {
  const task = { id: 'live-test', taskId: 'request-same-request', status: 'success', originalUrl: '/original.png' };
  const scope = { classicLiveTasks: [task], Date, findClassicLiveTaskIndex: () => 0, normalizeClassicLiveTask: value => value, persistClassicLiveTasks() {}, renderClassicLiveTasks() {} };
  const source = fs.readFileSync('public/classic-app/script.js', 'utf8');
  const start = source.indexOf('function promoteClassicLiveTask(');
  const end = source.indexOf('function completeClassicLiveTask(', start);
  vm.runInNewContext(source.slice(start, end), scope);
  scope.promoteClassicLiveTask('live-test', 'job-test', { status: 'running' });
  assert.equal(scope.classicLiveTasks[0].status, 'success');
  assert.equal(scope.classicLiveTasks[0].taskId, 'job-test');
});
test('VIP repeated poll disconnections remain recoverable and eventually receive the preview', async () => {
  let calls = 0;
  const h = pollHarness(async () => { if (++calls <= 6) throw new TypeError('Failed to fetch'); return { status: 'succeeded', images: ['/original.png'], preview_url: '/preview.webp' }; });
  await h.scope.pollSingleTask('job-test', '', '1K', 1);
  for (let i = 0; i < 7; i++) await h.pending.shift()();
  assert.equal(h.failed.length, 0);
  assert.equal(h.completed.length, 1);
  assert.equal(h.completed[0][2].previewUrl, '/preview.webp');
});
test('VIP confirmed backend failure still finishes the card as failed', async () => {
  const h = pollHarness(async () => ({ status: 'failed', error: 'upstream504' }));
  await h.scope.pollSingleTask('job-test', '', '1K', 1);
  await h.pending.shift()();
  assert.equal(h.failed[0][1], 'upstream504');
});
test('VIP settles all four gallery cards and progress slots on a grouped failure', async () => {
  const h = pollHarness(async () => ({ status: 'failed', error: 'provider rejected the request' }));
  const ids = ['live-a', 'live-b', 'live-c', 'live-d'];
  h.scope.canUpdateMainUi = (_token, tracked) => tracked;
  h.scope.activeTasksCount = ids.length;
  h.scope.handleSingleError = () => { h.scope.activeTasksCount--; };
  await h.scope.pollSingleTask('job-many', '', '1080P', 1, { liveTaskIds: ids, expectedCount: ids.length, trackUi: true });
  await h.pending.shift()();
  assert.equal(h.scope.activeTasksCount, 0);
  assert.deepEqual(h.failed.map(([id]) => id), ids);
});
test('VIP completed generation with failed storage is distinct from a failed generation', async () => {
  const h = pollHarness(async () => ({ status: 'succeeded', images: [], storage_status: 'failed' }));
  await h.scope.pollSingleTask('job-test', '', '1K', 1);
  await h.pending.shift()();
  assert.equal(h.failed.length, 0);
  assert.equal(h.updates.at(-1)[1].status, 'result-unavailable');
});
test('VIP poll ignores results from an account that has been switched out', async () => {
  const h = pollHarness(async () => { h.switchAccount(); return { status: 'succeeded', images: ['/other-account.png'] }; });
  await h.scope.pollSingleTask('job-test', '', '1K', 1);
  await h.pending.shift()();
  assert.equal(h.completed.length, 0);
  assert.equal(h.scope.activeTaskPollers.size, 0);
});


test('VIP managed multi-output success retains every output and settles each slot once', async () => {
  const h = pollHarness(async () => ({ task_id: 'job-many', status: 'succeeded', images: ['/one.png', '/two.png'], preview_url: '/one.webp' }));
  h.scope.canUpdateMainUi = (_token, tracked) => tracked;
  h.scope.activeTasksCount = 2;
  h.tasks.push({ id: 'live-many', taskId: 'job-many', status: 'running', outputIndex: 0 });
  await h.scope.pollSingleTask('job-many', '', '1K', 1, { liveTaskId: 'live-many', trackUi: true, runToken: 10 });
  await h.pending.shift()();
  assert.equal(h.completed.length, 2);
  assert.notEqual(h.completed[0][0], h.completed[1][0]);
  assert.equal(h.completed[1][2].outputIndex, 1);
  assert.equal(h.history.length, 2);
  assert.equal(h.scope.activeTasksCount, 0);
});

test('Classic counts all Nano Banana 3 layers from one submission', async () => {
  const images = ['/foreground.png', '/background.png', '/shadow.png'];
  const h = pollHarness(async () => ({ task_id: 'job-layers', modelId: 'nano-banana-3', layers: true, status: 'succeeded', images }));
  h.scope.canUpdateMainUi = (_token, tracked) => tracked;
  h.scope.totalBatchSize = 1;
  await h.scope.pollSingleTask('job-layers', '', '2K', 1, { liveTaskId: 'live-layers', trackUi: true, runToken: 5 });
  await h.pending.shift()();
  assert.equal(h.scope.totalBatchSize, images.length);
  assert.equal(h.scope.activeTasksCount, 0);
  assert.deepEqual(h.completed.map(([, url]) => url), images);
});

test('one Midjourney submission settles four classic results without counting the job twice', async () => {
  const images = ['/one.png', '/two.png', '/three.png', '/four.png'];
  const h = pollHarness(async () => ({ task_id: 'job-mj', modelId: 'midjourney-v8.2', status: 'succeeded', images }));
  h.scope.canUpdateMainUi = (_token, tracked) => tracked;
  h.scope.totalBatchSize = 1;
  const options = { liveTaskId: 'live-mj', trackUi: true, runToken: 12 };
  await h.scope.pollSingleTask('job-mj', '', '1K', 1, options);
  await h.scope.pollSingleTask('request-mj', '', '1K', 1, options);
  await h.pending.shift()();
  await h.pending.shift()();
  assert.equal(h.scope.totalBatchSize, 4);
  assert.equal(h.scope.activeTasksCount, 0);
  assert.equal(h.scope.completedTasksCount, 4);
  assert.equal(h.uiSettles.length, 4);
  assert.deepEqual(h.completed.slice(0, 4).map(([, url]) => url), images);
});

test('VIP two tracked pollers for the same server job cannot settle a run twice', async () => {
  const h = pollHarness(async () => ({ task_id: 'job-test', status: 'succeeded', images: ['/original.png'] }));
  h.scope.canUpdateMainUi = (_token, tracked) => tracked;
  h.tasks.push({ id: 'live-test', taskId: 'job-test', status: 'running', outputIndex: 0 });
  const options = { liveTaskId: 'live-test', trackUi: true, runToken: 11 };
  await h.scope.pollSingleTask('job-test', '', '1K', 1, options);
  await h.scope.pollSingleTask('request-same-request', '', '1K', 1, options);
  await h.pending.shift()(); await h.pending.shift()();
  assert.equal(h.scope.activeTasksCount, 0);
  assert.equal(h.uiSettles.length, 1);
});

test('VIP recovered admission refusal stops polling with the personal queue message', async () => {
  const h=pollHarness(async()=>{throw Object.assign(new Error('queue full'),{code:'USER_QUEUE_FULL',status:429});});
  await h.scope.pollSingleTask('request-full', '', '1K', 1, {liveTaskId:'live-full'});
  await h.pending.shift()();
  assert.equal(h.failed[0][1],'queue full');
  assert.equal(h.scope.activeTaskPollers.size,0);
  assert.equal(h.pending.length,0);
});

test('Classic Nano Banana 3 uses route sizes, native controls and per-image layer pricing', () => {
  const { JSDOM } = require('jsdom');
  const { window } = new JSDOM(fs.readFileSync('public/classic-app/index.html', 'utf8'));
  const document = window.document;
  const script = fs.readFileSync('public/classic-app/script.js', 'utf8');
  const model = require('./config/imageModels.json').models.find(m => m.id === 'nano-banana-3');
  const routes = require('./config/imageRoutes.json').routes.filter(r => r.modelFamily === model.id);
  const scope = { document, window, toPointNumber: Number, refImages: ['data:image/png;base64,YQ=='],
    getClassicModelConfig: () => model, getClassicSelectedRoute: () => scope.route,
    getClassicCurrentSize: () => scope.size, getClassicQuantity: () => 2, normalizeClassicSize: s => s.toLowerCase() };
  const section = (src, start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
  vm.runInNewContext([
    section(bridgeSource, 'const normalizeSizeKey =', 'const getAllModels ='),
    section(bridgeSource, 'const getRouteSizeOptions =', 'const getClassicRequestModelForSize ='),
    section(bridgeSource, 'const buildClassicGeminiPayload =', 'const createClassicCollageFromSrcs ='),
    section(script, 'function getClassicRouteCost(', 'function getClassicQuantity('),
    section(script, 'function getClassicCurrentPricing(', 'function updateCurrentPriceCard('),
    'Object.assign(this, {normalizeRoute, getRouteSizeOptions, buildClassicGeminiPayload, getClassicCurrentPricing});'
  ].join('\n'), scope);
  const byId = id => document.getElementById(id);
  const request = (selectedModel = model) => scope.buildClassicGeminiPayload({ selectedModel, selectedRoute: scope.route,
    size: scope.size.toUpperCase(), ratio: '16:9', prompt: 'valley', quantity: 1, referenceImages: scope.refImages });
  for (const raw of routes) {
    scope.route = scope.normalizeRoute(raw);
    assert.ok(scope.getRouteSizeOptions(model, scope.route).includes('8k'), raw.line);
    scope.size = '2k';
    scope.getClassicCurrentPricing();
    byId('nb3Background').value = 'TRANSPARENT';
    byId('nb3Thinking').value = raw.line === 'routek' ? 'MINIMAL' : 'HIGH';
    byId('nb3Search').checked = byId('nb3Layers').checked = true;
    const payload = request();
    assert.equal(payload.layers, true);
    assert.equal(payload.google_search, true);
    assert.equal(payload.image_background, 'TRANSPARENT');
    assert.equal(payload.generationConfig.imageConfig.background, raw.line === 'routek' ? undefined : 'TRANSPARENT');
    assert.equal(payload.thinking_level, raw.line === 'routek' ? 'MINIMAL' : 'HIGH');
    assert.equal(payload.generationConfig.thinkingConfig.thinkingLevel, payload.thinking_level);
    assert.equal(scope.getClassicCurrentPricing().totalCost, 2 * (raw.sizeOverrides['2k'].pointCost + (raw.line === 'directapi' ? 3 : 0)));
    scope.size = '8k';
    assert.equal(scope.getClassicCurrentPricing().unitCost, raw.sizeOverrides['8k'].pointCost);
    assert.equal(byId('nb3Layers').disabled, true);
    assert.equal(request().layers, undefined);
    assert.equal(request().generationConfig.imageConfig.imageSize, '8K');
    assert.equal(request({ id: 'nano-banana' }).thinking_level, undefined);
  }
  scope.size = '2k';
  scope.refImages = [];
  assert.equal(request().layers, undefined);
  assert.equal(byId('nb3Layers').disabled, true);
  window.close();
});

test('Classic V8.2 sends ordered intact references on stable and discount routes, one job per group', async () => {
  const {normalizeMidjourneyImageRequest} = require('./midjourneyImagePolicy.cjs');
  const selectedModel = {id:'midjourney-v8.2-tehui'};
  const start = bridgeSource.indexOf('    const isV9 = selectedModel.id');
  const end = bridgeSource.indexOf('\n  };',start);
  assert.ok(start > 0 && end > start);
  const submit = bridgeSource.slice(start,end);
  for (const routeId of ['midjourney-v8.2-osodm-wending','midjourney-v8.2-mouxihub-fast']) {
    const selectedRoute = require('./config/imageRoutes.json').routes.find(r=>r.id===routeId);
    const image = 'data:image/png;base64,YQ==';
    for (const refs of [[image],[],[image,'https://example.test/ref.png','data:image/jpeg;base64,Yg==']]) {
      const calls = [];
      const scope = {selectedModel,selectedRoute,requestModel:selectedRoute.upstreamModel,
        normalizedRefImages:refs,submitReferenceIndices:[],normalizedRequestSize:'1k',
        size:'1K',ratio:'1:1',currentPrompt:'silk scarf',getGrokPrompt:p=>p,
        createClassicCollageFromSrcs:async()=> 'data:image/png;base64,Yw==',
        createSubmitSettledTracker:()=>()=>{},batchSize:1,createLiveTask:n=>'live-'+n,
        setTimeout:fn=>fn(),key:'',runToken:1,promptBaseText:'silk scarf',modelLabel:'MJ',routeLabel:routeId,
        submitSingleTask:(body,key,size,index,options)=>calls.push({body,options})};
      await vm.runInNewContext('(async()=>{'+submit+'})()',scope);
      assert.equal(calls.length,1);
      const {body,options}=calls[0];
      const normalized=normalizeMidjourneyImageRequest(body);
      assert.deepEqual(normalized.images || (normalized.image?[normalized.image]:[]),refs);
      assert.equal(body.prompt,'silk scarf');
      assert.equal(body.routeId,routeId);
      assert.equal(body.hd,undefined);
      assert.equal(options.expectedCount,4);
      assert.equal(new Set(options.liveTaskIds).size,4);
    }
  }
});
