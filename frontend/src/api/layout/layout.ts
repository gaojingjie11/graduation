import request from "../../utils/http";
export function getMenuData() {
    return request({
        url: "/menu/get",
        method: "get",
    });
}

export function createDeviceData(payload: any) {
    return request({
        url: "/device/add",
        method: "post",
        data: payload,
    });
}
export function updateDeviceData(payload: any) {
    return request({
        url: "/device/update",
        method: "put",
        data: payload,
    });
}
export function getDeviceHomeData(params: any) {
    return request({
        url: "/latestData/webHome",
        method: "get",
        params: params,
    });
}

