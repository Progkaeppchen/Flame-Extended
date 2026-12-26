const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../client/public/launch-flow.mjs');
const intent = { id: 1, entity: 'switch.test', createdAt: 0 };
const response = {appId:1,entityId:intent.entity,url:'http://server:8000/',delaySeconds:10,state:'on',pending:null,alreadyOn:false};
const fixture = (results) => {
  let time=0; const paths=[], opened=[], messages=[];
  return { paths,opened,messages, args: {
    intent, now:()=>time, wait:async ms=>{time+=ms;}, progress:t=>messages.push(t), navigate:u=>opened.push([u,time]),
    request:async(path,body)=>{ paths.push(path); assert.deepEqual(body,{action:'start',expectedEntity:intent.entity}); return results.shift(); }
  }};
};
test('already running opens immediately without delay or additional checks', async()=>{
  const {launchFlow}=await load(),f=fixture([{...response,alreadyOn:true}]);
  await launchFlow(f.args);
  assert.deepEqual(f.opened,[[response.url,0]]);
  assert.equal(f.paths.length,1);
});
test('cold start waits for full stack then extra delay, without contacting app URL',async()=>{
  const {launchFlow}=await load(),f=fixture([
    {...response,state:'on',stackState:'busy',pending:'on'},
    {...response,stackState:'on'}, {...response,stackState:'on'}
  ]);
  await launchFlow(f.args);
  assert.deepEqual(f.opened,[[response.url,12000]]);
  assert.deepEqual(f.paths,['/api/home-assistant/apps/1/launch','/api/home-assistant/apps/1/launch-state','/api/home-assistant/apps/1/launch-state']);
});
test('partial, unavailable, stopped or changed settings never open a URL', async()=>{
  const {launchFlow}=await load();
  for(const results of [
    [{...response,stackState:'partial'}], [{...response,state:'unavailable'}],
    [response,{...response,state:'off'}], [response,{...response,url:'http://other/'}],
    [{...response,url:'javascript:alert(1)'}]
  ]){
    const f=fixture(results);
    await assert.rejects(launchFlow(f.args));
    assert.deepEqual(f.opened,[]);
  }
});
test('launch cancellation and timeout leave service untouched and never navigate', async()=>{
  const {launchFlow}=await load();
  const a=fixture([response]); a.args.cancelled=()=>true;
  await assert.rejects(launchFlow(a.args)); assert.equal(a.paths.length,0);
  const b=fixture([{...response,state:'off',pending:'on'},{...response,state:'off',pending:'on'}]);
  await assert.rejects(launchFlow({...b.args,timeoutMs:1000}),/timed out/);
  assert.equal(b.opened.length,0);
});
test('launch intent is short lived and consumed once, direct page access cannot start',async()=>{
  const {readIntent}=await load(); let raw=JSON.stringify(intent);
  const storage={getItem:()=>raw,removeItem:()=>{raw=null;}};
  assert.deepEqual(readIntent(storage,1000),intent);
  assert.throws(()=>readIntent(storage,1000));
  raw=JSON.stringify(intent);assert.throws(()=>readIntent(storage,61000));assert.equal(raw,null);
});
