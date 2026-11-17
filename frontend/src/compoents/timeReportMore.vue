<template>
    <!-- 蓝色竖条 -->
    <span style="width: 5px;height: 100%;background-color: #1f8ee7;margin-left: 15px;">&nbsp;</span>
    <span style="margin-left: 10px;">{{ name1 }}、{{ name2 }}、{{ name3 }}</span>
    <div style="height: 100%;width: 100%;">
        <div class="chart" ref="midEcharts" style="height: 260px;width: 1300px;"></div>
    </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, reactive, watch } from "vue";
import * as echarts from "echarts";
const props = defineProps(["Datax", "Datay1", "Datay2", "Datay3", "name1", "name2", "name3"]);
let myChart: any = null;
let first = true;
let midEcharts: any = ref(null);
let state: any;

const resizeChart = () => {
    myChart?.resize();
};

let Datax: any = ref([]);
let Datay1: any = ref([]);
let Datay2: any = ref([]);
let Datay3: any = ref([]);
let name1: any = ref(props.name1);
let name2: any = ref(props.name2);
let name3: any = ref(props.name3);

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
            // 提示便签
            tooltip: {
                trigger: "axis",
                axisPointer: {
                    type: "line",
                    label: {
                        backgroundColor: "#111339",
                    },
                },
            },
            color: ["#ff4d4f","#73d13d","#40a9ff"],
            legend: {
                itemWidth: 15,
                itemHeight: 7,
                left: "center",
                textStyle: {
                    color: "black",
                    fontSize: 13,
                },
                inactiveColor:"#90A2CF",
                Datax: [props.name1, props.name2, props.name3],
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
                 {
                        type: "value",
                        name: props.name1,
                        nameTextStyle: {
                            color: "#D5DDE4",
                        },
                        position: "right",
                        axisTick: {
                            show: false,
                        },
                        splitLine: {
                            show: false,
                        },
                        axisLine: {
                            show: true,
                            lineStyle: {
                                color: "#333333",
                            },
                        },
                        axisLabel: {
                            color: "#D5DDE4",
                        },
                    },
                    {
                        type: "value",
                        name: props.name2,
                        position: "left",
                        nameTextStyle: {
                            color: "#D5DDE4",
                        },
                        axisTick: {
                            show: false,
                        },
                        splitLine: {
                            show: false,
                        },
                        axisLine: {
                            show: true,
                            lineStyle: {
                                color: "#333333",
                            },
                        },
                        axisLabel: {
                            color: "#D5DDE4",
                        },
                },
                     {
                    type: "value",
                    name: props.name3,
                    position: "left",
                    nameTextStyle: {
                        color: "#D5DDE4",
                    },
                    axisTick: {
                        show: false,
                    },
                    splitLine: {
                        show: false,
                    },
                    axisLine: {
                        show: true,
                        lineStyle: {
                            color: "#333333",
                        },
                    },
                    axisLabel: {
                        color: "#D5DDE4",
                    },
                },
            ],
            series: [
                {
                    type: "line",
                    symbol: "circle",
                    symbolSize: 6,
                    showSymbol: false,
                    name: props.name1,
                    zlevel: 3,
                    lineStyle: {
                        normal: {
                            width: 2,
                            color: '#ff4d4f',
                        },
                    },
                    smooth: false,
                    data: props.Datay1,
                },
                               {
                    type: "line",
                    symbol: "circle",
                    symbolSize: 6,
                    showSymbol: false,
                    name: props.name2,
                    zlevel:3,
                    lineStyle: {
                        normal: {
                            width: 2,
                            color: '#73d13d',
                        },
                    },
                    smooth: false,
                    data: props.Datay2,
                },
                               {
                    type: "line",
                    symbol: "circle",
                    symbolSize: 6,
                    showSymbol: false,
                    name: props.name3,
                    zlevel: 3,
                    lineStyle: {
                        normal: {
                            width: 2,
                            color: '#40a9ff',
                        },
                    },
                    smooth: false,
                    data: props.Datay3,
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
