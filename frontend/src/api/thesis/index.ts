import { CanceledError, isAxiosError } from "axios";
import { SharedRead, subscribeToRead, type PendingRead, type RefreshMode } from "./sharedRead";
import { shallowRef } from "vue";
import { createRequest } from "../../utils/httpClient";
import { productText } from "../../utils/productText";

export type DeviceStatus = "normal" | "warning" | "critical";
export type ThresholdDirection = "above" | "below";

export interface Metric {
  key: string;
  name: string;
  unit: string;
  threshold?: number;
  direction?: ThresholdDirection;
}

export interface Device {
  previewOnly?: boolean;
  group?: { id: string; name: string };
  permissions?: string[];
  code: string;
  name: string;
  type: string;
  area: string;
  status: DeviceStatus;
  updatedAt: string;
  metrics: Metric[];
  latest: Record<string, number>;
}

export interface Point {
  sampleMinutes?: number;
  time: string;
  values: Record<string, number>;
}

export interface Alert {
  id: string;
  deviceCode: string;
  deviceName: string;
  title: string;
  severity: Exclude<DeviceStatus, "normal">;
  occurredAt: string;
  metric: string;
  value?: number;
  threshold: number;
  unit: string;
  direction: ThresholdDirection;
  action: string;
  dispositionStatus?: "unacknowledged" | "investigating" | "resolved";
  dispositionNote?: string;
  workorderId?: string;
}

export interface Overview {
  workshop: string;
  start: string;
  end: string;
  replayEnd?: string;
  liveStart?: string;
  liveEnd?: string;
  latestReadUnavailable?: boolean;
  sampleMinutes: number;
  sampleCount: number;
  deviceCount: number;
  normalCount: number;
  alertCount: number;
  devices: Device[];
  alerts: Alert[];
}

interface Response<T> {
  code: number;
  message: string;
  data: T;
}

const sessionKey = "industrial-thesis-session";
export const readToken = () => sessionStorage.getItem(sessionKey);
export interface Session {
  granularAccess?: boolean;
  username: string;
  name: string;
  permissions: string[];
  accessRevision: number;
}
export const activeSession = shallowRef<Session>();
export const activeAvatarURL = shallowRef<string>();
let avatarLoad: { token: string; result: Promise<void> } | undefined;

function replaceAvatar(image?: Blob) {
  if (activeAvatarURL.value) URL.revokeObjectURL(activeAvatarURL.value);
  activeAvatarURL.value = image ? URL.createObjectURL(image) : undefined;
}

function clearAvatar() {
  avatarLoad = undefined;
  replaceAvatar();
}

export const permission = {
  assets: "assets.read",
  telemetry: "telemetry.read",
  alarms: "alarms.read",
  alarmClose: "alarms.manage",
  analysis: "analysis.use",
  chat: "analysis.chat",
  linePreview: "page.preview",
  ownAccessRequest: "access.request.self",
  knowledge: "knowledge.read",
  knowledgeL2: "knowledge.l2",
  knowledgeL3: "knowledge.l3",
  workorders: "workorder.manage",
  overview: "page.overview",
  board: "page.board",
  devices: "page.devices",
  trends: "page.trends",
  replay: "page.replay",
  workorderRead: "workorder.read",
  noticeRead: "notice.read",
  noticePublish: "notice.publish",
  accessRequest: "access.request",
  operations: "operations.use",
  security: "security.read",
  sandbox: "security.sandbox",
  audit: "audit.read",
  auditExport: "audit.export",
  manage: "access.manage",
} as const;

export const hasPermission = (action: string) => activeSession.value?.permissions?.includes(action) ?? false;
export const deviceAllows = (device: Device, action: string) => device.permissions?.includes(action) ?? hasPermission(action);

interface CachedHistoryEntry {
  fromMs: number;
  toMs: number;
  points: Point[];
}

interface SessionCache {
  token: string;
  session?: Promise<Session>;
  checkingSession?: Promise<Session>;
  revision?: number;
  overview: SharedRead<Overview>;
  devices: SharedRead<Device[]>;
  alerts: SharedRead<Alert[]>;
  history: Map<string, Point[]>;
  pendingHistory: Map<string, PendingRead<Point[]>>;
  deviceSeries: Map<string, CachedHistoryEntry[]>;
}

function createSessionCache(token: string): SessionCache {
  return {
    token, overview: new SharedRead(), devices: new SharedRead(), alerts: new SharedRead(),
    history: new Map(), pendingHistory: new Map(), deviceSeries: new Map(),
  };
}
let cache = createSessionCache("");

