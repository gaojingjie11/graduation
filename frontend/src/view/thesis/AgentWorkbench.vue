<template>
  <div class="agent-shell" :class="{ 'sidebar-collapsed': !sidebarOpen }">
    <button
      v-if="mobileLayout && sidebarOpen"
      type="button"
      class="sidebar-backdrop"
      aria-label="关闭历史会话栏"
      @click="sidebarOpen = false"
    />

    <!-- ==================== SINGLE LEFT SIDEBAR ==================== -->
    <aside class="chat-sidebar" :class="{ open: sidebarOpen }" aria-label="对话侧边栏">
      <header class="sidebar-top">
        <div class="sidebar-brand">
          <span class="sidebar-brand-name">AI 分析</span>
        </div>
        <button
          type="button"
          class="chrome-icon-btn"
          aria-label="收起对话列表"
          title="收起对话列表"
          @click="sidebarOpen = false"
        >
          <el-icon><Fold /></el-icon>
        </button>
      </header>

      <div class="sidebar-action">
        <button
          type="button"
          class="new-chat-btn"
          :disabled="sending"
          @click="newConversation"
        >
          <el-icon><Plus /></el-icon>
          <span>开启新对话</span>
        </button>
      </div>

      <div class="sidebar-list-head">
        <span>历史对话</span>
        <button
          type="button"
          class="sidebar-mini-btn"
          :disabled="listLoading"
          aria-label="刷新对话列表"
          title="刷新对话列表"
          @click="refreshList"
        >
          <el-icon :class="{ spinning: listLoading }"><Refresh /></el-icon>
        </button>
      </div>

      <nav class="sidebar-history" aria-label="历史会话列表">
        <p v-if="!conversations.length" class="sidebar-empty">
          {{ listLoading ? '正在加载对话…' : '暂无历史对话' }}
        </p>

        <section v-for="group in groupedConversations" :key="group.label" class="history-group">
          <h3 class="history-group-label">{{ group.label }}</h3>
          <div
            v-for="item in group.items"
            :key="item.id"
            class="history-row"
            :class="{ selected: selectedId === item.id }"
          >
            <button
              type="button"
              class="history-item"
              :title="item.title"
              :aria-current="selectedId === item.id ? 'true' : undefined"
              :disabled="sending"
              @click="pickConversation(item.id)"
            >
              <span class="history-title">{{ item.title }}</span>
              <span
                v-if="item.lastStatus === 'running' || item.lastStatus === 'cancelling'"
                class="history-running-dot"
                title="正在分析"
              />
              <span v-else-if="item.readOnly" class="history-readonly">只读</span>
            </button>
            <button
              type="button"
              class="history-delete"
              :aria-label="'删除对话：' + item.title"
              title="删除对话"
              :disabled="deleting === item.id || sending"
              @click="removeConversation(item)"
            >
              <el-icon><Delete /></el-icon>
            </button>
          </div>
        </section>
      </nav>

      <footer class="sidebar-footer">
        <RouterLink to="/homePage" class="sidebar-foot-item mobile-return-link">
          <el-icon><ArrowLeft /></el-icon>
          <span>返回产线总览</span>
        </RouterLink>
        <button type="button" class="sidebar-foot-item" @click="openTrash">
          <el-icon><Delete /></el-icon>
          <span>最近删除</span>
        </button>

        <div class="sidebar-user-row">
          <RouterLink to="/profile" class="sidebar-user" title="个人中心">
            <span class="user-avatar">
              <img v-if="activeAvatarURL" :src="activeAvatarURL" alt="" />
              <template v-else>{{ accountName.slice(0, 1) }}</template>
            </span>
            <span class="user-name">{{ accountName }}</span>
          </RouterLink>
          <ThemeSwitch class="sidebar-theme-switch" />
        </div>
      </footer>
    </aside>

    <!-- ==================== MAIN CHAT STAGE ==================== -->
    <main class="chat-stage" :class="{ 'is-welcome': showWelcome }">
      <header class="chat-topbar" :class="{ 'has-border': !showWelcome }">
        <div class="topbar-left">
          <template v-if="!sidebarOpen">
            <button
              type="button"
              class="chrome-icon-btn"
              aria-label="展开对话列表"
              title="展开对话列表"
              @click="sidebarOpen = true"
            >
              <el-icon><Expand /></el-icon>
            </button>
            <button
              type="button"
              class="chrome-icon-btn"
              :disabled="sending"
              aria-label="开启新对话"
              title="开启新对话"
              @click="newConversation"
            >
              <el-icon><EditPen /></el-icon>
            </button>
          </template>

          <button
            v-if="availableModels.length"
            ref="modelTriggerRef"
            type="button"
            class="topbar-model-btn"
            :class="{ open: openComposerMenu === 'model' }"
            :disabled="sending || !!currentTask"
            :aria-expanded="openComposerMenu === 'model'"
            title="切换分析模型与思考强度"
            @click="toggleComposerMenu('model', $event)"
          >
            <span class="model-live-dot" />
            <span class="model-btn-name">{{ selectedModelOption?.label || status?.model }}</span>
            <el-icon class="model-btn-caret"><ArrowDown /></el-icon>
          </button>

          <span v-if="availableModels.length && selectedId && conversation?.title" class="topbar-sep" aria-hidden="true">/</span>

          <h1 v-if="selectedId && conversation?.title" class="topbar-title" :title="conversation.title">
            {{ conversation.title }}
          </h1>
        </div>

        <div class="topbar-right">
          <button
            v-if="selectedId && turns.length"
            type="button"
            class="topbar-memory-btn"
            title="查看会话短期记忆与长期归档"
            @click="openMemory"
          >
            <span v-if="hasCompressedContext" class="memory-active-dot" />
            <el-icon><Collection /></el-icon>
            <span>记忆</span>
          </button>
        </div>
      </header>

      <div v-if="pageError" class="conversation-banner error" role="alert">
        <span>{{ pageError }}</span>
        <button type="button" @click="initialize">重试</button>
      </div>
      <div v-if="streamError" class="conversation-banner" role="status">
        <span>{{ streamError }}</span>
        <button type="button" @click="resumeStream">重新连接</button>
      </div>

      <div class="chat-body" :class="{ 'welcome-body': showWelcome }">
        <!-- WELCOME HERO -->
        <section v-if="showWelcome" class="welcome-hero">
          <div class="welcome-brand-chip">
            <ProductMark class="welcome-mark" />
            <span>热轧智维 · AI 分析</span>
          </div>
          <h2>有什么可以帮你？</h2>
        </section>

        <!-- ACTIVE CONVERSATION STREAM -->
        <div v-else ref="messageViewport" class="message-viewport" @scroll="onScroll">
          <div v-if="loading" class="chat-loading" aria-label="正在加载会话">
            <span /><span /><span />
          </div>

          <div v-else class="conversation-messages" role="log" aria-label="对话消息">
            <AgentMessage
              v-for="task in turns"
              :key="task.id"
              :task="task"
              :read-only="conversation?.readOnly"
              @inspect="(tab, reference) => inspect(task, tab, reference)"
              @retry="retryQuestion(task)"
            />
          </div>
        </div>

        <!-- COMPOSER (SINGLE INSTANCE FOR BOTH WELCOME & ACTIVE CHAT) -->
        <div ref="composerArea" class="composer-dock" :class="{ centered: showWelcome }">
          <button
            v-if="!showWelcome && !atBottom && turns.length"
            type="button"
            class="latest-message"
            @click="scrollLatest(true)"
          >
            <el-icon><Bottom /></el-icon>回到底部
          </button>

          <div v-if="conversation?.readOnly" class="chat-composer chat-read-only">
            <span>此对话为只读归档记录，请开启新对话按当前权限继续分析。</span>
            <button type="button" class="readonly-new-btn" @click="newConversation">开启新对话</button>
          </div>

          <div v-else class="chat-composer" :class="{ 'composer-busy': currentTask }">
            <div v-if="attachedContext" class="composer-context-bar">
              <span class="context-chip" :title="attachedContext.spec">
                <el-icon class="context-chip-icon"><Aim /></el-icon>
                <span class="context-chip-label mono">{{ attachedContext.label }}</span>
                <button
                  type="button"
                  class="context-chip-remove"
                  aria-label="移除关联工况"
                  @click="attachedContext = undefined"
                >
                  ×
                </button>
              </span>
            </div>

            <el-input
              ref="composerInput"
              v-model="question"
              type="textarea"
              :autosize="{ minRows: showWelcome ? 2 : 1, maxRows: 7 }"
              maxlength="4000"
              resize="none"
              :disabled="sending"
              aria-label="输入分析问题"
              :placeholder="turns.length ? '继续追问…（Enter 发送，Shift + Enter 换行）' : '给热轧智维 AI 发送消息…（Enter 发送，Shift + Enter 换行）'"
              @keydown="composerKeydown"
            />

            <div ref="composerMenusRef" class="chat-composer-bottom">
              <div class="composer-pills">
                <!-- Device Focus Pill -->
                <button
                  type="button"
                  class="composer-pill"
                  :class="{ active: !!deviceCode, open: openComposerMenu === 'scope' }"
                  :disabled="sending || loading"
                  :aria-expanded="openComposerMenu === 'scope'"
                  title="选择本轮聚焦分析的设备范围（不影响当前会话）"
                  @click="toggleComposerMenu('scope', $event)"
                >
                  <el-icon><Aim /></el-icon>
                  <span class="pill-text">{{ scopePillLabel }}</span>
                  <el-icon class="pill-caret"><ArrowDown /></el-icon>
                </button>

                <!-- Context Reference Pill (Alerts & Live Device Snapshots) -->
                <button
                  type="button"
                  class="composer-pill"
                  :class="{ active: !!attachedContext, open: openComposerMenu === 'context' }"
                  :disabled="sending || loading"
                  :aria-expanded="openComposerMenu === 'context'"
                  title="无需离开当前对话，直接引用越限告警或设备工况"
                  @click="toggleComposerMenu('context', $event)"
                >
                  <el-icon><Link /></el-icon>
                  <span class="pill-text">{{ attachedContext ? '更换工况' : '引用工况' }}</span>
                  <el-icon class="pill-caret"><ArrowDown /></el-icon>
                </button>
              </div>

              <div class="composer-submit">
                <!-- Reasoning Mode Pill -->
                <button
                  type="button"
                  class="composer-pill"
                  :class="{
                    active: selectedModelSupportsThinking && reasoningLevel === 'high',
                    subtle: selectedModelSupportsThinking && reasoningLevel === 'medium',
                    open: openComposerMenu === 'reasoning',
                  }"
                  :disabled="!selectedModelSupportsThinking || !!currentTask || sending"
                  :aria-expanded="openComposerMenu === 'reasoning'"
                  title="拉动调节本轮思考强度"
                  @click="toggleComposerMenu('reasoning', $event)"
                >
                  <el-icon><Cpu /></el-icon>
                  <span class="pill-text">{{ selectedModelSupportsThinking ? activeReasoningLabel : '标准对话' }}</span>
                  <el-icon class="pill-caret"><ArrowDown /></el-icon>
                </button>

                <button
                  v-if="currentTask"
                  type="button"
                  class="circle-stop-btn"
                  :disabled="cancelling || currentTask.status === 'cancelling'"
                  aria-label="停止生成"
                  title="停止生成"
                  @click="cancel"
                >
                  <span />
                </button>
                <button
                  v-else
                  type="button"
                  class="circle-send-btn"
                  :disabled="question.trim().length < 2 || sending || loading"
                  aria-label="发送消息"
                  title="发送消息 (Enter)"
                  @click="submit"
                >
                  <el-icon v-if="sending" class="spinning"><Loading /></el-icon>
                  <el-icon v-else><Top /></el-icon>
                </button>
              </div>
            </div>
          </div>

          <p v-if="sendError" class="composer-error" role="alert">{{ sendError }}</p>
        </div>

        <!-- WELCOME SUGGESTIONS BELOW COMPOSER -->
        <section v-if="showWelcome" class="welcome-below">
          <div class="welcome-prompts" aria-label="快捷分析问题">
            <button
              v-for="item in suggestions"
              :key="item.title"
              type="button"
              class="prompt-pill"
              @click="useSuggestion(item.prompt, item.deviceCode)"
            >
              <el-icon class="prompt-icon"><component :is="item.icon" /></el-icon>
              <span>{{ item.title }}</span>
            </button>
          </div>

          <div v-if="abnormalDevices.length" class="triage-strip" aria-label="当前异常设备">
            <span class="triage-label">当前异常：</span>
            <button
              v-for="item in abnormalDevices"
              :key="item.code"
              type="button"
              class="triage-chip"
              :title="statusText[item.status] + ' · ' + primaryReading(item)"
              @click="triageDevice(item)"
            >
              <i class="scope-dot" :class="item.status" aria-hidden="true" />
              <span>{{ item.name }}</span>
            </button>
          </div>
        </section>
      </div>
    </main>

    <!-- ==================== RIGHT EVIDENCE PANEL ==================== -->
    <AgentEvidencePanel
      v-model="panelOpen"
      :docked="dockedEvidence"
      :task="panelTask"
      :loading="panelLoading"
      :error="panelError"
      :focus-id="focusReference"
      :initial-tab="panelTab"
      @retry="retryEvidence"
    />

    <!-- ==================== MEMORY DRAWER ==================== -->
    <AgentMemoryPanel
      v-model="memoryOpen"
      :memory="memory"
      :loading="memoryLoading"
      :error="memoryError"
      @reference="openMemoryReference"
      @retry="openMemory"
    />

    <!-- ==================== TELEPORTED COMPOSER POPOVER ==================== -->
    <Teleport to="body">
      <Transition :name="popoverDirection === 'down' ? 'agent-pop-down' : 'agent-pop-up'">
        <div
          v-if="openComposerMenu"
          ref="popoverElRef"
          class="agent-composer-popover"
          :style="popoverStyle"
          role="dialog"
          :aria-label="
            openComposerMenu === 'model'
              ? '选择分析模型与思考强度'
              : openComposerMenu === 'scope'
                ? '选择本轮关注设备'
                : openComposerMenu === 'context'
                  ? '引用越限告警或设备工况'
                  : '调节思考强度'
          "
        >
          <!-- Model Selector Popover (ChatGPT style + embedded draggable slider) -->
          <template v-if="openComposerMenu === 'model'">
            <div class="acp-caption">选择分析模型</div>
            <div class="acp-scroll">
              <button
                v-for="item in availableModels"
                :key="item.id"
                type="button"
                class="acp-option"
                :class="{ selected: selectedModel === item.id }"
                role="menuitemradio"
                :aria-checked="selectedModel === item.id"
                @click="selectModel(item.id)"
              >
                <span class="acp-main">
                  <span class="acp-model-head">
                    <strong>{{ item.label }}</strong>
                    <span v-if="item.supportsThinking" class="acp-badge">可调思考</span>
                    <span v-else class="acp-badge muted">标准</span>
                  </span>
                  <small>{{ item.subtitle }}</small>
                </span>
                <el-icon v-if="selectedModel === item.id" class="acp-check"><Check /></el-icon>
              </button>
            </div>

            <div class="acp-slider-section" :class="{ disabled: !selectedModelSupportsThinking }">
              <div class="acp-slider-head">
                <span>思考强度</span>
                <strong class="acp-slider-badge">{{ selectedModelSupportsThinking ? activeReasoningBadge : '当前模型不支持' }}</strong>
              </div>
              <div class="acp-slider-track-wrap" :style="{ '--slider-pct': `${reasoningIndex * 50}%` }">
                <div class="acp-slider-rail">
                  <div class="acp-slider-fill" />
                  <span v-for="idx in [0, 1, 2]" :key="idx" class="acp-slider-dot" :class="{ filled: idx <= reasoningIndex }" :style="{ left: `${idx * 50}%` }" />
                </div>
                <input
                  type="range"
                  class="acp-slider-input"
                  min="0"
                  max="2"
                  step="1"
                  :value="reasoningIndex"
                  :disabled="!selectedModelSupportsThinking || !!currentTask || sending"
                  aria-label="拖动调节思考强度"
                  @input="onReasoningSliderInput"
                />
              </div>
              <div class="acp-slider-stops">
                <button
                  v-for="(mode, idx) in reasoningOptions"
                  :key="mode.value"
                  type="button"
                  :class="{ active: reasoningIndex === idx }"
                  :disabled="!selectedModelSupportsThinking || !!currentTask || sending"
                  @click="setReasoning(mode.value)"
                >
                  {{ mode.shortLabel }}
                </button>
              </div>
              <p class="acp-slider-meta mono">{{ reasoningDetailLine }}</p>
            </div>
          </template>

          <!-- Scope Popover -->
          <template v-else-if="openComposerMenu === 'scope'">
            <div class="acp-caption">本轮分析范围 · 切换不新建会话</div>
            <div class="acp-scroll">
              <button
                type="button"
                class="acp-option"
                :class="{ selected: deviceCode === '' }"
                role="menuitemradio"
                :aria-checked="deviceCode === ''"
                @click="selectDeviceScope('')"
              >
                <span class="acp-main">
                  <strong>全部授权设备</strong>
                  <small>自动按需协同检索全部可分析设备</small>
                </span>
                <el-icon v-if="deviceCode === ''" class="acp-check"><Check /></el-icon>
              </button>

              <button
                v-for="device in analysisDevices"
                :key="device.code"
                type="button"
                class="acp-option"
                :class="{ selected: deviceCode === device.code }"
                role="menuitemradio"
                :aria-checked="deviceCode === device.code"
                @click="selectDeviceScope(device.code)"
              >
                <i class="acp-dot" :class="device.status" />
                <span class="acp-main">
                  <strong>{{ device.name }}</strong>
                  <small class="mono">{{ device.code }}</small>
                </span>
                <el-icon v-if="deviceCode === device.code" class="acp-check"><Check /></el-icon>
              </button>
            </div>
          </template>

          <!-- Context Reference Popover -->
          <template v-else-if="openComposerMenu === 'context'">
            <div class="acp-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                :aria-selected="contextTab === 'alerts'"
                @click="contextTab = 'alerts'"
              >
                越限告警 <em class="mono">{{ contextAlerts.length }}</em>
              </button>
              <button
                type="button"
                role="tab"
                :aria-selected="contextTab === 'devices'"
                @click="contextTab = 'devices'"
              >
                设备工况 <em class="mono">{{ analysisDevices.length }}</em>
              </button>
            </div>

            <div v-if="contextTab === 'alerts'" class="acp-scroll">
              <p v-if="!contextAlerts.length" class="acp-empty">
                当前权限范围内暂无越限告警
              </p>
              <button
                v-for="al in contextAlerts"
                :key="al.id"
                type="button"
                class="acp-option"
                @click="attachAlertContext(al)"
              >
                <i class="acp-dot" :class="al.severity" />
                <span class="acp-main">
                  <strong>{{ al.title }}</strong>
                  <small class="mono">{{ al.deviceName }} · {{ alertMetricSummary(al) }} · {{ formatTick(Date.parse(al.occurredAt)) }}</small>
                </span>
              </button>
            </div>

            <div v-else class="acp-scroll">
              <p v-if="!analysisDevices.length" class="acp-empty">
                暂无可分析的授权设备
              </p>
              <button
                v-for="dev in analysisDevices"
                :key="dev.code"
                type="button"
                class="acp-option"
                @click="attachDeviceContext(dev)"
              >
                <i class="acp-dot" :class="dev.status" />
                <span class="acp-main">
                  <strong>{{ dev.name }}</strong>
                  <small class="mono">{{ dev.code }} · {{ statusText[dev.status] }} · {{ primaryReading(dev) }}</small>
                </span>
              </button>
            </div>
          </template>

          <!-- Reasoning Slider Popover -->
          <template v-else>
            <div class="acp-slider-panel" :class="{ disabled: !selectedModelSupportsThinking }">
              <div class="acp-slider-head">
                <span>拖动调节思考强度</span>
                <strong class="acp-slider-badge">{{ selectedModelSupportsThinking ? activeReasoningBadge : '不支持' }}</strong>
              </div>

              <div class="acp-slider-track-wrap" :style="{ '--slider-pct': `${reasoningIndex * 50}%` }">
                <div class="acp-slider-rail">
                  <div class="acp-slider-fill" />
                  <span
                    v-for="idx in [0, 1, 2]"
                    :key="idx"
                    class="acp-slider-dot"
                    :class="{ filled: idx <= reasoningIndex }"
                    :style="{ left: `${idx * 50}%` }"
                  />
                </div>
                <input
                  type="range"
                  class="acp-slider-input"
                  min="0"
                  max="2"
                  step="1"
                  :value="reasoningIndex"
                  :disabled="!selectedModelSupportsThinking || !!currentTask || sending"
                  aria-label="拖动调节思考强度"
                  @input="onReasoningSliderInput"
                />
              </div>

              <div class="acp-slider-stops">
                <button
                  v-for="(mode, idx) in reasoningOptions"
                  :key="mode.value"
                  type="button"
                  :class="{ active: reasoningIndex === idx }"
                  :disabled="!selectedModelSupportsThinking || !!currentTask || sending"
                  @click="setReasoning(mode.value)"
                >
                  {{ mode.shortLabel }}
                </button>
              </div>

              <div class="acp-slider-card">
                <strong>{{ activeReasoningOption.title }}</strong>
                <p>{{ activeReasoningOption.description }}</p>
                <span class="mono">{{ reasoningDetailLine }}</span>
              </div>
            </div>
          </template>
        </div>
      </Transition>
    </Teleport>

    <!-- ==================== TRASH DRAWER ==================== -->
    <el-drawer
      v-model="trashOpen"
      title="最近删除的对话"
      size="min(460px, 100vw)"
      append-to-body
    >
      <div v-loading="trashLoading" class="trash-drawer-body">
        <el-alert v-if="trashError" :title="trashError" type="error" :closable="false" class="trash-alert">
          <el-button size="small" @click="loadTrash">重试</el-button>
        </el-alert>
        <div v-if="restoredNotice" class="trash-restored">
          <span>已恢复「{{ restoredNotice.title }}」</span>
          <button type="button" @click="openRestored(restoredNotice.id)">立即打开 →</button>
        </div>
        <p v-if="!trashLoading && !trashError && !deletedConversations.length" class="trash-empty">
          暂无已删除的对话记录
        </p>
        <div v-for="item in deletedConversations" :key="item.id" class="trash-item">
          <div>
            <strong>{{ item.title }}</strong>
            <p class="mono">{{ item.turnCount }} 轮对话 · {{ dateLabel(item.deletedAt || item.updatedAt) }}</p>
          </div>
          <el-button
            size="small"
            type="primary"
            plain
            :loading="restoring === item.id"
            @click="recoverConversation(item)"
          >
            恢复
          </el-button>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import 'element-plus/es/components/message-box/style/css';
