<template>
  <div class="WH0">
    <div class="WH11 colorw1 btp-left edgeDisInter BSR sp14" style="position: relative">
      <span class="commonFont">URL &nbsp;&nbsp;</span>
      <div>
        <el-input v-model="searchInput" class="selectwidth"></el-input>
      </div>
      &nbsp; &nbsp;
      <span class="commonFont">方法 &nbsp;&nbsp;</span>
      <div>
        <el-select v-model="apiSelect" clearable class="selectwidth">
          <el-option v-for="item in options" :key="item.value" :label="item.label" :value="item.value">
          </el-option>
        </el-select>
      </div>
      &nbsp; &nbsp;
      <el-button type="primary" @click="getData">查询</el-button>
    </div>
    <div class="WH12 colorw1 marginT-2 overFlowH edgeDisInter BSR sp14">
      <el-table :data="tableDate" style="height: 94%" header-cell-class-name="table_header"
        :row-style="{ fontSize: '14px', height: '10px' }" :cell-style="{ padding: '14px', height: '60px' }">
        <el-table-column label="URL" prop="url" align="center" width="width" />
        <el-table-column label="方法" prop="method" align="center" width="width" />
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
  getApiData,
} from "../../api/authorityCenter/authorityCenter";
import { ElMessage } from "element-plus";
import { ref, reactive, onMounted } from "vue";
let timeLineVal = ref();
let tableDate = ref([]);
let total = ref();
let editFrom = ref();
let judgeSig = ref();
let searchInput = ref();
let apiSelect = ref();
let options = ref([
  {
    value: "GET",
    label: "GET",
  },
  {
    value: "POST",
    label: "POST",
  },
  {
    value: "PUT",
    label: "PUT",
  },
  {
    value: "DELETE",
    label: "DELETE",
  },
]);
let dialogTitle = ref();
let centerDialogVisible = ref(false);
let payLoad = reactive({
  url: "",
  method: "",
  size: "10",
  page: "1",
});
const getData = () => {
  let payLoadR = {
    url: searchInput.value,
    method: apiSelect.value,
    size: payLoad.size,
    page: payLoad.page,
  };
  getApiData(payLoadR).then((res) => {
    total.value = res.data.data.count;
    tableDate.value = res.data.data.apis;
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
