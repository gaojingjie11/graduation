import { isAxiosError } from "axios";
import { createRequest } from "../../utils/httpClient";
import { productText } from "../../utils/productText";

export type DeviceStatus = "normal" | "warning" | "critical";

export interface Metric {
  key: string;
  name: string;
  unit: string;
  threshold?: number;
}

export interface Device {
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
  value: number;
  threshold: number;
  unit: string;
  direction: "above" | "below";
  action: string;
}

export interface Overview {
  workshop: string;
  start: string;
  end: string;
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

interface SessionCache {
  token: string;
  session?: Promise<{ name: string; role: string }>;
  overview?: Promise<Overview>;
  devices?: Promise<Device[]>;
  alerts?: Promise<Alert[]>;
  history: Map<string, Point[]>;
}

let cache: SessionCache = { token: "", history: new Map() };

function currentCache(): SessionCache {
  const token = readToken() ?? "";
  if (cache.token !== token) {
    cache = { token, history: new Map() };
  }
  return cache;
}

export const clearToken = () => {
  cache = { token: "", history: new Map() };
  sessionStorage.removeItem(sessionKey);
};

const request = createRequest("/api/thesis", () => {
  const token = readToken();
  return token ? `Bearer ${token}` : "";
}, 10_000);

request.interceptors.response.use(undefined, (error: unknown) => {
  if (isAxiosError(error) && error.response?.status === 401 && error.config?.url !== "/login") {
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

export async function login(username: string, password: string) {
  const response = await request.post<Response<{ token: string }>>("/login", { username, password });
  cache = { token: response.data.data.token, history: new Map() };
  sessionStorage.setItem(sessionKey, response.data.data.token);
}

async function get<T>(path: string, params?: Record<string, string>, signal?: AbortSignal) {
  const response = await request.get<Response<T>>(path, { params, signal });
  return response.data.data;
}

export const getSession = (force = false) => {
  const store = currentCache();
  if (force || !store.session) {
    store.session = get<{ name: string; role: string }>("/session").catch((err) => {
      if (store.session) delete store.session;
      throw err;
    });
  }
  return store.session;
};

export const getOverview = (force = false) => {
  const store = currentCache();
  if (force || !store.overview) {
    store.overview = get<Overview>("/overview")
      .then((data) => {
        store.devices = Promise.resolve(data.devices);
        store.alerts = Promise.resolve(data.alerts);
        return data;
      })
      .catch((err) => {
        if (store.overview) delete store.overview;
        throw err;
      });
  }
  return store.overview;
};

export const getDevices = (force = false) => {
  const store = currentCache();
  if (!force && store.overview) {
    return store.overview.then((data) => data.devices);
  }
  if (force || !store.devices) {
    store.devices = get<Device[]>("/devices").catch((err) => {
      if (store.devices) delete store.devices;
      throw err;
    });
  }
  return store.devices;
};

export const getAlerts = (force = false) => {
  const store = currentCache();
  if (!force && store.overview) {
    return store.overview.then((data) => data.alerts);
  }
  if (force || !store.alerts) {
    store.alerts = get<Alert[]>("/alerts").catch((err) => {
      if (store.alerts) delete store.alerts;
      throw err;
    });
  }
  return store.alerts;
};

export const getAlert = (id: string, signal?: AbortSignal) =>
  get<Alert>(`/alerts/${encodeURIComponent(id)}`, undefined, signal);
export const getHistory = async (
  code: string,
  range: { from: string; to: string },
  signal: AbortSignal,
  force = false,
): Promise<Point[]> => {
  const store = currentCache();
  const key = `${code}|${range.from}|${range.to}`;
  if (!force) {
    const cached = store.history.get(key);
    if (cached) return cached;
  }
  const points = await get<Point[]>(`/devices/${encodeURIComponent(code)}/history`, range, signal);
  store.history.set(key, points);
  return points;
};