import { useRoute, useRouter } from 'vue-router';
import {
  Aim,
  ArrowDown,
  ArrowLeft,
  Bottom,
  Check,
  Collection,
  Cpu,
  DataAnalysis,
  DataLine,
  Delete,
  Document,
  EditPen,
  Expand,
  Fold,
  Link,
  Loading,
  Plus,
  Refresh,
  Top,
  TrendCharts,
} from '@element-plus/icons-vue';
import {
  activeAvatarURL,
  activeSession,
  deviceAllows,
  getAlerts,
  getDevices,
  getSession,
  hasPermission,
  loadProfileAvatar,
  permission,
  type Alert,
  type Device,
} from '../../api/thesis';
import {
  agentError,
  cancelAgentTask,
  createConversation,
  deleteConversation,
  getAgentStatus,
  getAgentTask,
  getConversation,
  getConversationMemory,
  getConversations,
  getDeletedConversations,
  restoreConversation,
  sendConversationMessage,
  streamAgentTask,
  type AgentConversation,
  type AgentModelOption,
  type AgentStatus,
  type AgentTask,
  type ConversationMemory,
  type ReasoningLevel,
} from '../../api/thesis/agent';
import ProductMark from '../../compoents/identity/ProductMark.vue';
import ThemeSwitch from '../../compoents/identity/ThemeSwitch.vue';
import { formatDate, formatTick, formatValue, statusText } from './format';
import AgentMessage from './AgentMessage.vue';
import AgentMemoryPanel from './AgentMemoryPanel.vue';
import AgentEvidencePanel from './AgentEvidencePanel.vue';

