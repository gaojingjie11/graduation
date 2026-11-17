import request from "../../utils/http";
export function getProjectData(params: any) {
    return request({
        url: "/project/get",
        method: "get",
        params: params,
    });
}
export function updateProjectData(payload: any) {
    return request({
        url: "/project/update",
        method: "put",
        data: payload,
    });
}
export function createProjectData(payload: any) {
    return request({
        url: "/project/add",
        method: "post",
        data: payload,
    });
}
export function deleteProjectData(payload: any) {
    return request({
        url: "/project/delete",
        method: "delete",
        data: payload,
    });
}
