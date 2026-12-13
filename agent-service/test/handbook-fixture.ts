import { resolve } from 'node:path';
import { serviceRoot } from '../src/config.js';
import { readChunks } from '../src/knowledge.js';

// Model the gateway's single-device, non-quantitative L1 response.
export const fanManuals = (await readChunks(resolve(serviceRoot,'knowledge'),false))
  .filter(chunk => chunk.level===1 && !chunk.telemetry && chunk.devices.every(code=>code==='IDF-01'));