const route = useRoute();
const router = useRouter();
const wideMedia = window.matchMedia('(min-width: 1360px)');
const mobileMedia = window.matchMedia('(max-width: 900px)');
const dockedEvidence = ref(wideMedia.matches);
const mobileLayout = ref(mobileMedia.matches);
const sidebarOpen = ref(!mobileMedia.matches);

const conversations = ref<AgentConversation[]>([]);
const conversation = ref<AgentConversation>();
const turns = ref<AgentTask[]>([]);
const devices = ref<Device[]>([]);
const alerts = ref<Alert[]>([]);
const status = ref<AgentStatus>();
const selectedId = ref('');
const question = ref('');
const deviceCode = ref('');
const atBottom = ref(true);

const composerMenusRef = ref<HTMLElement>();
const modelTriggerRef = ref<HTMLElement>();
const popoverElRef = ref<HTMLElement>();
const openComposerMenu = ref<'model' | 'scope' | 'context' | 'reasoning' | null>(null);
const popoverDirection = ref<'up' | 'down'>('up');
const popoverStyle = ref<Record<string, string>>({});
const contextTab = ref<'alerts' | 'devices'>('alerts');
const selectedModel = ref('');

const loading = ref(false);
const listLoading = ref(false);
const sending = ref(false);
const cancelling = ref(false);
const pageError = ref('');
const sendError = ref('');
const streamError = ref('');

