import {createRequest} from "./httpClient";
import {ElMessage} from "element-plus";
import router from "../router/index";
import cookie from "js-cookie";
let authRedirecting = false;

const isBusinessUnauthorized = (data: unknown): boolean => {
    if (!data || typeof data !== "object") {
        return false;
    }
    const responseData = data as {code?: unknown; status?: unknown};
    return Number(responseData.code) === 401 || Number(responseData.status) === 401;
};

const clearAuthState = () => {
    [
        "token",
        "userImg",
        "userSex",
        "userName",
        "userPhone",
        "userRoleName",
        "userId",
        "userAccount",
    ].forEach((key) => localStorage.removeItem(key));
    cookie.remove("token", {path: "/"});
    cookie.remove("userRoleName", {path: "/"});
};

const redirectToLogin = () => {
    if (authRedirecting || router.currentRoute.value.path === "/login") {
        return;
    }
    authRedirecting = true;
    const redirect = encodeURIComponent(window.location.href);
    window.location.replace(`/login?redirect=${redirect}`);
};

const handleUnauthorized = (requestToken: string): void => {
    const currentToken = cookie.get("token") || "";

    // 登录完成前发出的旧请求不能清掉刚签发的新 token。
    if (currentToken && requestToken !== currentToken) {
        return;
    }

    clearAuthState();
    ElMessage.error("token失效,请重新登录");
    redirectToLogin();
};
const request = createRequest("http://123.207.5.119:8091/", () => cookie.get("token") || "");
// response 拦截器
request.interceptors.response.use(
    (response) => {
        if (isBusinessUnauthorized(response.data)) {
            handleUnauthorized(String(response.config.headers?.Authorization || ""));
            return Promise.reject(Object.assign(new Error("业务响应未授权"), {response}));
        }
        return response;
    },
    (error) => {
        // 对响应错误做点什么
        const status = error.response?.status;
        if (status === 401 || isBusinessUnauthorized(error.response?.data)) {
            handleUnauthorized(String(error.config?.headers?.Authorization || ""));
        } else if (status === 403) {
            //  重新登录
            // showFailToast("token失效");·
            router.push("/homePage");
            ElMessage.error(error.response?.data?.message || "没有访问权限");
        } // 对响应数据做点什么
        return Promise.reject(error);
    }
);
export default request;