function currentCache(): SessionCache {
  const token = readToken() ?? "";
  if (cache.token !== token) {
    cache = createSessionCache(token);
  }
  return cache;
}

export const clearToken = () => {
  activeSession.value = undefined;
  clearAvatar();
  cache = createSessionCache("");
  sessionStorage.removeItem(sessionKey);
};

const request = createRequest("/api/thesis", () => {
  const token = readToken();
  return token ? `Bearer ${token}` : "";
}, 10_000);

export async function logoutSession() {
  try {
    if (readToken()) await request.delete("/session");
  } finally {
    clearToken();
  }
}

request.interceptors.response.use(undefined, (error: unknown) => {
  if (isAxiosError(error) && error.response?.status === 401 && !["/login", "/login/sms", "/login/sms/code"].includes(error.config?.url ?? "")) {
    const token = readToken();
    if (token && error.config?.headers.Authorization === `Bearer ${token}`) {
      clearToken();
      window.dispatchEvent(new Event("thesis-session-expired"));
    }
  }
  return Promise.reject(error);
});

export function errorMessage(error: unknown): string {
  if (isAxiosError<Response<null>>(error)) {
    return productText(error.response?.data?.message || "无法连接数据服务，请稍后重试。");
  }
  return "数据读取失败，请重试。";
}

export async function registerAccount(input: {
  mobile: string; username: string; name: string; password: string;
}) {
  const response = await request.post<Response<{ username: string }>>("/registration", input);
  return response.data.data;
}

export async function sendLoginSMS(account: string) {
  const response = await request.post<Response<{ retryAfterSeconds: number; mobileMasked: string }>>("/login/sms/code", { account });
  return response.data.data;
}

export async function loginBySMS(account: string, code: string) {
  const response = await request.post<Response<{ token: string }>>("/login/sms", { account, code });
  setLoginToken(response.data.data.token);
}

export async function sendMobileBindingCode(mobile: string) {
  const response = await request.post<Response<{ retryAfterSeconds: number }>>("/profile/mobile/code", { mobile });
  return response.data.data;
}

export async function bindMobile(mobile: string, code: string) {
  const response = await request.put<Response<{ token: string }>>("/profile/mobile", { mobile, code });
  const nextToken = response.data.data.token;
  cache = createSessionCache(nextToken);
  sessionStorage.setItem(sessionKey, nextToken);
  await getSession(true);
}

export async function login(username: string, password: string) {
  const response = await request.post<Response<{ token: string }>>("/login", { username, password });
  setLoginToken(response.data.data.token);
}

function setLoginToken(token: string) {
  cache = createSessionCache(token);
  activeSession.value = undefined;
  clearAvatar();
  sessionStorage.setItem(sessionKey, token);
}

export function loadProfileAvatar(): Promise<void> {
  const token = readToken();
  if (!token) return Promise.resolve();
  if (avatarLoad?.token === token) return avatarLoad.result;
  const result = request.get<Blob>("/profile/avatar", { responseType: "blob" }).then((response) => {
    if (avatarLoad?.result === result && readToken() === token) {
      replaceAvatar(response.status === 204 ? undefined : response.data);
    }
  }).catch((error: unknown) => {
    if (avatarLoad?.result === result) avatarLoad = undefined;
    throw error;
  });
  avatarLoad = { token, result };
  return result;
}

export async function uploadProfileAvatar(image: Blob): Promise<void> {
  const token = readToken();
  try {
    const response = await request.put<Blob>("/profile/avatar", image, {
      headers: { "Content-Type": image.type },
      responseType: "blob",
    });
    if (token && readToken() === token) {
      avatarLoad = { token, result: Promise.resolve() };
      replaceAvatar(response.data);
    }
  } catch (error) {
    let message: string | undefined;
    if (isAxiosError(error) && error.response?.data instanceof Blob) {
      try {
        const body = JSON.parse(await error.response.data.text()) as { message?: string };
        if (typeof body.message === "string") message = productText(body.message);
      } catch {
        // The gateway can also return a non-JSON transport error.
      }
    }
    throw new Error(message ?? errorMessage(error));
  }
}

async function get<T>(path: string, params?: Record<string, string>, signal?: AbortSignal) {
  const response = await request.get<Response<T>>(path, { params, signal });
  return response.data.data;
}

