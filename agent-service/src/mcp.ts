import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { Compile } from 'typebox/compile';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { IndustrialToolError, type ToolErrorCode } from './tool-errors.js';
import { IndustrialClient, HttpError } from './industrial.js';
import { industrialTools, maintenanceTools } from './tools.js';
import { vaultTimingFields, vaultTraceKey, type VaultTrace } from './vault-trace.js';

const { INDUSTRIAL_GATEWAY_URL: baseUrl, INDUSTRIAL_DELEGATED_TOKEN: token,
  INDUSTRIAL_DELEGATION_ASSERTION: assertion, INDUSTRIAL_AGENT_ROLE: role } = process.env;
if (!baseUrl || !token?.startsWith('Bearer ') || !assertion || (role !== 'data' && role !== 'maintenance')) {
  throw new Error('MCP 仅接受数据或运维角色的委派凭据');
}
const gateway = { baseUrl, token, assertion };
const makeTools = (api: IndustrialClient): AgentTool<any>[] =>
  role === 'data' ? industrialTools(api) : maintenanceTools(api);
const tools = makeTools(new IndustrialClient(baseUrl, token, undefined, assertion));
const server = new Server({ name: 'industrial-' + role, version: '0.2.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools.map(tool => ({
  name: tool.name, description: tool.description, inputSchema: tool.parameters,
})) }));
server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const timing: VaultTrace = {storageMs:0, abeAlgoMs:0, abeRpcMs:0, aesDecMs:0};
  const api = new IndustrialClient(gateway.baseUrl, gateway.token, extra.signal, gateway.assertion, undefined,
    trace => { for (const key of vaultTimingFields) timing[key] = (timing[key] ?? 0) + (trace[key] ?? 0); });
  const tool = makeTools(api).find(item => item.name === request.params.name);
  if (!tool) return failure('ACCESS_DENIED');
  const args = request.params.arguments ?? {};
  if (!Compile(tool.parameters).Check(args)) return failure('INVALID_ARGUMENT');
  try {
    const result = await tool.execute(String(extra.requestId), args, extra.signal);
    return { content: result.content, structuredContent: result.details as Record<string, unknown>,
      _meta: {[vaultTraceKey]:timing} };
  } catch (error) {
    if (error instanceof IndustrialToolError) return failure(error.code, timing);
    if (error instanceof HttpError) {
      if (error.message === 'DENY_GCM_AUTH' || error.message === 'DENY_POLICY' ||
          error.message === 'DENY_CRYPTO_UNAVAILABLE' || error.message === 'DENY_STORAGE_UNAVAILABLE' ||
          error.message === 'DENY_AUDIT_UNAVAILABLE') return failure(error.message, timing);
      if (error.status === 401) return failure('SESSION_EXPIRED');
      if (error.status === 403) return failure('ACCESS_DENIED');
      if (error.status === 400) return failure('INVALID_ARGUMENT');
    }
    return failure('UNAVAILABLE', timing);
  }
});
function failure(code: ToolErrorCode, timing?: VaultTrace) {
  return { isError: true, structuredContent: { code }, ...(timing && {_meta:{[vaultTraceKey]:timing}}), content: [{ type: 'text' as const, text: code }] };
}

await server.connect(new StdioServerTransport());
