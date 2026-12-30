import type { Task } from '../src/store.js';

export const range = '2026-11-08 12:00 至 12:10';
export const timestamp = (minute: string) => `2026-11-08T12:${minute}:00+08:00`;
const history = `查询 RHF-01 在 ${range} 的炉温趋势、最高温度和首次越限时刻`;
const analysis = history + '，解释变化过程';
const historyAnswer = '最高温度 1300 °C，首次越限 2026-11-08 12:05（UTC+8）。[E2]';
export const comparisonEnd = '45';
const comparison = `计算 RHF-01 炉温和 IDF-01 转速在 2026-11-08 12:00 至 12:${comparisonEnd} 的相关系数，判断越限先后`;
const comparisonAnswer = '10 个对齐采样，相关系数 -1.0。RHF-01 在 12:05 首次越限，比 IDF-01 早 5 分钟。[E2]';
const samplingResult = /最高温度 1300 °C.*首次越限 2026-11-08 12:05.*\[E2\]/;
const comparisonResult = /10 个对齐采样.*相关系数 -1\.0.*RHF-01 在 12:05.*早 5 分钟.*\[E2\]/;

export interface Scenario {
  id: string;
  label: string;
  prompt: string;
  replies: (string | { tool: string; args: Record<string, unknown> })[];
  scope?: 'diagnostic' | 'furnace';
  fault?: 'no-output' | 'stream-drop' | 'revoked';
  previous?: true;
  status: Task['status'];
  result: RegExp;
  forbid?: RegExp;
  tools: string[];
  modelRequests: number;
  switches?: number;
}

export const scenarios: Scenario[] = [
  {
    id: 'sampling', label: '单机历史采样', prompt: history, replies: [],
    status: 'completed', result: /首末读数上升.*最高值 1300 °C.*\[E2\][\s\S]*首次采到越限.*12:05.*\[E2\]/,
    tools: ['RHF-01/history'], modelRequests: 0,
  },
  {
    id: 'tool-planning', label: '模型按轮选择工具',
    prompt: '查询 2026-11-08 的 12:00 至 12:10，给出 RHF-01 炉温趋势、最高温度和首次越限时刻',
    replies: [
      { tool: 'get_catalog', args: {} },
      { tool: 'consult_data', args: { taskKind: 'single_trend', deviceCodes: ['RHF-01'], metrics: ['temperature'] } },
      historyAnswer,
    ],
    status: 'completed', result: samplingResult, tools: ['RHF-01/history'], modelRequests: 3,
  },
  {
    id: 'comparison', label: '双机相关性与越限时序', prompt: comparison, replies: [],
    status: 'completed', result: /10 个对齐采样点.*相关系数为 -1\*\*.*\[E2\][\s\S]*RHF-01.*12:05.*IDF-01.*12:10.*早 .*5 分钟.*\[E2\]/,
    tools: ['RHF-01/history', 'IDF-01/history'], modelRequests: 0,
  },
  {
    id: 'correlation-repair', label: '错误相关系数修复', prompt: comparison + '，解释两者的关系',
    replies: ['10 个对齐采样，相关系数 -0.75。[E2]', comparisonAnswer],
    status: 'completed', result: comparisonResult, forbid: /-0\.75/,
    tools: ['RHF-01/history', 'IDF-01/history'], modelRequests: 2,
  },
  {
    id:'sparse-comparison', label:'小样本不能支持相关性',
    prompt:'计算 RHF-01 炉温和 IDF-01 转速在 '+range+' 的相关系数',
    replies:['只有 3 个对齐采样，无法判断相关性。[E2]'],
    status:'completed', result:/3 个对齐采样.*无法判断相关性.*\[E2\]/,
    tools:['RHF-01/history','IDF-01/history'], modelRequests:1,
  },
  {
    id: 'diagnostic', label: '仅定性权限的受控诊断', scope: 'diagnostic',
    prompt: history, replies: ['该设备出现越限，趋势上升。当前权限仅能查看定性诊断。[E2]'],
    status: 'completed', result: /出现越限.*趋势上升.*\[E2\]/, forbid: /1300|1250|°C|rpm/,
    tools: ['RHF-01/diagnose'], modelRequests: 1,
  },
  {
    id: 'out-of-scope', label: '不可见设备拒绝访问', scope: 'furnace',
    prompt: `查询 IDF-01 在 ${range} 的引风机转速趋势`, replies: ['当前账号无权读取该设备。[E1]'],
    status: 'completed', result: /当前授权范围内无法读取.*\[E1\]/, forbid: /1040|1080|1120|rpm/,
    tools: [], modelRequests: 0,
  },
  {
    id: 'citation-repair', label: '错误引用修复', prompt: analysis,
    replies: ['最高温度 9999 °C，证据见 [E99]。', historyAnswer],
    status: 'completed', result: samplingResult,
    forbid: /9999|E99/, tools: ['RHF-01/history'], modelRequests: 2,
  },
  {
    id:'repeated-invalid-answer', label:'证据修正失败后交付核验事实', prompt:analysis,
    replies:['最高温度 9999 °C [E99]。','最高温度 9900 °C [E90]。'],
    status:'completed', result:/最高值 1300 °C.*首次越限 2026-11-08 12:05/,
    forbid:/9999|9900|E99|E90/, tools:['RHF-01/history'], modelRequests:2,
  },
  {
    id: 'follow-up', label: '原会话证据追问', previous: true,
    prompt: '总结上一轮的结论', replies: ['上一轮最高温度 1300 °C，首次越限 12:05。[H1E2]'],
    status: 'completed', result: /最高温度 1300 °C.*首次越限 12:05.*\[H1E2\]/,
    tools: [], modelRequests: 1,
  },
  {
    id: 'no-output', label: '主模型无首包，备用完成', prompt: analysis, fault: 'no-output',
    replies: [historyAnswer], status: 'completed', result: /最高温度 1300 °C.*\[E2\]/,
    tools: ['RHF-01/history'], modelRequests: 2, switches: 1,
  },
  {
    id: 'stream-drop', label: '生成中断后保留采样证据', prompt: analysis, fault: 'stream-drop',
    replies: [], status: 'failed', result: /\[E2\].*最高值 1300 °C.*首次越限 2026-11-08 12:05/,
    forbid: /未核验草稿/, tools: ['RHF-01/history'], modelRequests: 1,
  },
  {
    id: 'revoked', label: '生成中撤权后中止', prompt: analysis, fault: 'revoked',
    replies: [], status: 'cancelled', result: /^$/, tools: ['RHF-01/history'], modelRequests: 1,
  },
];
