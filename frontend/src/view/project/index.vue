<template>
    <div class="WH0">
        <div class="WH11 colorw1 btp-left edgeDisInter BSR sp14" style="position: relative">
            <span class="commonFont">端口号 &nbsp;&nbsp;</span>
            <div>
                <el-input v-model="searchInput" class="selectwidth"></el-input>
            </div>
            &nbsp; &nbsp;
            <el-button type="primary" @click="getData">查询</el-button>
            <div class="fromRight-11">
                <el-button type="primary" @click="handleAddAndEdit('add')"><el-icon>
                        <Plus />
                    </el-icon>新增平台</el-button>
            </div>
        </div>
        <div class="WH12 colorw1 marginT-2 overFlowH edgeDisInter BSR sp14">
            <el-table :data="tableDate" style="height: 94%" header-cell-class-name="table_header"
                :row-style="{ fontSize: '14px', height: '10px' }" :cell-style="{ padding: '14px', height: '30px' }">
                <el-table-column label="LOGO" align="center" width="width">
                    <template v-slot="scoped">
                        <el-avatar :size="50" :src="scoped.row.image" />
                    </template>
                </el-table-column>
                <el-table-column label="平台名称" align="center" width="width" prop="name" />
                <el-table-column label="端口号" align="center" width="width" prop="url" />
                <el-table-column label="可视化页面" align="center" width="280">
                    <template #default="scope">
                        <el-tag v-for="module in (scope.row.modules || [])" :key="module.id" size="small"
                            :type="module.enabled === false ? 'info' : undefined" style="margin: 2px">
                            {{ module.name }}
                        </el-tag>
                        <span v-if="!(scope.row.modules || []).length">--</span>
                    </template>
                </el-table-column>
                <el-table-column label="操作" align="center" width="width">
                    <template v-slot="scoped">
                        <div align="center">
                            <el-button text type="primary" style="width: 130"
                                @click="handleAddAndEdit('edit', scoped.$index, scoped.row)"><el-icon>
                                    <EditPen />
                                </el-icon>编辑</el-button>
                            <el-button text type="primary" style="width: 130"
                                @click="handleAddAndEdit('delete', scoped.$index, scoped.row)"><el-icon>
                                    <Delete />
                                </el-icon>删除</el-button>
                        </div>
                    </template>
                </el-table-column>
            </el-table>
            <div class="marginT fromRight">
                <el-pagination :page-size="10" background layout="total, prev, pager, next, jumper" :total="total"
                    @size-change="handleSizeChange" @current-change="handleCurrentChange" />
            </div>
        </div>
        <el-dialog v-model="centerDialogVisible" :title="title" width="760px" align-center class="project-dialog">
            <el-divider></el-divider>
            <el-form label-width="100px" :model="ruleForm" style="max-width: 700px">
                <el-form-item label="LOGO" prop="image">
                    <!-- 注意有token要加header,并且要挂载name="image" -->
                    <el-upload class="avatar-uploader btp" action="http://123.207.5.119:8091/image/upload"
                        :show-file-list="false" :headers="headers" :on-success="handleAvatarSuccess"
                        :before-upload="beforeAvatarUpload" name="image">
                        <img v-if="imageUrl" :src="imageUrl" class="avatar" />
                        <el-icon v-else class="avatar-uploader-icon">
                            <Plus />
                        </el-icon>
                    </el-upload>
                </el-form-item>
                <el-form-item label="平台名称" prop="name">
                    <el-input v-model="ruleForm.name" style="width: 300px"></el-input>
                </el-form-item>
                <el-form-item label="端口号" prop="url">
                    <el-input v-model="ruleForm.url" style="width: 300px"></el-input>
                </el-form-item>
                <el-form-item label="可视化页面">
                    <div class="module-editor">
                        <div class="module-add-row">
                            <el-input v-model="moduleName" placeholder="页面名称，如：瑞通焙烧" />
                            <el-input v-model="moduleRoute" placeholder="页面标识/路由（可选）" />
                            <el-button type="primary" @click="addModule">添加页面</el-button>
                        </div>
                        <div v-for="(module, index) in (ruleForm.modules || [])" :key="module.id" class="module-row">
                            <el-input v-model="module.name" placeholder="页面名称" />
                            <el-input v-model="module.route" placeholder="页面标识/路由" />
                            <el-switch v-model="module.enabled" />
                            <span>{{ module.enabled ? '启用' : '停用' }}</span>
                            <el-button type="danger" link @click="removeModule(index)">删除</el-button>
                        </div>
                    </div>
                </el-form-item>
            </el-form>
            <template #footer>
                <span class="dialog-footer">
                    <el-button @click="centerDialogVisible = false">取消</el-button>
                    <el-button type="primary" @click="subForm"> 确认 </el-button>
                </span>
            </template>
        </el-dialog>
    </div>
</template>
<script setup>
import { ref, reactive, onMounted, computed } from "vue";
import {
    getProjectData,
    updateProjectData,
    createProjectData,
    deleteProjectData,
} from "../../api/project/project";
import { ElMessage, ElMessageBox } from "element-plus";
import { getRoleData } from "../../api/authorityCenter/authorityCenter";
import { initMinio, putObject } from "minio-js";
import { useStore } from "../../store/index";
const store = useStore();
import cookie from "js-cookie";
import router from "../../router/index";
let tableDate = ref([]);
let searchInput = ref();
let total = ref();
let centerDialogVisible = ref();
let ruleForm = ref();
let title = ref();
let judgeSig = ref();
let options = ref();
let interfaceUrl = "http://106.52.170.16:9000/";
let payLoad = reactive({
    name: "",
    size: "10",
    page: "1",
});
let imageUrl = ref();
let moduleName = ref("");
let moduleRoute = ref("");

