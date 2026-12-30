import { createHash, createHmac } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { IndustrialClient } from './industrial.js';

export type AgentRole = 'coordinator' | 'data' | 'maintenance';
export type DelegatedAccess = { authorization: string; assertion: string; role: AgentRole; expiresAt: number };

export async function loadDelegationKey(): Promise<Buffer> {
  let value = process.env.THESIS_DELEGATION_KEY;
  if (!value) {
    const path = process.env.THESIS_DELEGATION_KEY_FILE || join(homedir(), '.local', 'state', 'industrial-thesis', 'delegation.key');
    const info = await lstat(path);
    if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error('委派签名密钥文件必须为仅所属用户可读的普通文件');
    value = (await readFile(path, 'utf8')).trim();
  }
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error('委派签名密钥格式无效');
  return Buffer.from(value, 'base64url');
}

// Keep each task/role lease independent. Refresh ahead of a tool's 20-second timeout.
export function taskCredentials(deadline: number, issue: (exp: number) => Promise<DelegatedAccess>,
  now: () => number = Date.now): () => Promise<DelegatedAccess> {
  let cached: DelegatedAccess | undefined;
  let pending: Promise<DelegatedAccess> | undefined;
  return async () => {
    const time = now();
    if (time >= deadline) throw new Error('任务已到执行时限');
    const end = Math.ceil(deadline / 1000);
    if (cached && (cached.expiresAt === end || cached.expiresAt * 1000 > time + 25000)) return cached;
    if (!pending) {
      const exp = Math.min(end, Math.floor(time / 1000) + 120);
      pending = issue(exp).then(credentials => cached = credentials).finally(() => { pending = undefined; });
    }
    const credentials = await pending;
    if (now() >= deadline) throw new Error('任务已到执行时限');
    return credentials;
  };
}

export async function delegateTask(api: IndustrialClient, key: Buffer, authorization: string, username: string, taskId: string, role: AgentRole, exp: number, leaseEpoch = 0): Promise<DelegatedAccess> {
  if (!Number.isSafeInteger(leaseEpoch) || leaseEpoch < 0) throw new Error('委派任务代次无效');
  const sessionHash = createHash('sha256').update(authorization).digest('hex');
  const body = Buffer.from(JSON.stringify({ username, taskId, agentRole: role, exp, sessionHash, leaseEpoch })).toString('base64url');
  const assertion = body + '.' + createHmac('sha256', key).update(body).digest('base64url');
  const { token } = await api.exchange(assertion);
  return { authorization: 'Bearer ' + token, assertion, role, expiresAt: exp };
}
