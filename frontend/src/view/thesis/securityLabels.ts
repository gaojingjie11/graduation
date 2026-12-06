import { deviceLabel } from "./displayLabels";

const actors: Record<string, string> = { human: "人工会话", data: "数据专家", maintenance: "运维专家" };
const schemes: Record<string, string> = { plaintext: "明文基线", lattice_rcr_cpabe: "格 CP-ABE", pairing_bsw07: "双线性对 BSW07" };
const decisions: Record<string, string> = {
  ALLOW: "授权解密",
  DENY_POLICY: "策略拒绝",
  DENY_COLLUSION: "抗合谋拦截",
  DENY_GCM_AUTH: "密文完整性校验失败",
  DENY_CRYPTO_UNAVAILABLE: "密码服务不可用",
  DENY_STORAGE_UNAVAILABLE: "密文存储不可用",
};
const capabilities: Record<string, string> = {
  "telemetry.read": "历史数据",
  "knowledge.l2": "故障排查手册",
  "knowledge.l2.numeric": "故障手册（含数据）",
};

export function actorLabel(actor: string) { return actors[actor] ?? "其他主体"; }
export function schemeLabel(scheme: string) { return schemes[scheme] ?? "其他方案"; }
export function decisionLabel(decision: string) { return decisions[decision] ?? "未知判定"; }
export function attributeLabel(attribute: string) {
  if (attribute.startsWith("actor:")) return actorLabel(attribute.slice(6));
  const match = attribute.match(/^cap:([^@]+)@dev:(.+)$/);
  if (!match) return attribute;
  return `${capabilities[match[1]] ?? "设备访问"} · ${match[2] === "SANDBOX" ? "沙箱设备" : deviceLabel(match[2])}`;
}
export function policyLabel(policy: string) {
  return policy.replace(/actor:[\w.-]+|cap:[\w.]+@dev:[\w.-]+|\bAND\b|\bOR\b/g,
    (value) => value === "AND" ? "且" : value === "OR" ? "或" : attributeLabel(value));
}
