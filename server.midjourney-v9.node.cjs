const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

test('V9 group, history, chained 4K, reuse and refunds', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'midjourney-http-'));
  for (const key of Object.keys(process.env).filter(key => key.startsWith('MYSQL_'))) process.env[key] = '';
  Object.assign(process.env, { AUTH_STORE_FILE: path.join(root, 'auth.json'), BILLING_FILE_PATH: path.join(root, 'billing.json'), IMAGE_JOB_STORAGE_ROOT: root, IMAGE_JOB_POLL_INTERVAL_MS: '10' });
  const calls = [], taskPolls = new Map();
  let providerFailure = false;
  const imageUrls = Array.from({ length: 4 }, (_, i) => `https://images.example.test/mj-${i}.png`);

  const {model,route:base}=require('./scripts/activate-midjourney-v9.cjs');
  const modelId=model.id;
  const route={...base,apiKey:'v9-test-key',mj9Prices:{hd:18,extract:3,creative:7,subtle:5,reroll:6}};
  require('./imageModelStore.cjs').getImageModelById=async id=>id===model.id?model:null;
  const routes=[route];
  const originalFetch=global.fetch;
  global.fetch=async (url,options)=>{
    if(String(url).startsWith('http://127.0.0.1:'))return originalFetch(url,options);
    assert.ok(url.startsWith('https://api.osodm.com/v1/images/midjourney/'));
    assert.equal(options.headers.Authorization,'Bearer v9-test-key');
    if (options.method==='POST'){
      calls.push(JSON.parse(options.body));
      return Response.json({task_id:'up-'+calls.length});
    }
    const count=(taskPolls.get(url)||0)+1;
    taskPolls.set(url,count);
    if(count===1)return Response.json({status:'processing'});
    if(providerFailure)return Response.json({status:'failed',error:'provider failure'});
    const op=calls[Number(url.split('-').at(-1))-1].operation;
    const urls=['upscale','upscale_4k'].includes(op)?imageUrls.slice(0,1):imageUrls;
    return Response.json({status:'succeeded',result:{data:urls.map(url=>({url}))}});
  };
  t.after(()=>{global.fetch=originalFetch;});
  const routeStore = require('./imageRouteStore.cjs');
  routeStore.getImageRouteById = async (id, { includeInactive = true } = {}) => routes.find(route => route.id === id && (includeInactive || route.isActive !== false)) || null;
  routeStore.getImageRouteCatalog = async () => ({ defaultRouteId: route.id, routes });
  const records = new Map(), recordStore = require('./generationRecordStore.cjs');
  recordStore.createGenerationRecord = async value => { const record = { ...value, id: `record-${records.size}` }; records.set(record.id, record); return record; };
  recordStore.attachTaskToGenerationRecord = async (id, taskId) => Object.assign(records.get(id), { taskId });
  recordStore.completeGenerationRecord = async (id, value) => Object.assign(records.get(id), value);
  recordStore.getGenerationRecordByTaskId = async taskId => [...records.values()].find(record => record.taskId === taskId) || null;
  recordStore.completeGenerationRecordByTaskId = async (taskId, value) => { const record = [...records.values()].find(record => record.taskId === taskId); if (record) Object.assign(record, value); };
  recordStore.listGenerationRecordsForUser=async (uid,opts)=>({records:[...records.values()].filter(r=>r.userId===uid&&r.status==='SUCCESS'&&(!opts.mj9Key||r.meta.mj9.ref===opts.mj9Key)).map(r=>structuredClone(r))});
  const assets = require('./imageJobAssets.cjs');
  assets.createImageJobAssets = () => ({ prepare: async ({ payload, resultUrls }) => ({ payload, resultUrls, storageStatus: 'saved' }), cleanup: async () => {} });
  const auth = require('./authStore.cjs'), billing = require('./billingStore.cjs');
  const app = require('./server.cjs'), server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await app.imageJobService?.stop(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 });
  });
  const registration = await auth.registerWithPassword({ email: 'mj@example.test', password: 'midjourney-test-pass' });
  const login = await auth.loginWithPassword({ email: registration.user.email, password: 'midjourney-test-pass' });
  const account = await billing.ensureAccountForUser(registration.user); await billing.rechargeAccount(account.accountId, 100);
  const request = (endpoint, body) => fetch(`http://127.0.0.1:${server.address().port}${endpoint}`, { headers: { 'content-type': 'application/json', 'x-auth-session': login.sessionToken }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  const payload = (id, patch = {}) => ({ modelId, model: model.id, routeId: route.id, prompt: 'a pavilion', size: '1k', aspect_ratio: '16:9', n: 1, asyncTask: true, clientRequestId: id, clientLiveTaskIds: [1, 2, 3, 4].map(slot => `${id}-${slot}`), ...patch });
  const poll = async taskId => {
    for (let i = 0; i < 300; i++) {
      const result = await (await request(`/api/task/${taskId}`)).json();
      if (['succeeded', 'failed'].includes(result.status) && result.settlementPending !== true) return result;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('Midjourney task did not settle');
  };
  const waitForPoints = async expected => {
    for (let i = 0; i < 300; i++) {
      if ((await billing.getAccountByUserId(registration.user.userId)).points === expected) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal((await billing.getAccountByUserId(registration.user.userId)).points, expected);
  };

  async function ok(endpoint,body){
    const res=await request(endpoint,body);
    const data=await res.json();
    assert.ok(res.ok,JSON.stringify(data));
    return data;
  }
  assert.equal((await request('/api/generate',payload('wrong-price',{hd:true,expectedPoints:1}))).status,409);
  const group=await ok('/api/generate',payload('initial-hd',{hd:true,expectedPoints:18}));
  const id=group.task_id;
  const first=await poll(id);
  assert.equal(first.status,'succeeded',JSON.stringify(first));
  assert.equal(calls[0].version,'9');
  assert.equal(first.results.length,4);
  await waitForPoints(82);
  const options=()=>ok('/api/mj9/options/'+id+'/2');
  const actions='/api/mj9/actions';
  const body={parentId:id,index:2,action:'auto_creative',expectedPoints:10,uiMode:'classic'};
  const history=await ok('/api/mj9/history');
  assert.equal(history.records[0].taskId,id);
  assert.equal(history.records[0].urls.length,4);
  assert.ok(!JSON.stringify(history).includes('up-1'));
  const initialRecord=[...records.values()][0];
  const owner=initialRecord.userId;
  initialRecord.userId='another-account';
  assert.equal((await request(actions,body)).status,404);
  initialRecord.userId=owner;
  const quote=await options();
  assert.equal(quote.hd,true);
  assert.equal(quote.items.find(i=>i.action==='extract').points,3);
  assert.equal(quote.items.find(i=>i.action==='auto_creative').points,10);
  assert.deepEqual(quote.items.find(i=>i.action==='auto_creative').breakdown,[3,7]);
  assert.equal((await request(actions,{...body,index:5})).status,400);
  assert.equal((await request(actions,{...body,expectedPoints:3})).status,409);
  const extraction=await ok(actions,body);
  let single=await poll(extraction.task_id);
  for(let i=0;i<60&&single.mj9Continuation?.pending;i++){
    await new Promise(resolve=>setTimeout(resolve,25));
    single=await poll(extraction.task_id);
  }
  assert.ok(single.mj9Continuation?.task_id,JSON.stringify(single));
  const final=await poll(single.mj9Continuation.task_id);
  assert.equal(final.status,'succeeded',JSON.stringify(final));
  assert.equal(calls[1].task_id,'up-1');
  assert.equal(calls[1].index,2);
  assert.equal(calls[2].operation,'upscale_4k');
  assert.equal(calls[2].task_id,'up-2');
  assert.equal(calls[2].mode,'creative');
  await waitForPoints(72);
  const after=(await options()).items;
  assert.equal(after.find(item=>item.action==='auto_creative').points,0);
  assert.equal(after.find(item=>item.action==='auto_subtle').points,5);
  const saved=after.find(item=>item.action==='extract');
  assert.equal(saved.points,0);
  assert.equal(saved.saved,extraction.task_id);
  assert.equal((await ok(actions,{...body,action:'extract',expectedPoints:3})).reused,true);
  assert.equal(calls.length,3);
  const variant=await ok(actions,{...body,action:'reroll',expectedPoints:6,clientRequestId:'reroll'});
  assert.equal((await poll(variant.task_id)).status,'succeeded');
  assert.equal(calls[3].operation,'reroll');
  assert.equal(calls[3].index,undefined);
  await waitForPoints(66);
  providerFailure=true;
  const retry=await ok(actions,{...body,action:'auto_subtle',expectedPoints:5});
  assert.equal((await poll(retry.task_id)).status,'failed');
  await waitForPoints(66);
  assert.equal(calls.length,5);
  assert.equal(calls[4].task_id,'up-2');
  providerFailure=false;
  const standard=await ok('/api/generate',payload('initial-standard',{hd:false,expectedPoints:16}));
  assert.equal((await poll(standard.task_id)).status,'succeeded');
  const standardQuote=await ok('/api/mj9/options/'+standard.task_id+'/2');
  assert.equal(standardQuote.hd,false);
  assert.equal(standardQuote.items.some(i=>i.action==='extract'),false);
  assert.equal(standardQuote.items.find(i=>i.action==='auto_subtle').points,8);
  await waitForPoints(50);
});
