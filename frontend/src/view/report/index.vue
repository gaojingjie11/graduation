<template>
  <div id="report-container" class="h-full overflow-y-auto">
    <el-button type="primary" @click="printPDF" style="margin: 10px;">
      <el-icon size="16"><Download /></el-icon>
      下载PDF
    </el-button>

    <div class="container" id="print">
      <div style="margin-top: 30px;">
        <span style="color:rgb(32,102,168); font-size: 30px; margin-left: 20px;">瑞通炭素---</span>
        <span style="color:rgb(32,102,168); font-size: 25px;">{{ route.query.name }}</span>
      </div>

      <div class="tags">
        <div class="tag" v-for="(item, index) in tagData" :key="item.key + index">
          <div style="color:rgb(25,163,223); font-size:20px;">{{ item.value }}</div>
          <div style="color:rgb(113,121,128); font-size:15px;">{{ item.key }}</div>
        </div>
      </div>
      <div v-for="(chart, index) in chartList" :key="index" class="echarts">
        <div class="echart-header">
          <span class="header-line"></span>
          <span>{{ chart.title }}</span>
        </div>
        <div class="echart-body">
          <EChartsComponent
            v-if="echartsResData"
            :key="reloadCharts + '-' + index"
            :echartsResData="echartsResData"
            :nameList="chart.nameList"
            :colorList="chart.colorList"
            :indexList="chart.indexList"
            :yAxisNameList="chart.yAxisNameList"
            :lineList="chart.lineList"
            :maxMinList="chart.maxMinList"
            class="echart-content"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from "vue";
import { useRoute } from "vue-router";
import EChartsComponent from "../../compoents/AsyncDataEcharts/index.vue";
import { getdtuData } from "../../api/dataCenter/dataCenter";

const route = useRoute();
const tagData = ref([]);
const echartsResData = ref();
const reloadCharts = ref(0);

const chartList = [
  {
    title: "有功功率VSΔ位移",
    nameList: ["有功功率", "Δ位移", "位移设定"],
    colorList: ["#5470C6", "#91CC75", "#FFE4B5"],
    indexList: [0, 1, 1],
    yAxisNameList: ["功率", "位移"],
    lineList: [true, false, true],
    maxMinList: [0, [-60, 60], [-60, 60]],
  },
  {
    title: "单耗VSΔ位移",
    nameList: ["单耗", "Δ位移"],
    colorList: ["#5470C6", "#91CC75"],
    indexList: [0, 1],
    yAxisNameList: ["单耗", "位移"],
    lineList: [true, false],
    maxMinList: [0, [-60, 60]],
  },
  {
    title: "有功功率VS位移",
    nameList: ["有功功率", "功率设定", "位移"],
    colorList: ["#5470C6", "#FFA500", "#91CC75"],
    indexList: [0, 0, 1],
    yAxisNameList: ["功率", "位移"],
    lineList: [true, true, true],
    maxMinList: [0, 0, [-60, 60]],
  },
  {
    title: "炉阻",
    nameList: ["炉阻", "Δ炉阻"],
    colorList: ["#91CC75", "#5470C6"],
    indexList: [0, 1],
    yAxisNameList: ["炉阻", "Δ炉阻"],
    lineList: [true, true],
  },
  {
    title: "液压VS位移",
    nameList: ["有功功率", "液压", "位移"],
    colorList: ["#5470C6", "#FFA500", "#91CC75"],
    indexList: [0, 1, 1],
    yAxisNameList: ["功率", "液压", "位移"],
    lineList: [true, true, true],
  },
  {
    title: "位移比较",
    nameList: ["Δ位移", "Δ位移1", "Δ位移2"],
    colorList: ["#5470C6", "#FFA500", "#91CC75"],
    indexList: [0, 0, 1],
    yAxisNameList: ["位移"],
    lineList: [true, true, true],
  },
  {
    title: "电流",
    nameList: ["直流电流", "IA(A1)", "IB(A2)", "IC(A3)"],
    colorList: ["#5470C6", "#FFA500", "#91CC75", "#9400D3"],
    indexList: [0, 0, 0, 0],
    yAxisNameList: ["电流"],
    lineList: [true, true, true, true],
  },
  {
    title: "电压",
    nameList: ["直流电压", "AB线电压(U1)", "AC线电压(U3)", "BC线电压(U2)"],
    colorList: ["#5470C6", "#FFA500", "#91CC75", "#9400D3"],
    indexList: [0, 0, 0, 0],
    yAxisNameList: ["电压"],
    lineList: [true, true, true, true],
  },
  {
    title: "温度",
    nameList: ["变压器温度", "A柜水温", "B柜水温"],
    colorList: ["#5470C6", "#FFA500", "#91CC75"],
    indexList: [0, 0, 1],
    yAxisNameList: ["温度"],
    lineList: [true, true, true],
  },
];

