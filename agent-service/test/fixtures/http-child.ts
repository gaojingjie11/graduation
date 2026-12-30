import type { AddressInfo } from 'node:net';
import { createAgentService } from '../../src/server.js';
import type { Config } from '../../src/config.js';

process.once('message',async (config:Config)=>{
  const {server}=await createAgentService(config);
  server.listen(0,'127.0.0.1',()=>process.send?.((server.address() as AddressInfo).port));
});
