<template>
    <div class="edgeDisInter2 WH0 sp14 colorw1">
        <el-row>
            <el-col :span="8">
                <span>
                    <img :src="userImg" alt="加载中" style="width: 320px; height: 320px; margin: 130px 50px 100px 50px; " />
                </span>
            </el-col>
            <el-col :span="16">
                <div class="user">
                    <div style="margin-top: 30px;">
                        <span class="user-label">
                            手机号
                        </span>
                        <span>
                            {{ userPhone }}
                        </span>
                    </div>
                    <div style="margin-top: 30px;">
                        <span class="user-label">
                            账号
                        </span>
                        <span>
                            {{ userAccount }}
                        </span>
                    </div>
                    <div style="margin-top: 30px;">
                        <span class="user-label">
                            姓名
                        </span>
                        <span>
                            {{ userName }}
                        </span>
                    </div>
                    <div style="margin-top: 30px;">
                        <span class="user-label">
                            性别
                        </span>
                        <span>
                            {{ userSex }}
                        </span>
                    </div>
                    <div style="margin-top: 30px;">
                        <span class="user-label">
                            角色
                        </span>
                        <span>
                            {{ userRoleName }}
                        </span>
                    </div>
                    <div style="margin-top: 30px;">
                        <span class="user-label">密码</span>
                        <span>
                            <el-button type="primary" @click="changePassWord">修改密码</el-button>
                        </span>
                    </div>
                </div>
            </el-col>
        </el-row>
    </div>
    <el-dialog title="修改密码" v-model="centerDialogVisible" width="30%" align-center>
        <el-divider></el-divider>
        <el-form label-width="100px" style="max-width: 470px">
            <el-form-item label="原密码">
                <el-input v-model="oldPass"></el-input>
            </el-form-item>
            <el-form-item label="新密码">
                <el-input v-model="newPass"></el-input>
            </el-form-item>
        </el-form>
        <template #footer>
            <span class="dialog-footer">
                <el-button @click="centerDialogVisible = false">取消</el-button>
                <el-button type="primary" @click="changePassWordR"> 确认 </el-button>
            </span>
        </template>
    </el-dialog>
</template>
<script setup>
import { ref, reactive } from "vue";
import { changeRolePasswd } from "../../api/authorityCenter/authorityCenter";
import { ElMessage } from "element-plus";
import cookie from "js-cookie";
import { useStore } from "../../store/index";
import router from "../../router/index";
const store = useStore();
let centerDialogVisible = ref(false);
let userAccount = localStorage.getItem("userAccount");
let userImg = localStorage.getItem("userImg");
let userPhone = localStorage.getItem("userPhone");
let userName = localStorage.getItem("userName");
let userSex = localStorage.getItem("userSex");
let userRoleName = localStorage.getItem("userRoleName");
let oldPass = ref();
let newPass = ref();
const changePassWord = () => {
    centerDialogVisible.value = true;
};
const changePassWordR = () => {
    let canshu = {
        oldPass: oldPass.value,
        newPass: newPass.value,
    };
    changeRolePasswd(canshu).then((res) => {
        console.log(res);
        if (res.data.code == 500) {
            ElMessage.error(res.data.message);
        } else if (res.data.code == 200) {
            ElMessage.success(res.data.message);
            centerDialogVisible.value = false;
            cookie.remove("token");
            localStorage.clear;
            store.$reset();
            router.replace("/");
        }
    });
};
</script>

<style scoped>
@import "../../assets/test.css";

.el-button--primary {
    background-color: #4d70ff;
    border-color: #4d70ff !important;
}

/deep/.el-dialog__body {
    padding-left: 20px;
    padding-right: 20px;
    padding-top: 0px;
}

.dialog-footer button:first-child {
    margin-right: 10px;
}

.user {
    margin-left: 50px;
    margin-top: 140px;
}

.user-label {
    font-size: 16px;
    color: #0f0f0f;
    display: inline-block;
    width: 100px;
    margin-right: 30px;
    font-weight: 700;
}
</style>
