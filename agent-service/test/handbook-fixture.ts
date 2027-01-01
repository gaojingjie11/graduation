import { resolve } from 'node:path';
import { serviceRoot } from '../src/config.js';
import { readChunks } from '../src/knowledge.js';

// Model the gateway's single-device, non-quantitative L1 response.
const chapters=await readChunks(resolve(serviceRoot,'knowledge'),false);
export const fanTwoManuals=chapters.filter(c=>c.level===1 && !c.telemetry && c.devices.length===1 && c.devices[0]==='IDF-02');
export const fanManuals = chapters
  .filter(chunk => chunk.level===1 && !chunk.telemetry && chunk.devices.every(code=>code==='IDF-01'));
