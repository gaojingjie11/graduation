import { isAxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from "axios";

export type RefreshResult = "ok" | "unauthenticated" | "transient";

interface RetryableConfig extends InternalAxiosRequestConfig {
  _authRetried?: boolean;
  _skipAuthRefresh?: boolean;
}

type AuthBroadcast =
  | { type: "token"; token: string; expiresAtMs: number; sid: string }
  | { type: "logout" };

const LEGACY_SESSION_KEY = "industrial-thesis-session";
const PROACTIVE_REFRESH_LEAD_MS = 180_000;
const VISIBILITY_REFRESH_LEAD_MS = 240_000;
const ENSURE_FRESH_LEAD_MS = 60_000;
const MIN_TIMER_DELAY_MS = 15_000;
const DEFAULT_ACCESS_TTL_SECONDS = 1800;

let accessToken: string | null = null;
let accessExpiresAtMs = 0;
let currentSessionId = "";
let epoch = 0;
let bootstrapped = false;
let refreshTimer: number | undefined;
let refreshInFlight: Promise<RefreshResult> | undefined;
let bootstrapInFlight: Promise<boolean> | undefined;

const clearListeners = new Set<() => void>();

const channel: BroadcastChannel | undefined =
  typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("thesis-auth") : undefined;

function clearLegacyStorage() {
  try {
    sessionStorage.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // Ignore storage access errors in restricted browser contexts.
  }
}

function parseJwtMeta(token: string): { expMs: number; sid: string } {
  try {
    const parts = token.split(".");
    if (parts.length < 2) return { expMs: 0, sid: "" };
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { exp?: unknown; jti?: unknown };
    return {
      expMs: typeof payload.exp === "number" ? payload.exp * 1000 : 0,
      sid: typeof payload.jti === "string" ? payload.jti : "",
    };
  } catch {
    return { expMs: 0, sid: "" };
  }
}

function clearTimer() {
  if (refreshTimer !== undefined) {
    window.clearTimeout(refreshTimer);
    refreshTimer = undefined;
  }
}

function scheduleProactiveRefresh() {
  clearTimer();
  if (!accessToken || !accessExpiresAtMs) return;
  const delay = Math.max(MIN_TIMER_DELAY_MS, accessExpiresAtMs - Date.now() - PROACTIVE_REFRESH_LEAD_MS);
  refreshTimer = window.setTimeout(() => {
    if (accessToken) {
      void refreshAccessToken({ notifyOnExpire: true });
    }
  }, delay);
}

function notifyClearListeners() {
  for (const listener of clearListeners) {
    try {
      listener();
    } catch {
      // Isolate cache/UI cleanup listeners from auth state transitions.
    }
  }
}

function broadcastMessage(message: AuthBroadcast) {
  try {
    channel?.postMessage(message);
  } catch {
    // Ignore closed channel errors.
  }
}

export function onAuthClear(listener: () => void): () => void {
  clearListeners.add(listener);
  return () => {
    clearListeners.delete(listener);
  };
}

export const readToken = (): string | null => accessToken;

export const sessionEpoch = (): number => epoch;

export function setLoginSession(token: string, expiresInSeconds?: number, broadcast = true) {
  const meta = parseJwtMeta(token);
  const expiresAtMs =
    meta.expMs || Date.now() + (expiresInSeconds && expiresInSeconds > 0 ? expiresInSeconds : DEFAULT_ACCESS_TTL_SECONDS) * 1000;
  epoch += 1;
  accessToken = token;
  accessExpiresAtMs = expiresAtMs;
  currentSessionId = meta.sid;
  bootstrapped = true;
  clearLegacyStorage();
  notifyClearListeners();
  scheduleProactiveRefresh();
  if (broadcast) {
    broadcastMessage({ type: "token", token, expiresAtMs, sid: meta.sid });
  }
}

export function clearAuthSession(broadcast = true) {
  epoch += 1;
  accessToken = null;
  accessExpiresAtMs = 0;
  currentSessionId = "";
  bootstrapped = true;
  clearTimer();
  clearLegacyStorage();
  notifyClearListeners();
  if (broadcast) {
    broadcastMessage({ type: "logout" });
  }
}

export function refreshAccessToken(options?: { notifyOnExpire?: boolean }): Promise<RefreshResult> {
  if (refreshInFlight) return refreshInFlight;

  const hadToken = accessToken !== null;
  const startEpoch = epoch;
  const notifyOnExpire = options?.notifyOnExpire ?? true;

  refreshInFlight = (async (): Promise<RefreshResult> => {
    try {
      const response = await fetch("/api/thesis/session/refresh", {
        method: "POST",
        credentials: "same-origin",
        headers: { "X-Client-Type": "web" },
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          if (epoch === startEpoch) {
            if (hadToken) {
              clearAuthSession(true);
              if (notifyOnExpire) {
                window.dispatchEvent(new Event("thesis-session-expired"));
              }
            } else {
              bootstrapped = true;
              clearLegacyStorage();
            }
          }
          return "unauthenticated";
        }
        return "transient";
      }

      const envelope = (await response.json().catch(() => null)) as {
        data?: { token?: string; expiresIn?: number };
      } | null;
      const nextToken = envelope?.data?.token;
      if (!nextToken) return "transient";

      // If the user explicitly logged out or switched accounts while refresh was in flight,
      // discard the stale refresh response instead of resurrecting the old session.
      if (epoch !== startEpoch) {
        return "unauthenticated";
      }

      const meta = parseJwtMeta(nextToken);
      const ttlSeconds = envelope?.data?.expiresIn;
      const expiresAtMs =
        meta.expMs || Date.now() + (ttlSeconds && ttlSeconds > 0 ? ttlSeconds : DEFAULT_ACCESS_TTL_SECONDS) * 1000;

      const sessionChanged = Boolean(hadToken && currentSessionId && meta.sid && meta.sid !== currentSessionId);
      if (sessionChanged) {
        setLoginSession(nextToken, ttlSeconds, true);
      } else {
        accessToken = nextToken;
        accessExpiresAtMs = expiresAtMs;
        if (meta.sid) currentSessionId = meta.sid;
        bootstrapped = true;
        clearLegacyStorage();
        scheduleProactiveRefresh();
        broadcastMessage({ type: "token", token: nextToken, expiresAtMs, sid: currentSessionId });
      }
      return "ok";
    } catch {
      return "transient";
    }
  })().finally(() => {
    refreshInFlight = undefined;
  });

  return refreshInFlight;
}

export async function bootstrapSession(): Promise<boolean> {
  if (accessToken) return true;
  if (bootstrapped) return false;
  if (bootstrapInFlight) return bootstrapInFlight;
  bootstrapInFlight = refreshAccessToken({ notifyOnExpire: false })
    .then((result) => {
      bootstrapped = true;
      return result === "ok";
    })
    .finally(() => {
      bootstrapInFlight = undefined;
    });
  return bootstrapInFlight;
}

export async function ensureFreshToken(): Promise<boolean> {
  if (accessToken && (!accessExpiresAtMs || accessExpiresAtMs - Date.now() > ENSURE_FRESH_LEAD_MS)) {
    return true;
  }
  if (!accessToken && bootstrapped) {
    return false;
  }
  return (await refreshAccessToken({ notifyOnExpire: true })) === "ok";
}

export function attachAuthRefresh(instance: AxiosInstance, options?: { skipUrls?: string[] }) {
  const skipUrls = new Set(options?.skipUrls ?? []);
  instance.interceptors.response.use(undefined, async (error: unknown) => {
    if (!isAxiosError(error) || error.response?.status !== 401 || !error.config) {
      return Promise.reject(error);
    }
    const config = error.config as RetryableConfig;
    const url = config.url ?? "";
    const method = (config.method ?? "").toLowerCase();
    if (
      config._authRetried ||
      config._skipAuthRefresh ||
      skipUrls.has(url) ||
      (method === "delete" && url === "/session")
    ) {
      return Promise.reject(error);
    }

    const startEpoch = sessionEpoch();
    const sentAuth = String(config.headers?.Authorization ?? "");
    const current = readToken();

    // Another in-flight request already rotated the access token for this same session.
    if (current && sentAuth && sentAuth !== `Bearer ${current}`) {
      config._authRetried = true;
      return instance.request(config);
    }

    const outcome = await refreshAccessToken({ notifyOnExpire: true });
    if (outcome === "ok" && sessionEpoch() === startEpoch && readToken()) {
      config._authRetried = true;
      return instance.request(config);
    }
    return Promise.reject(error);
  });
}

if (channel) {
  channel.addEventListener("message", (event: MessageEvent<AuthBroadcast>) => {
    const message = event.data;
    if (!message || typeof message !== "object") return;
    if (message.type === "logout") {
      if (accessToken !== null) {
        clearAuthSession(false);
        window.dispatchEvent(new Event("thesis-session-expired"));
      }
      return;
    }
    if (message.type === "token" && typeof message.token === "string") {
      if (accessToken && currentSessionId && message.sid && message.sid === currentSessionId) {
        accessToken = message.token;
        accessExpiresAtMs = message.expiresAtMs;
        bootstrapped = true;
        scheduleProactiveRefresh();
      } else if (message.token !== accessToken) {
        setLoginSession(message.token, Math.max(60, Math.round((message.expiresAtMs - Date.now()) / 1000)), false);
      }
    }
  });
}

function handleWakeupRefresh() {
  if (accessToken && accessExpiresAtMs > 0 && accessExpiresAtMs - Date.now() < VISIBILITY_REFRESH_LEAD_MS) {
    void refreshAccessToken({ notifyOnExpire: true });
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") handleWakeupRefresh();
  });
}
if (typeof window !== "undefined") {
  window.addEventListener("online", handleWakeupRefresh);
}
