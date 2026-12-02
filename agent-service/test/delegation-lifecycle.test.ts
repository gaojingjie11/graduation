import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { taskCredentials, type DelegatedAccess } from '../src/delegation.js';
import { McpBridge } from '../src/bridge.js';
import { IndustrialToolError } from '../src/tool-errors.js';

test('role lease refresh is single-flight, respects revocation and stops at the original deadline', async () => {
  let now = 0;
  let valid = true;
  const expirations: number[] = [];
  const lease = taskCredentials(300000, async exp => {
    expirations.push(exp);
    if (!valid) throw new Error('revoked');
    return { role:'data', authorization:'test', assertion:'test', expiresAt:exp };
  }, () => now);
  await Promise.all([lease(),lease()]);
  assert.deepEqual(expirations,[120]);
  now = 100000;
  valid = false;
  await assert.rejects(lease(),/revoked/);
  valid = true;
  assert.equal((await lease()).expiresAt,220);
  now = 211000;
  assert.equal((await lease()).expiresAt,300);
  now = 299999;
  assert.equal((await lease()).expiresAt,300);
  now = 300000;
  await assert.rejects(lease(),/时限/);
  assert.deepEqual(expirations,[120,220,220,300]);
});

test('stdio bridge preserves actionable error codes and never returns upstream error text', async () => {
  const server = createServer((_req,res) => {
    res.writeHead(403,{'Content-Type':'application/json'});
    res.end(JSON.stringify({message:'untrusted internal detail'}));
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const credentials: DelegatedAccess = {role:'data',authorization:'Bearer fixture',assertion:'fixture',expiresAt:120};
  const bridge = new McpBridge('http://127.0.0.1:'+address.port,credentials);
  try {
    await bridge.connect();
    for (const [args,code] of [[{unknown:true},'INVALID_ARGUMENT'],[{},'ACCESS_DENIED']] as const) {
      await assert.rejects(bridge.call('query_alarms',args), (error: unknown) =>
        error instanceof IndustrialToolError && error.code === code && !error.message.includes('internal detail'));
    }
  } finally {
    await bridge.close();
    server.closeAllConnections();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
  }
});
