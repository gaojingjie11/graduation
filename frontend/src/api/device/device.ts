import request from "../../utils/http";
export function getDeviceData(params: any) {
    return request({
        url: "/device/pageGet",
        method: "get",
        params: params,
    });
}
export function getMenuData() {
    return request({
        url: "/menu/getMenu",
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
export function updateDeviceVisualizations(payload: any) {
    return request({
        url: "/device/updateVisualizations",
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
export function getAllMenuData() {
    return request({
        url: "/group/getCascade",
        method: "get",
    });
}
export function deleteDeviceData(payload: any) {
    return request({
        url: "/device/delete",
        method: "delete",
        data: payload,
    });
}
export function getDeviceMenuData(params: any) {
    return request({
        url: "/device/get",
        method: "get",
        params: params,
    });
}