const printPDF = () => {
  console.log("1111111");
  
  const container = document.getElementById("report-container");
  if (container) container.style.display = "none";
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      window.print();
      if (container) container.style.display = "block";
    });
  });
};

const getData = async () => {
  try {
    //时间段数据，渲染图表的
    const res1 = await getdtuData({
      page: "1",
      size: "1000",
      interval: 0,
      code: "211124031053MQ",
      start: route.query.startTime,
      end: route.query.endTime,
    });
    console.log("res1", res1);
    
     //标签数据，时间点数据，渲染标签的
    echartsResData.value = res1?.data?.data || [];
    console.log("echartsResData.value",echartsResData.value);
    const res2 = await getdtuData({
      page: "1",
      size: "1",
      interval: 0,
      code: "211124031053MR",
      start: route.query.createTime,
      end: route.query.createTime,
    });
    console.log("res2",res2);
    const tagList = [];
    const names = [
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
    const dataArr = res2?.data?.data?.data?.[0]?.data || [];
    //最上方的标签数据
    names.forEach((n) => {
      const found = dataArr.find((d) => d.key === n);
      if (found) tagList.push({ key: n, value: found.value });
    });
    tagData.value = tagList;
  } catch (err) {
    console.error("数据加载失败:", err);
  }
};


onMounted(() => {
  getData();
});
</script>

<style scoped>
.container {
  padding: 20px;
  margin: 0 auto;
  display: block;
  width: 900px;
  background: #fff;
}

.tags {
  margin-top: 30px;
  display: flex;
  flex-wrap: wrap;               
  justify-content: center;        
  align-items: center; 
  /* 垂直方向居中*/
  text-align: center;            
}

.tag {
  width: 180px;
  height: 80px;
  margin: 10px;
  display: flex;
  flex-direction: column;
  justify-content: center;       
  align-items: center;            
  border: 0px solid #eee;
  border-radius: 0px;
  box-shadow: 0 0px 0px rgba(0,0,0,0.0); 
}


.echarts {
  margin-top: 20px;
  padding: 10px;
  
  border-top: 2px solid #f3f6f8;
  page-break-inside: avoid;
}

.echart-header {
  display: flex;
  align-items: center;
  margin-bottom: 10px;
}
.header-line {
  width: 5px;
  height: 20px;
  background-color: #1f8ee7;
  margin-right: 10px;
}
.echart-body {
  height: 380px;
  width: 100%;
  max-width: 900px;
}
.echart-content {
  height: 380px;
  width: 100%;
}
</style>

<style>
@media print {
  body {
    -webkit-print-color-adjust: exact;
    -moz-print-color-adjust: exact;
    margin: 0;
    padding: 20px;
  }

  /* 关键：确保打印容器和内容可见 */
  #report-container, .container, #print {
    display: block !important;
    overflow: visible !important;
    height: auto !important;
    width: 100% !important;
  }

  /* 隐藏打印按钮 */
  .el-button {
    display: none !important;
  }
  
  /* 确保图表容器在打印时完整显示 */
  .echarts {
    page-break-inside: avoid; 
    margin: 20px 0;
  }

  .echart-body {
    height:auto !important; 
    width: 100% !important;
  }
  @page {
    /***没有页眉页脚 */
    margin: 0 !important; 
    size: auto; 
  }

 
 
  
}
</style>
