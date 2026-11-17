import { defineStore } from "pinia";
// option store
export const useStore = defineStore("dingding", {
  state: () => {
    //相当于data属性
    return {
      isShow: false,
      tabsData: [{ path: "/homePage", icon: "User", name: "首页" }] as any,
      tabsShow: "/homePage" as any,
    };
  },
  getters: {
    //相当于computed属性
  },
  actions: {
    //相当于methods属性
  },
  persist: true,
});
