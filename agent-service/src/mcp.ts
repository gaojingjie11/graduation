import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { Compile } from 'typebox/compile';
import type { AgentTool } from '@earendil-works/pi-agent-core';
import { IndustrialClient } from './industrial.js';
import { industrialTools, maintenanceTools } from './tools.js';

const { INDUSTRIAL_GATEWAY_URL: baseUrl, INDUSTRIAL_DELEGATED_TOKEN: token,
  INDUSTRIAL_DELEGATION_ASSERTION: assertion, INDUSTRIAL_AGENT_ROLE: role } = process.env;
if (!baseUrl || !token?.startsWith('Bearer ') || !assertion || (role !== 'data' && role !== 'maintenance')) {
  throw new Error('MCP 仅接受数据或运维角色的委派凭据');
}
const api = new IndustrialClient(baseUrl, token, undefined, assertion);
const tools: AgentTool<any>[] = role === 'data' ? industrialTools(api) : maintenanceTools(api);
const server = new Server({ name: 'industrial-' + role, version: '0.2.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools.map(tool => ({
  name: tool.name, description: tool.description, inputSchema: tool.parameters,
})) }));
server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const tool = tools.find(item => item.name === request.params.name);
  if (!tool) throw new Error('该角色没有此工具');
  const args = request.params.arguments ?? {};
  if (!Compile(tool.parameters).Check(args)) throw new Error('工具参数格式错误');
  const result = await tool.execute(String(extra.requestId), args, extra.signal);
  return { content: result.content, structuredContent: result.details as Record<string, unknown> };
});
await server.connect(new StdioServerTransport());
