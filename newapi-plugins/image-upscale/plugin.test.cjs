const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Load the plugin the way the host does: a plain script with a `utils` global.
function load(fetchImpl) {
  const source = fs.readFileSync(path.join(__dirname, 'plugin.js'), 'utf8')
    .replaceAll('export const ', 'const ')
    .replaceAll('export function ', 'function ');
  const names = ['meta', 'protocols', 'buildSubmitRequest', 'parseSubmitResponse', 'buildQueryRequest', 'parseTaskResult',
    'extractUsage', 'extractUsageOnComplete', 'listArtifacts', 'buildContentRequest'];
  const factory = new Function('utils', `${source}\nreturn { ${names.join(', ')} };`);
  return factory({ fetch: fetchImpl || (() => { throw new Error('unexpected fetch'); }) });
}

const DATA_URL = 'data:image/png;base64,iVBORw0KGgo=';
const driverCtx = (model, requestBody) => ({
  requestBody, model, upstreamModel: model, baseUrl: 'https://queue.fal.run', apiKey: 'fal-test', files: [],
});
const jsonDecode = (plugin, protocol, model, value) =>
  plugin.protocols[protocol].decodeRequest({ model, operation: 'edit', body: { kind: 'json', value } });

test('manifest declares two models, both protocols and only fal hosts', () => {
  const { meta } = load();
  assert.deepEqual(meta.models, ['upscale-standard', 'upscale-creative']);
  assert.deepEqual(meta.protocols, ['openai_image', 'openai_video']);
  assert.equal(meta.baseUrl, 'https://queue.fal.run');
  assert.ok(meta.allowedHosts.every((host) => !/[/:]/.test(host)), 'hosts carry no scheme or path');
  assert.equal(meta.usageProfiles[0].models[0], 'upscale-standard');
  assert.ok(meta.usageProfiles[0].schema.output_mp);
  assert.ok(meta.usageSchema.image_count);
});

test('submit goes to the right fal model with the five-hour keep header', () => {
  const plugin = load();
  const standard = plugin.buildSubmitRequest(driverCtx('upscale-standard', { model: 'upscale-standard', image: DATA_URL, upscale_factor: 4, output_format: 'webp' }));
  assert.equal(standard.url, 'https://queue.fal.run/fal-ai/seedvr/upscale/image');
  assert.equal(standard.headers.Authorization, 'Key fal-test');
  assert.deepEqual(JSON.parse(standard.headers['X-Fal-Object-Lifecycle-Preference']), { expiration_duration_seconds: 18000 });
  assert.equal(standard.body.upscale_factor, 4);
  assert.equal(standard.body.output_format, 'webp');
  assert.equal(standard.body.image_url, DATA_URL);

  const creative = plugin.buildSubmitRequest(driverCtx('upscale-creative', { model: 'upscale-creative', image: DATA_URL }));
  assert.equal(creative.url, 'https://queue.fal.run/bria/upscale/creative');
  assert.deepEqual(creative.body, { image_url: DATA_URL, preserve_alpha: true });
});

test('defaults: standard 2x jpg, creative fixed 2x', () => {
  const plugin = load();
  const standard = jsonDecode(plugin, 'openai_image', 'upscale-standard', { image: DATA_URL });
  assert.equal(standard.requestBody.upscale_factor, 2);
  assert.equal(standard.requestBody.output_format, 'jpg');
  const creative = jsonDecode(plugin, 'openai_image', 'upscale-creative', { image: DATA_URL });
  assert.equal(creative.requestBody.upscale_factor, 2);
  assert.equal('output_format' in creative.requestBody, false);
});

