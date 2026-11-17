import request from "../../utils/http";
// api
export function getLogData(params: any) {
    return request({
        url: "/log/get",
        method: "get",
        params: params,
    });
}
export function deleteLogData() {
    return request({
        url: "/log/deleteAll",
        method: "delete",
    });
}