import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import { IndustrialToolError, toolErrorCode } from './tool-errors.js';
import { vaultTrace, vaultTraceKey, type VaultTrace } from './vault-trace.js';
import { serviceRoot } from './config.js';
import type { DelegatedAccess } from './delegation.js';

export class McpBridge {
  private client = new Client({ name: 'industrial-agent-core', version: '0.1.0' });
  private transport: StdioClientTransport;
  constructor(gateway: string, credentials: DelegatedAccess) {
    const source = import.meta.url.endsWith('.ts');
    this.transport = new StdioClientTransport({
      command: process.execPath,
      args: [...(source ? ['--import', 'tsx'] : []), fileURLToPath(new URL(source ? './mcp.ts' : './mcp.js', import.meta.url))],
      cwd: serviceRoot,
      env: { INDUSTRIAL_GATEWAY_URL: gateway, INDUSTRIAL_DELEGATED_TOKEN: credentials.authorization,
        INDUSTRIAL_DELEGATION_ASSERTION: credentials.assertion, INDUSTRIAL_AGENT_ROLE: credentials.role },
      stderr: 'pipe',
    });
    // Drain immediately, including startup diagnostics. Raw stderr can contain credentials.
    this.transport.stderr?.on('data', () => {});
  }
  async connect(signal?: AbortSignal) {
    const budget = AbortSignal.timeout(10000);
    const options = { signal: signal ? AbortSignal.any([signal,budget]) : budget };
    options.signal.throwIfAborted();
    await this.client.connect(this.transport, options);
    return (await this.client.listTools(undefined, options)).tools.map((tool) => tool.name);
  }
  async call(name: string, args: Record<string, unknown>, signal?: AbortSignal, onVaultTrace?: (trace: VaultTrace) => void): Promise<unknown> {
    const result = await this.client.callTool({ name, arguments: args }, undefined, { signal, timeout: 20000 })
      .catch(() => {
        signal?.throwIfAborted();
        throw new IndustrialToolError('UNAVAILABLE');
      });
    const timing = vaultTrace(result._meta?.[vaultTraceKey]);
    if (timing) onVaultTrace?.(timing);
    if (result.isError) {
      const details = result.structuredContent;
      const code = details && typeof details === 'object' && 'code' in details ? details.code : undefined;
      throw new IndustrialToolError(toolErrorCode(code));
    }
    if (result.structuredContent) return result.structuredContent;
    const text = Array.isArray(result.content) ? result.content.filter((item) => item.type === 'text').map((item) => item.text).join('\n') : '';
    return text ? JSON.parse(text) : {};
  }
  async close() { await this.client.close(); }
}
