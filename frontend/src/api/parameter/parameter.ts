import request from "../../utils/http";
export function getParamData(params: any) {
    return request({
        url: "/param/pageGet",
        method: "get",
        params: params,
    });
}
export function createParamData(payload: any) {
    return request({
        url: "/param/add",
        method: "post",
        data: payload,
    });
}
export function updateParamData(payload: any) {
    return request({
        url: "/param/update",
        method: "put",
        data: payload,
    });
}
export function deleteParamData(payload: any) {
    return request({
        url: "/param/delete",
        method: "delete",
        data: payload,
    });
}
// export function getAllCenterData() {
//     return request({
//         url: "/center/get",
//         method: "get",
//     });
// }
// export function getAllGroupData() {
//     return request({
//         url: "/group/get",
//         method: "get",
//     });
// }