const messageViewport = ref<HTMLElement>();
const composerArea = ref<HTMLElement>();
const composerInput = ref<{ focus: () => void }>();
const panelOpen = ref(false);
const panelLoading = ref(false);
const panelError = ref('');
const panelTask = ref<AgentTask>();
const panelTab = ref<'sources' | 'process'>('sources');
const focusReference = ref('');

const reasoningLevels: ReasoningLevel[] = ['low', 'medium', 'high'];
const reasoningLevel = ref<ReasoningLevel>('medium');
const defaultReasoningOptions: { value: ReasoningLevel; shortLabel: string; title: string; description: string; thinkingBudget: number; toolCalls: number }[] = [
  { value: 'low', shortLabel: '低 · 快速', title: '快速响应', description: '轻量思考，优先输出速度', thinkingBudget: 512, toolCalls: 12 },
  { value: 'medium', shortLabel: '中 · 均衡', title: '均衡分析', description: '平衡思考深度与响应速度（默认）', thinkingBudget: 2048, toolCalls: 24 },
  { value: 'high', shortLabel: '高 · 深入', title: '深度思考', description: '增加推理预算，适合复杂跨设备根因分析', thinkingBudget: 8192, toolCalls: 36 },
];
const reasoningOptions = computed(() => {
  const profiles = status.value?.reasoningProfiles;
  if (!profiles?.length) return defaultReasoningOptions;
  return defaultReasoningOptions.map((fallback) => {
    const remote = profiles.find((item) => item.value === fallback.value);
    return remote
      ? { ...fallback, description: remote.description, thinkingBudget: remote.thinkingBudget }
      : fallback;
  });
});

const availableModels = computed<AgentModelOption[]>(() => {
  if (status.value?.availableModels?.length) return status.value.availableModels;
  if (!status.value?.model) return [];
  return [
    {
      id: status.value.model,
      label: status.value.model,
      subtitle: '当前已配置的分析模型',
      supportsThinking: status.value.supportsThinking,
      thinkingMode: status.value.supportsThinking ? 'budget' : 'none',
      isDefault: true,
    },
  ];
});

const selectedModelOption = computed(() =>
  availableModels.value.find((item) => item.id === selectedModel.value) ?? availableModels.value[0],
);

const selectedModelSupportsThinking = computed(() =>
  selectedModelOption.value ? selectedModelOption.value.supportsThinking : (status.value?.supportsThinking ?? true),
);

const reasoningIndex = computed(() => {
  const idx = reasoningLevels.indexOf(reasoningLevel.value);
  return idx >= 0 ? idx : 1;
});

const activeReasoningOption = computed(() => reasoningOptions.value[reasoningIndex.value] ?? defaultReasoningOptions[1]);

const activeReasoningLabel = computed(() => {
  if (reasoningLevel.value === 'high') return '深度思考';
  if (reasoningLevel.value === 'low') return '快速响应';
  return '思考 · 均衡';
});

const activeReasoningBadge = computed(() => activeReasoningOption.value.shortLabel);

const reasoningDetailLine = computed(() => {
  const mode = selectedModelOption.value?.thinkingMode ?? (selectedModelSupportsThinking.value ? 'budget' : 'none');
  const opt = activeReasoningOption.value;
  if (mode === 'none') return '当前模型不支持思考档位调节';
  if (mode === 'effort') {
    const effortMap: Record<ReasoningLevel, string> = { low: 'low（轻量）', medium: 'high（均衡）', high: 'max（极致）' };
    return `推理档位 ${effortMap[reasoningLevel.value]} · 工具上限 ${opt.toolCalls} 次`;
  }
  return `思考预算 ${opt.thinkingBudget.toLocaleString('zh-CN')} tokens · 工具上限 ${opt.toolCalls} 次`;
});

const trashOpen = ref(false);
const deleting = ref('');
const restoring = ref('');
const trashLoading = ref(false);
const trashError = ref('');
const deletedConversations = ref<AgentConversation[]>([]);
const restoredNotice = ref<AgentConversation>();

const memoryOpen = ref(false);
const memoryLoading = ref(false);
const memoryError = ref('');
const memory = ref<ConversationMemory>();
const attachedContext = ref<{ label: string; spec: string }>();

let memoryController: AbortController | undefined;
const drafts = new Map<string, string>();
let stopped = false;
let ready = false;
let selection = 0;
let streamVersion = 0;
let selectionController: AbortController | undefined;
let streamController: AbortController | undefined;
let panelController: AbortController | undefined;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let renderFrame = 0;

const accountName = computed(() => activeSession.value?.name || status.value?.username || '账号');
const active = (task: AgentTask) => ['running', 'cancelling'].includes(task.status);
const currentTask = computed(() => turns.value.find(active));
const showWelcome = computed(() => !turns.value.length && !loading.value && !conversation.value?.readOnly);
const hasCompressedContext = computed(() => Boolean(turns.value[turns.value.length - 1]?.context?.archivedTurnCount));
const analysisDevices = computed(() => devices.value.filter((device) => deviceAllows(device, permission.analysis)));
const abnormalDevices = computed(() => analysisDevices.value.filter((device) => device.status !== 'normal'));
const contextAlerts = computed(() => {
  const allowedCodes = new Set(analysisDevices.value.map((d) => d.code));
  const list = alerts.value.filter((al) => !allowedCodes.size || allowedCodes.has(al.deviceCode));
  return [...list].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
    return Date.parse(b.occurredAt) - Date.parse(a.occurredAt);
  });
});

const scopePillLabel = computed(() => {
  if (!deviceCode.value) return '全部授权设备';
  return (
    analysisDevices.value.find((device) => device.code === deviceCode.value)?.name ||
    devices.value.find((device) => device.code === deviceCode.value)?.name ||
    deviceCode.value
  );
});

const shanghaiDayFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function shanghaiDayIndex(iso: string): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 0;
  const parts = shanghaiDayFmt.format(new Date(ms)).split('-').map(Number);
  return Math.floor(Date.UTC(parts[0], parts[1] - 1, parts[2]) / 86_400_000);
}

const groupedConversations = computed(() => {
  const todayIdx = shanghaiDayIndex(new Date().toISOString());
  const buckets: { label: string; items: AgentConversation[] }[] = [
    { label: '今天', items: [] },
    { label: '昨天', items: [] },
    { label: '近 7 天', items: [] },
    { label: '更早', items: [] },
  ];
  for (const item of conversations.value) {
    const diff = todayIdx - shanghaiDayIndex(item.updatedAt);
    if (diff <= 0) buckets[0].items.push(item);
    else if (diff === 1) buckets[1].items.push(item);
    else if (diff <= 7) buckets[2].items.push(item);
    else buckets[3].items.push(item);
  }
  return buckets.filter((group) => group.items.length > 0);
});

