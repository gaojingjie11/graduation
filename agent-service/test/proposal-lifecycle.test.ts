import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { coordinatorTools } from '../src/coordinator-tools.js';
import { delegateTask } from '../src/delegation.js';
import { IndustrialClient } from '../src/industrial.js';

test('proposal retries keep the operation key, including after a lost first response', async t => {
  const messages: {operationId:string; payload:Record<string,string>}[]=[];
  const server=createServer(async(req,res)=>{
    let raw='';
    for await (const chunk of req) raw+=chunk;
    messages.push(JSON.parse(raw));
    if (messages.length===1) { res.destroy(); return; }
    const {payload}=messages.at(-1)!;
    const conflict=payload.title==='修改';
    res.writeHead(conflict?409:200,{'Content-Type':'application/json'});
    res.end(JSON.stringify(conflict?{message:'冲突'}:{data:{id:payload.deviceCode,status:'pending',title:payload.title,actionType:'create_workorder',payload}}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.closeAllConnections();server.close()});
  const address=server.address();
  assert.ok(address && typeof address!=='string');
  const api=new IndustrialClient('http://127.0.0.1:'+address.port,'Bearer fixture');
  const ids:string[]=[];
  const tool=coordinatorTools(api,async()=>[],id=>ids.push(id),()=>{}).find(t=>t.name==='propose_action')!;
  const send=async(payload:Record<string,string>)=>tool.execute('model-call',{actionType:'create_workorder',payload} as never);
  const payload={deviceCode:'RHF-02',priority:'medium',title:'检查',summary:'检查设备'};
  await assert.rejects(send(payload));
  assert.deepEqual(ids,[]);
  await send(payload);
  await send(Object.fromEntries(Object.entries(payload).reverse()));
  await assert.rejects(send({...payload,title:'修改'}),/冲突/);
  await send({...payload,deviceCode:'RHF-01'});
  const key=messages[0].operationId;
  assert.match(key,/^[a-f0-9]{64}$/);
  assert.ok(messages.some(m=>m.payload.title==='修改' && m.operationId===key));
  assert.ok(messages.filter(m=>m.payload.deviceCode==='RHF-02').every(m=>m.operationId===key));
  assert.notEqual(key,messages.at(-1)!.operationId);
  assert.deepEqual(ids,['RHF-02','RHF-01']);
});

test('delegation carries the current lease epoch in its signed assertion', async()=>{
  class Client extends IndustrialClient {
    override async exchange(raw:string) {
      assert.equal(JSON.parse(Buffer.from(raw.split('.')[0],'base64url').toString()).leaseEpoch,5);
      return {token:'fixture'};
    }
  }
  const api=new Client('http://127.0.0.1','');
  const args=[api,Buffer.alloc(32,3),'fixture','member','task','data',1000] as const;
  await delegateTask(...args,5);
  await assert.rejects(delegateTask(...args,-1),/代次/);
});
