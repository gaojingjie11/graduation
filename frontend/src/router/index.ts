import {RouteRecordRaw, createRouter, createWebHistory} from "vue-router";
import {useStore} from "../store";
import {ElMessage} from "element-plus";
import cookie from "js-cookie";

const routes: Array<RouteRecordRaw> = [
    {
        path: '/',
        redirect: '/login', // 关键点：让根路径自动跳转到登录页
    },
    {
        path: "/login",
        name: "登录页",
        component: () => import("../view/login.vue"),
    },
    {
        path: "/reportDetail",
        name: "报表详情",
        component: () => import("../view/report/index.vue"),
    },
    {
        path: "/main",
        name: "框架",
        component: () => import("../view/layOut/index.vue"),
        redirect: "/homePage",
        children: [
            {
                path: "/personalCenter",
                name: "个人中心",
                component: () => import("../view/personalCenter/index.vue"),
                meta: {
                    name: "个人中心",
                    icon: "User",
                    hidden: false,
                },
            },
            {
                path: "/logManagement",
                name: "日志管理",
                component: () => import("../view/log/index.vue"),
                meta: {
                    name: "日志管理",
                    icon: "User",
                    hidden: false,
                },
            },
            {
                path: "/homePage",
                name: "首页",
                component: () => import("../view/homePage/index.vue"),
                meta: {
                    name: "homePageWest",
                    icon: "homePageWest",
                    hidden: false,
                },
            },
            {
                path: "/dataCenter",
                name: "数据中心",
                component: () => import("../view/dataCenter/index.vue"),
            },
            {
                path: "/center",
                name: "中心管理",
                component: () => import("../view/center/index.vue"),
            },
            {
                path: "/group",
                name: "分组管理",
                component: () => import("../view/group/index.vue"),
            },
            {
                path: "/projectManagement",
                name: "平台管理",
                component: () => import("../view/project/index.vue"),
            },
            {
                path: "/apiManagement",
                name: "api管理",
                component: () => import("../view/authorityCenter/apiManagement.vue"),
            },
            {
                path: "/device",
                name: "设备管理",
                component: () => import("../view/device/index.vue"),
            },
            {
                path: "/roleManagement",
                name: "角色管理",
                component: () => import("../view/authorityCenter/roleManagement.vue"),
            },
            {
                path: "/userManagement",
                name: "用户管理",
                component: () => import("../view/authorityCenter/userManagement.vue"),
            },

        ],
    },
];

//路由对象
const router = createRouter({
    history: createWebHistory(),
    routes,
});


// 动态路由
router.beforeEach((to) => {
    const token = cookie.get("token") || "";
    if (to.path === "/") {
        return token ? {path: "/homePage"} : {path: "/login"};
    }
    if (token) {
        if (to.path === "/login") {
            return {path: "/homePage"};
        }
        return true;
    }
    if (to.path !== "/login") {
        return {path: "/login"};
    }
    return true;
});

//导出路由对象，在main.ts中引用
export default router;
