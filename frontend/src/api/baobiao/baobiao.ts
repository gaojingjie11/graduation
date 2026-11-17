import request from "../../utils/http";
export function getbaobiao(params: any) {
    return request({
        url: "/report/get",
        method: "get",
        params: params,
    });
}
export function getbaobiaoshuju(params: any) {
    return request({
        url: "/report/get/data",
        method: "get",
        params: params,
    });
}