export interface LiveSamplingStatus {
  enabled: boolean;
  lastAt?: string;
  error?: string;
}
export const getLiveSampling = () => get<LiveSamplingStatus>("/live-sampling");
export async function setLiveSampling(enabled: boolean) {
  const response = await request.put<Response<LiveSamplingStatus>>("/live-sampling", { enabled });
  const store = currentCache();
  store.overview.clear();
  store.devices.clear();
  store.alerts.clear();
  return response.data.data;
}

export interface AccessPermission { id: string; name: string; description: string; scope: "device" | "platform" }
export interface AccessRole { scope?: "platform" | "device"; id: string; name: string; permissions: string[]; builtIn?: boolean }
export interface RoleGrant { id?: string; roleId: string; groupId?: string; deviceCode?: string }
export interface AccessUser { username: string; name: string; enabled: boolean; grants: RoleGrant[] }
export interface AccessSettings {
  permissions: AccessPermission[];
  groups: { id: string; name: string }[];
  devices: { code: string; groupId: string }[];
  roles: AccessRole[];
  users: AccessUser[];
  deviceNames: Record<string, string>;
}

export const getAccessSettings = () => get<AccessSettings>("/access");
export interface AccessDraftActor {
  attributes: string[];
  resources: string[];
  locked: { title: string; missing: string[] }[];
}
export interface AccessDraftView {
  permissions: string[];
  actors: Record<string, AccessDraftActor>;
}
export interface AccessDraftPreview extends AccessDraftView {
  revision: number;
  before?: AccessDraftView;
}
export async function previewAccess(username: string, grants: RoleGrant[], signal?: AbortSignal) {
  const response = await request.post<Response<AccessDraftPreview>>("/access/preview", { username, grants }, { signal });
  return response.data.data;
}

export const saveAccessGroup = (id: string, name: string, create: boolean) => create
  ? request.post("/access/groups", { id, name })
  : request.put(`/access/groups/${encodeURIComponent(id)}`, { name });
export const deleteAccessGroup = (id: string) => request.delete(`/access/groups/${encodeURIComponent(id)}`);
export const moveAccessDevice = (code: string, groupId: string) =>
  request.put(`/access/devices/${encodeURIComponent(code)}/group`, { groupId });
export const saveAccessRole = (role: AccessRole, create: boolean) => create
  ? request.post("/access/roles", role)
  : request.put(`/access/roles/${encodeURIComponent(role.id)}`, role);
export const deleteAccessRole = (id: string) => request.delete(`/access/roles/${encodeURIComponent(id)}`);
export const resetAccessPassword = (username: string, password: string) =>
  request.post(`/access/users/${encodeURIComponent(username)}/reset-password`, { password });
export interface ProfileGrant {
  id: string;
  roleId: string;
  roleName: string;
  groupId?: string;
  groupName?: string;
  deviceCode?: string;
  deviceName?: string;
  permissions: string[];
}

export interface UserProfile {
  username: string;
  name: string;
  createdAt: string;
  mobileMasked?: string;
  mobileVerified?: boolean;
  permissions: string[];
  permissionCatalog: AccessPermission[];
  grants: ProfileGrant[];
  devices: Device[];
  totalPlatformDevices: number;
}

export const getProfile = () => get<UserProfile>("/profile");

export interface AlertEmailSettings {
  available: boolean;
  email: string;
  enabled: boolean;
  pendingEmail: string;
}

export const getAlertEmailSettings = () => get<AlertEmailSettings>("/profile/alert-email");
export const requestAlertEmailCode = (email: string) => request.post("/profile/alert-email/verification", { email });
export const verifyAlertEmail = (code: string) => request.post("/profile/alert-email/confirm", { code });
export const setAlertEmailEnabled = (enabled: boolean) => request.put("/profile/alert-email", { enabled });
export const unbindAlertEmail = () => request.delete("/profile/alert-email");


export async function updatePersonalName(name: string): Promise<string> {
  const response = await request.put<Response<{ name: string }>>("/profile/name", { name });
  const updated = response.data.data.name;
  if (activeSession.value) {
    activeSession.value = { ...activeSession.value, name: updated };
  }
  await getSession(true).catch(() => {});
  return updated;
}

export async function updatePersonalPassword(currentPassword: string, newPassword: string) {
  const response = await request.put<Response<{ token: string }>>("/session/personal-password", {
    currentPassword,
    newPassword,
  });
  const nextToken = response.data.data.token;
  cache = createSessionCache(nextToken);
  sessionStorage.setItem(sessionKey, nextToken);
  await getSession(true);
}

export const saveAccessUser = (user: AccessUser, password?: string) => password === undefined
  ? request.put(`/access/users/${encodeURIComponent(user.username)}`, user)
  : request.post("/access/users", { ...user, password });

