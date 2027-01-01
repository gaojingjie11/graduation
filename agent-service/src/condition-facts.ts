import type {Reading} from './period-reader.js';

// A sample, a window mean and an alarm event are different observations.
export const localMinute=(at:string)=>new Date(Date.parse(at)+8*3600000).toISOString().slice(0,16).replace('T',' ');
export function observed(row:Reading) {
  const {threshold,thresholdDirection:dir,lastValue,breachCount:n,sampleCount,minimum,maximum}=row;
  if (row.kind!=='history' || row.redacted || !row.unit || !row.deviceCode || !row.metric || !Number.isFinite(Date.parse(row.to)) ||
      !(Date.parse(row.from)<=Date.parse(row.to)) || !Number.isInteger(sampleCount) || sampleCount<1 ||
      ![minimum,maximum,lastValue].every(Number.isFinite) || lastValue! < minimum || lastValue! > maximum ||
      !Number.isFinite(threshold) || (dir!=='above' && dir!=='below') ||
      n===undefined || !Number.isInteger(n) || n<0 || n>sampleCount) return;
  const above=dir==='above';
  const exceeds=(v:number)=>above?v>threshold!:v<threshold!;
  const over=exceeds(lastValue!);
  if (over && !n || !over && n===sampleCount || exceeds(above?maximum:minimum)!==(n>0)) return;
  const limit=(above?'上限':'下限')+' '+threshold+' '+row.unit;
  const at=localMinute(row.to);
  return {n,over,at,limit,point:at+' 末点 '+lastValue+' '+row.unit+'，'+
    (over?(above?'高于':'低于')+limit:'未越限')};
}

export function exceptionLine(row:Reading) {
  const state=observed(row);
  if (!state?.n) return '';
  return row.deviceCode+' '+state.point+'（'+state.n+'/'+row.sampleCount+' 点越限） ['+row.evidenceId+']。';
}

// Require complete comparable windows before reporting which channel crossed first.
export function crossingOrder(series:(Reading|undefined)[][]) {
  const starts=series.flatMap(rows=>{
    if (!rows.length || !rows.every(r=>r && observed(r))) return [];
    const first=rows.find(r=>r?.breachCount);
    const time=Date.parse(first?.firstBreach?.time??'');
    if (!first || !(time>=Date.parse(first.from) && time<=Date.parse(first.to))) return [];
    return [{code:first.deviceCode,time,ref:first.evidenceId}];
  }).sort((a,b)=>a.time-b.time);
  if (starts.length!==2 || starts[0].code===starts[1].code || starts[0].time===starts[1].time) return '';
  const [a,b]=starts;
  return '所查时段内首次观测到越限的时间，'+a.code+' ['+a.ref+'] 比 '+b.code+' ['+b.ref+'] 早 '+
    Number(((b.time-a.time)/60000).toFixed(2))+' 分钟。';
}
