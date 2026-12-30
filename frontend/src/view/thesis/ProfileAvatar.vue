<template>
  <div class="profile-avatar">
    <input ref="picker" type="file" accept="image/jpeg,image/png,image/gif,.jpg,.jpeg,.png,.gif" hidden @change="selectImage" />
    <button type="button" class="avatar-trigger" aria-label="更换头像" @click="picker?.click()">
      <span class="avatar-face" aria-hidden="true">
        <img v-if="activeAvatarURL" :src="activeAvatarURL" alt="" />
        <span v-else>{{ name.slice(0, 1) }}</span>
        <span class="avatar-edit"><el-icon><Camera /></el-icon></span>
      </span>
      <span>更换头像</span>
    </button>

    <el-dialog
      v-model="previewOpen"
      title="更换头像"
      width="min(400px, calc(100vw - 28px))"
      :close-on-click-modal="!saving"
      :close-on-press-escape="!saving"
      :show-close="!saving"
      @closed="clearSelection"
    >
      <div class="avatar-preview">
        <div class="preview-image">
          <img v-if="previewURL" :src="previewURL" alt="头像裁剪预览" />
        </div>
        <p>头像将居中裁剪，并显示在个人中心和顶栏。</p>
        <p v-if="error" class="upload-error" role="alert">{{ error }}</p>
      </div>
      <template #footer>
        <div class="avatar-actions">
          <el-button :disabled="saving" @click="picker?.click()">重新选择</el-button>
          <el-button type="primary" :loading="saving" :disabled="!selected" @click="saveAvatar">保存头像</el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { Camera } from "@element-plus/icons-vue";
import { ElDialog, ElMessage } from "element-plus";
import "element-plus/es/components/dialog/style/css";
import { onBeforeUnmount, ref, shallowRef } from "vue";
import { activeAvatarURL, loadProfileAvatar, readToken, sessionEpoch, uploadProfileAvatar } from "../../api/thesis";

defineProps<{ name: string }>();

const accepted = ["image/jpeg", "image/png", "image/gif"];
const maxBytes = 5 * 1024 * 1024;
const picker = ref<HTMLInputElement>();
const selected = shallowRef<File>();
const previewURL = ref("");
const previewOpen = ref(false);
const saving = ref(false);
const error = ref("");

function clearSelection() {
  if (previewURL.value) URL.revokeObjectURL(previewURL.value);
  selected.value = undefined;
  previewURL.value = "";
  error.value = "";
}

function selectImage(event: Event) {
  const input = event.target as HTMLInputElement;
  const image = input.files?.[0];
  input.value = "";
  if (!image) return;
  if (!accepted.includes(image.type) || image.size === 0 || image.size > maxBytes) {
    ElMessage.warning("请选择 5 MB 以内的 JPG、PNG 或 GIF 图片");
    return;
  }
  clearSelection();
  selected.value = image;
  previewURL.value = URL.createObjectURL(image);
  previewOpen.value = true;
}

async function portrait(url: string): Promise<Blob> {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    throw new Error("这张图片无法打开，请重新选择");
  }
  const { naturalWidth: width, naturalHeight: height } = image;
  if (!width || !height || width * height > 16_000_000) {
    throw new Error("图片长宽乘积需在 1600 万像素以内");
  }
  const crop = Math.min(width, height);
  const side = Math.min(crop, 384);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = side;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("暂时无法处理这张图片");
  context.drawImage(image, (width - crop) / 2, (height - crop) / 2, crop, crop, 0, 0, side, side);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("暂时无法处理这张图片");
  return blob;
}

async function saveAvatar() {
  if (!selected.value || saving.value) return;
  const startEpoch = sessionEpoch();
  saving.value = true;
  error.value = "";
  try {
    const image = await portrait(previewURL.value);
    if (!readToken() || sessionEpoch() !== startEpoch) return;
    await uploadProfileAvatar(image);
    previewOpen.value = false;
    ElMessage.success("头像已更新");
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "暂时无法保存头像，请重试";
  } finally {
    saving.value = false;
  }
}

void loadProfileAvatar().catch(() => {});
onBeforeUnmount(clearSelection);
</script>

<style scoped>
.profile-avatar { flex: none; }
.avatar-trigger {
  display: grid;
  justify-items: center;
  gap: 4px;
  padding: 1px 2px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--accent);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.avatar-trigger:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.avatar-face {
  position: relative;
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--accent-soft);
  font-size: 21px;
  font-weight: 720;
  transition: border-color var(--motion-fast), box-shadow var(--motion-fast);
}
.avatar-trigger:hover .avatar-face { border-color: var(--accent); box-shadow: 0 0 0 4px var(--accent-soft); }
.avatar-face img, .preview-image img { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; }
.avatar-edit {
  position: absolute;
  right: -3px;
  bottom: -1px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border: 2px solid var(--surface);
  border-radius: 50%;
  background: var(--accent);
  color: var(--on-accent, white);
  font-size: 13px;
}
.avatar-preview { display: grid; justify-items: center; gap: 12px; text-align: center; }
.preview-image {
  width: 128px;
  height: 128px;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: 50%;
  background: var(--accent-soft);
}
.avatar-preview p { margin: 0; color: var(--muted); font-size: 14px; }
.avatar-preview .upload-error { color: var(--status-critical); }
.avatar-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.avatar-actions :deep(.el-button + .el-button) { margin-left: 0; }
@media (prefers-reduced-motion: reduce) {
  .avatar-face { transition: none; }
}
</style>
