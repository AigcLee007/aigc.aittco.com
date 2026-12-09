const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const http=require('node:http');
const path=require('node:path');
const os=require('node:os');
const {createImageJobStore}=require('./imageJobStore.cjs');

test('image routes durably acknowledge before provider work and settle without a connected browser',async t=>{
  const root=await fs.mkdtemp(path.join(process.env.IMAGE_JOB_TEST_ROOT||os.tmpdir(),'image-job-http-'));
  for(const key of Object.keys(process.env).filter(key=>key.startsWith('MYSQL_')))process.env[key]='';
  process.env.AUTH_STORE_FILE=path.join(root,'auth.json');process.env.BILLING_FILE_PATH=path.join(root,'billing.json');
  process.env.IMAGE_JOB_STORAGE_ROOT=root;process.env.IMAGE_JOB_POLL_INTERVAL_MS='10';
  const auth=require('./authStore.cjs'),billing=require('./billingStore.cjs');
  const routeModule=require('./imageRouteStore.cjs');
  let upstreamCalls=0,pollCalls=0;let finish;let providerResult={data:[{url:'https://images.example/a.png'}]};let delayed=true;
  let forceProviderFailure=false;
  let nativePhases=false,releaseProgress,releaseNative;
  const geminiNativeRequests=[];
  let visionaryPollCalls=0,visionaryRequestBodies=[],visionaryEditRequestPaths=[],visionaryEditContentTypes=[],visionaryEditBodies=[],visionarySubmissionCount=0;
  const polledPaths=[],visionaryPolledPaths=[];
  const upstream=http.createServer(async(req,res)=>{
    if(req.method==='GET'){
      if(req.url.startsWith('/v1/tasks/')){
        visionaryPollCalls++;visionaryPolledPaths.push(req.url);res.setHeader('Content-Type','application/json');
        const taskId=req.url.split('/').pop();
        return res.end(JSON.stringify({code:200,data:{id:taskId,status:'completed',result:{images:[{url:['https://images.example/visionary.png']}]}}}));
      }
      pollCalls++;res.setHeader('Content-Type','application/json');
      polledPaths.push(req.url);
      if(nativePhases && pollCalls===1)return res.end(JSON.stringify({task_id:'upstream-native-1',state:'queued',progress:'25%'}));
      if(nativePhases && pollCalls===2){await new Promise(resolve=>{releaseProgress=resolve;});return res.end(JSON.stringify({task_id:'upstream-native-1',state:'processing',progress:65}));}
      if(nativePhases && pollCalls===3)await new Promise(resolve=>{releaseNative=resolve;});
      return res.end(JSON.stringify({status:'succeeded',results:['https://images.example/native.png']}));
    }
    upstreamCalls++;const chunks=[];for await(const chunk of req)chunks.push(chunk);
    if(req.url.startsWith('/v1beta/models/'))geminiNativeRequests.push({url:req.url,body:JSON.parse(Buffer.concat(chunks).toString())});
    if(req.url.includes('/images/edits')){
      visionaryEditRequestPaths.push(req.url);visionaryEditContentTypes.push(req.headers['content-type']);visionaryEditBodies.push(Buffer.concat(chunks).toString('latin1'));
      res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(providerResult));
    }
    if(req.url==='/v1/images/generations'){
      visionaryRequestBodies.push(JSON.parse(Buffer.concat(chunks).toString()));res.setHeader('Content-Type','application/json');
      return res.end(JSON.stringify({code:200,data:[{task_id:`visionary-task-${++visionarySubmissionCount}`,status:'submitted',retry_after:1}]}));
    }
    if(delayed)await new Promise(resolve=>{finish=resolve;});
    if(forceProviderFailure){req.socket.destroy();return;}
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(providerResult));
  });
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));
  const route={id:'local-test',label:'test',transport:'openai-image',mode:'async',baseUrl:`http://127.0.0.1:${upstream.address().port}`,generatePath:'/images',editPath:'/edits',taskPath:'/tasks/{taskId}',upstreamModel:'image-test',apiKey:'local-test-key',pointCost:2,isActive:true};
  const geminiKeyRoute={...route,id:'gemini-content',transport:'gemini-native',generatePath:'/native/{model}'};
  const nativeRoute={...route,id:'native-progress',taskPath:'/nondefault/tasks/{taskId}'};
  const editWithoutPath={...route,id:'edit-without-path',editPath:''};
  const disabledRoute={...route,id:'disabled-route',isActive:false};
  const visionaryRoute={...route,id:'nano-banana-pro-backup',baseUrl:`http://127.0.0.1:${upstream.address()?.port||0}`,generatePath:'/v1/images/generations',editPath:'',taskPath:'/v1/tasks/{taskId}',upstreamModel:'nano-banana-pro',pointCost:5};
  const visionarySeedreamRoute={...visionaryRoute,id:'nano-banana-pro-line4',modelFamily:'seedream-5-pro',upstreamModel:'seedream-5.0-pro',pointCost:0};
  const nanoBanana3Route={...route,id:'gemini-nano-banana-3-default',label:'默认线路',modelFamily:'gemini-nano-banana-3',transport:'gemini-native',mode:'async',generatePath:'/v1beta/models/{model}:generateContent',upstreamModel:'gemini-nano-banana-3',sizeOverrides:{'1k':{upstreamModel:'gemini-nano-banana-3',pointCost:4},'2k':{upstreamModel:'gemini-nano-banana-3-2k',pointCost:4.5},'4k':{upstreamModel:'gemini-nano-banana-3-4k',pointCost:5}},pointCost:4};
  const nanoBanana3WukongRoute={...nanoBanana3Route,id:'gemini-nano-banana-3-wukong-8k',label:'8K线路',line:'8K线路',baseUrl:`http://127.0.0.1:${upstream.address()?.port||0}`,apiKeyEnv:'TEST_NANOBANANA3_WUKONG',upstreamModel:'fallback-model',pointCost:0,sizeOverrides:{'8k':{upstreamModel:'gemini-nano-banana-3',pointCost:8}}};
  const testRoutes=[route,geminiKeyRoute,nativeRoute,editWithoutPath,disabledRoute,visionaryRoute,visionarySeedreamRoute,nanoBanana3Route,nanoBanana3WukongRoute];
  routeModule.getImageRouteById=async id=>testRoutes.find(item=>item.id===id)||null;routeModule.getImageRouteCatalog=async()=>({defaultRouteId:route.id,routes:[route,nativeRoute]});
  // Records are isolated from the checkout by replacing only the persistence boundary.
  const recordModule=require('./generationRecordStore.cjs');const records=new Map();
  recordModule.createGenerationRecord=async value=>{const record={...value,id:`rec-${records.size}`};records.set(record.id,record);return record;};
  recordModule.attachTaskToGenerationRecord=async(id,taskId)=>{Object.assign(records.get(id),{taskId});};
  recordModule.completeGenerationRecord=async(id,value)=>Object.assign(records.get(id),value);
  recordModule.completeGenerationRecordByTaskId=async(id,value)=>{for(const record of records.values())if(record.taskId===id)Object.assign(record,value);};
  recordModule.getGenerationRecordByTaskId=async id=>[...records.values()].find(record=>record.taskId===id)||null;
  const assetsModule=require('./imageJobAssets.cjs');
  let assetNow=Date.now();
  const createAssets=assetsModule.createImageJobAssets;
  const realAssets=createAssets({root,now:()=>assetNow,ttlMs:1000});
  assetsModule.createImageJobAssets=()=>({prepare:async({resultUrls})=>({payload:{images:resultUrls},resultUrls:resultUrls.map(url=>/^data:/.test(url)?'/generated-assets/line4/original/test.png':url),storageStatus:'pending'}),resolveAsset:realAssets.resolveAsset,cleanup:async()=>{}});
  const app=require('./server.cjs');const server=http.createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{releaseProgress?.();releaseNative?.();await app.imageJobService?.stop();finish?.();await realAssets.drain();assetsModule.createImageJobAssets=createAssets;await new Promise(resolve=>server.close(resolve));await new Promise(resolve=>upstream.close(resolve));await fs.rm(root,{recursive:true,force:true});});
  const reg=await auth.registerWithPassword({email:'async-owner@example.com',password:'async-pass-123'});
  const session=await auth.loginWithPassword({email:reg.user.email,password:'async-pass-123'});
  const account=await billing.ensureAccountForUser(reg.user);await billing.rechargeAccount(account.accountId,20);
  const request=(url,options={})=>fetch(`http://127.0.0.1:${server.address().port}${url}`,{headers:{'content-type':'application/json','x-auth-session':session.sessionToken},...options});
  delayed = false;
  for (const endpoint of ['/api/generate', '/api/edit', '/api/gemini/generate']) {
    const malformed = await request(endpoint, { method: 'POST', headers: { 'x-auth-session': session.sessionToken }, body: JSON.stringify({ prompt: 'wrong content type', routeId: route.id }) });
    assert.equal(malformed.status, 415, 'unparsed JSON must be rejected before default routing or charging');
    const empty = await request(endpoint, { method: 'POST', body: '{}' });
    assert.equal(empty.status, 400, 'empty JSON must be rejected before default routing or charging');
    for (const asyncTask of [false, true]) for (const routeId of ['missing-route', 'disabled-route']) {
      const invalid = await request(endpoint, { method: 'POST', body: JSON.stringify({ prompt: 'keep the chosen route', routeId, asyncTask, image: 'data:image/png;base64,AAAA' }) });
      assert.equal(invalid.status, 400, 'an explicit unavailable route must not call the default provider');
    }
  }
  assert.equal((await billing.getAccountSummary(account.accountId)).points, 20);
  assert.equal(upstreamCalls, 0);
  assert.equal(records.size, 0);
  delayed = true;
  const body={routeId:route.id,model:'image-test',prompt:'a tree',asyncTask:true,clientRequestId:'http-req-1',n:1};
  const before=Date.now();const response=await Promise.race([request('/api/generate',{method:'POST',body:JSON.stringify(body)}),new Promise(resolve=>setTimeout(()=>resolve({status:408}),2000))]);
  assert.equal(response.status,202);assert.ok(Date.now()-before<2000,'ack does not wait for delayed provider');
  t.diagnostic(`durable HTTP admission completed in ${Date.now()-before}ms while upstream response was held`);
  const ack=await response.json();assert.match(ack.task_id,/^job-/);
  const replay=await request('/api/generate',{method:'POST',body:JSON.stringify(body)});assert.equal((await replay.json()).task_id,ack.task_id);
  const conflict=await request('/api/generate',{method:'POST',body:JSON.stringify({...body,prompt:'different'})});assert.equal(conflict.status,409);
  for(let i=0;!finish&&i<100;i++)await new Promise(resolve=>setTimeout(resolve,10));assert.ok(finish);
  const store=createImageJobStore({root,useMySql:false});const running=await store.get(ack.task_id);
  assert.ok(running.chargeId,'charge bound before provider completes');assert.equal(running.accountId,account.accountId);
  assert.equal(running.routeId,route.id,'the actual resolved synchronous route is bound before provider work');
  finish();
  let result;
  for(let i=0;i<100;i++){result=await (await request(`/api/task/${ack.task_id}`)).json();if(result.status==='succeeded')break;await new Promise(resolve=>setTimeout(resolve,20));}
  assert.equal(result.status,'succeeded');assert.equal(upstreamCalls,1);
  assert.equal((await billing.getAccountSummary(account.accountId)).points,18);
  const lookup=await request('/api/image-jobs/request/http-req-1');assert.equal((await lookup.json()).status,'succeeded');
  const noAuth=await fetch(`http://127.0.0.1:${server.address().port}/api/task/${ack.task_id}`);assert.equal(noAuth.status,401);
  const invalid=await request('/api/edit',{method:'POST',body:JSON.stringify({...body,clientRequestId:'invalid-edit'})});assert.equal(invalid.status,400);
  const all=await request('/api/image-jobs?uiMode=canvas&status=all');assert.equal((await all.json()).jobs[0].task_id,ack.task_id);
  delayed=false;
  const pollUntilDone=async taskId=>{for(let i=0;i<150;i++){const state=await(await request(`/api/task/${taskId}`)).json();if(['succeeded','failed'].includes(state.status))return state;await new Promise(resolve=>setTimeout(resolve,20));}assert.fail('image task did not settle');};
  const visionary={...body,routeId:visionaryRoute.id,model:'Nano Banana Pro',size:'4k',image_size:'4K',aspect_ratio:'16:9',clientRequestId:'visionary-array-task'};
  const visionaryResponse=await request('/api/generate',{method:'POST',body:JSON.stringify(visionary)});assert.equal(visionaryResponse.status,202);
  const visionaryAck=await visionaryResponse.json();
  const visionaryDone=await pollUntilDone(visionaryAck.task_id);
  assert.equal(visionaryDone.status,'succeeded','Visionary array-shaped task submissions must be tracked through completion');
  assert.deepEqual(visionaryRequestBodies[0],{model:'nano-banana-pro',prompt:'a tree',size:'16:9',resolution:'4K',n:1});
  assert.equal(visionaryPollCalls,1);
  assert.deepEqual(visionaryPolledPaths,['/v1/tasks/visionary-task-1']);
  assert.deepEqual(visionaryDone.results,['https://images.example/visionary.png']);
  for(const seedream of [
    {modelId:'seedream-5-pro',modelFamily:'seedream-5-pro',upstreamModel:'seedream-5.0-pro',clientRequestId:'visionary-seedream-50'},
    {modelId:'seedream-5.5',modelFamily:'seedream-5.5',upstreamModel:'seedream-5.5',clientRequestId:'visionary-seedream-55'},
  ]){
    visionarySeedreamRoute.modelFamily=seedream.modelFamily;
    visionarySeedreamRoute.upstreamModel=seedream.upstreamModel;
    const requestIndex=visionaryRequestBodies.length;
    const seedreamResponse=await request('/api/generate',{method:'POST',body:JSON.stringify({...body,routeId:visionarySeedreamRoute.id,model:seedream.modelId,modelId:seedream.modelId,size:'2048x1152',image_size:'2K',aspect_ratio:'16:9',clientRequestId:seedream.clientRequestId})});
    assert.equal(seedreamResponse.status,202);
    const seedreamAck=await seedreamResponse.json();
    assert.equal((await pollUntilDone(seedreamAck.task_id)).status,'succeeded');
    assert.equal(visionaryRequestBodies[requestIndex].model,seedream.upstreamModel);
    assert.equal(visionaryRequestBodies[requestIndex].size,'16:9','Visionary receives the selected ratio, not GPT pixel dimensions');
    assert.equal(visionaryRequestBodies[requestIndex].resolution,'2K','Visionary receives the selected resolution');
    assert.equal(visionaryRequestBodies[requestIndex].aspect_ratio,undefined,'Visionary represents the ratio in size');
    assert.equal(visionaryRequestBodies[requestIndex].quality,undefined,'Seedream quality stays omitted');

    const editRequestIndex=visionaryEditRequestPaths.length;
    const referenceResponse=await request('/api/edit',{method:'POST',body:JSON.stringify({...body,routeId:visionarySeedreamRoute.id,model:seedream.modelId,modelId:seedream.modelId,size:'2048x1152',image_size:'2K',aspect_ratio:'16:9',quality:'high',output_format:'jpeg',moderation:'low',images:['data:image/png;base64,AAAA'],clientRequestId:`${seedream.clientRequestId}-reference`})});
    assert.equal(referenceResponse.status,202);
    const referenceAck=await referenceResponse.json();
    assert.equal((await pollUntilDone(referenceAck.task_id)).status,'succeeded');
    assert.equal(visionaryEditRequestPaths[editRequestIndex],'/compat/v1/images/edits?async=true');
    assert.match(visionaryEditContentTypes[editRequestIndex],/^multipart\/form-data;/i);
    assert.match(visionaryEditBodies[editRequestIndex],/name="image"; filename="input-1\.png"/);
    assert.ok(visionaryEditBodies[editRequestIndex].includes(Buffer.from('AAAA','base64').toString('latin1')),'the multipart file contains the decoded reference bytes');
    assert.match(visionaryEditBodies[editRequestIndex],/name="size"\r\n\r\n16:9/);
    assert.match(visionaryEditBodies[editRequestIndex],/name="resolution"\r\n\r\n2K/);
    assert.doesNotMatch(visionaryEditBodies[editRequestIndex],/data:image\/png;base64/);
    assert.doesNotMatch(visionaryEditBodies[editRequestIndex],/name="(?:quality|output_format|moderation)"/);
  }
  const edit=await request('/api/edit',{method:'POST',body:JSON.stringify({...body,routeId:editWithoutPath.id,clientRequestId:'valid-edit',image:'data:image/png;base64,AAAA'})});assert.equal(edit.status,202);
  const editAck=await edit.json();assert.equal((await pollUntilDone(editAck.task_id)).status,'succeeded');
  assert.ok((await store.get(editAck.task_id)).generationRecordId,'edit task must bind a generation record');
  const editRecords=[...records.values()].filter(record=>(record.action==='edit' || record.actionName==='edit')&&record.routeId===editWithoutPath.id);
  assert.equal(editRecords.length,1,'one durable edit creates exactly one generation record');
  assert.equal(editRecords[0].routeId,editWithoutPath.id,'missing editPath uses the selected OpenAI-compatible provider, never the default provider');
  assert.equal(editRecords[0].status,'SUCCESS','no duplicate pending edit record remains');
  route.transport='gemini-native';route.generatePath='/native/{model}';route.mode='sync';
  providerResult={candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'AAAA'}}]}}]};
  const gemini=await request('/api/gemini/generate',{method:'POST',body:JSON.stringify({...body,clientRequestId:'gemini-native'})});assert.equal(gemini.status,202);
  const geminiAck=await gemini.json();const geminiDone=await pollUntilDone(geminiAck.task_id);assert.equal(geminiDone.status,'succeeded');assert.equal(JSON.stringify(geminiDone).includes('AAAA'),false);
  route.transport='openai-image';route.generatePath='/images';route.mode='async';providerResult={status:'succeeded'};
  const empty=await request('/api/generate',{method:'POST',body:JSON.stringify({...body,clientRequestId:'empty-image'})});assert.equal(empty.status,202);
  const emptyAck=await empty.json();assert.equal((await pollUntilDone(emptyAck.task_id)).status,'failed');
  await app.imageJobService.reconcile();await app.imageJobService.reconcile();
  const finalPoints=(await billing.getAccountSummary(account.accountId)).points;assert.equal(finalPoints,9);
  const ledger=await billing.getAccountLedger(account.accountId,{pageSize:100});assert.equal(ledger.entries.filter(entry=>entry.type==='refund').length,1);
  providerResult={task_id:'upstream-native-1',status:'processing'};
  nativePhases=true;
  const native=await request('/api/generate',{method:'POST',body:JSON.stringify({...body,routeId:nativeRoute.id,clientRequestId:'upstream-native'})});assert.equal(native.status,202);
  const nativeAck=await native.json();
  const waitForPoll=async predicate=>{for(let i=0;i<150;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,20));}assert.fail('native poll did not advance');};
  await waitForPoll(()=>releaseProgress);
  const queuedState=await(await request(`/api/task/${nativeAck.task_id}`)).json();assert.equal(queuedState.status,'queued');assert.equal(queuedState.progress,25);
  releaseProgress();await waitForPoll(()=>releaseNative);
  const processingState=await(await request(`/api/task/${nativeAck.task_id}`)).json();assert.equal(processingState.status,'processing');assert.equal(processingState.progress,65);
  releaseNative();
  const nativeDone=await pollUntilDone(nativeAck.task_id);assert.equal(nativeDone.status,'succeeded');assert.equal(pollCalls,3);
  assert.ok(polledPaths.every(url=>url.startsWith('/nondefault/tasks/')),'all polls retain the nondefault provider route');
  assert.match((await store.get(nativeAck.task_id)).innerTaskId,/^[A-Za-z0-9_-]+$/);
  const pending=await billing.listPendingTasks({limit:100});assert.equal(pending.length,0,'outer jobs are not handed to legacy billing maintenance');
  assert.equal((await billing.getAccountSummary(account.accountId)).points,7);
  providerResult={candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'AAAA'}}]}}]};
  const nanoResponse=await request('/api/generate',{method:'POST',body:JSON.stringify({...body,routeId:nanoBanana3Route.id,modelId:'gemini-nano-banana-3',image_size:'4k',aspect_ratio:'16:9',clientRequestId:'nano-banana-3-native-4k'})});assert.equal(nanoResponse.status,202);
  const nanoAck=await nanoResponse.json();assert.equal((await pollUntilDone(nanoAck.task_id)).status,'succeeded');
  assert.equal(geminiNativeRequests.at(-1).url,'/v1beta/models/gemini-nano-banana-3-4k:generateContent');
  assert.deepEqual(geminiNativeRequests.at(-1).body.contents,[{role:'user',parts:[{text:'a tree'}]}]);
  assert.deepEqual(geminiNativeRequests.at(-1).body.generationConfig.imageConfig,{aspectRatio:'16:9',imageSize:'4K'});
  assert.equal((await billing.getAccountSummary(account.accountId)).points,2,'the native 4K call charges five points');
  const other=await auth.registerWithPassword({email:'other-async-owner@example.com',password:'other-pass-123'});
  const otherSession=await auth.loginWithPassword({email:other.user.email,password:'other-pass-123'});
  const forbidden=await fetch(`http://127.0.0.1:${server.address().port}/api/task/${ack.task_id}`,{headers:{'x-auth-session':otherSession.sessionToken}});assert.equal(forbidden.status,404);
  forceProviderFailure=true;const callsBeforeFailure=upstreamCalls;
  const broken=await request('/api/generate',{method:'POST',body:JSON.stringify({...body,clientRequestId:'ambiguous-close'})});assert.equal(broken.status,202);
  assert.equal((await pollUntilDone((await broken.json()).task_id)).status,'failed');
  assert.equal(upstreamCalls,callsBeforeFailure+1,'ambiguous socket closure never retries generation');
  assert.equal((await billing.getAccountSummary(account.accountId)).points,2);
  forceProviderFailure=false;providerResult={candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'AAAA'}}]}}]};
  const contentOnly={...body,prompt:undefined,routeId:geminiKeyRoute.id,clientRequestId:'content-only',contents:[{parts:[{text:'from native contents'}]}]};
  const contentResponse=await request('/api/gemini/generate',{method:'POST',body:JSON.stringify(contentOnly)});assert.equal(contentResponse.status,202);
  assert.equal((await pollUntilDone((await contentResponse.json()).task_id)).status,'succeeded');
  const geminiImageUrl='https://images.example/nano-banana-3.png';
  await billing.rechargeAccount(account.accountId, 5);
  providerResult={candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:geminiImageUrl}}]}}]};
  const urlResponse=await request('/api/generate',{method:'POST',body:JSON.stringify({...body,routeId:nanoBanana3Route.id,modelId:'gemini-nano-banana-3',image_size:'4k',clientRequestId:'nano-banana-3-native-url'})});
  assert.equal(urlResponse.status,202);
  const urlDone=await pollUntilDone((await urlResponse.json()).task_id);
  assert.equal(urlDone.status,'succeeded');
  assert.deepEqual(urlDone.images,[geminiImageUrl],'Gemini image URLs remain URLs instead of being wrapped as base64');
  await billing.rechargeAccount(account.accountId, 5);
  const markdownImageUrl='https://images.example/nano-banana-3-markdown.png';
  providerResult={candidates:[{content:{parts:[{text:`![generated image](${markdownImageUrl})`} ]}}]};
  const markdownResponse=await request('/api/generate',{method:'POST',body:JSON.stringify({...body,routeId:nanoBanana3Route.id,modelId:'gemini-nano-banana-3',image_size:'4k',clientRequestId:'nano-banana-3-native-markdown-url'})});
  assert.equal(markdownResponse.status,202);
  const markdownDone=await pollUntilDone((await markdownResponse.json()).task_id);
  assert.equal(markdownDone.status,'succeeded');
  assert.deepEqual(markdownDone.images,[markdownImageUrl],'Gemini markdown image URLs are extracted from the text part');
  await billing.rechargeAccount(account.accountId, 8);
  providerResult={candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'AAAA'}}]}}]};
  const wukongResponse=await request('/api/generate',{method:'POST',body:JSON.stringify({...body,routeId:nanoBanana3WukongRoute.id,modelId:'gemini-nano-banana-3',image_size:'8k',aspect_ratio:'16:9',clientRequestId:'nano-banana-3-wukong-8k'})});
  assert.equal(wukongResponse.status,202);
  const wukongAck=await wukongResponse.json();
  assert.equal((await pollUntilDone(wukongAck.task_id)).status,'succeeded');
  assert.equal(geminiNativeRequests.at(-1).url,'/v1beta/models/gemini-nano-banana-3:generateContent');
  assert.equal(geminiNativeRequests.at(-1).body.generationConfig.imageConfig.imageSize,'8K');
  assert.equal((await billing.getAccountSummary(account.accountId)).points,0,'the Wukong 8K call charges eight points');
  const buffer=await require('sharp')({create:{width:4,height:3,channels:3,background:'#123456'}}).png().toBuffer();
  const saved=await realAssets.prepare({resultUrls:[`data:image/png;base64,${buffer.toString('base64')}`],context:{userId:reg.user.userId,taskId:ack.task_id}});
  await realAssets.drain();
  const publicAssetUrl=`http://127.0.0.1:${server.address().port}${saved.resultUrls[0]}`;
  const imageResponse=await fetch(publicAssetUrl);
  assert.equal(imageResponse.status,200,'img elements can load signed assets without a session header');
  assert.match(imageResponse.headers.get('content-type'),/^image\/png/);
  assert.deepEqual(Buffer.from(await imageResponse.arrayBuffer()),buffer,'asset route serves original bytes');
  const tampered=new URL(publicAssetUrl);tampered.searchParams.set('token',`${tampered.searchParams.get('token')}x`);
  assert.equal((await fetch(tampered)).status,404);
  const unsigned=new URL(publicAssetUrl);unsigned.search='';assert.equal((await fetch(unsigned)).status,404);
  assetNow+=2000;assert.equal((await fetch(publicAssetUrl)).status,410);
  const previewUrl=`http://127.0.0.1:${server.address().port}${saved.previewUrls[0]}`;
  const previewResponse=await fetch(previewUrl);
  assert.equal(previewResponse.status,200,'a fresh client still reads the retained preview after original expiry');
  assert.match(previewResponse.headers.get('content-type'),/^image\/webp/);
  const originalWithPreviewToken=new URL(publicAssetUrl);originalWithPreviewToken.search=new URL(previewUrl).search;
  assert.equal((await fetch(originalWithPreviewToken)).status,404,'preview access does not grant original access');
});
