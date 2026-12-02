const devices: Record<string,string> = {
  "RHF-01":"1 号步进梁加热炉", "RHF-02":"2 号步进梁加热炉",
  "IDF-01":"1 号炉烟气引风机", "IDF-02":"2 号炉烟气引风机",
  "HPP-01":"高压除鳞泵", "RLT-01":"出炉输送辊道", "RM-01":"粗轧机组",
  "FM-01":"精轧机组", "CLP-01":"层流冷却供水泵", "HYD-01":"粗轧液压站",
};
const groups: Record<string,string> = {
  "hsm1-production":"生产运行", "hsm1-flue":"烟气治理", "hsm1-utilities":"公辅保障",
};
const roles: Record<string,string> = {
  administrator:"系统管理员", chief_engineer:"工艺总工", operator:"运维人员", viewer:"巡检人员",
};
export function deviceLabel(code: string, name?: string) {
  return code ? `${name || devices[code] || "设备"} (${code})` : "全部授权设备";
}
export function groupLabel(id: string, name?: string) {
  return name || groups[id] || "设备分组";
}
export function roleLabel(id: string, name?: string) {
  return name || roles[id] || "自定义角色";
}