export const pagePermissions: Record<string, string> = {
  homePage: permission.overview,
  device: permission.devices,
  visualization: permission.board,
  replay: permission.replay,
  dataCenter: permission.trends,
  alerts: permission.alarms,
  agent: permission.analysis,
  operations: permission.operations,
  system: permission.manage,
  security: permission.security,
  "audit-bench": permission.audit,
};
const legacyPagePermissions: Record<string, string> = {
  ...pagePermissions,
  homePage: permission.assets,
  device: permission.assets,
  visualization: permission.assets,
  replay: permission.telemetry,
  dataCenter: permission.telemetry,
  operations: "",
  security: permission.manage,
  "audit-bench": permission.manage,
};
export const pagePermission = (path: string, granularAccess = activeSession.value?.granularAccess) =>
  (granularAccess ? pagePermissions : legacyPagePermissions)[path.split("/")[1]];

export function canOpenPage(path: string, session = activeSession.value): boolean {
  const required = pagePermission(path, session?.granularAccess);
  if (!session) return false;
  const allowed = session.permissions;
  const surface = path.split("/")[1];
  if (surface === "homePage" && allowed.includes(permission.linePreview)) return true;
  if (surface === "agent" && allowed.includes(permission.chat)) return true;
  return !required || allowed.includes(required);
}

export interface LinePreview {
  workshop: string;
  devices: Pick<Device, "code" | "name" | "type" | "area">[];
}
export const getLinePreview = () => get<LinePreview>("/line-preview");

export const getSession = (force = false) => {
  const store = currentCache();
  if (store.checkingSession) return store.checkingSession;
  if (!force && store.session) return store.session;
  const check = get<Session>("/session").then((data) => {
    if (currentCache() === store) {
      if (store.revision !== data.accessRevision) {
        store.overview.clear();
        store.devices.clear();
        store.alerts.clear();
        store.history.clear();
        for (const entry of store.pendingHistory.values()) entry.controller.abort();
        store.pendingHistory.clear();
        store.deviceSeries.clear();
      }
      store.revision = data.accessRevision;
      store.session = Promise.resolve(data);
      activeSession.value = data;
    }
    return data;
  }).catch((error) => {
    delete store.session;
    throw error;
  }).finally(() => { delete store.checkingSession; });
  store.checkingSession = check;
  return check;
};

// A request that finishes after an account or permission change belongs to the earlier session.
function ensureCurrent(store: SessionCache, revision: number | undefined) {
  if (currentCache() !== store || store.revision !== revision) throw new CanceledError();
}

function sessionRead<T>(store: SessionCache, read: SharedRead<T>, load: () => Promise<T>, mode: RefreshMode) {
  const revision = store.revision;
  return read.get(async () => {
    ensureCurrent(store, revision);
    const value = await load();
    ensureCurrent(store, revision);
    return value;
  }, mode);
}

export const getOverview = (force = false, surface = "overview") => {
  if (surface !== "overview") return get<Overview>("/overview", { surface });
  const store = currentCache();
  return sessionRead(store, store.overview, () => get<Overview>("/overview"), force);
};

export const getDevices = (mode: RefreshMode = false) => {
  const store = currentCache();
  return sessionRead(store, store.devices, () => get<Device[]>("/devices"), mode);
};

export const getAlerts = (mode: RefreshMode = false) => {
  const store = currentCache();
  return sessionRead(store, store.alerts, () => get<Alert[]>("/alerts"), mode);
};

window.addEventListener("thesis-business-updated", () => {
  currentCache().alerts.clear();
}, true);

export const getAlert = (id: string, signal?: AbortSignal) =>
  get<Alert>(`/alerts/${encodeURIComponent(id)}`, undefined, signal);
export const getRecentTelemetry = (code: string, surface: "ledger" | "replay", signal: AbortSignal) =>
  get<Point[]>(`/devices/${encodeURIComponent(code)}/recent`, { surface }, signal);