const headers = computed(() => {
    const Authorization = localStorage.getItem('token')
    return {
        Authorization: Authorization,
    }
});

// 注意，reponse和res还不一样
const handleAvatarSuccess = (response) => {
    if (response.code == 200) {
        // 返回的 URL
        imageUrl.value = response.data.url;
        console.log("11111", imageUrl.value);
        console.log("22222", response.data.url);
        ElMessage.success(response.message);
    } else {
        ElMessage.error(response.message || '上传失败');
    }
};

const handleAvatarError = (err, file) => {
    ElMessageBox.alert(`Failed to upload image: ${err.message}`, 'Upload Error', {
        confirmButtonText: 'OK',
        type: 'error',
    });
};

const beforeAvatarUpload = (file) => {
    const isLt2M = file.size / 1024 / 1024 < 2;

    if (!isLt2M) {
        ElMessage.error('Avatar picture size can not exceed 2MB!');
    }
    return isLt2M;
};

const getData = () => {
    let payLoadR = {
        url: searchInput.value,
        size: payLoad.size,
        page: payLoad.page,
    };
    getProjectData(payLoadR).then((res) => {
        console.log(res.data.data);
        tableDate.value = res.data.data.projects;
        total.value = res.data.data.count;
    });
};
const handleSizeChange = (e) => {
    payLoad.size = e;
    getData();
};
const handleCurrentChange = (e) => {
    payLoad.page = e;
    getData();
};
const handleAddAndEdit = (x, y, z) => {
    if (x == "add") {
        judgeSig.value = "add";
        imageUrl.value = "";
        centerDialogVisible.value = true;
        ruleForm.value = {
            image: '',
            name: '',
            url: '',
            modules: [],
        };
        moduleName.value = "";
        moduleRoute.value = "";
        title.value = "新增平台";
    } else if (x == "delete") {
        deleteProjectData(z).then((res) => {
            if (res.data.code == 200) {
                ElMessage.success(res.data.message);
                getData();
            } else {
                ElMessage.error(res.data.message);
            }
        });
    } else if (x == "edit") {
        ruleForm.value = JSON.parse(JSON.stringify({
            ...z,
            modules: (z.modules || []).map((module, index) => ({
                ...module,
                id: module.id || `legacy-${z.id || Date.now()}-${index}`,
                enabled: module.enabled !== false,
            }))
        }));
        imageUrl.value = z.image;
        moduleName.value = "";
        moduleRoute.value = "";
        judgeSig.value = "edit";
        centerDialogVisible.value = true;
        title.value = "修改平台";
    }
};

const addModule = () => {
    const name = moduleName.value.trim();
    if (!name) {
        ElMessage.error("请输入页面名称");
        return;
    }
    if (!ruleForm.value.modules) ruleForm.value.modules = [];
    ruleForm.value.modules.push({
        id: `visualization-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        name,
        route: moduleRoute.value.trim(),
        enabled: true,
    });
    moduleName.value = "";
    moduleRoute.value = "";
};

const removeModule = (index) => {
    ruleForm.value.modules.splice(index, 1);
};


const subForm = () => {
    if (!ruleForm.value.name || !ruleForm.value.url) {
        ElMessage.error("请填写完整信息！");
        return;
    }
    if (judgeSig.value == "add") {
        let ruleFormR = JSON.parse(JSON.stringify(ruleForm.value));
        ruleFormR.image = imageUrl.value;
        createProjectData(ruleFormR).then((res) => {
            if (res.data.code == 200) {
                ElMessage.success(res.data.message);
                getData();
                ruleForm.image = '';
                imageUrl.value = "";
            } else {
                ElMessage.error(res.data.message);
                getData();
                ruleForm.image = '';
                imageUrl.value = "";
            }
        });
    } else if (judgeSig.value == "edit") {
        let ruleFormR = JSON.parse(JSON.stringify(ruleForm.value));
        ruleFormR.image = imageUrl.value;
        updateProjectData(ruleFormR).then((res) => {
            if (res.data.code == 200) {
                ElMessage.success(res.data.message);
                getData();
                ruleFormR.image = "";
                imageUrl.value = "";
            } else {
                ElMessage.error(res.data.message);
                getData();
                ruleFormR.image = "";
                imageUrl.value = "";
            }
        });
    }
    centerDialogVisible.value = false;
};
onMounted(() => {
    getData();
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

.module-editor {
    width: 100%;
    min-width: 0;
}

.module-add-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
}

.module-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto auto;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
}

.module-add-row .el-input,
.module-row .el-input {
    width: 100%;
}

:global(.project-dialog) {
    width: min(760px, calc(100vw - 32px)) !important;
    max-height: calc(100vh - 40px);
    margin: 20px auto;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
}

:global(.project-dialog .el-dialog__header),
:global(.project-dialog .el-dialog__footer) {
    flex-shrink: 0;
}

:global(.project-dialog .el-dialog__body) {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
}

.avatar-uploader {
    border: 1px dashed #d9d9d9b0;
    cursor: pointer;
    position: relative;
    overflow: hidden;
    width: 178px;
    height: 178px;
}

.avatar-uploader .avatar {
    width: 100px;
    height: 100px;
    display: block;
}
</style>
