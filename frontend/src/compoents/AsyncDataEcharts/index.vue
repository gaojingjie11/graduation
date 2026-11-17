<template>
    <div class="container">
        <component
            v-if="Echarts"
            :is="Echarts"
            :echartsData="echartsData"
            :nameList="nameList"
            :colorList="colorList"
            :indexList="indexList"
            :yAxisNameList="yAxisNameList"
            :selectList="selectList"
            :lineList="lineList"
            :maxMinList="maxMinList"
        />
        <div v-else class="loading">
            加载中
        </div>
    </div>
</template>

<script setup>
import {
    ref,
    defineAsyncComponent,
    shallowRef,
    watch,
    defineOptions,
} from "vue";
import moment from "moment";
// const {
//     echartsResData,
//     nameList,
//     indexList,
//     yAxisNameList,
//     selectList,
//     lineList,
//     maxMinList,
//     colorList,
//     dataMap,
// } =
const prop =   defineProps([
    "echartsResData",
    "nameList",
    "indexList",
    "yAxisNameList",
    "selectList",
    "lineList",
    "maxMinList",
    "colorList",
    ]);

const echartsResData = ref(prop.echartsResData);
const nameList = ref(prop.nameList);
const indexList = ref(prop.indexList);
const yAxisNameList = ref(prop.yAxisNameList);
const selectList = ref(prop.selectList);
const lineList = ref(prop.lineList);
const maxMinList = ref(prop.maxMinList);
const colorList = ref(prop.colorList);

defineOptions({
    name: "AsyncDataEcharts",
});

const Echarts = shallowRef(null);
const processResData = (echartsData, nameList) => {
    let data = echartsData;
    // console.log(data,'hfdsjkhfdskajfhksadd11111111');
    let map = new Map();
    nameList.forEach((item) => {
        map.set(item, []);
    });
    map.set("time", []);
    for (let i = data.length - 1; i >= 0; i--) {
        // console.log('for');
        let dataCur = data[i].data;
        // console.log(data[i].createTime);
        map.get("time").push(
            // moment(data[i].createTime).format("MM-DD HH:mm").replace(" ", "\n")
            data[i].createTime
        );
        dataCur.forEach((item) => {
            if (map.has(item.key)) {
                map.get(item.key).push(Number(item.value));
            }
        });
    }
    return map;
};

const echartsData = ref();
setTimeout(() => {
 
    if (prop.echartsResData) {
        // console.log("fdsafadsfdsafdsafdssadfas");
        echartsData.value = processResData(prop.echartsResData.data, nameList.value);
        // console.log(echartsData.value.data,"11111111111111111");
        Echarts.value = defineAsyncComponent(() => import("./Echarts.vue"));
    }

}, 1000);

watch(
    () => prop.echartsResData,
    (newVal) => {
        // console.log("fdsafadsfdsafdsafdssadfas");
        if (newVal) {
            // console.log("fdsafadsfdsafdsafdssadfas");
            echartsData.value = processResData(newVal, nameList.value);
            Echarts.value = defineAsyncComponent(() => import("./Echarts.vue"));
        }
    }
);

</script>

<style scoped>
.container {
    height: 100%;
    width: 100%; /* 改为100%，避免固定80%导致的宽度不足 */
    max-width: 100%; /* 强制不超过父容器宽度 */
    box-sizing: border-box; /* 确保宽度包含内边距，防止溢出 */
    padding: 0 5px; /* 增加左右内边距，避免边缘内容被截断 */
}
.loading {
    height: 100%;
    display: flex;
    justify-content: center;
    align-items: center;
}
</style>
