<template>
    <div class="WH0">
        <div class="WH11 colorw1 btp-left edgeDisInter BSR sp14" style="position: relative">
            <span class="commonFont">角色名 &nbsp;&nbsp;</span>
            <div>
                <el-input v-model="searchInput" class="selectwidth"></el-input>
            </div>
            &nbsp; &nbsp;
            <el-button type="primary" @click="getData">查询</el-button>
            <div class="fromRight-11">
                <el-button type="primary" @click="handleLookAndEdit('add')"><el-icon>
                        <Plus />
                    </el-icon>新增角色</el-button>
            </div>
        </div>
        <div class="WH12 colorw1 marginT-2 overFlowH edgeDisInter BSR sp14">
            <el-table :data="tableDate" style="height: 94%" header-cell-class-name="table_header"
                :row-style="{ fontSize: '14px', height: '10px' }" :cell-style="{ padding: '14px', height: '30px' }">
                <el-table-column label="角色名称" prop="name" align="center" width="width"></el-table-column>
                <el-table-column label="角色接口" align="center" width="width">
                    <template v-slot="scoped">
                        <el-button text type="primary"
                            @click="handleLookAndEdit('look', scoped.$index, scoped.row)"><el-icon>
                                <Search />
                            </el-icon>查看角色api</el-button>
                    </template>
                </el-table-column>
                <el-table-column label="角色权限" align="center" width="width">
                    <template v-slot="scoped">
                        <el-button text type="primary"
                            @click="handleLookAndEdit('lookMenus', scoped.$index, scoped.row)"><el-icon>
                                <Search />
                            </el-icon>查看角色权限</el-button>
                    </template>
                </el-table-column>
                <el-table-column label="描述" prop="desc" align="center" width="width"></el-table-column>
                <el-table-column label="操作" align="center" width="width">
                    <template v-slot="scoped">
                        <el-button text type="primary"
                            @click="handleLookAndEdit('edit', scoped.$index, scoped.row)"><el-icon>
                                <EditPen />
                            </el-icon>编辑</el-button>
                    </template>
                </el-table-column>
            </el-table>
            <div class="marginT fromRight">
                <el-pagination :page-size="10" background layout="total, prev, pager, next, jumper" :total="total"
                    @size-change="handleSizeChange" @current-change="handleCurrentChange" />
            </div>
        </div>
        <el-dialog v-model="centerDialogVisible1" :title="title" width="25%" align-center style="height: 370px">
            <el-divider style="margin: 5px 0 15px 0; "></el-divider>
            <el-form label-width="100px" :model="ruleForm" style="max-width: 90%">
                <el-form-item label="角色名称">
                    <el-input v-model="ruleForm.name"></el-input>
                </el-form-item>
                <el-form-item label="角色接口">
                    <el-button text type="primary" @click="handleLookAndEdit('editapi', ruleForm.apis)"><el-icon>
                            <Setting />
                        </el-icon>设置api</el-button>
                </el-form-item>
                <el-form-item label="描述">
                    <el-input v-model="ruleForm.desc"></el-input>
                </el-form-item>
                <el-form-item label="权限选择">
                    <el-button text type="primary"
                        @click="handleLookAndEdit('editmenus', ruleForm.codes, ruleForm.centers)"><el-icon>
                            <Setting />
                        </el-icon>设置权限</el-button>
                </el-form-item>
            </el-form>
            <template #footer>
                <span class="dialog-footer">
                    <el-button @click="centerDialogVisible1 = false">取消</el-button>
                    <el-button type="primary" @click="subForm1()"> 确认 </el-button>
                </span>
            </template>
        </el-dialog>


        <!-- 角色api -->
        <PermissionTreeDrawer v-model="treeDrawers.api" :title="treeTitles.api" :readonly="treeReadonly.api"
            :tree-data="treeData" node-key="url" :checked-nodes="treeCheckedNodes.api"
            @save="savePermissionTree('api', $event)" />

        <!-- 角色权限 -->
        <PermissionTreeDrawer v-model="treeDrawers.menus" :title="treeTitles.menus" :readonly="treeReadonly.menus"
            :tree-data="treeDataMenus" node-key="value" :checked-nodes="treeCheckedNodes.menus"
            @save="savePermissionTree('menus', $event)" />
    </div>
