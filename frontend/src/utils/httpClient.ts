import axios from "axios";

export function createRequest(
  baseURL: string,
  getAuthorization: () => string,
  timeout?: number,
  defaultHeaders?: Record<string, string>,
) {
  const request = axios.create({
    baseURL,
    timeout,
    withCredentials: true,
    headers: defaultHeaders,
  });
  request.interceptors.request.use((config) => {
    const auth = getAuthorization();
    if (auth) {
      config.headers.Authorization = auth;
    } else {
      config.headers.delete("Authorization");
    }
    if (!config.headers.has("Content-Type")) {
      config.headers.set("Content-Type", "application/json;charset=UTF-8");
    }
    return config;
  });
  return request;
}
