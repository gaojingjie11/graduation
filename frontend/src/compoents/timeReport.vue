<template>
    <!-- 蓝色竖条 -->
    <span style="width: 5px;height: 100%;background-color: #1f8ee7;margin-left: 15px;">&nbsp;</span>
    <span style="margin-left: 10px;">{{ name }}</span>
    <div style="height: 100%;width: 100%;">
        <div class="chart" ref="midEcharts" style="height: 260px;width: 1300px;"></div>
    </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, reactive, watch } from "vue";
import * as echarts from "echarts";
const props = defineProps(["Datax", "Datay", "name"]);
let myChart: any = null;
let first = true;
let midEcharts: any = ref(null);
let state: any;

const resizeChart = () => {
    myChart?.resize();
};

let Datax: any = ref([]);
let Datay: any = ref([]);
let name: any = ref(props.name);

watch(
    () => props.Datax,
    () => {
        initEcharts();
    },
    { deep: true }
);
let initEcharts = () => {
    if (first) {
        myChart = echarts.init(midEcharts.value as any);
    }
    first = false;
    state = reactive({
        option: {
            height: 200,
            tooltip: {
                trigger: "axis",
                axisPointer: {
                    type: "line",
                    label: {
                        backgroundColor: "#111339",
                    },
                },
            },
            color: ["#19a3df"],
            legend: {
                itemWidth: 15,
                itemHeight: 7,
                left: "center",
                textStyle: {
                    color: "black",
                    fontSize: 13,
                },
                inactiveColor: "#90A2CF",
            },
            grid: {
                left: "5%",
                right: "13%",
                bottom: "10%",
                top: "10%",
                containLabel: true,
            },
            xAxis: [
                {
                    type: "category",
                    boundaryGap: false,
                    data: props.Datax,
                    axisLabel: {
                        color: "#90A2CF",
                        formatter: function (value: string) {
                            return value.split(" ").join("\n");
                        },
                    },
                    axisTick: { show: false },
                },
            ],
            yAxis: [
                {
                    //   min: "dataMin", // 将最小值设置为数据的最小值
                    max: "dataMax", // 将最大值设置为数据的最大值
                    type: "value",
                    splitLine: {
                        // show: false,
                    },
                    axisLabel: {
                        show: true,
                        color: "#A5B0D3",
                    },
                    axisLine: {
                        show: true,
                        lineStyle: {
                            color: "#90A2CF",
                        },
                    },
                },
            ],
            series: [
                {
                    type: "line",
                    symbol: "circle",
                    symbolSize: 6,
                    showSymbol: false,
                    name: props.name,
                    zlevel: 3,
                    lineStyle: {
                        normal: {
                            width: 2,
                        },
                    },
                    smooth: false,
                    //区域颜色
                    // areaStyle: {
                    //   normal: {
                    //     color: new echarts.graphic.LinearGradient(
                    //       0,
                    //       0,
                    //       0,
                    //       1,
                    //       [
                    //         {
                    //           offset: 0,
                    //           color: "rgba(88,255,255,0.3)",
                    //         },
                    //         {
                    //           offset: 0.9,
                    //           color: "rgba(88,255,255,0)",
                    //         },
                    //       ],
                    //       false
                    //     ),
                    //   },
                    // },
                    data: props.Datay,
                },
            ],
        },
    });

    state.option && myChart.setOption(state.option);
};

onMounted(() => {
    initEcharts();
    window.addEventListener("resize", resizeChart);
});

onUnmounted(() => {
    window.removeEventListener("resize", resizeChart);
    myChart?.dispose();
    myChart = null;
});
</script>
