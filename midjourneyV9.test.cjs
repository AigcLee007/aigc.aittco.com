const test = require('node:test');
const assert = require('node:assert/strict');
const mj = require('./midjourneyV9.cjs');
const route = { id: mj.ROUTE, modelFamily: mj.MODEL, pointCost: 16, mj9Prices: { hd: 18, extract: 3, subtle: 5, creative: 7, reroll: 11, variation: 8, high_variation: 9, low_variation: 10 } };
test('V9 isolates version, limits and prices from V8.2', () => {
  const p = mj.initial({ prompt:'lake', hd:true, aspect_ratio:'9:21', images:['https://example.com/1','https://example.com/2'] }, route);
  assert.equal(p.payload.version,'9');
  assert.equal(p.payload.hd,true);
  assert.equal(p.points,18);
  assert.equal(p.payload.size,'9:21');
  assert.equal(p.payload.images.length,2);
  for (const patch of [{prompt:'x --4k'}, {n:2}, {hd:'true'}, {images:Array(6).fill('https://example.com/1')}, {operation:'upscale'}, {version:'8.2'}])
    assert.throws(()=>mj.initial({prompt:'x',...patch},route),{status:400});
  assert.throws(()=>mj.initial({prompt:'x',hd:true},{...route,mj9Prices:{}}));
});
test('V9 follow-ups require the correct completed parent and never accept a client upstream ID', () => {
  const group = { action:'hd', hd:true, upstream:'group', count:4 };
  const up = mj.follow(group,'extract',3,route);
  assert.deepEqual(up.payload,{model:'Midjourney-全系列',operation:'upscale',task_id:'group',index:3,n:1});
  assert.equal(up.points,3);
  assert.equal(up.size,'2K');
  for(const action of ['variation','high_variation','low_variation','reroll']) {
    const p=mj.follow(group,action,2,route);
    assert.equal(p.payload.index,action==='reroll'?undefined:2);
    assert.equal(p.points,route.mj9Prices[action]);
  }
  for(const mode of ['creative','subtle']) {
    const p=mj.follow({...up,upstream:'single',count:1},mode,1,route);
    assert.deepEqual(p.payload,{model:'Midjourney-全系列',operation:'upscale_4k',task_id:'single',mode,n:1});
    assert.throws(()=>mj.follow(group,mode,1,route));
  }
  for (const index of [0,5,1.5]) assert.throws(()=>mj.follow(group,'extract',index,route));
  assert.throws(()=>mj.follow(group,'zoom',1,route));
  assert.throws(()=>mj.follow(group,'extract',1,{...route,mj9Prices:{}}));
});

test('manual activation only adds missing V9 rows and never returns credentials',async ()=>{
  const {activate,model,route:base}=require('./scripts/activate-midjourney-v9.cjs');
  const old={id:'midjourney-v8.2-osodm-wending',baseUrl:base.baseUrl,apiKey:'private-key',pointCost:23};
  const rows=new Map([[old.id,old]]);
  const store={
    getImageModelById:async id=>rows.get(id),
    getImageRouteById:async id=>rows.get(id),
    createManagedImageModel:async value=>rows.set(value.id,value),
    createManagedImageRoute:async value=>rows.set(value.id,value),
  };
  const params={store,env:{}};
  assert.equal((await activate(params)).keyReady,true);
  assert.equal(rows.size,1);
  assert.ok(!JSON.stringify(await activate({...params,apply:true})).includes('private-key'));
  assert.equal(rows.size,3);
  assert.equal(rows.get(model.id).routeFamily,mj.MODEL);
  assert.equal(rows.get(mj.ROUTE).apiKey,old.apiKey);
  assert.equal(rows.get(mj.ROUTE).pointCost,16);
  assert.equal(mj.available(rows.get(mj.ROUTE)),true);
  assert.equal(mj.available(old),false);
  rows.set(mj.ROUTE,{...base,isActive:false,pointCost:21});
  const result=await activate({...params,apply:true});
  assert.equal(result.route,'existing');
  assert.equal(rows.get(mj.ROUTE).pointCost,21);
  assert.equal(rows.get(mj.ROUTE).isActive,false);
  assert.equal(old.pointCost,23);
  assert.equal(require('./config/imageModels.json').models.some(item=>item.id===mj.MODEL),false);
  assert.equal(require('./config/imageRoutes.json').routes.some(item=>item.id===mj.ROUTE),false);
});
test('V9 prices allow only the independent supported actions and positive tenths',()=>{
  assert.deepEqual(mj.prices('{"hd":22.5,"subtle":-2,"creative":0,"unknown":42,"imagine":1}'),{hd:22.5});
  assert.deepEqual(mj.prices('bad'),{});
  assert.equal(mj.initial({prompt:'lake',aspect_ratio:'auto'},route).points,16);
  assert.throws(()=>mj.validateRoute({...require('./scripts/activate-midjourney-v9.cjs').route,baseUrl:'https://wrong.test'}));
});

test('both model menus place V9 immediately above V8.2 without editing managed rows', () => {
  const { model } = require('./scripts/activate-midjourney-v9.cjs');
  const v8 = require('./config/imageModels.json').models.find(m=>m.id==='midjourney-v8.2-tehui');
  assert.ok(model.sortOrder < v8.sortOrder);
  const old = Object.freeze({...model, sortOrder:99});
  for (const anchor of [v8, {...v8,id:'midjourney-v8.2'}]) {
    for (const rank of [3,10]) {
      const before = Object.freeze({id:'before',sortOrder:rank});
      const rows = Object.freeze([before,anchor,{id:'after',sortOrder:15},old]);
      const menu = mj.orderForDisplay(rows);
      const expected = ['before',model.id,anchor.id,'after'];
      assert.deepEqual(menu.map(m=>m.id),expected);
      assert.deepEqual([...menu].sort((a,b)=>a.sortOrder-b.sortOrder).map(m=>m.id),expected);
      assert.equal(anchor.sortOrder,10);
      assert.equal(old.sortOrder,99);
    }
  }
  assert.deepEqual(mj.orderForDisplay([v8]),[v8]);
  assert.deepEqual(mj.orderForDisplay([model]),[model]);
});