const suggestions = computed(() => {
  const list = analysisDevices.value;
  const has = (code: string) => list.some((d) => d.code === code);
  if (has('RHF-01') && has('IDF-01') && has('RM-01')) {
    return [
      {
        title: '查看产线异常',
        prompt: '总结授权设备的末次状态与历史告警，区分仍处于异常的设备和曾越限但已恢复正常的设备。',
        icon: DataAnalysis,
        deviceCode: undefined as string | undefined,
      },
      {
        title: '对比炉温与风机转速',
        prompt: '分析1号加热炉炉温升高与1号引风机降速的关系。请查询历史采样并计算相关系数，区分观测事实和待验证原因。',
        icon: TrendCharts,
        deviceCode: undefined,
      },
      {
        title: '追查粗轧过载',
        prompt: '查询粗轧机组（RM-01）在监测时段内的主电机电流与轧制力变化，定位越限时段、峰值及恢复后工况。',
        icon: DataLine,
        deviceCode: 'RM-01',
      },
      {
        title: '查找风机排查依据',
        prompt: '结合采样、告警及运维知识，分析1号引风机转速异常，给出候选原因和逐项验证步骤。',
        icon: Document,
        deviceCode: 'IDF-01',
      },
    ];
  }

  const primary = list[0];
  if (!primary) {
    return [
      {
        title: '查看授权设备告警',
        prompt: '总结当前账号授权设备的末次状态与历史告警。',
        icon: DataAnalysis,
        deviceCode: undefined as string | undefined,
      },
    ];
  }
  const m0 = primary.metrics[0];
  const m1 = primary.metrics[1];
  return [
    {
      title: `${primary.name}运行总览`,
      prompt: `总结 ${primary.name}（${primary.code}）的监测时间窗、末次读数、安全阈值裕度与历史告警情况。`,
      icon: DataAnalysis,
      deviceCode: primary.code,
    },
    ...(m0
      ? [{
          title: `${m0.name}全周期趋势稳定性`,
          prompt: `查询 ${primary.name}（${primary.code}）的${m0.name}完整 7 天采样统计（最高、最低、均值与是否越限），给出曲线运行结论。`,
          icon: DataLine,
          deviceCode: primary.code,
        }]
      : []),
    ...(m0 && m1
      ? [{
          title: `${m0.name}与${m1.name}工况关联`,
          prompt: `对齐比较 ${primary.name}（${primary.code}）的${m0.name}与${m1.name}历史序列，计算皮尔逊相关系数并解释两指标关系。`,
          icon: TrendCharts,
          deviceCode: primary.code,
        }]
      : []),
    {
      title: '查找巡检依据',
      prompt: `结合本项目运维知识手册与 ${primary.name}（${primary.code}）采样数据，整理常规巡检重点与待核查事项。`,
      icon: Document,
      deviceCode: primary.code,
    },
  ];
});

function primaryReading(device: Device): string {
  const metric = device.metrics[0];
  if (!metric) return '';
  return `${formatValue(device.latest[metric.key])} ${metric.unit}`;
}

function triageDevice(device: Device) {
  if (sending.value || currentTask.value) return;
  const metricText = device.metrics[0]?.name ?? '运行状态';
  useSuggestion(`分析 ${device.name}（${device.code}）的${metricText}变化趋势，核对越限时间与排查建议。`, device.code);
}

const dateLabel = (value: string) =>
  new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' }).format(
    new Date(value),
  );

function alertMetricSummary(al: Alert): string {
  if (al.value !== undefined && Number.isFinite(al.value)) {
    return `${formatValue(al.value)} ${al.unit}`;
  }
  return `阈值 ${formatValue(al.threshold)} ${al.unit}`;
}

function toggleComposerMenu(kind: 'model' | 'scope' | 'context' | 'reasoning', event: MouseEvent) {
  if (openComposerMenu.value === kind) {
    openComposerMenu.value = null;
    return;
  }
  if (kind === 'context') {
    contextTab.value = contextAlerts.value.length > 0 ? 'alerts' : 'devices';
  }
  const trigger = event.currentTarget as HTMLElement | null;
  if (trigger) {
    const desiredWidth = kind === 'context' ? 360 : kind === 'model' ? 344 : kind === 'scope' ? 304 : 304;
    const rect = trigger.getBoundingClientRect();
    const pad = 12;
    const gap = 8;
    const spaceAbove = rect.top - pad - gap;
    const spaceBelow = window.innerHeight - rect.bottom - pad - gap;
    const preferDown =
      kind === 'model'
        ? true
        : showWelcome.value
          ? spaceBelow >= 240
          : spaceAbove < 280 && spaceBelow > spaceAbove;
    const clampedWidth = Math.min(desiredWidth, window.innerWidth - pad * 2);
    const anchorLeft = kind === 'reasoning' ? rect.right - clampedWidth : rect.left;
    const left = Math.max(pad, Math.min(anchorLeft, window.innerWidth - clampedWidth - pad));
    const maxCap = kind === 'model' ? 500 : 360;
    if (preferDown) {
      popoverDirection.value = 'down';
      popoverStyle.value = {
        top: `${Math.round(rect.bottom + gap)}px`,
        left: `${Math.round(left)}px`,
        width: `${Math.round(clampedWidth)}px`,
        maxHeight: `${Math.max(200, Math.min(maxCap, Math.floor(spaceBelow)))}px`,
      };
    } else {
      popoverDirection.value = 'up';
      popoverStyle.value = {
        bottom: `${Math.round(window.innerHeight - rect.top + gap)}px`,
        left: `${Math.round(left)}px`,
        width: `${Math.round(clampedWidth)}px`,
        maxHeight: `${Math.max(200, Math.min(maxCap, Math.floor(spaceAbove)))}px`,
      };
    }
  }
  openComposerMenu.value = kind;
}

function selectModel(modelId: string) {
  selectedModel.value = modelId;
  if (status.value) {
    localStorage.setItem('industrial-model:' + status.value.username, modelId);
  }
}

function onReasoningSliderInput(event: Event) {
  const input = event.target as HTMLInputElement | null;
  if (!input) return;
  const level = reasoningLevels[Number(input.value)];
  if (level) setReasoning(level);
}

function attachAlertContext(alert: Alert) {
  const readingPart =
    alert.value !== undefined && Number.isFinite(alert.value)
      ? `读数 ${formatValue(alert.value)} ${alert.unit}，`
      : '';
  attachedContext.value = {
    label: `${alert.deviceCode} · ${formatTick(Date.parse(alert.occurredAt))}`,
    spec: `告警「${alert.title}」，${alert.deviceName} ${alert.deviceCode}，触发时刻 ${formatDate(alert.occurredAt)}，${readingPart}阈值 ${formatValue(alert.threshold)} ${alert.unit}`,
  };
  if (analysisDevices.value.some((d) => d.code === alert.deviceCode)) {
    deviceCode.value = alert.deviceCode;
  }
  if (!question.value.trim()) {
    question.value = '分析该越限告警的变化过程、关联设备影响及排查步骤。';
  }
  openComposerMenu.value = null;
  void nextTick(() => composerInput.value?.focus());
}

function attachDeviceContext(device: Device) {
  const readings = device.metrics
    .map((m) => `${m.name} ${formatValue(device.latest[m.key])} ${m.unit}`)
    .join('，');
  attachedContext.value = {
    label: `${device.code} · 末次工况`,
    spec: `设备 ${device.name}（${device.code}），当前状态：${statusText[device.status]}${readings ? `，末次观测：${readings}` : ''}`,
  };
  deviceCode.value = device.code;
  openComposerMenu.value = null;
  void nextTick(() => composerInput.value?.focus());
}

function selectDeviceScope(code: string) {
  deviceCode.value = code;
  openComposerMenu.value = null;
}

