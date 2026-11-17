<template>
    <el-drawer v-model="visible" :title="title">
        <el-button v-if="!readonly" type="primary" style="margin-bottom: 15px;" @click="handleSave">保存</el-button>
        <el-tree v-if="modelValue" ref="treeRef" :data="treeData" show-checkbox :node-key="nodeKey"
            default-expand-all />
    </el-drawer>
</template>

<script setup>
import { computed, nextTick, ref, watch } from "vue";

const props = defineProps({
    // 抽屉开关（v-model）
    modelValue: { type: Boolean, default: false },
    // 抽屉标题
    title: { type: String, default: "" },
    // true=查看（叶子禁用、不显示保存按钮）；false=编辑（可勾选、显示保存按钮）
    readonly: { type: Boolean, default: true },
    // 树数据
    treeData: { type: Array, default: () => [] },
    // 树节点唯一 key 字段（API 树用 url，菜单/可视化树用 value）
    nodeKey: { type: String, default: "value" },
    // 需要回显勾选的节点数组（由父组件按角色已有权限构造好）
    checkedNodes: { type: Array, default: () => [] },
});

const emit = defineEmits(["update:modelValue", "save"]);

const visible = computed({
    get: () => props.modelValue,
    set: (val) => emit("update:modelValue", val),
});

const treeRef = ref();

// 打开抽屉时：按只读状态设置叶子禁用，并在树渲染完成后回显勾选
watch(
    () => props.modelValue,
    (val) => {
        if (!val) return;
        setLeavesDisabled(props.treeData, props.readonly);
        nextTick(() => {
            // 等抽屉动画/树渲染完成再勾选，防止勾选丢失（沿用新版修复）
            setTimeout(() => {
                if (treeRef.value) {
                    treeRef.value.setCheckedNodes(JSON.parse(JSON.stringify(props.checkedNodes)));
                }
            }, 150);
        });
    }
);

// 递归设置叶子节点的禁用状态（有 children 数组的父节点不禁用）
const setLeavesDisabled = (arr, disabled) => {
    arr.forEach((e) => {
        if (Array.isArray(e.children)) {
            setLeavesDisabled(e.children, disabled);
        } else {
            e.disabled = disabled;
        }
    });
};

// 保存：只取叶子节点交给父组件做字段映射，并关闭抽屉
const handleSave = () => {
    const leaves = treeRef.value.getCheckedNodes().filter((item) => !item.children);
    emit("save", leaves);
    visible.value = false;
};
</script>

