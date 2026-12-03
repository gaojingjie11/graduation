import axios from "axios";

export function createRequest(baseURL: string, getAuthorization: () => string, timeout?: number) {
  const request = axios.create({ baseURL, timeout });
  request.interceptors.request.use((config) => {
    config.headers.Authorization = getAuthorization();
    if (!config.headers.has("Content-Type")) {
      config.headers.set("Content-Type", "application/json;charset=UTF-8");
    }
    return config;
  });
  return request;
}