</template>
<script setup>
import { ref, reactive, onMounted } from "vue";
import {
    getRoleData,
    updateRoleData,
    getAllApiData,
    createRoleData,
    getAllMenuData
} from "../../api/authorityCenter/authorityCenter";
import PermissionTreeDrawer from "../../compoents/PermissionTreeDrawer.vue";
import { buildMenuCheckedNodes } from "../../utils/permissionTree";
import { ElMessage } from "element-plus";

let tableDate = ref([]);
let centerDialogVisible1 = ref(false);
let title = ref();
let total = ref();
let ruleForm = ref();
let searchInput = ref();
let judgeSigR = ref();

// 表单提交时携带的角色权限字段（由权限树抽屉的保存回调写入）
let subFinalApi = ref([]);
let subFinalCenter = ref([]);
let subFinalCodes = ref([]);

// 权限树抽屉状态（每类资源一份，由 openPermissionTree 统一写入）
const treeDrawers = reactive({ api: false, menus: false });
const treeTitles = reactive({ api: "", menus: "" });
const treeReadonly = reactive({ api: true, menus: true });
const treeCheckedNodes = reactive({ api: [], menus: [] });

// 权限树资源配置：新增一类权限资源（如可视化/移动端）只需在此加一份配置 + 模板加一行抽屉
const permissionTreeConfigs = {
    api: {
        titles: { look: "查看角色api", edit: "修改角色api" },
        // 角色权限字段 → 回显节点（source 为表格行或 ruleForm）
        toCheckedNodes(source) {
            return (source.apis || []).map((i) => ({ url: i.url, label: i.url, method: i.method }));
        },
        // 勾选叶子 → 角色权限字段
        save(leaves) {
            subFinalApi.value = leaves.map((e) => ({ url: e.label, method: e.method }));
        },
    },
    menus: {
        titles: { look: "查看角色权限", edit: "修改角色权限" },
        toCheckedNodes(source) {
            return buildMenuCheckedNodes(treeDataMenus.value, source.codes, source.centers);
        },
        save(leaves) {
            const codes = [];
            const centers = [];
            leaves.forEach((e) => {
                if (e.code) {
                    codes.push(e.code);
                    centers.push(e.center);
                } else {
                    centers.push(e.value);
                }
            });
            subFinalCodes.value = codes;
            subFinalCenter.value = [...new Set(centers)];
        },
    },
};

let treeData = [
    {
        url: "1",
        label: "GET",
        children: [],
    },
    {
        url: "2",
        label: "POST",
        children: [],
    },
    {
        url: "3",
        label: "PUT",
        children: [],
    },
    {
        url: "4",
        label: "DELETE",
        children: [],
    },
];

let treeDataMenus = ref([]);
let payLoad = reactive({
    name: "",
    size: "10",
    page: "1",
});
const getData = () => {
    let payLoadR = {
        name: searchInput.value,
        size: payLoad.size,
        page: payLoad.page,
    };
    getRoleData(payLoadR).then((res) => {
        tableDate.value = res.data.data.roles;
        total.value = res.data.data.count;
    });
};
const setSession = (arr, method) => {
    let res = [];
    res = arr.filter((i) => i.method == method);
    res.forEach((e) => {
        if (e.method == "GET") {
            treeData[0].children.push({
                url: e.url,
                label: e.url,
                method: e.method,
                disabled: false,
            });
        } else if (e.method == "POST") {
            treeData[1].children.push({
                url: e.url,
                label: e.url,
                method: e.method,
                disabled: false,
            });
        } else if (e.method == "PUT") {
            treeData[2].children.push({
                url: e.url,
                label: e.url,
                method: e.method,
                disabled: false,
            });
        } else if (e.method == "DELETE") {
            treeData[3].children.push({
                url: e.url,
                label: e.url,
                method: e.method,
                disabled: false,
            });
        }
    });
};

