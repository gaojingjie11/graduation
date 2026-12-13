import { resolve } from 'node:path';
import { serviceRoot } from './config.js';
import { readChunks } from './knowledge.js';

// The publishing command pipes the compiled corpus directly to the Go gateway.
if (process.stdout.isTTY) throw new Error('请将输出通过管道传给后端的 -publish-knowledge 命令');
const chapters = await readChunks(resolve(serviceRoot, 'knowledge'), false);
if (!chapters.length) throw new Error('没有可发布的规程章节');
process.stdout.write(JSON.stringify(chapters));
