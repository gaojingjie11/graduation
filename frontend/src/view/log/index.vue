<template>
    <div class="WH0">
        <div class="WH11 colorw1 btp-left edgeDisInter BSR sp14" style="position: relative">
            <el-button type="primary" @click="DeleteAll">一键删除</el-button>
        </div>
        <div class="WH12 colorw1 marginT-2 overFlowH edgeDisInter BSR sp14">
            <el-table :data="tableDate" style="height: 95%" header-cell-class-name="table_header"
                :row-style="{ fontSize: '14px', height: '10px' }" :cell-style="{ padding: '14px', height: '30px' }">
                <el-table-column label="等级" prop="level" align="center" width="width" />
                <el-table-column label="时间" prop="ts" align="center" width="width" />
                <el-table-column label="位置" prop="caller" align="center" width="width" />
                <el-table-column label="出错信息" prop="msg" align="center" width="width" />
            </el-table>
            <div class="marginT fromRight">
                <el-pagination :page-size="10" background layout="total, prev, pager, next, jumper" :total="total"
                    @size-change="handleSizeChange" @current-change="handleCurrentChange" />
            </div>
        </div>
    </div>
</template>
<script setup>
import {
    getLogData,
    deleteLogData
} from "../../api/log/log.ts";
import { ElMessage } from "element-plus";
import { ref, reactive, onMounted } from "vue";
let timeLineVal = ref();
let tableDate = ref([]);
let total = ref();
let editFrom = ref();
let judgeSig = ref();
let searchInput = ref();
let apiSelect = ref();
let dialogTitle = ref();
let centerDialogVisible = ref(false);
let payLoad = reactive({
    size: "10",
    page: "1",
});

setTimeout(() => {
    getData();
}, 10000);

const DeleteAll = () => {
    deleteLogData().then((res) => {
        if (res.data.code === 200) {
            ElMessage.success(res.data.message);
            getData();
        } else {
            ElMessage.error(res.data.message);
            getData();
        }
    });
};
const getData = () => {
    let payLoadR = {
        size: payLoad.size,
        page: payLoad.page,
    };
    getLogData(payLoadR).then((res) => {
        total.value = res.data.data.count;
        tableDate.value = res.data.data.logs;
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
onMounted(() => {
    getData();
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