const getAllMenus = async () => {
    let treeMenu = [];
    await getAllMenuData().then((res) => {
        treeMenu = res.data.data;
    });
    treeMenu.forEach((e) => {
        if (e.children) {
            let ch1 = [];
            e.children.forEach((i) => {
                let ch2 = [];
                if (i.children) {
                    i.children.forEach((j) => {
                        ch2.push({
                            value: j.value, 
                            label: j.label,
                            code: j.code,
                            children: null,
                            disabled: false,
                            center: e.value,
                        });
                    });
                    ch1.push({
                        value: i.value,
                        label: i.label,
                        code: i.code,
                        children: ch2,
                        disabled: false,
                        center: e.value,
                    });
                }
            });
            treeDataMenus.value.push({
                value: e.value,
                label: e.label,
                code: e.code,
                children: ch1,
                disabled: false,
                center: e.value,
            });
        } else {
            treeDataMenus.value.push({
                value: e.value,
                label: e.label,
                code: e.code,
                children: null,
                disabled: false,
                center: e.value,
            });
        }
    });
};
const getAllApi = async () => {
    await getAllApiData().then((res) => {
        subFinalApi.value = res.data.data.apis;
        setSession(res.data.data.apis, "GET"),
            setSession(res.data.data.apis, "POST"),
            setSession(res.data.data.apis, "PUT"),
            setSession(res.data.data.apis, "DELETE");
    });
};
// 通用打开权限树抽屉：mode = look(只读) | edit(可编辑)；source = 角色权限字段（表格行 或 ruleForm）
const openPermissionTree = (key, mode, source) => {
    const cfg = permissionTreeConfigs[key];
    treeReadonly[key] = mode === "look";
    treeTitles[key] = cfg.titles[mode];
    treeCheckedNodes[key] = cfg.toCheckedNodes(source);
    treeDrawers[key] = true;
};

// 通用保存：抽屉把勾选叶子交回，由资源配置里的 save 转成角色字段
const savePermissionTree = (key, leaves) => {
    permissionTreeConfigs[key].save(leaves);
};

const handleLookAndEdit = (x, y, z) => {
    if (x == "look") {
        openPermissionTree("api", "look", z);
    } else if (x == "lookMenus") {
        openPermissionTree("menus", "look", z);
    } else if (x == "edit") {
        subFinalCenter.value = z.centers;
        subFinalCodes.value = z.codes;
        title.value = "修改角色";
        ruleForm.value = JSON.parse(JSON.stringify([tableDate.value[y]][0]));
        centerDialogVisible1.value = true;
    } else if (x == "editapi") {
        openPermissionTree("api", "edit", { apis: y });
    } else if (x == "editmenus") {
        openPermissionTree("menus", "edit", { codes: y, centers: z });
    } else if (x == "add") {
        judgeSigR.value = "add";
        title.value = "新增角色";
        ruleForm.value = {
            name: "",
            apis: [],
            centers: [],
            codes: [],
        };
        centerDialogVisible1.value = true;
    }
};

const subForm1 = () => {
    if (judgeSigR.value != "add") {
        ruleForm.value.apis = subFinalApi.value;
        ruleForm.value.centers = subFinalCenter.value;
        ruleForm.value.codes = subFinalCodes.value;
        console.log(ruleForm.value, 'ggggag');
        updateRoleData(ruleForm.value).then((res) => {
            if (res.data.code == 200) {
                ElMessage.success(res.data.message);
                getData();
            } else {
                ElMessage.error(res.data.message);
                getData();
            }
        });
    } else if (judgeSigR.value == "add") {
        ruleForm.value.apis = subFinalApi.value;
        ruleForm.value.centers = subFinalCenter.value;
        ruleForm.value.codes = subFinalCodes.value;
        createRoleData(ruleForm.value).then((res) => {
            if (res.data.code == 200) {
                ElMessage.success(res.data.message);
                getData();
            } else {
                ElMessage.error(res.data.message);
                getData();
            }
        });
        judgeSigR.value = "";

    }
    centerDialogVisible1.value = false;
};
const handleSizeChange = (e) => {
    payLoad.size = e;
    getData();
};
const handleCurrentChange = (e) => {
    payLoad.page = e;
    getData();
};
onMounted(() => {
    getData();
    getAllApi();
    getAllMenus();
});
</script>
<style scoped>
@import "../../assets/test.css";

.el-table {
    --el-table-header-bg-color: #e7f4ff !important;
}

/deep/.table_header {
    height: 50px;
    background-color: #f0f0f0;
    /* 示例背景色 */
    color: #313131;
    /* 示例文本颜色 */
    font-weight: 540;
    font-size: 14px;
}

/deep/.el-dialog__body {
    padding-left: 20px;
    padding-right: 20px;
    padding-top: 0px;
}

.dialog-footer button:first-child {
    margin-right: 10px;
}
</style>