function closeOnOutside(event: PointerEvent) {
  if (!openComposerMenu.value || !(event.target instanceof Node)) return;
  if (
    composerMenusRef.value?.contains(event.target) ||
    modelTriggerRef.value?.contains(event.target) ||
    popoverElRef.value?.contains(event.target)
  ) {
    return;
  }
  openComposerMenu.value = null;
}

function closePopoverOnResize() {
  if (openComposerMenu.value) openComposerMenu.value = null;
}

function closeOnEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (openComposerMenu.value) {
    openComposerMenu.value = null;
    return;
  }
  if (panelOpen.value && dockedEvidence.value) {
    panelOpen.value = false;
    return;
  }
  if (mobileLayout.value && sidebarOpen.value) {
    sidebarOpen.value = false;
  }
}

function pickConversation(id: string) {
  if (sending.value) return;
  if (mobileLayout.value) sidebarOpen.value = false;
  if (id !== selectedId.value) void selectConversation(id);
}

function syncWideMedia(event: MediaQueryListEvent) {
  dockedEvidence.value = event.matches;
}

function syncMobileMedia(event: MediaQueryListEvent) {
  mobileLayout.value = event.matches;
  sidebarOpen.value = !event.matches;
}

function haltStream() {
  streamVersion++;
  streamController?.abort();
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
}

function rememberDraft() {
  drafts.set(selectedId.value, question.value);
}

async function updateRoute(id: string) {
  if (stopped || route.path !== '/agent' || route.query.conversation === (id || undefined)) return;
  const query = { ...route.query };
  if (id) query.conversation = id;
  else delete query.conversation;
  await router.replace({ path: '/agent', query });
}

async function refreshList() {
  listLoading.value = true;
  try {
    const list = await getConversations();
    if (!stopped) {
      conversations.value = list;
      const current = list.find((item) => item.id === selectedId.value);
      if (current && conversation.value?.id === current.id) conversation.value = current;
    }
  } catch (error) {
    if (!stopped) pageError.value = agentError(error);
  } finally {
    listLoading.value = false;
  }
}

async function initialize() {
  pageError.value = '';
  try {
    const [connection, assets, alertList] = await Promise.all([
      getAgentStatus(),
      getDevices(),
      hasPermission(permission.alarms) ? getAlerts().catch(() => [] as Alert[]) : Promise.resolve([] as Alert[]),
    ]);
    void getSession()
      .then((session) => {
        if (!session.mustChangePassword) void loadProfileAvatar().catch(() => {});
      })
      .catch(() => {});
    if (stopped) return;
    status.value = connection;
    devices.value = assets;
    alerts.value = alertList;
    if (analysisDevices.value.length === 1 && !deviceCode.value) {
      deviceCode.value = analysisDevices.value[0].code;
    }
    const savedModel = localStorage.getItem('industrial-model:' + connection.username);
    const validModels = connection.availableModels?.map((item) => item.id) ?? [connection.model];
    selectedModel.value = savedModel && validModels.includes(savedModel) ? savedModel : connection.model;
    const savedLevel = localStorage.getItem('industrial-reasoning:' + connection.username);
    if (savedLevel && ['low', 'medium', 'high'].includes(savedLevel)) {
      reasoningLevel.value = savedLevel as ReasoningLevel;
    }
    await refreshList();
    if (stopped || route.path !== '/agent') return;
    ready = true;

    const presetPrompt = typeof route.query.prompt === 'string' ? route.query.prompt.trim() : '';
    const presetDevice = typeof route.query.device === 'string' ? route.query.device : '';
    const presetCtxLabel = typeof route.query.ctxLabel === 'string' ? route.query.ctxLabel.trim() : '';
    const presetCtxSpec = typeof route.query.ctxSpec === 'string' ? route.query.ctxSpec.trim() : '';
    if (!route.query.conversation && presetPrompt) {
      const draftOnly = route.query.draft === '1';
      if (presetDevice && analysisDevices.value.some((d) => d.code === presetDevice)) {
        deviceCode.value = presetDevice;
      }
      if (presetCtxLabel && presetCtxSpec) {
        attachedContext.value = { label: presetCtxLabel, spec: presetCtxSpec };
      }
      question.value = presetPrompt;
      await router.replace({ path: '/agent' });
      if (stopped || route.path !== '/agent') return;
      if (draftOnly) await nextTick(() => composerInput.value?.focus());
      else void submit();
      return;
    }

    // Only auto-open an existing conversation when explicitly specified in the URL.
    // Opening /agent fresh lands directly on a clean New Chat welcome screen.
    const routeId = typeof route.query.conversation === 'string' ? route.query.conversation : '';
    if (routeId) {
      await selectConversation(routeId, false);
    } else {
      await nextTick(() => composerInput.value?.focus());
    }
  } catch (error) {
    if (!stopped) pageError.value = agentError(error);
  }
}

async function selectConversation(id: string, navigate = true) {
  if (sending.value) return;
  openComposerMenu.value = null;
  rememberDraft();
  const version = ++selection;
  haltStream();
  selectionController?.abort();
  panelController?.abort();
  memoryController?.abort();
  memoryOpen.value = false;
  panelOpen.value = false;
  selectedId.value = id;
  turns.value = [];
  attachedContext.value = undefined;
  conversation.value = conversations.value.find((item) => item.id === id);
  deviceCode.value = authorizedFocus(conversation.value?.deviceCode);
  question.value = drafts.get(id) || '';
  sendError.value = '';
  streamError.value = '';
  loading.value = true;
  const controller = new AbortController();
  selectionController = controller;
  if (navigate) void updateRoute(id);
  try {
    const data = await getConversation(id, controller.signal);
    if (stopped || version !== selection) return;
    conversation.value = data.conversation;
    deviceCode.value = authorizedFocus(data.conversation.deviceCode);
    turns.value = data.turns;
    loading.value = false;
    atBottom.value = true;
    await scrollLatest();
    const running = turns.value.find(active);
    if (running) listen(running.id);
  } catch (error) {
    if (!controller.signal.aborted && !stopped) pageError.value = agentError(error);
  } finally {
    if (version === selection) loading.value = false;
  }
}

function newConversation() {
  openComposerMenu.value = null;
  if (mobileLayout.value) sidebarOpen.value = false;
  rememberDraft();
  selection++;
  haltStream();
  selectionController?.abort();
  panelController?.abort();
  selectedId.value = '';
  conversation.value = undefined;
  turns.value = [];
  attachedContext.value = undefined;
  question.value = drafts.get('') || '';
  deviceCode.value = analysisDevices.value.length === 1 ? analysisDevices.value[0].code : '';
  loading.value = false;
  sendError.value = '';
  streamError.value = '';
  pageError.value = '';
  memoryOpen.value = false;
  memoryController?.abort();
  panelOpen.value = false;
  void updateRoute('');
  void nextTick(() => composerInput.value?.focus());
}

function authorizedFocus(code?: string) {
  return code && analysisDevices.value.some((device) => device.code === code) ? code : '';
}

function upsert(task: AgentTask) {
  const index = turns.value.findIndex((item) => item.id === task.id);
  if (index >= 0) turns.value[index] = task;
  else turns.value.push(task);
  if (panelTask.value?.id === task.id) panelTask.value = task;
}

function listen(id: string) {
  haltStream();
  const version = streamVersion;
  const controller = new AbortController();
  streamController = controller;
  streamError.value = '';
  let draftFrame = 0;
  let draftText = '';
  const cancelDraft = () => {
    cancelAnimationFrame(draftFrame);
    draftFrame = 0;
  };
  controller.signal.addEventListener('abort', cancelDraft, { once: true });
  void streamAgentTask(id, controller.signal, (event) => {
    if (stopped || version !== streamVersion) return;
    if (event.type === 'snapshot') {
      cancelDraft();
      upsert(event.task);
      scheduleScroll();
      return;
    }
    draftText = event.text;
    if (!draftFrame) {
      draftFrame = requestAnimationFrame(() => {
        draftFrame = 0;
        const task = turns.value.find((item) => item.id === id);
        if (task && active(task)) task.draft = draftText;
        scheduleScroll();
      });
    }
  })
    .then(() => {
      if (stopped || controller.signal.aborted || version !== streamVersion) return;
      if (turns.value.some((item) => item.id === id && active(item))) throw new Error('消息连接已断开，正在恢复…');
      streamError.value = '';
      void refreshList();
    })
    .catch((error) => {
      if (stopped || controller.signal.aborted || version !== streamVersion) return;
      streamError.value = agentError(error);
      reconnectTimer = setTimeout(() => listen(id), 2500);
    });
}

