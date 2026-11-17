<template>
  <div id="report-container" element-loading-text="加载中" style="margin: 5px">
    <el-button type="primary" @click="printPDF()">
      <el-icon size="16">
        <Download />
      </el-icon>
      下载PDF
    </el-button>
  </div>
  <div class="container" id="print">
    <div style="margin-top: 30px">
      <span
        style="
          margin-top: 30px;
          color: rgb(32, 102, 168);
          font-size: 30px;
          margin-left: 20px;
        "
      >
        瑞通炭素---
      </span>
      <span style="margin-top: 30px; color: rgb(32, 102, 168); font-size: 25px">
        {{ route.query.name }}&nbsp;&nbsp;&nbsp;
      </span>
    </div>
    <div class="tags">
      <div class="tag" v-for="(item, index) in tagData">
        <div style="color: rgb(25, 163, 223); font-size: 20px">
          {{ item.value }}
        </div>
        <div
          style="font-size: 15px; margin-top: 5px; color: rgb(113, 121, 128)"
        >
          {{ item.key }}
        </div>
        <div></div>
      </div>
    </div>
    <div class="echarts">
      <span
        style="
          width: 5px;
          height: 100%;
          background-color: #1f8ee7;
          margin-left: 15px;
        "
        >&nbsp;</span
      >
      <span style="margin-left: 10px">有功功率VSΔ位移</span>
      <div style="height: 100%; width: 100%">
        <EChartsComponent
          :echartsResData="echartsResData"
          :nameList="['有功功率', 'Δ位移', '位移设定']"
          :indexList="[0, 1, 1]"
          :yAxisNameList="['功率', '位移']"
          :lineList="[true, false, true]"
          :colorList="['#5470C6', '#91CC75', '#FFE4B5']"
          :maxMinList="[0, [-60, 60], [-60, 60]]"
        />
        <div></div>
      </div>
    </div>
    <div class="echarts">
      <span
        style="
          width: 5px;
          height: 100%;
          background-color: #1f8ee7;
          margin-left: 15px;
        "
        >&nbsp;</span
      >
      <span style="margin-left: 10px">单耗VSΔ位移</span>
      <div style="height: 100%; width: 100%">
        <EChartsComponent
          :echartsResData="echartsResData"
          :nameList="['单耗', 'Δ位移']"
          :indexList="[0, 1, 1]"
          :yAxisNameList="['单耗', '位移']"
          :lineList="[true, false]"
          :maxMinList="[0, [-60, 60], [-60, 60]]"
          :colorList="['#5470C6', '#91CC75']"
        />
        <div></div>
      </div>
    </div>
    <div class="echarts">
      <span
        style="
          width: 5px;
          height: 100%;
          background-color: #1f8ee7;
          margin-left: 15px;
        "
        >&nbsp;</span
      >
      <span style="margin-left: 10px">有功功率VS位移</span>
      <div style="height: 100%; width: 100%">
        <EChartsComponent
          :echartsResData="echartsResData"
          :nameList="['有功功率', '功率设定', '位移']"
          :indexList="[0, 0, 1]"
          :yAxisNameList="['功率', '位移']"
          :lineList="[true, true, true]"
          :colorList="['#5470C6', '#FFA500', '#91CC75']"
        />
        <div></div>
      </div>
    </div>
    <div class="echarts">
      <span
        style="
          width: 5px;
          height: 100%;
          background-color: #1f8ee7;
          margin-left: 15px;
        "
        >&nbsp;</span
      >
      <span style="margin-left: 10px">炉阻</span>
      <div style="height: 100%; width: 100%">
        <EChartsComponent
          :echartsResData="echartsResData"
          :nameList="['炉阻', 'Δ炉阻']"
          :indexList="[0, 1]"
          :yAxisNameList="['炉阻', 'Δ炉阻']"
          :lineList="[true, true]"
          :colorList="['#91CC75', '#5470C6']"
        />
        <div></div>
      </div>
    </div>
    <div class="echarts">
      <span
        style="
          width: 5px;
          height: 100%;
          background-color: #1f8ee7;
          margin-left: 15px;
        "
        >&nbsp;</span
      >
      <span style="margin-left: 10px">液压VS位移</span>
      <div style="height: 100%; width: 100%">
        <EChartsComponent
          :echartsResData="echartsResData"
          :nameList="['有功功率', '液压', '位移']"
          :indexList="[0, 1, 1]"
          :yAxisNameList="['功率', '液压', '位移']"
          :lineList="[true, true, true]"
          :colorList="['#5470C6', '#FFA500', '#91CC75']"
        />
        <div></div>
      </div>
    </div>
    <div class="echarts">
      <span
        style="
          width: 5px;
          height: 100%;
          background-color: #1f8ee7;
          margin-left: 15px;
        "
        >&nbsp;</span
      >
      <span style="margin-left: 10px">位移比较</span>
      <div style="height: 100%; width: 100%">
        <EChartsComponent
          :echartsResData="echartsResData"
          :nameList="['Δ位移', 'Δ位移1', 'Δ位移2']"
          :indexList="[0, 0, 1]"
          :yAxisNameList="['位移', '位移']"
          :lineList="[true, true, true]"
          :colorList="['#5470C6', '#FFA500', '#91CC75']"
        />
        <div></div>
      </div>
    </div>
    <div class="echarts">
      <span
        style="
          width: 5px;
          height: 100%;
          background-color: #1f8ee7;
          margin-left: 15px;
        "
        >&nbsp;</span
      >
      <span style="margin-left: 10px">电流</span>
      <div style="height: 100%; width: 100%">
        <EChartsComponent
          :echartsResData="echartsResData"
          :nameList="['直流电流', 'IA(A1)', 'IB(A2)', 'IC(A3)']"
          :indexList="[0, 0, 0, 0]"
          :yAxisNameList="['电流']"
          :lineList="[true, true, true, true]"
          :colorList="['#5470C6', '#FFA500', '#91CC75', '#9400D3']"
        />
        <div></div>
      </div>
    </div>
    <div class="echarts">
      <span
        style="
          width: 5px;
          height: 100%;
          background-color: #1f8ee7;
          margin-left: 15px;
        "
        >&nbsp;</span
      >
      <span style="margin-left: 10px">电压</span>
      <div style="height: 100%; width: 100%">
        <EChartsComponent
          :echartsResData="echartsResData"
          :nameList="[
            '直流电压',
            'AB线电压(U1)',
            'AC线电压(U3)',
            'BC线电压(U2)',
          ]"
          :indexList="[0, 0, 1]"
          :yAxisNameList="['电压']"
          :lineList="[true, true, true, true]"
          :colorList="['#5470C6', '#FFA500', '#91CC75', '#9400D3']"
        />
        <div></div>
      </div>
    </div>
    <div class="echarts">
      <span
        style="
          width: 5px;
          height: 100%;
          background-color: #1f8ee7;
          margin-left: 15px;
        "
        >&nbsp;</span
      >
      <span style="margin-left: 10px">温度</span>
      <div style="height: 100%; width: 100%">
        <EChartsComponent
          :echartsResData="echartsResData"
          :nameList="['变压器温度', 'A柜水温', 'B柜水温']"
          :indexList="[0, 0, 1]"
          :yAxisNameList="['温度']"
          :lineList="[true, true, true]"
          :colorList="['#5470C6', '#FFA500', '#91CC75']"
        />
        <div></div>
      </div>
    </div>
  </div>
