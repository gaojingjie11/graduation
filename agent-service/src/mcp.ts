import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { loadConfig } from './config.js';
import { IndustrialClient, canUseKnowledge } from './industrial.js';
import { industrialTools } from './tools.js';

const config = await loadConfig();
const token = process.env.INDUSTRIAL_SESSION_TOKEN;
if (!token?.startsWith('Bearer ')) throw new Error('MCP 运行需要当前用户的工业平台会话');
const api = new IndustrialClient(config.industrialApiBaseUrl, token);
const knowledgeAllowed = canUseKnowledge(await api.session());
const tools = industrialTools(api).filter((tool) => knowledgeAllowed || tool.name !== 'search_knowledge');
const server = new Server({ name: 'industrial-operations', version: '0.1.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools.map((tool) => ({
  name: tool.name, description: tool.description, inputSchema: tool.parameters,
})) }));
server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const tool = tools.find((item) => item.name === request.params.name);
  if (!tool) throw new Error('未知工业工具');
  // Agent-core validates schemas on its normal path. MCP clients get the same validation here.
  const { Compile } = await import('typebox/compile');
  const validator = Compile(tool.parameters);
  const args = request.params.arguments ?? {};
  if (!validator.Check(args)) throw new Error('工具参数格式错误');
  const result = await tool.execute(String(extra.requestId), args, extra.signal);
  return { content: result.content, structuredContent: result.details as Record<string, unknown> };
});
await server.connect(new StdioServerTransport());
