import {deviceMentions} from './evidence-policy.js';

// Route only a single, recent incident diagnosis. Explicit dates, plural analyses,
// instructions to skip a source and extra business goals belong to the planner.
export function recentAlarmDiagnosis(prompt:string) {
  if (!/最近|近期|这阵子/u.test(prompt) || !/报警|告警|警报/u.test(prompt) ||
      !/为什么|为啥|原因|怎么回事|怎么排查|如何排查/u.test(prompt) ||
      !/手册|规程|SOP/iu.test(prompt) || !/实际|采样|读数|数据|趋势/u.test(prompt)) return;
  const devices=deviceMentions(prompt);
  if (devices.length!==1) return;
  const d=devices[0];
  const rest=prompt.slice(0,d.start)+prompt.slice(d.end);
  if (/[0-9一二三四五六七八九十两](?:天|小时|分钟|周|月|年|日)|\d|不要|别查|不用|无需|不查|不看|仅|只|之前|更早|刚才|历史|每|今天|昨|上周|这周|本周|全|同时|另外|顺便|频繁|反复|多次|统计|工单|申请|通报|打开|导航|回放|调整|修改|设置|【/u.test(rest)) return;
  const metrics=[['rpm',/转速/],['temperature',/炉温|温度/],['pressure',/压力/],['current',/电流/],['frequency',/频率/],['flow',/流量/],['speed',/速度/],['force',/轧制力/]] as const;
  const requested=metrics.filter(([,re])=>re.test(rest));
  if (requested.length>1) return;
  return {deviceCode:d.code,metric:requested[0]?.[0]};
}