function resumeStream() {
  if (currentTask.value) listen(currentTask.value.id);
}

async function submit() {
  const text = question.value.trim();
  if (sending.value || currentTask.value || conversation.value?.readOnly || text.length < 2) return;
  if (!status.value) {
    sendError.value = '分析服务尚未连接成功，请稍候或点击上方重试。';
    return;
  }
  openComposerMenu.value = null;
  sending.value = true;
  sendError.value = '';
  let createdId = '';
  try {
    if (!selectedId.value) {
      const created = await createConversation(deviceCode.value);
      createdId = created.id;
      conversation.value = created;
      selectedId.value = created.id;
      await updateRoute(created.id);
    }
    const outboundText = attachedContext.value
      ? `${text}\n\n【工况：${attachedContext.value.label}｜${attachedContext.value.spec}】`
      : text;
    const task = await sendConversationMessage(
      selectedId.value,
      outboundText,
      reasoningLevel.value,
      deviceCode.value,
      selectedModel.value || undefined,
    );
    if (stopped) return;
    upsert(task);
    question.value = '';
    attachedContext.value = undefined;
    drafts.delete(selectedId.value);
    drafts.delete('');
    atBottom.value = true;
    await scrollLatest();
    listen(task.id);
    void refreshList();
  } catch (error) {
    if (createdId) {
      void deleteConversation(createdId).catch(() => {});
      selectedId.value = '';
      conversation.value = undefined;
      void updateRoute('');
    }
    sendError.value = agentError(error);
  } finally {
    sending.value = false;
    void nextTick(() => composerInput.value?.focus());
  }
}

async function cancel() {
  if (!currentTask.value || cancelling.value) return;
  cancelling.value = true;
  try {
    upsert(await cancelAgentTask(currentTask.value.id));
  } catch (error) {
    sendError.value = agentError(error);
  } finally {
    cancelling.value = false;
  }
}

function composerKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void submit();
  }
}

function useSuggestion(prompt: string, scopedDevice?: string) {
  if (sending.value || currentTask.value) return;
  attachedContext.value = undefined;
  if (scopedDevice && analysisDevices.value.some((d) => d.code === scopedDevice)) {
    deviceCode.value = scopedDevice;
  } else if (analysisDevices.value.length > 1 && scopedDevice === undefined) {
    deviceCode.value = '';
  }
  question.value = prompt;
  void nextTick(() => composerInput.value?.focus());
}

function setReasoning(value: ReasoningLevel) {
  if (!selectedModelSupportsThinking.value || currentTask.value || sending.value) return;
  reasoningLevel.value = value;
  if (status.value) localStorage.setItem('industrial-reasoning:' + status.value.username, value);
}

async function removeConversation(item: AgentConversation) {
  try {
    await ElMessageBox.confirm('对话将移至最近删除，可随时恢复。正在进行的分析会自动停止。', '删除对话', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    });
  } catch {
    return;
  }
  deleting.value = item.id;
  try {
    await deleteConversation(item.id);
    drafts.delete(item.id);
    if (selectedId.value === item.id) newConversation();
    await refreshList();
  } catch (error) {
    pageError.value = agentError(error);
  } finally {
    deleting.value = '';
  }
}

function openTrash() {
  trashOpen.value = true;
  void loadTrash();
}

async function loadTrash() {
  if (trashLoading.value) return;
  trashLoading.value = true;
  trashError.value = '';
  restoredNotice.value = undefined;
  try {
    deletedConversations.value = await getDeletedConversations();
  } catch (error) {
    trashError.value = agentError(error);
  } finally {
    trashLoading.value = false;
  }
}

async function recoverConversation(item: AgentConversation) {
  restoring.value = item.id;
  try {
    await restoreConversation(item.id);
    deletedConversations.value = deletedConversations.value.filter((row) => row.id !== item.id);
    restoredNotice.value = item;
    await refreshList();
  } catch (error) {
    trashError.value = agentError(error);
  } finally {
    restoring.value = '';
  }
}

function openRestored(id: string) {
  restoredNotice.value = undefined;
  trashOpen.value = false;
  pickConversation(id);
}

async function openMemory() {
  if (!selectedId.value) return;
  memoryOpen.value = true;
  memoryLoading.value = true;
  memoryError.value = '';
  memory.value = undefined;
  memoryController?.abort();
  const controller = new AbortController();
  memoryController = controller;
  try {
    const result = await getConversationMemory(selectedId.value, controller.signal);
    if (!controller.signal.aborted) memory.value = result;
  } catch (error) {
    if (!controller.signal.aborted) memoryError.value = agentError(error);
  } finally {
    if (!controller.signal.aborted) memoryLoading.value = false;
  }
}

function openMemoryReference(id: string) {
  memoryOpen.value = false;
  const task = turns.value[turns.value.length - 1];
  if (task) void inspect(task, 'sources', id);
}

function retryQuestion(task: AgentTask) {
  if (!currentTask.value && !sending.value) {
    question.value = task.prompt;
    void submit();
  }
}

function onScroll() {
  const el = messageViewport.value;
  if (el) atBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight <= 80;
}

async function scrollLatest(smooth = false) {
  atBottom.value = true;
  await nextTick();
  const el = messageViewport.value;
  if (el) {
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant',
    });
  }
}

function scheduleScroll() {
  if (!renderFrame) {
    renderFrame = requestAnimationFrame(() => {
      renderFrame = 0;
      if (atBottom.value) void scrollLatest();
    });
  }
}

async function inspect(task: AgentTask, tab: 'sources' | 'process', reference?: string) {
  const requestedRef = reference || '';
  // Toggle off cleanly if clicking the same tab/reference button while docked panel is already showing it.
  if (
    panelOpen.value &&
    dockedEvidence.value &&
    panelTask.value?.id === task.id &&
    panelTab.value === tab &&
    focusReference.value === requestedRef &&
    !reference
  ) {
    panelOpen.value = false;
    return;
  }
  if (!reference && tab === 'sources' && !(task.evidenceCount ?? task.evidence.length)) {
    reference = task.result.match(/\b(?:H\d+)?E\d+\b/)?.[0];
  }
  const match = reference?.match(/^H(\d+)(E\d+)$/);
  const source = match ? turns.value.find((item) => item.turn === Number(match[1])) : task;
  focusReference.value = match ? match[2] : reference || '';
  panelTab.value = tab;
  panelOpen.value = true;
  panelError.value = '';
  panelController?.abort();
  const controller = new AbortController();
  panelController = controller;
  if (!source) {
    panelTask.value = undefined;
    panelError.value = '未找到该引用对应的历史轮次';
    return;
  }
  panelTask.value = source;
  panelLoading.value = true;
  try {
    const full = await getAgentTask(source.id, controller.signal);
    if (!stopped && !controller.signal.aborted) {
      panelTask.value = full;
      upsert(full);
    }
  } catch (error) {
    if (!controller.signal.aborted) panelError.value = agentError(error);
  } finally {
    if (!controller.signal.aborted) panelLoading.value = false;
  }
}

function retryEvidence() {
  if (panelTask.value) void inspect(panelTask.value, panelTab.value, focusReference.value);
}

watch(
  () => route.query.conversation,
  (id) => {
    if (route.path !== '/agent' || !ready || sending.value) return;
    if (typeof id === 'string' && id !== selectedId.value) void selectConversation(id, false);
    else if (id === undefined && selectedId.value) newConversation();
  },
);

watch(
  () => activeSession.value?.accessRevision,
  async (next, prev) => {
    if (prev === undefined || next === undefined || next === prev || stopped) return;
    try {
      devices.value = await getDevices(true);
      deviceCode.value = authorizedFocus(deviceCode.value);
      await refreshList();
    } catch {
      /* Session interceptor handles expired sessions. */
    }
  },
);

