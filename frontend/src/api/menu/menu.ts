import request from "../../utils/http";
export function getMenuData() {
    return request({
        url: "/menu/get",
        method: "get",
    });
}
export function getMenuFaData(payload: any) {
    return request({
        url: "/menu/getFa",
        method: "post",
        data: payload,
    });
}
export function createMenuData(payload: any) {
    return request({
        url: "/menu/add",
        method: "post",
        data: payload,
    });
}
export function updateMenuData(payload: any) {
    return request({
        url: "/menu/update",
        method: "put",
        data: payload,
    });
}
export function deleteMenuData(payload: any) {
    return request({
        url: "/menu/delete",
        method: "delete",
        data: payload,
    });
}