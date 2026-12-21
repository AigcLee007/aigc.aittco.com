const mj = require('./midjourneyV9.cjs');
const fail = (message,status = 400) => { throw Object.assign(new Error(message),{status}); };
const actionKey = (id,index,action) => [id,index,action].join('-');
const combo = ['auto_subtle','auto_creative'];
const extractModes = ['extract','creative','subtle'];
const sum = (a,b) => Math.round((a+b)*10)/10;

// Only site task IDs cross the UI boundary. Bind each child to its owner's original route and key.
function createV9Jobs(deps) {
  async function config(includeInactive = false) {
    const route = await deps.route(mj.ROUTE,{includeInactive});
    mj.validateRoute(route);
    if (!includeInactive) {
      const model = await deps.model(mj.MODEL,{includeInactive:true});
      if (!model || model.isActive === false || route.isActive === false) fail('Midjourney V9 已停用');
    }
    if (!includeInactive && !mj.available(route)) fail('V9 稳定线路尚未配置或已停用');
    const key = deps.key(route);
    if (!key) fail('V9 未配置 Midjourney 密钥',503);
    return {route,key};
  }
  async function source(userId, id, index, key) {
    if (!/^job-[a-zA-Z0-9_-]+$/.test(id) || !Number.isInteger(index)) fail('无效的图片编号');
    const record = await deps.record(id);
    if (!record || String(record.userId)!==String(userId) || record.modelId!==mj.MODEL ||
        record.routeId!==mj.ROUTE) fail('找不到该 V9 图片',404);
    if (record.status !== 'SUCCESS' || !record.meta?.mj9?.upstream) fail('V9 任务尚未完成结算，请稍后重试',409);
    const parent = record.meta.mj9;
    if (parent.keyStamp !== mj.stamp(key)) fail('原线路密钥已变更，无法继续操作');
    if (index<1 || index>parent.count) fail('图片编号超出范围');
    return record;
  }
  async function prior(userId, id, index, action) {
    const result = await deps.list(userId,{mj9Key:actionKey(id,index,action),mediaType:'IMAGE',status:'SUCCESS',pageSize:1});
    return result.records[0];
  }
  async function options(userId,id,index) {
    const {route,key} = await config();
    const record = await source(userId,id,index,key);
    const info = record.meta.mj9;
    const allowed = mj.actions(info);
    const previous = allowed.includes('extract') ? await prior(userId,id,index,'extract') : null;
    const items = [];
    const prices = mj.prices(route.mj9Prices);
    for (const action of allowed) {
      // Standard images are already 1K. Keep the extraction step internal to 4K.
      if (action === 'extract' && !info.hd) continue;
      const saved = action==='extract' ? previous : extractModes.includes(action) ? await prior(userId,id,index,action) : null;
      const label = action==='extract' ? '提取 2K 高清原图' : mj.names[action];
      if (saved || prices[action]) items.push({action,label,points:saved?0:prices[action],saved:saved?.taskId});
    }
    if (allowed.includes('extract') && (previous || prices.extract)) {
      for (const mode of ['subtle','creative']) {
        if (!prices[mode]) continue;
        const saved = previous && await prior(userId,previous.taskId,1,mode);
        items.push({action:'auto_'+mode,label:mj.names[mode],
          points:saved?0:sum(previous?0:prices.extract,prices[mode]),saved:saved?.taskId,
          breakdown:!previous ? [prices.extract,prices[mode]] : null});
      }
    }
    return {items, hd:!!info.hd, size:record.outputSize, count:info.count, prompt:record.prompt,
      preview:record.meta.previewUrls?.[index-1] || record.resultUrls?.[index-1]};
  }
  async function submit(user, body) {
    const {userId} = user;
    let {parentId,index,action,clientRequestId,expectedPoints,uiMode} = body;
    const {route,key} = await config();
    let parent = await source(userId,parentId,index,key);
    let next = null;
    if (combo.includes(action)) {
      const mode=action.slice(5);
      const saved=await prior(userId,parentId,index,'extract');
      if (saved) {
        parentId=saved.taskId;
        index=1;
        parent=await source(userId,parentId,index,key);
        action=mode;
      } else {
        action='extract';
        next={action:mode,points:mj.cost(route,mode)};
      }
    }
    const plan=mj.follow(parent.meta.mj9,action,index,route);
    if (expectedPoints !== sum(plan.points,next?.points||0)) fail('价格或提取状态有变化，请重新打开操作面板',409);
    const ref=actionKey(parentId,index,action);
    if (extractModes.includes(action)) {
      const saved=await prior(userId,parentId,index,action);
      if (saved) return {task_id:saved.taskId,reused:true};
      // Deterministic IDs collapse concurrent clicks; only a confirmed failure permits a new attempt.
      clientRequestId='mj9-'+ref;
      for (let i=0;i<20;i++) {
        const old=await deps.find(clientRequestId,String(userId));
        if (!old) break;
        if (old.status!=='failed') {
          if (old.modelId!==mj.MODEL || (old.mj9 && old.mj9.ref!==ref)) fail('任务编号冲突，请刷新后再试',409);
          if ((old.mj9Next?.action||null)!==(next?.action||null)) fail('该图片正在处理，请在完成后继续',409);
          return {task_id:old.taskId};
        }
        clientRequestId='mj9-retry-'+old.taskId;
      }
    }
    return deps.enqueue({userId,identity:user,endpoint:'/api/generate',body:{
      clientRequestId,uiMode:uiMode==='classic'?'classic':'canvas',modelId:mj.MODEL,routeId:mj.ROUTE,
      prompt:parent.prompt,aspect_ratio:parent.aspectRatio,image_size:plan.size,n:1,storageMode:'standard',
      mjAction:{parentId,index,action,ref,next},expectedPoints:plan.points,
    }});
  }
  async function execute(job,body,context,req) {
    const {route,key}=await config();
    const op=body.mjAction;
    const parent=op && await source(job.userId,op.parentId,op.index,key);
    const plan=op ? mj.follow(parent.meta.mj9,op.action,op.index,route) : mj.initial(body,route);
    if (body.expectedPoints!==plan.points) fail('V9 价格已变更，请重新提交');
    const account=await deps.account(req);
    const action='MJ9 '+mj.names[plan.action];
    await deps.charge(account.accountId,plan.points,{action,modelId:mj.MODEL,routeId:route.id,model:'Midjourney V9',mode:'async'});
    const record=await deps.create({req,billingAccount:account,actionName:action,route,modelId:mj.MODEL,modelName:'Midjourney V9',
      prompt:body.prompt,quantity:plan.count,aspectRatio:body.aspect_ratio,outputSize:plan.size,uiMode:body.uiMode});
    if (!record?.id) fail('V9 任务记录创建失败');
    const submitted=await mj.request(route,key,context.signal,plan.payload);
    if (!submitted.upstream) fail(submitted.error || 'V9 提交失败');
    const info={upstream:submitted.upstream,keyStamp:mj.stamp(key),action:plan.action,hd:plan.hd,count:plan.count,
      parentId:op?.parentId,index:op?.index,ref:op?.ref,points:plan.points};
    await context.persist({mj9:info,mj9Next:op?.next||null,innerTaskId:submitted.upstream});
    return {task_id:submitted.upstream,status:'queued'};
  }
  async function poll(job,context) {
    const {route,key}=await config(true);
    if (mj.stamp(key)!==job.mj9.keyStamp) return {status:'failed',error:'V9 密钥已变更'};
    return mj.request(route,key,context.signal,null,job.mj9.upstream);
  }
  // The extraction is already settled. A second durable job owns the 4K charge and refund.
  const chaining=new Map();
  async function chain(job) {
    if (!job.mj9Next || job.mj9Continuation) return;
    if (chaining.has(job.taskId)) return chaining.get(job.taskId);
    const work=(async()=>{
      const current=await deps.get(job.taskId);
      if (current?.mj9Continuation) return;
      const next=job.mj9Next;
      let result;
      try {
        result=await submit({userId:job.userId},{parentId:job.taskId,index:1,action:next.action,
          expectedPoints:next.points,uiMode:job.uiMode});
      } catch (error) {
        result={error:'单图已保留，4K 未提交：'+error.message};
      }
      await deps.update(job.taskId,{mj9Continuation:result});
    })();
    chaining.set(job.taskId,work);
    try { await work; } finally { chaining.delete(job.taskId); }
  }
  return {config,execute,poll,options,submit,chain};
}
module.exports={createV9Jobs};
