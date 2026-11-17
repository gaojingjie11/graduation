<template>
    <div class="WH0">
        <div class="WH11 colorw1 btp-left edgeDisInter BSR sp14" style="position: relative">
            <span class="commonFont">分组名称 &nbsp;&nbsp;</span>
            <div>
                <el-input v-model="searchInput" class="selectwidth"></el-input>
            </div>
            &nbsp; &nbsp;
            <span class="commonFont">所属中心 &nbsp;&nbsp;</span>
            <div>
                <el-select v-model="apiSelect" clearable class="selectwidth">
                    <el-option v-for="item in options" :key="item._id" :label="item.name" :value="item._id">
                    </el-option>
                </el-select>
            </div>
            &nbsp; &nbsp; &nbsp; &nbsp;
            <el-button type="primary" @click="getData">查询</el-button>
            <div class="fromRight-11">
                <el-button type="primary" @click="handleAddAndEdit('add')"><el-icon>
                        <Plus />
                    </el-icon>新增分组</el-button>
            </div>
        </div>
        <div class="WH12 colorw1 marginT-2 overFlowH edgeDisInter BSR sp14">
            <el-table :data="tableDate" style="height: 94%" header-cell-class-name="table_header"
                :row-style="{ fontSize: '14px', height: '10px' }" :cell-style="{ padding: '14px', height: '30px' }">
                <el-table-column label="分组编号" width="width" align="center">
                    <template v-slot="scoped">
                        {{ scoped.row.group.index }}
                    </template>
                </el-table-column>
                <el-table-column label="分组名称" width="width" align="center">
                    <template v-slot="scoped">
                        {{ scoped.row.group.name }}
                    </template>
                </el-table-column>
                <el-table-column label="所属中心" width="width" align="center">
                    <template v-slot="scoped">
                        {{ scoped.row.center }}
                    </template>
                </el-table-column>
                <el-table-column label="操作" align="center" width="230">
                    <template v-slot="scoped">
                        <div align="center">
                            <el-button text type="primary"
                                @click="handleAddAndEdit('edit', scoped.$index, scoped.row)"><el-icon>
                                    <EditPen />
                                </el-icon>编辑</el-button>
                            <el-button text type="primary"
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
        <el-dialog v-model="centerDialogVisible" :title="title" width="20%" align-center style="height: 260px">
            <el-divider style="margin: 5px 0 15px 0; "></el-divider>
            <el-form label-width="100px" :model="ruleForm" style="max-width:90% ">
                <el-form-item label="分组名称" prop="name">
                    <el-input v-model="ruleForm.name"></el-input>
                </el-form-item>
                <el-form-item label="所属中心" prop="type">
                    <el-select v-model="ruleForm.center" clearable>
                        <el-option v-for="item in options" :key="item._id" :label="item.name" :value="item._id">
                        </el-option>
                    </el-select>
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
import {
    getGroupData,
    createGroupData,
    updateGroupData,
    deleteGroupData,
    getAllCenterData
} from "../../api/group/group.ts";
import { ElMessage } from "element-plus";
import { ref, reactive, onMounted } from "vue";
let timeLineVal = ref();
let tableDate = ref([]);
let total = ref();
let editFrom = ref();
let judgeSig = ref();
let searchInput = ref();
let apiSelect = ref();
let title = ref();
let options = ref();
let ruleForm = ref({
    name: '',
    center: ''
});
let dialogTitle = ref();
let centerDialogVisible = ref(false);
let payLoad = reactive({
    name: "",
    id: "",
    size: "10",
    page: "1",
});
const getData = () => {
    let payLoadR = {
        name: searchInput.value,
        id: apiSelect.value,
        size: payLoad.size,
        page: payLoad.page,
    };
    getGroupData(payLoadR).then((res) => {
        total.value = res.data.data.count;
        tableDate.value = res.data.data.groups;
    });
    getAllCenterData().then((res) => {
        options.value = res.data.data;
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
        centerDialogVisible.value = true;
        title.value = "新增分组";
        ruleForm.value = {
            name: '',
            center: ''
        };
        judgeSig.value = "add";
    } else if (x == 'delete') {
        let payLoadR = {
            _id: z.group._id,
            name: z.group.name,
            index: z.group.index,
            center: z.group.center,
        };
        console.log("aisyfosahdfouuyqwa", payLoadR);
        deleteGroupData(payLoadR).then((res) => {
            if (res.data.code == 200) {
                ElMessage.success(res.data.message);
                getData();
            } else {
                ElMessage.error(res.data.message);
                getData();
            }
        });
    }
    else if (x == 'edit') {
        centerDialogVisible.value = true;
        title.value = "编辑分组";
        ruleForm.value = {
            _id: z.group._id,
            name: z.group.name,
            index: z.group.index,
            center: z.group.center,
        };
        judgeSig.value = "edit";
    }


}

const subForm = () => {
    if (!ruleForm.value.name) {
        ElMessage.error("请完整填写信息");
        return;
    }
    if (judgeSig.value == "add") {
        createGroupData(ruleForm.value).then((res) => {
            if (res.data.code == 200) {
                ElMessage.success(res.data.message);
                getData();
            } else {
                ElMessage.error(res.data.message);
                getData();
            }
        });
    } else if (judgeSig.value == "edit") {
        updateGroupData(ruleForm.value).then((res) => {
            if (res.data.code == 200) {
                ElMessage.success(res.data.message);
                getData();
            } else {
                ElMessage.error(res.data.message);
                getData();
            }
        });
    }
    centerDialogVisible.value = false;
    ruleForm.value = {
        name: '',
        center: ''
    };
};



onMounted(() => {
    getData();
    getAllCenterData();
});
</script>
<style scoped lang="less">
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