test('rejects what the model cannot do, with a readable message', () => {
  const plugin = load();
  assert.throws(() => jsonDecode(plugin, 'openai_image', 'upscale-creative', { image: DATA_URL, upscale_factor: 4 }), /supports upscale_factor 2/);
  assert.throws(() => jsonDecode(plugin, 'openai_image', 'upscale-standard', { image: DATA_URL, upscale_factor: 9 }), /upscale_factor/);
  assert.throws(() => jsonDecode(plugin, 'openai_image', 'upscale-standard', { image: DATA_URL, output_format: 'gif' }), /supports output_format/);
  assert.throws(() => jsonDecode(plugin, 'openai_image', 'upscale-standard', {}), /image is required/);
  assert.throws(() => jsonDecode(plugin, 'openai_image', 'upscale-standard', { image: 'http://example.com/a.png' }), /data URL or an HTTPS URL/);
  assert.throws(() => jsonDecode(plugin, 'openai_image', 'upscale-commercial', { image: DATA_URL }), /model must be one of/);
  assert.throws(() => jsonDecode(plugin, 'openai_image', 'other-model', { image: DATA_URL }), /model must be one of/);
});

test('multipart upload becomes a file placeholder; two files are refused', () => {
  const plugin = load();
  const ctx = (files) => ({
    model: 'upscale-standard', operation: 'edit',
    body: { kind: 'multipart', fields: { upscale_factor: ['3'] }, files },
  });
  const intent = plugin.protocols.openai_image.decodeRequest(ctx([{ ref: 'request_file:image', field: 'image', filename: 'a.png', mimeType: 'image/png', size: 10 }]));
  assert.equal(intent.requestBody.image.__fileRef, 'request_file:image');
  assert.equal(intent.requestBody.image.encoding, 'dataUrl');
  assert.equal(intent.requestBody.upscale_factor, 3);
  assert.throws(() => plugin.protocols.openai_image.decodeRequest(ctx([
    { ref: 'a', field: 'image', filename: 'a.png', mimeType: 'image/png', size: 1 },
    { ref: 'b', field: 'image[]', filename: 'b.png', mimeType: 'image/png', size: 1 },
  ])), /only one image/);
});

test('submit response keeps the addresses fal returned', () => {
  const plugin = load();
  const ctx = driverCtx('upscale-standard', { model: 'upscale-standard', image: DATA_URL, upscale_factor: 2 });
  const parsed = plugin.parseSubmitResponse(ctx, {
    statusCode: 200, headers: {},
    body: { request_id: 'req-1', status_url: 'https://queue.fal.run/fal-ai/seedvr/requests/req-1/status', response_url: 'https://queue.fal.run/fal-ai/seedvr/requests/req-1' },
  });
  assert.equal(parsed.taskId, 'req-1');
  assert.equal(parsed.state.statusUrl, 'https://queue.fal.run/fal-ai/seedvr/requests/req-1/status');
  assert.throws(() => plugin.parseSubmitResponse(ctx, { statusCode: 500, headers: {}, body: {} }), /放大失败/);
  assert.throws(() => plugin.parseSubmitResponse(ctx, { statusCode: 200, headers: {}, body: {} }), /任务编号/);
});

const taskCtx = (model, state) => ({ taskId: 'req-1', model, upstreamModel: model, baseUrl: 'https://queue.fal.run', apiKey: 'fal-test', state });
const STATE = { statusUrl: 'https://queue.fal.run/x/requests/req-1/status', responseUrl: 'https://queue.fal.run/x/requests/req-1' };

test('polling maps fal states and never touches the result address before completion', () => {
  const plugin = load();
  const query = plugin.buildQueryRequest(taskCtx('upscale-standard', STATE));
  assert.equal(query.url, STATE.statusUrl);
  assert.equal(query.headers.Authorization, 'Key fal-test');
  assert.equal(plugin.parseTaskResult(taskCtx('upscale-standard', STATE), { status: 'IN_QUEUE' }).status, 'QUEUED');
  assert.equal(plugin.parseTaskResult(taskCtx('upscale-standard', STATE), { status: 'IN_PROGRESS' }).status, 'IN_PROGRESS');
  assert.equal(plugin.parseTaskResult(taskCtx('upscale-standard', STATE), { status: 'COMPLETED', error: 'boom' }).status, 'FAILURE');
  assert.equal(plugin.parseTaskResult(taskCtx('upscale-standard', STATE), { status: 'WEIRD' }).status, 'UNKNOWN');
});

