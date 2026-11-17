import request from "../../utils/http";
export function getGroupData(params: any) {
    return request({
        url: "/group/pageGet",
        method: "get",
        params: params,
    });
}
export function createGroupData(payload: any) {
    return request({
        url: "/group/add",
        method: "post",
        data: payload,
    });
}
export function updateGroupData(payload: any) {
    return request({
        url: "/group/update",
        method: "put",
        data: payload,
    });
}
export function getAllCenterData() {
    return request({
        url: "/center/get",
        method: "get",
    });
}
export function getAllGroupData() {
    return request({
        url: "/group/get",
        method: "get",
    });
}
export function deleteGroupData(payload: any) {
    return request({
        url: "/group/delete",
        method: "delete",
        data: payload,
    });
}