export const getHistory = async (
  code: string,
  range: { from: string; to: string },
  signal: AbortSignal,
  force = false,
): Promise<Point[]> => {
  const store = currentCache();
  const revision = store.revision;
  const key = `${code}|${range.from}|${range.to}`;
  const reqFrom = Date.parse(range.from);
  const reqTo = Date.parse(range.to);
  signal.throwIfAborted();
  if (!force) {
    const cached = store.history.get(key);
    if (cached) return cached;
    if (Number.isFinite(reqFrom) && Number.isFinite(reqTo)) {
      const supersets = store.deviceSeries.get(code);
      const cover = supersets?.find((entry) => entry.fromMs <= reqFrom && entry.toMs >= reqTo);
      if (cover) {
        const sliced = cover.points.filter((p) => {
          const t = Date.parse(p.time);
          return t >= reqFrom && t <= reqTo;
        });
        store.history.set(key, sliced);
        return sliced;
      }
    }
  }
  let entry = store.pendingHistory.get(key);
  if (!entry || entry.controller.signal.aborted) {
    const controller = new AbortController();
    const pending: PendingRead<Point[]> = {
      controller,
      subscribers: 0,
      promise: get<Point[]>(`/devices/${encodeURIComponent(code)}/history`, range, controller.signal).then((points) => {
        ensureCurrent(store, revision);
        controller.signal.throwIfAborted();
        store.history.set(key, points);
        if (Number.isFinite(reqFrom) && Number.isFinite(reqTo)) {
          const list = (store.deviceSeries.get(code) ?? []).filter(
            (item) => !(item.fromMs >= reqFrom && item.toMs <= reqTo),
          );
          list.push({ fromMs: reqFrom, toMs: reqTo, points });
          store.deviceSeries.set(code, list);
        }
        return points;
      }).finally(() => {
        if (store.pendingHistory.get(key) === pending) store.pendingHistory.delete(key);
      }),
    };
    store.pendingHistory.set(key, pending);
    entry = pending;
  }
  return subscribeToRead(entry, signal);
};

export interface VaultSecurityView {
  paramsId: string;
  scheme: string;
  parameters: { n: number; q: number; subjectMode: string; noiseSigma: number; universeSize: number };
  policies: Array<{ resourceId: string; title: string; expression: string; matrix: { labels: string[]; rows: number[][] } }>;
  keys: Array<{
    keyId: string; paramsId: string; username: string; name: string; actor: string; revision: number;
    attributes: string[]; keyBytes: number; vectorHash: string; extractMs: number; scheme: string;
    isSandbox: boolean; issuedAt: string;
  }>;
}

export type SandboxCase = "A" | "B" | "C" | "D";
export interface SandboxSubjectView {
  label: string;
  attributes: string[];
  oHash: string;
  policyMatched: boolean;
  decrypted: boolean;
}
export interface SandboxCollusionCheck {
  unionAttributes: string[];
  unionMatched: boolean;
  distinctVectors: boolean;
  splicedDecapsAttempted: boolean;
  gcmAuthPassed: boolean;
  controlPassed: boolean;
  leakedBytes: number;
}
export interface SandboxResult {
  case: SandboxCase;
  policy: string;
  decision: string;
  verified: boolean;
  attempts: number;
  elapsedMs: number;
  subjects?: SandboxSubjectView[];
  collusionCheck?: SandboxCollusionCheck;
}
export const getVaultSecurity = () => get<VaultSecurityView>("/security");
export const runVaultSandbox = async (scenario: SandboxCase) =>
  (await request.post<Response<SandboxResult>>(`/security/scenarios/${scenario}`)).data.data;

export interface VaultAuditEntry {
  id: number; username: string; name: string; actor: string; scheme: string; decision: string;
  resourceId: string; resourceType: string; taskId: string; keyId?: string; isSandbox: boolean; handlerMs: number;
  createdAt: string; timing: { storageMs: number; abeAlgoMs: number; abeRpcMs: number; aesDecMs: number; keyIssueMs: number };
}
export interface BenchMetric { mean: number; p50: number; p95: number }
export type BenchType = "micro" | "online" | "online_qwen4" | "access";
export interface BenchGroup {
  series: string; variation: string; scheme: string; trials: number; successes: number; failures: number;
  providerFailures?: number;
  metrics: Record<string, BenchMetric>;
}
interface BenchArtifact { environment: Record<string, string | number>; groups: BenchGroup[]; stopReason?: string }
export interface VaultAuditPage {
  entries: VaultAuditEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  nextBefore: number;
}
export const getVaultAudits = (params: Record<string, string>) =>
  get<VaultAuditPage>("/audit-bench/audits", params);
export const getBenchResults = () => get<Record<BenchType, BenchArtifact | null>>("/audit-bench/results");
export const downloadVaultAudits = async (params: Record<string, string>) =>
  (await request.get<Blob>("/audit-bench/audits/export", { params, responseType: "blob" })).data;
export const downloadBenchResults = async (kind: BenchType, format: "csv" | "json") =>
  (await request.get<Blob>(`/audit-bench/results/${kind}/${format}`, { responseType: "blob" })).data;