test('completion polls in two phases and never needs utils.fetch', () => {
  // The host this runs on (rc.41) has no utils.fetch, so any call to it must fail the test.
  const plugin = load();
  const first = plugin.parseTaskResult(taskCtx('upscale-standard', STATE), { status: 'COMPLETED' });
  assert.equal(first.status, 'IN_PROGRESS', 'finished job is not a result yet');
  assert.equal(first.state.phase, 'result');
  assert.equal(first.state.responseUrl, STATE.responseUrl);
  assert.equal(first.state.statusUrl, STATE.statusUrl, 'earlier state is kept');

  const query = plugin.buildQueryRequest(taskCtx('upscale-standard', first.state));
  assert.equal(query.url, STATE.responseUrl, 'the next poll reads the result address');

  const done = plugin.parseTaskResult(taskCtx('upscale-standard', first.state), {
    image: { url: 'https://v3.fal.media/files/out.jpg', width: 4096, height: 2048, content_type: 'image/jpeg' },
  });
  assert.equal(done.status, 'SUCCESS');
  assert.equal(done.state.imageUrl, 'https://v3.fal.media/files/out.jpg');
  assert.equal(done.state.width, 4096);
  assert.equal(done.state.height, 2048);
});

test('a missing, insecure or empty result fails the task instead of hanging', () => {
  const plugin = load();
  const ctx = taskCtx('upscale-standard', { ...STATE, phase: 'result' });
  assert.equal(plugin.parseTaskResult(ctx, {}).status, 'FAILURE');
  assert.equal(plugin.parseTaskResult(ctx, { image: { url: 'http://x/y.png' } }).status, 'FAILURE');
  assert.equal(plugin.parseTaskResult(taskCtx('upscale-standard', {}), { status: 'COMPLETED' }).status, 'FAILURE', 'no result address at all');
});

test('a failed job says why, without addresses', () => {
  const plugin = load();
  const ctx = taskCtx('upscale-creative', { ...STATE, phase: 'result' });
  const reason = plugin.parseTaskResult(ctx, { detail: [{ msg: 'image_url must be https://example.com/a.png', type: 'value_error' }] }, { status: 422, headers: {} }).reason;
  assert.match(reason, /HTTP 422/);
  assert.match(reason, /value_error/);
  assert.ok(!reason.includes('example.com'), 'addresses are removed');
  assert.ok(reason.length < 400);
  const generic = plugin.parseTaskResult(ctx, {}, { status: 200, headers: {} }).reason;
  assert.match(generic, /没有返回图片/);
  const status = plugin.parseTaskResult(taskCtx('upscale-creative', STATE), { status: 'COMPLETED', error: 'out of memory' }, { status: 200, headers: {} });
  assert.match(status.reason, /out of memory/);
});

test('upscale-standard reserves 100 MP then settles on the real output size', () => {
  const plugin = load();
  const reserve = plugin.extractUsage(driverCtx('upscale-standard', { model: 'upscale-standard', image: DATA_URL, upscale_factor: 2 }));
  assert.deepEqual(reserve, { output_mp: 100 });
  // The host calls this as (task, result, body): body is fal's finished result, and neither the task
  // nor the result is guaranteed to carry the size. Only body is relied on here.
  const done = (width, height) => plugin.extractUsageOnComplete(
    taskCtx('upscale-standard', { ...STATE, phase: 'result' }),
    { status: 'SUCCESS' },
    { image: { url: 'https://v3.fal.media/o.jpg', width, height } },
  );
  assert.deepEqual(done(4096, 4096), { output_mp: 16.78 });
  assert.deepEqual(done(1000, 1000), { output_mp: 1 });
  assert.deepEqual(done(100, 100), { output_mp: 0.01 }, 'a tiny image still pays something');
  assert.deepEqual(done(20000, 20000), { output_mp: 100 }, 'capped at the model limit');
  assert.equal(done(0, 0), null, 'missing size keeps the reservation');
  const fromState = plugin.extractUsageOnComplete(
    taskCtx('upscale-standard', STATE),
    { status: 'SUCCESS', state: { ...STATE, width: 2000, height: 1000 } },
  );
  assert.deepEqual(fromState, { output_mp: 2 }, 'state is still used when the body has no size');
  assert.equal(plugin.extractUsageOnComplete(taskCtx('upscale-standard', STATE), { status: 'FAILURE' }), null);
});

