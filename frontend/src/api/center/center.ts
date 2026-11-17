import request from "../../utils/http";
export function getCenterData(params: any) {
    return request({
        url: "/center/pageGet",
        method: "get",
        params: params,
    });
}
export function createCenterData(payload: any) {
    return request({
        url: "/center/add",
        method: "post",
        data: payload,
    });
}
export function updateCenterData(payload: any) {
    return request({
        url: "/center/update",
        method: "put",
        data: payload,
    });
}
export function getAllRoleData(params: any) {
    return request({
        url: "/role/get",
        method: "get",
        params: params,
    });
}
export function deleteCenterData(payload: any) {
    return request({
        url: "/center/delete",
        method: "delete",
        data: payload,
    });
}