</template>

<script setup>
import EChartsComponent from "../../compoents/AsyncDataEcharts/index.vue";

// 模拟一些数据
const echartsResData = ref();

// const nameList = ['有功功率', '位移'];
// const indexList = [0, 1];
// const yAxisNameList = ['Value 1', 'Value 2'];
// const selectList = [1, 0]; // 选择显示哪些系列
// const lineList = [1, 0]; // 是否显示折线图（1表示折线，0表示柱状图）
// const maxMinList = [[0, 200], [100, 300]];
// const colorList = ['#5470C6', '#91CC75'];

import "../../assets/test.css";
import { ref, reactive, onMounted } from "vue";
import { useRoute } from "vue-router";
import router from "../../router/index";
import {
  getdtuData,
  getcemsData,
  getreportData,
} from "../../api/dataCenter/dataCenter";
import mod from "../../compoents/timeReport.vue";
let route = useRoute();
let timeType = ref();
let tenant = ref();
let start = ref();
let tableDatex = ref([]);
let tableDatey1 = ref([]);
let name = ref(["NH3实时浓度"]);

let tagname = ref("1");
let tagvalue = ref("2");
let tagData = ref([]);

//打印pdf
const printPDF = () => {
  document.getElementById("report-container").style.display = "none";
  setTimeout(() => {
    window.print();
    document.getElementById("report-container").style.display = "block";
  }, 1000);
};
//获得数据
let getData = async () => {
  console.log("232424234235");
  let payloadR = {
    page: "1",
    size: "1000",
    interval: 0,
    code: "211124031053MQ",
    start: route.query.startTime,
    end: route.query.endTime,
  };
  let payloadR1 = {
    page: "1",
    size: "1",
    interval: 0,
    code: "211124031053MR",
    start: route.query.createTime,
    end: route.query.createTime,
  };
  await getdtuData(payloadR).then((res) => {
    let ress = res.data.data;
    echartsResData.value = res.data.data;
    console.log(ress, "ress");
    console.log(echartsResData.value, "echartsResData");
  });
  await getdtuData(payloadR1).then((res) => {
    let ress = res.data.data.data[0].data;
    let name = [
      "总电度",
      "总电价",
      "送电时长",
      "本体",
      "附属品",
      "规格",
      "单耗电度",
      "单耗电价",
      "液压",
      "配重",
      "单价",
    ];
    console.log(ress);
    name.forEach((item, index) => {
      ress.forEach((item1, index1) => {
        if (item == item1.key) {
          tagData.value.push({
            key: item,
            value: item1.value,
          });
        }
      });
    });
    console.log(tagData.value);
  });
};
onMounted(() => {
  getData();
});
</script>
<style>
@media print {
  body {
    -webkit-print-color-adjust: exact;
    -moz-print-color-adjust: exact;
    -ms-print-color-adjust: exact;
    margin: 1cm;
    page-break-before: auto;
  }

  @page {
    margin: 0;
  }

  .NoEchart {
    display: none;
  }

  /* 这是占位元素分隔 页面 */
  .placeholder {
    page-break-before: always;
    height: 30px;
  }

  .placeholder2 {
    height: 10px;
  }

  .placeholder3 {
    height: 30px;
  }
}
</style>
<style>
#report-container {
  overflow: auto;
  height: 100%;
  width: 100%;
}

.container {
  padding: 20px;
  margin: 0 auto;
  display: block;
  width: 900px;
  background: #fff;
}

.head {
  height: 40px;
  display: flex;
  align-items: center;
  background-color: #ffffff;
  margin-top: 14px;

  &-left {
    width: 5px;
    height: 30px;
    background-color: #01bb70;
  }

  &-number {
    margin-left: 8px;
    height: 25px;
    line-height: 25px;
  }

  &-right {
    margin-left: auto;
    padding: 0 10px;
    background-color: #f2f2f2;
    height: 25px;
    border-radius: 12px;
    line-height: 25px;
    text-align: center;
  }
}

.echarts {
  padding-top: 20px;
  page-break-inside: avoid;
  width: 100%;
}

.tags {
  margin-top: 30px;
  width: 100%;
  display: flex;
  flex-direction: row;
  flex-wrap: wrap;
  justify-content: flex-start;
  align-items: stretch;
  align-content: stretch;
}

.tag {
  display: flex;
  flex-direction: column;
  flex-wrap: nowrap;
  justify-content: center;
  align-items: center;
  align-content: center;
  width: 200px;
  height: 100px;
}
</style>