test('the creative model is one image per call', () => {
  const plugin = load();
  for (const model of ['upscale-creative']) {
    assert.deepEqual(plugin.extractUsage(driverCtx(model, { model, image: DATA_URL })), { image_count: 1 });
    assert.deepEqual(plugin.extractUsageOnComplete(taskCtx(model, STATE), { status: 'SUCCESS', state: STATE }), { image_count: 1 });
  }
});

test('image protocol returns the picture; video-style protocol returns status and picture', () => {
  const plugin = load();
  const done = { task_id: 't1', status: 'SUCCESS', progress: '100%', created_at: 10, updated_at: 20, data: { image: { url: 'https://v3.fal.media/o.png' } } };
  assert.deepEqual(plugin.protocols.openai_image.render({}, done).data, [{ url: 'https://v3.fal.media/o.png' }]);
  const asTask = plugin.protocols.openai_video.render({}, done);
  assert.equal(asTask.status, 'completed');
  assert.equal(asTask.id, 't1');
  assert.deepEqual(asTask.data, [{ url: 'https://v3.fal.media/o.png' }]);
  const running = plugin.protocols.openai_video.render({}, { task_id: 't2', status: 'IN_PROGRESS', progress: '50%' });
  assert.equal(running.status, 'in_progress');
  assert.equal(running.data, undefined);
  const failed = plugin.protocols.openai_video.render({}, { task_id: 't3', status: 'FAILURE' });
  assert.equal(failed.status, 'failed');
  assert.ok(failed.error.message);
});

test('artifact download only serves the saved picture, over GET or HEAD', () => {
  const plugin = load();
  const task = { status: 'SUCCESS', state: { imageUrl: 'https://v3.fal.media/o.png' }, data: {} };
  assert.deepEqual(plugin.listArtifacts(task).map((item) => item.key), ['image-1']);
  assert.deepEqual(plugin.listArtifacts({ status: 'IN_PROGRESS', state: {}, data: {} }), []);
  const request = plugin.buildContentRequest({ artifactKey: 'image-1', state: task.state, data: {}, clientRequest: { method: 'GET', headers: {} } });
  assert.equal(request.url, 'https://v3.fal.media/o.png');
  assert.equal(request.credentialless, true, 'the fal key is never sent to the file host');
  assert.throws(() => plugin.buildContentRequest({ artifactKey: 'video', state: task.state, data: {}, clientRequest: { method: 'GET', headers: {} } }), /artifact_not_found/);
  assert.throws(() => plugin.buildContentRequest({ artifactKey: 'image-1', state: task.state, data: {}, clientRequest: { method: 'POST', headers: {} } }), /GET 或 HEAD/);
});

test('no hook leaks the fal key into anything it returns to the client', () => {
  const plugin = load();
  const result = plugin.parseSubmitResponse(driverCtx('upscale-standard', { model: 'upscale-standard', image: DATA_URL }), {
    statusCode: 200, headers: {}, body: { request_id: 'r', status_url: 'https://queue.fal.run/s', response_url: 'https://queue.fal.run/r' },
  });
  assert.ok(!JSON.stringify(result).includes('fal-test'));
});
