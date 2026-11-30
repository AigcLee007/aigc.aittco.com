const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Duplex } = require('node:stream');
const test = require('node:test');
const sharp = require('sharp');

function requestInProcess(server, pathname, { method = 'GET', headers, body }) {
  const makeSocket = peer => Object.assign(new Duplex({
    read() {},
    write(chunk, _encoding, done) { peer().push(chunk); done(); },
    final(done) { peer().push(null); done(); },
  }), { remoteAddress: '127.0.0.1', setTimeout() { return this; } });
  return new Promise((resolve, reject) => {
    const request = http.request({ path: pathname, method, headers, createConnection: () => {
      const client = makeSocket(() => peer);
      const peer = makeSocket(() => client);
      server.emit('connection', peer);
      return client;
    } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve(new Response(Buffer.concat(chunks), { status: response.statusCode })));
    });
    request.on('error', reject);
    request.end(body);
  });
}

test('MiniMax H3 direct jobs submit, poll, save and refund through the workbench', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'metaso-image-job-'));
  for (const name of ['MYSQL_URL', 'MYSQL_HOST', 'MYSQL_DATABASE']) process.env[name] = '';
  Object.assign(process.env, {
    AUTH_STORE_FILE: path.join(root, 'auth.json'), BILLING_FILE_PATH: path.join(root, 'billing.json'),
    IMAGE_JOB_STORAGE_ROOT: root, IMAGE_JOB_POLL_INTERVAL_MS: '10', METASO_H3_IMAGE_API_KEY: '',
  });
  const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'blue' } }).png().toBuffer();
  const imageUrl = 'https://files.example.com/result.png?expires=123&signature=test';
  const assets = require('./imageJobAssets.cjs');
  const makeAssets = assets.createImageJobAssets;
  let jobsAssets;
  assets.createImageJobAssets = options => (jobsAssets = makeAssets({ ...options, download: async url => {
    assert.equal(url, imageUrl);
    return image;
  } }));
  const records = require('./generationRecordStore.cjs');
  const history = new Map();
  records.createGenerationRecord = async value => {
    const id = `fixture-${history.size + 1}`;
    history.set(id, { ...value, id });
    return history.get(id);
  };
  records.completeGenerationRecord = async (id, value) => Object.assign(history.get(id), value);

  const nativeFetch = global.fetch;
  const submissions = [];
  const queryCount = new Map();
  global.fetch = async (url, options) => {
    if (!String(url).startsWith('https://metaso.cn/')) return nativeFetch(url, options);
    assert.equal(options.headers.Authorization, 'Bearer fixture-metaso-secret');
    if (options.method === 'POST') {
      assert.equal(url, 'https://metaso.cn/api/minimax/v2/image_generation');
      submissions.push({ key: options.headers['Idempotency-Key'], payload: JSON.parse(options.body) });
      if (submissions.length === 1) return Response.json({}, { status: 503 });
      return Response.json({ task_id: String(submissions.length) });
    }
    const id = String(url).match(/^https:\/\/metaso\.cn\/api\/minimax\/v2\/query\/image_generation\/(\d+)$/)?.[1];
    assert.ok(id);
    const polls = (queryCount.get(id) || 0) + 1;
    queryCount.set(id, polls);
    if (polls < 3) return Response.json({ task: { status: polls === 1 ? 'queued' : 'running' } });
    return Response.json({ task: id === '5'
      ? { status: 'failed', error_message: 'fixture generation failed' }
      : { status: 'succeeded', content: { url: imageUrl } } });
  };

  const app = require('./server.cjs');
  const server = http.createServer(app);
  t.after(async () => {
    await app.imageJobService.stop();
    await jobsAssets?.drain();
    global.fetch = nativeFetch;
    assets.createImageJobAssets = makeAssets;
    await fs.rm(root, { recursive: true, force: true });
  });
  const auth = require('./authStore.cjs');
  const billing = require('./billingStore.cjs');
  const { user } = await auth.registerWithPassword({ email: 'metaso-owner@example.com', password: 'test-password-1' });
  const session = await auth.loginWithPassword({ email: user.email, password: 'test-password-1' });
  const account = await billing.ensureAccountForUser(user);
  await billing.rechargeAccount(account.accountId, 20);
  const request = (pathname, opts = {}) => requestInProcess(server, pathname, {
    headers: { 'content-type': 'application/json', 'x-auth-session': session.sessionToken },
    ...opts,
  });
  const modelId = 'minimax-h3-image';
  const readCatalog = async pathname => (await request(pathname)).json();
  assert.ok(!(await readCatalog('/api/image-models/catalog')).models.some(model => model.id === modelId));
  process.env.METASO_H3_IMAGE_API_KEY = 'fixture-metaso-secret';
  const catalog = await readCatalog('/api/image-routes/catalog');
  assert.deepEqual(catalog.routes.find(route => route.modelFamily === modelId)?.sizeOverrides, {
    '1k': { pointCost: 3 }, '2k': { pointCost: 4 }, '4k': { pointCost: 5 },
  });
  assert.doesNotMatch(JSON.stringify(catalog), /fixture-metaso-secret|METASO_H3_IMAGE_API_KEY/);
  assert.ok((await readCatalog('/api/image-models/catalog')).models.some(model => model.id === modelId));

  const submit = (endpoint, body) => request(endpoint, {
    method: 'POST', body: JSON.stringify({ modelId, prompt: 'paper boat', n: 1, ...body }),
  });
  const runJob = async (endpoint, body, condition) => {
    const response = await submit(endpoint, body);
    const ack = await response.json();
    assert.equal(response.status, 202, JSON.stringify(ack));
    let result;
    for (let attempt = 0; attempt < 200; attempt++) {
      result = await (await request(`/api/task/${ack.task_id}`)).json();
      if (condition(result)) return result;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Job did not reach expected state: ${JSON.stringify(result)}`);
  };
  assert.equal((await submit('/api/edit', { images: ['a', 'b', 'c', 'd'] })).status, 400);
  const saved = result => result.storage_status === 'saved' || result.status === 'failed';
  const generated = await runJob('/api/generate', { size: '4k', aspect_ratio: '16:9', storageMode: 'speed' }, saved);
  assert.equal(generated.status, 'succeeded', generated.error);
  assert.match(generated.results[0], /^\/api\/image-job-assets\//);
  assert.deepEqual(Buffer.from(await (await request(generated.results[0])).arrayBuffer()), image);
  assert.equal(submissions[0].key, submissions[1].key);
  assert.match(submissions[0].key, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-8[\da-f]{3}-[\da-f]{12}$/);
  assert.deepEqual(submissions[0].payload, { model: 'MiniMax-H3-Image', prompt: 'paper boat', size: '5472x3072' });
  assert.equal((await billing.getAccountSummary(account.accountId)).points, 15);

  const references = [`data:image/png;base64,${image.toString('base64')}`, 'https://files.example.com/reference.webp'];
  const edited = await runJob('/api/edit', { image_size: '2k', aspect_ratio: '9:16', images: references }, saved);
  assert.equal(edited.status, 'succeeded', edited.error);
  assert.equal(submissions[2].payload.size, '1536x2720');
  assert.deepEqual(submissions[2].payload.images, references.map(image_url => ({ image_url })));
  assert.equal((await billing.getAccountSummary(account.accountId)).points, 11);

  const generated1k = await runJob('/api/generate', { size: '1k' }, saved);
  assert.equal(generated1k.status, 'succeeded', generated1k.error);
  assert.equal((await billing.getAccountSummary(account.accountId)).points, 8);

  const failed = await runJob('/api/generate', { size: '4k' }, result => result.status === 'failed');
  assert.match(failed.error, /fixture generation failed/);
  assert.equal((await billing.getAccountSummary(account.accountId)).points, 8);
  assert.deepEqual([...history.values()].map(record => record.status), ['SUCCESS', 'SUCCESS', 'SUCCESS', 'FAILED']);
});
