import request from "../../utils/http";
// api
export function getApiData(params: any) {
  return request({
    url: "/api/pageGet",
    method: "get",
    params: params,
  });
}
export function getAllApiData(params: any) {
  return request({
    url: "/api/get",
    method: "get",
    params: params,
  });
}
export function getAllMenuData() {
  return request({
    url: "/role/getCascade",
    method: "get"
  });
}
export function getAllViewData() {
  return request({
    url: "/role/getViewsCascade",
    method: "get"
  });
}
export function getAllMobileData() {
  return request({
    url: "/role/getMobileCascade",
    method: "get"
  });
}
//角色
export function getRoleData(params: any) {
  return request({
    url: "/role/pageGet",



    method: "get",
    params: params,
  });
}
export function getAllRoleData(params: any) {
  return request({
    url: "/role/get",
    method: "get",
    params: params,
  });
}

export function updateRoleData(payload: any) {
  return request({
    url: "/role/update",
    method: "put",
    data: payload,
  });
}
export function createRoleData(payload: any) {
  return request({
    url: "/role/add",
    method: "post",
    data: payload,
  });
}

export function getUserData(params: any) {
  return request({
    url: "/user/get",
    method: "get",
    params: params,
  });
}

export function createUserData(payload: any) {
  return request({
    url: "/user/register",
    method: "post",
    data: payload,
  });
}

export function deleteUserData(id, payload: any) {
  return request({
    url: "user/delete?id=" + id,
    method: "delete",
    data: payload,
  });
}

export function updateUserData(payload: any) {
  return request({
    url: "/user/update",
    method: "put",
    data: payload,
  });
}

export function resetRolePasswd(params: any) {
  return request({
    url: "/user/resetPassword",
    method: "post",
    params: params,
  });
}

export function changeRolePasswd(payload: any) {
  return request({
    url: "/user/changePassword",
    method: "post",
    data: payload,
  });
}
