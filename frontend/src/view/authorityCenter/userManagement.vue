<template>
  <div class="WH0">
    <div class="WH11 colorw1 btp-left edgeDisInter BSR sp14" style="position: relative">
      <span class="commonFont">用户名 &nbsp;&nbsp;</span>
      <div>
        <el-input v-model="searchInput" class="selectwidth"></el-input>
      </div>
      &nbsp; &nbsp;
      <el-button type="primary" @click="getData">查询</el-button>
      <div class="fromRight-11">
        <el-button type="primary" @click="handleAddAndEdit('add')"><el-icon>
            <Plus />
          </el-icon>新增用户</el-button>
      </div>
    </div>
    <div class="WH12 colorw1 marginT-2 overFlowH edgeDisInter BSR sp14">
      <el-table :data="tableDate" style="height: 94%" header-cell-class-name="table_header"
        :row-style="{ fontSize: '14px', height: '10px' }" :cell-style="{ padding: '14px', height: '30px' }">
        <el-table-column label="头像" align="center" width="width">
          <template v-slot="scoped">
            <el-avatar :size="50" :src="scoped.row.avatar" />
          </template>
        </el-table-column>
        <el-table-column label="账号" align="center" width="width" prop="account" />
        <el-table-column label="用户名" align="center" width="width" prop="name" />
        <el-table-column label="电话" align="center" width="width" prop="phone" />
        <el-table-column label="角色" align="center" width="width">
          <template v-slot="scoped">
            <el-tag type="success">{{ findRoleName(scoped.row.role) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" align="center" width="390">
          <template v-slot="scoped">
            <div style="display: flex">
              <el-popconfirm confirm-button-text="确认" cancel-button-text="取消" title="是否重置密码"
                @confirm="confirmEvent(scoped.row)" @cancel="cancelEvent">
                <template #reference>
                  <el-button text type="primary" style="width: 130"><el-icon>
                      <Refresh />
                    </el-icon>重置密码</el-button>
                </template>
              </el-popconfirm>

              <el-button text type="primary" style="width: 130"
                @click="handleAddAndEdit('edit', scoped.$index, scoped.row)"><el-icon>
                  <EditPen />
                </el-icon>编辑</el-button>
              <el-button text type="primary" style="width: 130"
                @click="handleAddAndEdit('delete', scoped.$index, scoped.row)"><el-icon>
                  <Delete />
                </el-icon>删除</el-button>
            </div>
          </template>
        </el-table-column>
      </el-table>
      <div class="marginT fromRight">
        <el-pagination :page-size="10" background layout="total, prev, pager, next, jumper" :total="total"
          @size-change="handleSizeChange" @current-change="handleCurrentChange" />
      </div>
    </div>
    <el-dialog v-model="centerDialogVisible" :title="title" width="27%" align-center style="height: 550px">
      <el-divider></el-divider>
      <el-form label-width="100px" :model="ruleForm" style="max-width:90% ;margin: 0 auto; ">
        <el-form-item label="头像" prop="avatar" v-if="judgeSig == 'edit'">
          <!-- 注意有token要加header,并且要挂载name="image" -->
          <el-upload class="avatar-uploader btp" action="http://123.207.5.119:8091/image/upload" :show-file-list="false"
            :headers="headers" :on-success="handleAvatarSuccess" :before-upload="beforeAvatarUpload" name="image">
            <img v-if="imageUrl" :src="imageUrl" class="avatar" />
            <el-icon v-else class="avatar-uploader-icon">
              <Plus />
            </el-icon>
          </el-upload>

        </el-form-item>
        <el-form-item label="用户名" prop="name">
          <el-input v-model="ruleForm.name"></el-input>
        </el-form-item>
        <el-form-item label="电话" prop="phone">
          <el-input v-model="ruleForm.phone"></el-input>
        </el-form-item>
        <el-form-item class="sexclass" label="性别" prop="sex">
          <el-radio v-model="ruleForm.sex" label="男">男</el-radio>
          <el-radio v-model="ruleForm.sex" label="女">女</el-radio>
        </el-form-item>
        <el-form-item label="账号" prop="account">
          <el-input v-model="ruleForm.account"></el-input>
        </el-form-item>
        <el-form-item v-if="judgeSig == 'add'" label="密码" prop="password">
          <el-input v-model="ruleForm.password" show-password></el-input>
        </el-form-item>
        <el-form-item label="角色" prop="role">
          <el-select v-model="ruleForm.role" clearable>
            <el-option v-for="item in options" :key="item.id" :label="item.name" :value="item.id">
            </el-option>
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <span class="dialog-footer">
          <el-button @click="centerDialogVisible = false">取消</el-button>
          <el-button type="primary" @click="subForm"> 确认 </el-button>
        </span>
      </template>
    </el-dialog>
  </div>
</template>
<script setup>
import { ref, reactive, onMounted, computed } from "vue";
import {
  getAllRoleData,
  getUserData,
  createUserData,
  deleteUserData,
  updateUserData,
  resetRolePasswd,
} from "../../api/authorityCenter/authorityCenter";
import { ElMessage, ElMessageBox } from "element-plus";
import { getRoleData } from "../../api/authorityCenter/authorityCenter";
import { initMinio, putObject } from "minio-js";
import { useStore } from "../../store/index";
const store = useStore();
import cookie from "js-cookie";
import router from "../../router/index";
let tableDate = ref([]);
let searchInput = ref();
let total = ref();
let centerDialogVisible = ref();
let ruleForm = ref();
let title = ref();
let judgeSig = ref();
let options = ref();
let interfaceUrl = "http://106.52.170.16:9000/";
let payLoad = reactive({
  name: "",
  size: "10",
  page: "1",
});
let imageUrl = ref();

const headers = computed(() => {
  const Authorization = localStorage.getItem('token')
  return {
    Authorization: Authorization,
  }
});

// 注意，reponse和res还不一样
const handleAvatarSuccess = (response) => {
  if (response.code == 200) {
    // 返回的 URL
    imageUrl.value = response.data.url;
    console.log("11111", imageUrl.value);
    console.log("22222", response.data.url);
    ElMessage.success(response.message);
  } else {
    ElMessage.error(response.message || '上传失败');
  }
};

const handleAvatarError = (err, file) => {
  ElMessageBox.alert(`Failed to upload image: ${err.message}`, 'Upload Error', {
    confirmButtonText: 'OK',
    type: 'error',
  });
};

const beforeAvatarUpload = (file) => {
  const isLt2M = file.size / 1024 / 1024 < 2;

  if (!isLt2M) {
    ElMessage.error('Avatar picture size can not exceed 2MB!');
  }
  return isLt2M;
};

const getData = () => {
  let payLoadR = {
    name: searchInput.value,
    size: payLoad.size,
    page: payLoad.page,
  };
  getUserData(payLoadR).then((res) => {
    console.log(res.data.data.users);
    tableDate.value = res.data.data.users;
    total.value = res.data.data.count;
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
const handleAddAndEdit = (x, y, z) => {
  if (x == "add") {
    judgeSig.value = "add";
    ruleForm.value = {
      account: '',
      name: '',
      phone: '',
      sex: '',
      password: '',
      role: '',
      avatar: '',
    };
    centerDialogVisible.value = true;
    title.value = "新增用户";
  } else if (x == "delete") {
    deleteUserData(z.id).then((res) => {
      if (res.data.code == 200) {
        ElMessage.success(res.data.message);
        getData();
      } else {
        ElMessage.error(res.data.message);
      }
    });
  } else if (x == "edit") {
    ruleForm.value = z;
    console.log("rulekjsahdf", ruleForm.value);
    imageUrl.value = z.avatar;
    judgeSig.value = "edit";
    centerDialogVisible.value = true;
    title.value = "修改用户";
  }
};
const confirmEvent = (x) => {
  let payLoad = {
    id: x.id,
    phone: x.phone,
  };
  resetRolePasswd(payLoad).then((res) => {
    console.log(res, "123123213213");
    if (res.data.code == 200) {
      if (localStorage.getItem("userId") == x.id) {
        ElMessage.success("重置成功，请重新登录");
        cookie.remove("token");
        localStorage.clear;
        store.$reset();
        router.replace("/");
      } else {
        ElMessage.success(res.data.message);
      }
    } else {
      ElMessage.error(res.data.message);
    }
  });
};
let imgUrl1 = ref()

const subForm = () => {
  if (!ruleForm.value.name || !ruleForm.value.account || !ruleForm.value.phone || !ruleForm.value.sex || !ruleForm.value.password || !ruleForm.value.role) {
    ElMessage.error("请填写完整信息");
    return;
  }
  if (judgeSig.value == "add") {
    let ruleFormR = JSON.parse(JSON.stringify(ruleForm.value));
    ruleFormR.avatar = imageUrl.value;
    createUserData(ruleFormR).then((res) => {
      if (res.data.code == 200) {
        ElMessage.success(res.data.message);
        getData();
        ruleFormR.avatar = "";
      } else {
        ElMessage.error(res.data.message);
        getData();
        ruleFormR.avatar = "";
      }
    });
  } else if (judgeSig.value == "edit") {
    let ruleFormR = JSON.parse(JSON.stringify(ruleForm.value));
    ruleFormR.avatar = imageUrl.value;
    console.log("rulekRjsahdf", ruleFormR);
    updateUserData(ruleFormR).then((res) => {
      if (res.data.code == 200) {
        ElMessage.success(res.data.message);
        getData();
        ruleFormR.avatar = "";
      } else {
        ElMessage.error(res.data.message);
        getData();
        ruleFormR.avatar = "";
      }
    });
  }
  centerDialogVisible.value = false;
};

const findRoleName = (id) => {
  let roleName = "";
  options.value.forEach((item) => {
    if (item.id == id) {
      roleName = item.name;
    }
  });
  return roleName;
};

onMounted(() => {
  getData();
  getAllRoleData().then((res) => {
    options.value = res.data.data;
    console.log("role111", options.value);
  });
});
</script>
<style scoped>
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

/* .avatar-uploader {
  border: 1px dashed #d9d9d9b0;
  cursor: pointer;
  position: relative;
  overflow: hidden;
  width: 178px;
  height: 178px;
} */

.avatar-uploader .avatar {
  width: 100px;
  height: 100px;
  display: block;
}
</style>
