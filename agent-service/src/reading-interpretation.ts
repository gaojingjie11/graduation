import {TaskAccessError} from './task-access.js';
import {deviceMentions} from './evidence-policy.js';

export const interpretationPrompt='你是热轧运维分析员。根据同一设备前后两个时段的观测均值，提出一个可以查记录验证的原因假设和一个核查动作。只输出包含 hypothesis、check 两个字符串的 JSON 对象。假设须以“可能”开头，核查须以“核对”“对照”“查看”或“复核”开头，每项不超过四十个汉字。不要报数字、设备编号、时刻、引用、结论或控制指令。假设只列一项待核实的运行条件，不要使用导致、造成、引起、影响、致使等因果表述，不猜测故障或记录失真。核查应优先对照设定值与实际反馈。不要复述升降方向，不要推断相关性、同步性、先后顺序或故障已被证实。字符串只用中文汉字和中文逗号，不用英文字母、序号或冒号。只建议查已有记录或信号，不建议改变设备设定。';
export function interpretation(raw:string) {
  let item;
  try { item=JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/giu,'')); } catch {return;}
  if (!item || typeof item.hypothesis!=='string'||typeof item.check!=='string') return;
  const [reason,check]=[item.hypothesis,item.check].map(s=>s.trim().replace(/[。.]$/u,'')
    .replace(/^建议(?=核对|查看|对照|复核)/u,''));
  if (!/^可能/u.test(reason) || !/^(?:核对|查看|对照|复核|查阅|比对|检查)/u.test(check) ||
      [reason,check].some(s=>s.length>40 || !/^[\p{Script=Han}、，和（）]{5,}$/u.test(s) ||
        /同步|同时下降|同时上升|同一时刻|相关性|相关系数|正相关|负相关|已证实|确定|必然|已确认|已排除|已执行|已处理|已完成|已经|根因是|证明|决定性|因果关系|已建立|已创建|启动设备|设为|关停|拉闸|已发生|立即|指令下发|执行操作|建议|应当|请将|必须|重启|复位|停机操作|关闭|设置为|切换至|调高|调低|调整至|修改|强制|下发命令|请操作|同时操作|执行指令/u.test(s))) return;
  const unsupported=/导致|造成|引起|影响|致使|故障|失真|损坏|记录异常|记录.*偏差|由.+引发/u;
  if (unsupported.test(check)) return;
  return unsupported.test(reason)
    ? '仅凭这些观测无法确定原因。'+check+'。' : reason+'。'+check+'。';
}

// Model advice must stay on the actual branch, including unnamed references
// to a second pump, furnace, or fan that deviceMentions cannot resolve.
const equipment:[RegExp,string][]=[
  [/炉温|加热炉|均热段|炉膛/u,'RHF'],[/风机/u,'IDF'],[/冷却泵|供水泵/u,'CLP'],[/除鳞泵/u,'HPP'],
  [/粗轧机/u,'RM'],[/精轧机/u,'FM'],[/液压站/u,'HYD'],[/输送辊道/u,'RLT'],
];
export function processInterpretation(raw:string,codes:string[]) {
  const text=interpretation(raw);
  if (!text || /相邻(?!时段)|邻近|邻炉|隔壁|别的|其他设备|其它设备|另一|备用|同型|同类设备|兄弟机组|旁边/u.test(text)) return;
  if (deviceMentions(text).some(m=>!codes.includes(m.code))) return;
  if (equipment.some(([word,prefix])=>word.test(text) && !codes.some(code=>code.startsWith(prefix+'-')))) return;
  return text;
}

type Reviewer={
  explain(input:unknown,repair:boolean):Promise<string>;
  repair():boolean;
  signal:AbortSignal;
  verify():Promise<void>;
};

// A retry sees the same observations. The model cannot change the equipment,
// introduce a missing channel, or turn a failed interpretation into a fact.
export async function reviewInterpretation(input:unknown,codes:string[],tools:Reviewer,
    trace:{retried?:boolean;explanation?:'accepted'|'unavailable'|'insufficient'}) {
  const verify=async()=>{
    tools.signal.throwIfAborted();
    await tools.verify();
    tools.signal.throwIfAborted();
  };
  const attempt=async(repair:boolean)=>{
    await verify();
    try {
      return processInterpretation(await tools.explain(input,repair),codes);
    } catch (error) {
      tools.signal.throwIfAborted();
      if (error instanceof TaskAccessError) throw error;
    }
  };
  let note=await attempt(false);
  await verify();
  if (!note && tools.repair()) {
    trace.retried=true;
    note=await attempt(true);
    await verify();
  }
  trace.explanation=note?'accepted':'unavailable';
  return note;
}