onMounted(() => {
  document.addEventListener('pointerdown', closeOnOutside);
  document.addEventListener('keydown', closeOnEscape);
  window.addEventListener('resize', closePopoverOnResize);
  wideMedia.addEventListener('change', syncWideMedia);
  mobileMedia.addEventListener('change', syncMobileMedia);
  void initialize();
});

onBeforeUnmount(() => {
  stopped = true;
  document.removeEventListener('pointerdown', closeOnOutside);
  document.removeEventListener('keydown', closeOnEscape);
  window.removeEventListener('resize', closePopoverOnResize);
  wideMedia.removeEventListener('change', syncWideMedia);
  mobileMedia.removeEventListener('change', syncMobileMedia);
  haltStream();
  selectionController?.abort();
  panelController?.abort();
  memoryController?.abort();
  if (renderFrame) cancelAnimationFrame(renderFrame);
});
</script>

<style scoped src="./agent-chat.css"></style>

<style>
.agent-composer-popover {
  position: fixed;
  z-index: 2100;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: 6px;
  border: 1px solid var(--border-strong);
  border-radius: 14px;
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--floating-shadow, 0 14px 36px rgba(15, 25, 40, 0.18));
}
.agent-composer-popover .acp-caption {
  flex: none;
  padding: 6px 10px 6px;
  color: var(--muted);
  font-size: 12px;
  font-weight: 560;
}
.agent-composer-popover .acp-tabs {
  flex: none;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 3px;
  margin-bottom: 6px;
  border-radius: 10px;
  background: var(--inset);
}
.agent-composer-popover .acp-tabs button {
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--muted);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 560;
  cursor: pointer;
  transition: background 0.14s, color 0.14s;
}
.agent-composer-popover .acp-tabs button[aria-selected="true"] {
  background: var(--surface);
  color: var(--accent);
  font-weight: 650;
  box-shadow: 0 1px 2px rgba(20, 32, 46, 0.08);
}
.agent-composer-popover .acp-tabs em {
  font-style: normal;
  font-size: 12px;
  opacity: 0.85;
}
.agent-composer-popover .acp-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--border-strong) transparent;
}
.agent-composer-popover .acp-empty {
  margin: 0;
  padding: 20px 10px;
  text-align: center;
  color: var(--muted);
  font-size: 12.5px;
}
.agent-composer-popover .acp-option {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ink);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s;
}
.agent-composer-popover .acp-option:hover {
  background: var(--inset);
}
.agent-composer-popover .acp-option.selected {
  background: var(--accent-soft);
}
.agent-composer-popover .acp-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.agent-composer-popover .acp-main strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agent-composer-popover .acp-option.selected .acp-main strong {
  color: var(--accent);
}
.agent-composer-popover .acp-main small {
  font-size: 12px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.agent-composer-popover .acp-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: var(--status-normal);
}
.agent-composer-popover .acp-dot.warning {
  background: var(--status-warning);
}
.agent-composer-popover .acp-dot.critical {
  background: var(--status-critical);
}
.agent-composer-popover .acp-check {
  flex: none;
  color: var(--accent);
  font-size: 15px;
}
.agent-composer-popover .acp-model-head {
  display: flex;
  align-items: center;
  gap: 6px;
}
.agent-composer-popover .acp-badge {
  flex: none;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 11.5px;
  font-weight: 600;
}
.agent-composer-popover .acp-badge.muted {
  background: var(--inset);
  color: var(--muted);
}

/* Tactile Draggable Thinking Effort Slider */
.agent-composer-popover .acp-slider-section {
  flex: none;
  margin-top: 6px;
  padding: 10px 10px 6px;
  border-top: 1px solid var(--border);
}
.agent-composer-popover .acp-slider-panel {
  padding: 6px 8px 6px;
}
.agent-composer-popover .acp-slider-section.disabled,
.agent-composer-popover .acp-slider-panel.disabled {
  opacity: 0.55;
}
.agent-composer-popover .acp-slider-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
  font-size: 12.5px;
  color: var(--muted);
  font-weight: 600;
}
.agent-composer-popover .acp-slider-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 12px;
  font-weight: 650;
}
.agent-composer-popover .acp-slider-track-wrap {
  position: relative;
  height: 28px;
  display: flex;
  align-items: center;
  margin: 0 8px;
}
.agent-composer-popover .acp-slider-rail {
  position: relative;
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: var(--inset);
}
.agent-composer-popover .acp-slider-fill {
  position: absolute;
  inset: 0 auto 0 0;
  width: var(--slider-pct, 50%);
  border-radius: 999px;
  background: linear-gradient(90deg, color-mix(in srgb, var(--accent) 68%, var(--action)), var(--accent));
  transition: width 150ms var(--ease-out);
}
.agent-composer-popover .acp-slider-dot {
  position: absolute;
  top: 50%;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid var(--surface);
  background: var(--border-strong);
  transform: translate(-50%, -50%);
  transition: background 150ms ease;
}
.agent-composer-popover .acp-slider-dot.filled {
  background: var(--accent);
}
.agent-composer-popover .acp-slider-input {
  position: absolute;
  inset: 0 -10px;
  width: calc(100% + 20px);
  height: 100%;
  margin: 0;
  appearance: none;
  -webkit-appearance: none;
  background: transparent;
  cursor: pointer;
}
.agent-composer-popover .acp-slider-input:disabled {
  cursor: not-allowed;
}
.agent-composer-popover .acp-slider-input::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 2.5px solid var(--accent);
  background: var(--surface);
  box-shadow: 0 2px 8px rgba(15, 25, 40, 0.24);
  cursor: grab;
  transition: transform 140ms var(--ease-out), box-shadow 140ms ease;
}
.agent-composer-popover .acp-slider-input:not(:disabled)::-webkit-slider-thumb:hover {
  transform: scale(1.12);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent) 18%, transparent), 0 3px 10px rgba(15, 25, 40, 0.26);
}
.agent-composer-popover .acp-slider-input:not(:disabled):active::-webkit-slider-thumb {
  cursor: grabbing;
  transform: scale(1.18);
}
.agent-composer-popover .acp-slider-input::-moz-range-thumb {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 2.5px solid var(--accent);
  background: var(--surface);
  box-shadow: 0 2px 8px rgba(15, 25, 40, 0.24);
  cursor: grab;
}
.agent-composer-popover .acp-slider-stops {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin-top: 6px;
}
.agent-composer-popover .acp-slider-stops button {
  padding: 4px 2px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-family: inherit;
  font-size: 12px;
  font-weight: 540;
  cursor: pointer;
  transition: color 140ms ease, background 140ms ease;
}
.agent-composer-popover .acp-slider-stops button:first-child {
  text-align: left;
}
.agent-composer-popover .acp-slider-stops button:last-child {
  text-align: right;
}
.agent-composer-popover .acp-slider-stops button.active {
  color: var(--accent);
  font-weight: 660;
}
.agent-composer-popover .acp-slider-stops button:hover:not(:disabled) {
  color: var(--ink);
}
.agent-composer-popover .acp-slider-meta {
  margin: 8px 0 2px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}
.agent-composer-popover .acp-slider-card {
  margin-top: 10px;
  padding: 9px 11px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-raised);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.agent-composer-popover .acp-slider-card strong {
  font-size: 13px;
  font-weight: 650;
  color: var(--ink);
}
.agent-composer-popover .acp-slider-card p {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--muted);
}
.agent-composer-popover .acp-slider-card span {
  margin-top: 2px;
  font-size: 12px;
  color: var(--accent);
  font-weight: 560;
}
.agent-pop-up-enter-active,
.agent-pop-up-leave-active,
.agent-pop-down-enter-active,
.agent-pop-down-leave-active {
  transition: opacity 0.14s ease, transform 0.16s var(--ease-out);
}
.agent-pop-up-enter-from,
.agent-pop-up-leave-to {
  opacity: 0;
  transform: translateY(5px) scale(0.98);
}
.agent-pop-down-enter-from,
.agent-pop-down-leave-to {
  opacity: 0;
  transform: translateY(-5px) scale(0.98);
}
</style>
