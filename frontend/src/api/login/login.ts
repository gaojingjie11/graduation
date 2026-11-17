import request from "../../utils/http";
export function Login(payload: any) {
  // console.log(payload,123123);
  return request({
    url: "/login",
    method: "post",
    data: payload,
  });
}
