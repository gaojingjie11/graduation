import request from "../../utils/http";
export function getdtuData(params: any) {
    return request({
        url: "/dtu/get",
        method: "get",
        params: params,
    });
}
export function getcemsData(params: any) {
    return request({
        url: "/cems/get",
        method: "get",
        params: params,
    });
}
export function getreportData(params: any) {
    return request({
        url: "/report/get",
        method: "get",
        params: params,
    });
}
