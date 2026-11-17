<template>
    <div class="WH0">
        <div class="WH11 colorw1 btp-left edgeDisInter BSR sp14" style="position: relative">
            <span class="commonFont">时间粒度 &nbsp;&nbsp;</span>
            <div>
                <el-select v-model="baobiaoSelect" clearable placeholder="小时报表">
                    <el-option v-for="item in options" :key="item.value" :label="item.label" :value="item.value">
                    </el-option>
                </el-select>
            </div>
            &nbsp; &nbsp;
            <el-button type="primary" @click="getData1">查询</el-button>
        </div>
        <div class="WH12 colorw1 marginT-2 overFlowH edgeDisInter BSR sp14">
            <el-table :data="tableDate" style="height: 94%" header-cell-class-name="table_header"
                :row-style="{ fontSize: '14px', height: '10px' }" :cell-style="{ padding: '14px', height: '30px' }">
                <el-table-column label="序号" type="index" align="center" width="100"></el-table-column>
                <el-table-column label="报表名称" align="center" width="width">
                    <template v-slot="scope">
                        <div>
                            CEMS月度报表-{{ scope.row.start.slice(5, 7) }}月({{ scope.row.timeType }})
                        </div>
                    </template>
                </el-table-column>
                <el-table-column label="开始时间" prop="start" align="center" width="width" />
                <el-table-column label="结束时间" prop="end" align="center" width="width" />
                <el-table-column label="操作" align="center" width="width" fixed="right">
                    <template v-slot="scope">
                        <div>
                            <el-button class="btnText" text type="primary" @click="Detaill(scope.row)">导出报表</el-button>
                        </div>
                    </template>
                </el-table-column>
            </el-table>
            <div class="marginT fromRight">
                <el-pagination :page-size="11" background layout="prev, pager, next, jumper" @size-change="handleSizeChange"
                    @current-change="handleCurrentChange" />
            </div>
        </div>
    </div>
</template>
<script setup>
import {
    getbaobiao
} from "../../api/baobiao/baobiao";
import { ElMessage } from "element-plus";
import { ref, reactive, onMounted } from "vue";
import router from "../../router/index";
let timeLineVal = ref();
let tableDate = ref([]);
let editFrom = ref();
let judgeSig = ref();
let searchInput = ref();
let baobiaoSelect = ref();
let options = ref([
    {
        value: "hour",
        label: "小时报表",
    },
    {
        value: "day",
        label: "日报表",
    },
]);
let dialogTitle = ref();
let centerDialogVisible = ref(false);
let payLoad = reactive({
    dataType: "cems",
    timeType: "hour",
    tenant: "East",
});
const getData = () => {
    getbaobiao(payLoad).then((res) => {
        tableDate.value = res.data.data;
    });
};
const getData1 = () => {
    let payLoadR = {
        timeType: baobiaoSelect.value,
        dataType: payLoad.dataType,
        tenant: payLoad.tenant,
    };
    getbaobiao(payLoadR).then((res) => {
        tableDate.value = res.data.data;
    });
};
const handleSizeChange = (e) => {
    payLoad.pageSize = e;
    getData();
};
const handleCurrentChange = (e) => {
    payLoad.currPage = e;
    getData();
};
const handleEditAndDelete = (x, y, z) => {

};

const Detaill = (row) => {
    //跳转路由到新的界面，要引用路由
    //通过路由传id
    // router.push(`/baobiaoDetaill/?id=${row._id}`);
    //点击跳转新页面
    console.log(row, "111111");
    window.open(`/baobiaoDetaill/?id=${row._id}&timeType=${row.timeType}&tenant=${row.tenant}&start=${row.start}`);
}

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

