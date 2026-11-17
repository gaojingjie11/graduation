<template>
    <div id="report-container" element-loading-text="加载中" style="margin: 5px;">
        <el-button type="primary" @click="printPDF()">
            <el-icon size="16">
                <Download />
            </el-icon>
            下载PDF
        </el-button>
    </div>
    <div class="container" id="print">
        <div style="margin-top: 30px;">
            <span style="margin-top: 30px; color:rgb(25, 163, 223); font-size: 25px;">
                {{ tenant }}&nbsp;&nbsp;&nbsp;CEMS月度报表-{{ start }}月({{ timeType }})
            </span>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey1" :name="name[0]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey2" :name="name[1]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey3" :name="name[2]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey4" :name="name[3]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey5" :name="name[4]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey6" :name="name[5]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey7" :name="name[6]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey8" :name="name[7]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey9" :name="name[8]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey10" :name="name[9]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey11" :name="name[10]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey12" :name="name[11]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey13" :name="name[12]"></mod>
        </div>
        <div class="echarts">
            <mod :Datax="tableDatex" :Datay="tableDatey14" :name="name[13]"></mod>
        </div>
    </div>
</template>

<script setup>
import "../../assets/test.css";
import { ref, reactive, onMounted } from "vue";
import { useRoute } from 'vue-router';
import router from "../../router/index";
import {
    getbaobiaoshuju
} from "../../api/baobiao/baobiao"
import mod from "./echarts.vue"
let route = useRoute();
let timeType = ref();
let tenant = ref();
let start = ref();
let tableDatex = ref([]);
let tableDatey1 = ref([]);
let tableDatey2 = ref([]);
let tableDatey3 = ref([]);
let tableDatey4 = ref([]);
let tableDatey5 = ref([]);
let tableDatey6 = ref([]);
let tableDatey7 = ref([]);
let tableDatey8 = ref([]);
let tableDatey9 = ref([]);
let tableDatey10 = ref([]);
let tableDatey11 = ref([]);
let tableDatey12 = ref([]);
let tableDatey13 = ref([]);
let tableDatey14 = ref([]);
let tableDatey15 = ref([]);
let name = ref([
    "一氧化氮Zs平均值",
    "一氧化氮平均值",
    "二氧化氮平均值",
    "二氧化硫Zs平均值",
    " 二氧化硫平均值",
    "废气平均值",
    "氧气含量平均值",
    "氮氧化物Zs平均值",
    "氮氧化物平均值",
    "烟尘Zs平均值",
    "烟尘平均值",
    "烟气压力平均值",
    "烟气流速平均值",
    "烟气温度平均值",
    "烟气湿度平均值"
])
const printPDF = () => {
    document.getElementById('report-container').style.display = 'none';
    setTimeout(() => {
        window.print();
        document.getElementById('report-container').style.display = 'block';
    }, 1000);
}

const gethtml = () => {
    let oldStr = window.document.body.innerHTML;
    let newStr = document.getElementById('print').innerHTML;
    window.document.body.innerHTML = newStr;
    window.print();
    window.document.body.innerHTML = oldStr;
}


//获得数据
let getData = async () => {
    let id = {
        id: route.query.id
    };
    timeType = route.query.timeType;
    let tenant1 = route.query.tenant;
    if (tenant1 == "East") {
        tenant.value = "义东碳素"
    } else if (tenant1 == "West") {
        tenant.value = "义昌碳素"
    }
    let start1 = route.query.start;
    start = start1.slice(5, 7);
    console.log(timeType, tenant, "13234");
    await getbaobiaoshuju(id).then((res) => {
        let ress = res.data.data.data
        for (let i = 0; i < ress.time.length - 1; i++) {
            // let value = ress.time[i].slice(5, 16); //slice 截取字符串 （x，y） 分别队友起始位置和最终位置
            // let lines = value.match(/.{1,6}/g); //正则表达式 /.{1,6}/g 将截取后的字符串分割成每行最多 6 个字符的数组。
            // let add = lines.join("\n");
            let value = ress.time[i].slice(5, 16).replace(' ', '\n');
            tableDatex.value.push(value)
            tableDatey1.value.push(Number(ress.一氧化氮Zs平均值[i]).toFixed(2))
            tableDatey2.value.push(Number(ress.一氧化氮平均值[i]).toFixed(2))
            tableDatey3.value.push(Number(ress.二氧化氮平均值[i]).toFixed(2))
            tableDatey4.value.push(Number(ress.二氧化硫Zs平均值[i]).toFixed(2))
            tableDatey5.value.push(Number(ress.二氧化硫平均值[i]).toFixed(2))
            tableDatey6.value.push(Number(ress.废气平均值[i]).toFixed(2))
            tableDatey7.value.push(Number(ress.氧气含量平均值[i]).toFixed(2))
            tableDatey8.value.push(Number(ress.氮氧化物Zs平均值[i]).toFixed(2))
            tableDatey9.value.push(Number(ress.氮氧化物平均值[i]).toFixed(2))
            tableDatey10.value.push(Number(ress.烟尘Zs平均值[i]).toFixed(2))
            tableDatey11.value.push(Number(ress.烟尘平均值[i]).toFixed(2))
            tableDatey12.value.push(Number(ress.烟气压力平均值[i]).toFixed(2))
            tableDatey13.value.push(Number(ress.烟气流速平均值[i]).toFixed(2))
            tableDatey14.value.push(Number(ress.烟气温度平均值[i]).toFixed(2))
            tableDatey15.value.push(Number(ress.烟气湿度平均值[i]).toFixed(2))
        }
    });

}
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
    width: 800px;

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
    padding-top: 70px;
    page-break-inside: avoid;
}
</style>