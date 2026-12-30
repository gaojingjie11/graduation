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
    <aside class="chat-sidebar" :inert="!sidebarOpen" :class="{ open: sidebarOpen }" aria-label="对话侧边栏">
      <header class="sidebar-top">
        <div class="sidebar-brand">
          <span class="sidebar-brand-name">{{ generalMode ? "AI 对话" : "AI 分析" }}</span>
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
          :disabled="!ready || sending"
          @click="newConversation"
        >
          <el-icon><Plus /></el-icon>
          <span>开启新对话</span>
          <span v-if="drafts.has('')" class="history-draft">草稿</span>
        </button>
      </div>

      <div class="sidebar-list-head">
        <div class="history-search">
          <el-icon><Search /></el-icon>
          <input ref="searchInput" v-model="historyQuery" aria-label="搜索历史对话" placeholder="搜索历史对话"
            title="按标题、设备编号或最后一次提问搜索" autocomplete="off"
            @keydown.esc.stop.prevent="clearSearch" />
          <button v-if="historyQuery" type="button" aria-label="清空搜索" class="sidebar-mini-btn" @click="clearSearch">
            <el-icon><Close /></el-icon>
          </button>
        </div>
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

      <nav class="sidebar-history" aria-label="历史会话列表" :aria-busy="listLoading" @scroll="historyMenu = null">
        <WorkspaceState v-if="listError" error compact :title="listError" @action="refreshList" />
        <WorkspaceState v-else-if="!conversations.length && listLoading" busy title="正在加载对话" />
        <p v-else-if="!conversations.length && status" class="sidebar-empty">暂无历史对话</p>
        <WorkspaceState v-else-if="conversations.length && !filteredHistory.items.length"
          filtered title="没有匹配的对话" action-label="清空搜索" @action="clearSearch" />
        <section v-for="group in groupedConversations" :key="group.label" class="history-group">
          <h3 class="history-group-label">{{ group.label }}</h3>
          <div
            v-for="item in group.items"
            :key="item.id"
            class="history-row"
            :class="{
              selected: selectedId === item.id,
              'has-preview': filteredHistory.previews.has(item.id),
              'menu-open': historyMenu?.item.id === item.id,
              editing: renamingId === item.id,
            }"
            @contextmenu.prevent="openHistoryMenu($event, item)"
          >
            <div v-if="renamingId === item.id" class="history-rename-wrap">
              <input
                ref="renameInputRef"
                v-model="renameDraft"
                type="text"
                class="history-rename-input"
                maxlength="80"
                :disabled="renamingBusy"
                aria-label="重命名对话标题"
                @keydown.enter.prevent="commitRename(item)"
                @keydown.esc.prevent="cancelRename"
                @blur="commitRename(item)"
              />
            </div>
            <template v-else>
              <button
                type="button"
                class="history-item"
                :title="item.title"
                :aria-current="selectedId === item.id ? 'true' : undefined"
                :disabled="sending"
                @click="pickConversation(item.id)"
              >
                <span class="history-title">
                  {{ item.title }}
                  <small v-if="filteredHistory.previews.has(item.id)">{{ filteredHistory.previews.get(item.id) }}</small>
                </span>
                <span v-if="!item.readOnly && drafts.has(item.id)" class="history-draft">草稿</span>
                <span
                  v-if="item.lastStatus === 'running' || item.lastStatus === 'cancelling'"
                  class="history-running-dot"
                  title="正在分析"
                />
                <span v-else-if="item.readOnly" class="history-readonly">只读</span>
              </button>
              <button
                type="button"
                class="history-more"
                :aria-label="'对话操作：' + item.title"
                :aria-expanded="historyMenu?.item.id === item.id"
                title="更多操作（也可右键点击）"
                :disabled="deleting === item.id || purging === item.id || sending"
                @click.stop="openHistoryMenuFromButton($event, item)"
              >
                <el-icon><MoreFilled /></el-icon>
              </button>
            </template>
          </div>
        </section>
      </nav>

      <footer class="sidebar-footer">
        <RouterLink to="/homePage" class="sidebar-foot-item mobile-return-link">
          <el-icon><ArrowLeft /></el-icon>
          <span>返回产线总览</span>
        </RouterLink>
        <button type="button" class="sidebar-foot-item" @click="openTrash">
          <el-icon><FolderOpened /></el-icon>
          <span>归档与回收站</span>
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

          <button v-if="returnLabel" type="button" class="return-source" :aria-label="returnLabel" :title="returnLabel"
            @click="router.back()"><el-icon><ArrowLeft /></el-icon><span>{{ returnLabel }}</span></button>
          <h1 v-if="selectedId && conversation?.title" class="topbar-title" :title="conversation.title">
            {{ conversation.title }}
          </h1>
        </div>

        <div class="topbar-right">
          <button
            v-if="!showWelcome && !atBottom && turns.length"
            type="button"
            class="latest-message"
            title="回到底部"
            aria-label="回到底部"
            @click="scrollLatest(true)"
          >
            <el-icon><Bottom /></el-icon><span>回到底部</span>
          </button>
          <label v-if="turns.length > 1" class="turn-jump">
            {{ turns.length }} 轮对话 <el-icon><ArrowDown /></el-icon>
            <select aria-label="跳转到对话轮次" @change="jumpToTurn">
              <option value="" disabled selected>跳转到提问</option>
              <option v-for="(task, index) in turns" :key="task.id" :value="index">
                第 {{ task.turn ?? index + 1 }} 轮 · {{ promptParts(task.prompt).question.slice(0, 36) }}
              </option>
            </select>
          </label>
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
            <span>热轧智维 · {{ generalMode ? "普通对话" : "AI 分析" }}</span>
          </div>
          <h2>{{ welcomeTitle }}</h2>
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
              :latest="task.id === turns[turns.length - 1]?.id"
              :read-only="conversation?.readOnly"
              :disconnected="!!streamError && task.id === currentTask?.id"
              :inspecting="panelOpen && panelTask?.id === task.id"
              :inspect-tab="panelOpen && panelTask?.id === task.id ? panelTab : undefined"
              @inspect="(tab, reference, origin) => inspect(task, tab, reference, origin)"
              @retry="retryQuestion(task)"
              @resume="resumeInterrupted(task)"
            />
          </div>
        </div>

        <!-- COMPOSER (SINGLE INSTANCE FOR BOTH WELCOME & ACTIVE CHAT) -->
        <div ref="composerArea" class="composer-dock" :class="{ centered: showWelcome }">
          <div v-if="conversation?.readOnly" class="chat-composer chat-read-only">
            <span>此对话为只读归档记录，请开启新对话按当前权限继续分析。</span>
            <button type="button" class="readonly-new-btn" @click="newConversation">开启新对话</button>
          </div>

          <div v-else class="chat-composer" :class="{ 'composer-busy': currentTask }">
            <div v-if="attachedContext" class="composer-context-bar">
              <span class="context-chip">
                <button type="button" class="context-preview" :aria-expanded="contextExpanded"
                  title="核对引用工况" @click="contextExpanded = !contextExpanded">
                  <el-icon class="context-chip-icon"><Link /></el-icon>
                  <span class="context-chip-label">{{ attachedContext.label }}</span>
                  <el-icon><ArrowDown /></el-icon>
                </button>
                <button
                  type="button"
                  class="context-chip-remove"
                  aria-label="移除关联工况" :disabled="sending"
                  @click="removeContext"
                >
                  ×
                </button>
              </span>
              <p v-if="contextExpanded" class="context-spec">{{ attachedContext.spec }}</p>
            </div>

            <el-input
              ref="composerInput"
              v-model="question"
              type="textarea"
              :autosize="{ minRows: showWelcome ? 2 : 1, maxRows: 7 }"
              resize="none"
              :disabled="composerDisabled"
              aria-label="输入分析问题"
              :aria-invalid="tooLong"
              :placeholder="composerPlaceholder"
              title="Enter 发送，Shift + Enter 换行"
              @input="suggestedText = ''"
              @keydown="composerKeydown"
            />

            <div v-if="outboundPrompt.length >= promptLimit * 0.85" class="length-hint" :class="{ exceeded: tooLong }" role="status">
              <span v-if="attachedContext">含引用工况</span>
              <span v-if="tooLong">请精简 {{ outboundPrompt.length - promptLimit }} 个字符</span>
              <span class="mono">{{ outboundPrompt.length }} / {{ promptLimit }}</span>
            </div>

            <div ref="composerMenusRef" class="chat-composer-bottom">
              <div class="composer-pills">
                <span v-if="generalMode" class="general-mode-label">普通对话 · 无设备数据权限</span>
                <!-- Device Focus Pill -->
                <button
                  v-if="!generalMode"
                  type="button"
                  class="composer-pill"
                  :class="{ active: !!deviceCode, open: openComposerMenu === 'scope' }"
                  :disabled="composerDisabled"
                  :aria-expanded="openComposerMenu === 'scope'"
                  title="选择本轮默认关注设备。可查询设备由账号权限决定。"
                  @click="toggleComposerMenu('scope', $event)"
                >
                  <el-icon><Aim /></el-icon>
                  <span class="pill-text">{{ scopePillLabel }}</span>
                  <el-icon class="pill-caret"><ArrowDown /></el-icon>
                </button>

                <!-- Context Reference Pill (Alerts & Live Device Snapshots) -->
                <button
                  v-if="!generalMode"
                  type="button"
                  class="composer-pill"
                  :class="{ active: !!attachedContext, open: openComposerMenu === 'context' }"
                  :disabled="composerDisabled"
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
                <button
                  ref="settingsTriggerRef"
                  type="button"
                  class="model-settings-pill"
                  :class="{ open: openComposerMenu === 'reasoning' }"
                  :disabled="modelSelectionDisabled"
                  aria-haspopup="dialog"
                  :aria-expanded="openComposerMenu === 'reasoning'"
                  :aria-label="`模型与推理强度，当前 ${selectedModelOption?.label || '未连接'} · ${modelEffortLabel || '标准'}`"
                  :title="`${selectedModelOption?.label || '切换模型'} · ${activeEffortHint}`"
                  @click="toggleComposerMenu('reasoning', $event)"
                >
                  <span v-if="!selectedModelOption" class="model-offline">模型</span>
                  <span v-else class="model-pill-name">
                    <Transition name="model-choice">
                      <span :key="selectedModelOption?.id" class="pill-text">{{ selectedModelOption?.label || '模型' }}</span>
                    </Transition>
                  </span>
                  <template v-if="selectedModelOption">
                    <span class="model-pill-sep" aria-hidden="true" />
                    <span class="model-pill-effort" :class="{ high: selectedModelSupportsThinking && reasoningLevel === 'high' }">
                      {{ modelEffortLabel }}
                    </span>
                  </template>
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
                  :disabled="question.trim().length < 2 || tooLong || composerDisabled"
                  aria-label="发送消息"
                  title="Enter 发送，Shift + Enter 换行"
                  @click="submit()"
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
          <TrendPairPicker v-if="comparing && comparableDevices.length > 1" :devices="comparableDevices" :focus="deviceCode"
            @cancel="comparing = false" @select="useSuggestion($event, '')" />
          <div v-else-if="suggestions.length" class="welcome-prompts" aria-label="快捷分析问题">
            <button
              v-for="item in suggestions"
              :key="item.title"
              type="button"
              class="prompt-pill"
              @click="item.compare ? comparing = true : useSuggestion(item.prompt)"
            >
              <el-icon class="prompt-icon"><component :is="item.icon" /></el-icon>
              <span>{{ item.title }}</span>
            </button>
          </div>

          <div v-if="abnormalDevices.length && !attachedContext && !comparing && !deviceCode" class="triage-strip" aria-label="当前异常设备">
            <span class="triage-label">末次异常</span>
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
      :turns="turns"
      :mention-labels="mentionLabels"
      @switch-turn="switchPanelTurn"
      @locate="locateMention"
      @navigate="focusReference = $event"
      :loading="panelLoading"
      :error="panelError"
      :focus-id="focusReference"
      :can-return="!!citationOrigin"
      @return-to-text="returnToText"
      v-model:tab="panelTab"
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
          :class="{ 'model-popover': openComposerMenu === 'reasoning' }"
          :style="popoverStyle"
          role="dialog"
          :aria-label="
            openComposerMenu === 'scope'
              ? '选择本轮关注设备'
              : openComposerMenu === 'context'
                ? '引用越限告警或设备工况'
                : '模型与思考强度'
          "
        >
          <!-- Scope Popover -->
          <template v-if="openComposerMenu === 'scope'">
            <div class="acp-caption">本轮关注设备</div>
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
                  <strong>自动选择设备</strong>
                  <small>按问题从账号授权的设备中查找</small>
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
                v-if="alertDevices.size"
                type="button"
                role="tab"
                :aria-selected="contextTab === 'alerts'"
                @click="contextTab = 'alerts'"
              >
                越限告警 <em class="mono">{{ contextLoading || contextErrors.alerts ? '—' : contextAlerts.length }}</em>
              </button>
              <button
                type="button"
                role="tab"
                :aria-selected="contextTab === 'devices'"
                @click="contextTab = 'devices'"
              >
                设备工况 <em class="mono">{{ contextLoading || contextErrors.devices ? '—' : contextDevices.length }}</em>
              </button>
            </div>

            <div class="acp-filters">
              <input v-model="contextSearch" type="search" :placeholder="contextTab === 'alerts' ? '搜索告警、编号或设备' : '搜索设备名称或编号'"
                aria-label="搜索引用工况" maxlength="80" />
              <label v-if="contextTab === 'alerts'"><input v-model="includeClosed" type="checkbox" />含已关闭</label>
            </div>
            <div v-if="contextTab === 'alerts'" class="acp-scroll">
              <WorkspaceState v-if="contextLoading" busy compact title="正在读取最新告警" />
              <WorkspaceState v-else-if="contextErrors.alerts" error compact :title="contextErrors.alerts" @action="refreshContextSources" />
              <p v-else-if="!contextAlerts.length" class="acp-empty">
                {{ contextSearch.trim() ? '没有匹配的告警' : includeClosed ? '暂无可引用的告警' : '暂无未关闭告警' }}
              </p>
              <button
                v-for="al in contextLoading || contextErrors.alerts ? [] : contextAlerts"
                :key="al.id"
                type="button"
                class="acp-option"
                @click="attachAlertContext(al)"
              >
                <i class="acp-dot" :class="al.severity" />
                <span class="acp-main">
                  <strong>{{ al.title }}</strong>
                  <small class="mono">{{ al.deviceCode }} · {{ alertMetricSummary(al) }} · {{ formatTick(Date.parse(al.occurredAt)) }}</small>
                </span>
                <span class="acp-state" :class="{ closed: al.dispositionStatus === 'resolved' }">{{ alertState(al) }}</span>
              </button>
            </div>

            <div v-else class="acp-scroll">
              <WorkspaceState v-if="contextLoading" busy compact title="正在读取设备工况" />
              <WorkspaceState v-else-if="contextErrors.devices" error compact :title="contextErrors.devices" @action="refreshContextSources" />
              <p v-else-if="!contextDevices.length" class="acp-empty">
                {{ contextSearch.trim() ? '没有匹配的设备' : '暂无可分析的授权设备' }}
              </p>
              <button
                v-for="dev in contextLoading || contextErrors.devices ? [] : contextDevices"
                :key="dev.code"
                type="button"
                class="acp-option"
                @click="attachDeviceContext(dev)"
              >
                <i class="acp-dot" :class="dev.status" />
                <span class="acp-main">
                  <strong>{{ dev.name }}</strong>
                  <small class="mono">{{ dev.code }} · {{ statusText[dev.status] }} · {{ primaryReading(dev) }} · {{ formatTick(Date.parse(dev.updatedAt)) }}</small>
                </span>
              </button>
            </div>
          </template>

          <template v-else>
            <div class="acp-cmd-models">
              <div class="acp-cmd-head">
                <span>模型</span>
                <span v-if="availableModels.length > 1" class="acp-cmd-count mono">{{ availableModels.length }}</span>
              </div>
              <div class="acp-scroll acp-model-list" role="listbox" aria-label="选择分析模型">
                <button
                  v-for="item in availableModels"
                  :key="item.id"
                  type="button"
                  role="option"
                  class="acp-model-row"
                  :class="{ selected: selectedModelOption?.id === item.id }"
                  :disabled="modelSelectionDisabled"
                  :aria-selected="selectedModelOption?.id === item.id"
                  :title="item.subtitle"
                  @click="selectModel(item.id)"
                >
                  <span class="acp-model-name">{{ item.label }}</span>
                  <span class="acp-model-right">
                    <span v-if="modelTierTag(item)" class="acp-model-tier">{{ modelTierTag(item) }}</span>
                    <span class="acp-model-check-slot" aria-hidden="true">
                      <el-icon v-if="selectedModelOption?.id === item.id"><Check /></el-icon>
                    </span>
                  </span>
                </button>
              </div>
              <p v-if="availableModels.length === 1" class="acp-model-note">当前仅配置了一个可用模型</p>
            </div>

            <div class="acp-cmd-effort">
              <div class="acp-effort-head">
                <span>推理强度</span>
                <span class="acp-effort-hint">{{ activeEffortHint }}</span>
              </div>
              <template v-if="selectedModelSupportsThinking">
                <div
                  ref="effortTrackRef"
                  class="acp-effort-bar"
                  :class="{ dragging: effortDragPos !== null, disabled: modelSelectionDisabled }"
                  :style="{ '--bar-pct': `${effortBarPercent}%` }"
                  role="slider"
                  :tabindex="modelSelectionDisabled ? -1 : 0"
                  aria-label="推理强度"
                  :aria-valuemin="0"
                  :aria-valuemax="reasoningOptions.length - 1"
                  :aria-valuenow="reasoningIndex"
                  :aria-valuetext="`${modelEffortLabel}，${activeEffortHint}`"
                  @pointerdown="onEffortPointerDown"
                  @pointermove="onEffortPointerMove"
                  @pointerup="onEffortPointerUp"
                  @pointercancel="onEffortPointerCancel"
                  @keydown.left.prevent="stepReasoning(-1)"
                  @keydown.down.prevent="stepReasoning(-1)"
                  @keydown.right.prevent="stepReasoning(1)"
                  @keydown.up.prevent="stepReasoning(1)"
                  @keydown.home.prevent="setReasoning('low')"
                  @keydown.end.prevent="setReasoning('high')"
                >
                  <div class="acp-effort-rail" aria-hidden="true">
                    <div class="acp-effort-fill" />
                    <span
                      v-for="(_, idx) in reasoningOptions"
                      :key="idx"
                      class="acp-effort-tick"
                      :class="{ active: idx <= reasoningIndex }"
                      :style="{ left: `${idx * 50}%` }"
                    />
                    <span class="acp-effort-knob" />
                  </div>
                </div>
                <div class="acp-effort-labels">
                  <button
                    v-for="(mode, idx) in reasoningOptions"
                    :key="mode.value"
                    type="button"
                    class="acp-effort-stop"
                    :class="{ active: reasoningIndex === idx }"
                    :disabled="modelSelectionDisabled"
                    :aria-pressed="reasoningIndex === idx"
                    :title="mode.description"
                    @click="setReasoning(mode.value)"
                  >
                    {{ mode.shortLabel }}
                  </button>
                </div>
              </template>
              <p v-else class="acp-model-note">当前模型使用标准对话模式，无需调节推理强度</p>
            </div>
          </template>
        </div>
      </Transition>
    </Teleport>

    <!-- ==================== CONVERSATION CONTEXT MENU ==================== -->
    <Teleport to="body">
      <Transition name="agent-pop-down">
        <div
          v-if="historyMenu"
          ref="historyMenuElRef"
          class="history-context-menu"
          :style="historyMenu.style"
          role="menu"
          :aria-label="`对话操作：${historyMenu.item.title}`"
        >
          <button
            type="button"
            role="menuitem"
            class="hcm-item"
            @click="startRename(historyMenu.item)"
          >
            <el-icon><EditPen /></el-icon>
            <span>重命名</span>
          </button>
          <button
            type="button"
            role="menuitem"
            class="hcm-item"
            @click="archiveFromMenu(historyMenu.item)"
          >
            <el-icon><FolderOpened /></el-icon>
            <span>归档对话</span>
          </button>
          <div class="hcm-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            class="hcm-item danger"
            @click="purgeFromMenu(historyMenu.item)"
          >
            <el-icon><Delete /></el-icon>
            <span>永久删除</span>
          </button>
        </div>
      </Transition>
    </Teleport>

    <!-- ==================== ARCHIVE & TRASH DRAWER ==================== -->
    <el-drawer
      v-model="trashOpen"
      title="已归档与最近删除"
      size="min(500px, 100vw)"
      append-to-body
    >
      <div v-loading="trashLoading" class="trash-drawer-body">
        <p class="trash-caption">归档对话会保留完整记录，可随时恢复至历史列表，或点击红色按钮永久删除。</p>
        <el-alert v-if="trashError" :title="trashError" type="error" :closable="false" class="trash-alert">
          <el-button size="small" @click="loadTrash">重试</el-button>
        </el-alert>
        <div v-if="restoredNotice" class="trash-restored">
          <span>已恢复「{{ restoredNotice.title }}」</span>
          <button type="button" @click="openRestored(restoredNotice.id)">立即打开 →</button>
        </div>
        <p v-if="!trashLoading && !trashError && !deletedConversations.length" class="trash-empty">
          暂无已归档或已删除的对话记录
        </p>
        <div v-for="item in deletedConversations" :key="item.id" class="trash-item">
          <div class="trash-item-info">
            <strong :title="item.title">{{ item.title }}</strong>
            <p class="mono">{{ item.turnCount }} 轮对话 · {{ dateLabel(item.deletedAt || item.updatedAt) }}</p>
          </div>
          <div class="trash-actions">
            <el-button
              size="small"
              type="primary"
              plain
              :disabled="purging === item.id"
              :loading="restoring === item.id"
              @click="recoverConversation(item)"
            >
              恢复
            </el-button>
            <el-button
              size="small"
              type="danger"
              plain
              :disabled="restoring === item.id"
              :loading="purging === item.id"
              @click="confirmPurgeConversation(item, true)"
            >
              永久删除
            </el-button>
          </div>
        </div>
      </div>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { isAxiosError } from 'axios';
import 'element-plus/es/components/message-box/style/css';
import { useRoute, useRouter } from 'vue-router';
import {
  Aim,
  ArrowDown,
  ArrowLeft,
  Bottom,
  Check,
  Close,
  Search,
  Collection,
  Delete,
  EditPen,
  Expand,
  Fold,
  FolderOpened,
  Link,
  Loading,
  MoreFilled,
  Plus,
  Refresh,
  Top,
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
import { SubmissionTickets } from '../../api/thesis/agentSubmission';
import {
  agentError,
  resumeAgentTask,
  AgentStreamError,
  cancelAgentTask,
  createConversation,
  deleteConversation,
  getAgentStatus,
  getAgentTask,
  getConversation,
  getConversationMemory,
  getConversations,
  getDeletedConversations,
  permanentlyDeleteConversation,
  renameConversation,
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
import TrendPairPicker from './TrendPairPicker.vue';
import { analysisSuggestions, canReadOrders } from './agentSuggestions';
import { featuredMetric } from './metrics';
import { normalizeSearch } from './agentComposer';
import { alertState, formatDate, formatTick, formatValue, statusText } from './format';
import AgentMessage from './AgentMessage.vue';
import AgentMemoryPanel from './AgentMemoryPanel.vue';
import { composePrompt, filterHistory, promptLimit, type ComposerDraft, type ContextReference } from './agentComposer';
import { usePageReturn } from './usePageReturn';
import { citationTarget, promptParts } from './agentPresentation';
import AgentEvidencePanel from './AgentEvidencePanel.vue';
import WorkspaceState from './WorkspaceState.vue';

const route = useRoute();
const router = useRouter();
const previousPath = String(router.options.history.state.back || '').split('?')[0];
const returnLabel = previousPath.startsWith('/alerts') ? '返回告警'
  : previousPath === '/dataCenter' ? '返回趋势'
  : previousPath === '/operations' ? '返回运维协同'
  : previousPath.startsWith('/device/') ? '返回设备'
  : previousPath === '/replay' ? '返回回放' : '';
const wideMedia = window.matchMedia('(min-width: 1280px)');
const mobileMedia = window.matchMedia('(max-width: 900px)');
const dockedEvidence = ref(wideMedia.matches);
const mobileLayout = ref(mobileMedia.matches);
const sidebarOpen = ref(!mobileMedia.matches);

const conversations = ref<AgentConversation[]>([]);
const historyQuery = ref('');
const searchInput = ref<HTMLInputElement>();
const filteredHistory = computed(() => filterHistory(conversations.value, historyQuery.value));
function clearSearch() {
  historyQuery.value = '';
  searchInput.value?.focus();
}
const conversation = ref<AgentConversation>();
const turns = ref<AgentTask[]>([]);
const active = (task: AgentTask) => ['running', 'cancelling'].includes(task.status);
const currentTask = computed(() => turns.value.find(active));
const devices = ref<Device[]>([]);
const alerts = ref<Alert[]>([]);
const status = ref<AgentStatus>();
const selectedId = ref('');
const question = ref('');
const deviceCode = ref('');
const atBottom = ref(true);

const composerMenusRef = ref<HTMLElement>();
const settingsTriggerRef = ref<HTMLButtonElement>();
const effortTrackRef = ref<HTMLElement>();
const popoverElRef = ref<HTMLElement>();
type ComposerMenu = 'scope' | 'context' | 'reasoning';
const openComposerMenu = ref<ComposerMenu | null>(null);
const effortDragPos = ref<number | null>(null);
let effortDragging = false;
let effortDragMoved = false;
let effortDragStartX = 0;
const popoverDirection = ref<'up' | 'down'>('up');
const popoverStyle = ref<Record<string, string>>({});
const contextTab = ref<'alerts' | 'devices'>('alerts');
const contextLoading = ref(false);
const contextSearch = ref('');
const includeClosed = ref(false);
const comparing = ref(false);
const suggestedText = ref('');
const contextErrors = ref({ alerts: '', devices: '' });
const selectedModel = ref('');

const loading = ref(false);
const listLoading = ref(false);
const listError = ref('');
let listRequest = 0;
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
let restoringReading = false;
const previousReading = usePageReturn(() => {
  const viewport = messageViewport.value;
  const top = viewport?.getBoundingClientRect().top ?? 0;
  const first = Array.from(viewport?.querySelectorAll<HTMLElement>('.chat-turn') ?? [])
    .find(turn => turn.getBoundingClientRect().bottom > top);
  return {
    conversation: selectedId.value, task: first?.dataset.taskId,
    offset: first ? first.getBoundingClientRect().top - top : 0,
    panel: panelOpen.value ? panelTask.value?.id : undefined,
    tab: panelTab.value, reference: focusReference.value,
  };
});
// The same evidence can be cited in multiple sentences and across turns.
const citationOrigin = ref<HTMLElement>();
watch(citationOrigin, (link, previous) => {
  previous?.removeAttribute('data-reading');
  link?.setAttribute('data-reading', '');
});

function returnToText() {
  const link = citationOrigin.value;
  if (!link || !messageViewport.value?.contains(link)) return;
  link.focus({ preventScroll: true });
  link.scrollIntoView({ block: 'center', inline: 'nearest' });
}

// Index rendered citations while the evidence panel is open. E1 belongs
// to its own turn, whereas H1E1 can appear in several later answers.
const mentions = shallowRef(new Map<string, HTMLElement[]>());
const mentionLabels = computed(() => {
  const labels = new Map<string, string>();
  for (const [id, links] of mentions.value) {
    const current = citationOrigin.value ? links.indexOf(citationOrigin.value) + 1 : 0;
    if (links.length === 1) labels.set(id, '定位引用');
    else labels.set(id, current ? `下一处 · ${current}/${links.length}` : `定位引用 · ${links.length} 处`);
  }
  return labels;
});
watch(
  [
    panelOpen,
    panelLoading,
    panelError,
    dockedEvidence,
    () => panelTask.value?.id,
    () => currentTask.value?.id,
    () => turns.value.length,
    () => turns.value.map((item) => item.result?.length ?? 0).join(','),
  ],
  () => {
    const source = panelTask.value;
    const links = new Map<string, HTMLElement[]>();
    if (source && panelOpen.value && !panelLoading.value && !panelError.value) {
      for (const link of messageViewport.value?.querySelectorAll<HTMLElement>('.chat-markdown [data-evidence]') ?? []) {
        const raw = link.dataset.evidence!;
        const historical = raw.match(/^H(\d+)(E\d+)$/);
        if (historical ? Number(historical[1]) !== source.turn :
            link.closest<HTMLElement>('.chat-turn')?.dataset.taskId !== source.id) continue;
        const key = historical?.[2] ?? raw;
        const group = links.get(key) ?? [];
        group.push(link);
        links.set(key, group);
      }
    }
    mentions.value = links;
  },
  { flush: 'post' },
);

let flashTimer: ReturnType<typeof setTimeout> | undefined;
let flashedCitation: HTMLElement | undefined;

function locateMention(id: string) {
  const links = mentions.value.get(id)?.filter(link => link.isConnected);
  if (!links?.length) return;
  const current = citationOrigin.value ? links.indexOf(citationOrigin.value) : -1;
  const target = links[(current + 1) % links.length];
  if (!dockedEvidence.value) {
    panelOpen.value = false;
    void nextTick(() => {
      if (!target.isConnected || !messageViewport.value?.contains(target)) return;
      flashedCitation?.removeAttribute('data-reading-flash');
      clearTimeout(flashTimer);
      flashedCitation = target;
      target.setAttribute('data-reading-flash', '');
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
      flashTimer = setTimeout(() => {
        flashedCitation?.removeAttribute('data-reading-flash');
        flashedCitation = undefined;
      }, 2200);
    });
    return;
  }
  citationOrigin.value = target;
  returnToText();
}

const reasoningLevel = ref<ReasoningLevel>('medium');
const defaultReasoningOptions: { value: ReasoningLevel; shortLabel: string; description: string }[] = [
  { value: 'low', shortLabel: '轻度', description: '先给结论和必要依据' },
  { value: 'medium', shortLabel: '均衡', description: '核对关键证据，说明判断依据' },
  { value: 'high', shortLabel: '深入', description: '对照多种原因，核查反例和缺口' },
];
const reasoningOptions = computed(() => {
  const profiles = status.value?.reasoningProfiles;
  if (!profiles?.length) return defaultReasoningOptions;
  return defaultReasoningOptions.map((fallback) => {
    const remote = profiles.find((item) => item.value === fallback.value);
    return remote
      ? { ...fallback, description: remote.description }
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
      thinkingMode: status.value.supportsThinking ? 'effort' : 'none',
      isDefault: true,
    },
  ];
});

const selectedModelOption = computed(() =>
  availableModels.value.find((item) => item.id === selectedModel.value) ?? availableModels.value[0],
);
const modelSelectionDisabled = computed(() => !selectedModelOption.value || loading.value || sending.value || !!currentTask.value);

const selectedModelSupportsThinking = computed(() =>
  selectedModelOption.value ? selectedModelOption.value.supportsThinking : (status.value?.supportsThinking ?? true),
);

const reasoningIndex = computed(() => {
  const idx = reasoningOptions.value.findIndex((option) => option.value === reasoningLevel.value);
  return idx >= 0 ? idx : 1;
});
const modelEffortLabel = computed(() =>
  selectedModelSupportsThinking.value ? (reasoningOptions.value[reasoningIndex.value]?.shortLabel ?? '均衡') : '标准',
);
const activeEffortHint = computed(() => {
  if (!selectedModelSupportsThinking.value) return '标准对话';
  return reasoningOptions.value[reasoningIndex.value]?.description ?? '标准对话';
});
const effortBarPercent = computed(() => {
  const pos = effortDragPos.value !== null ? effortDragPos.value : reasoningIndex.value;
  return (pos / 2) * 100;
});

function modelTierTag(item: AgentModelOption): string {
  return item.isDefault ? '默认' : (item.supportsThinking ? '思考' : '标准');
}

const trashOpen = ref(false);
const deleting = ref('');
const purging = ref('');
const restoring = ref('');
const trashLoading = ref(false);
const trashError = ref('');
const deletedConversations = ref<AgentConversation[]>([]);
const restoredNotice = ref<AgentConversation>();

const historyMenuElRef = ref<HTMLElement>();
const historyMenu = ref<{ item: AgentConversation; style: Record<string, string> } | null>(null);
let historyMenuTriggerEl: HTMLElement | null = null;
const renamingId = ref('');
const renameDraft = ref('');
const renamingBusy = ref(false);
const renameInputRef = ref<HTMLInputElement | HTMLInputElement[] | null>(null);
let cancelRenameGuard = false;

const memoryOpen = ref(false);
const memoryLoading = ref(false);
const memoryError = ref('');
const memory = ref<ConversationMemory>();
const attachedContext = ref<ContextReference>();
const contextExpanded = ref(false);
watch(attachedContext, () => { contextExpanded.value = false; });
const outboundPrompt = computed(() => composePrompt(question.value, attachedContext.value));
const tooLong = computed(() => outboundPrompt.value.length > promptLimit);

let memoryController: AbortController | undefined;
const drafts = ref(new Map<string, ComposerDraft>());
let stopped = false;
const ready = ref(false);
const composerDisabled = computed(() => !ready.value || sending.value || loading.value);
const composerPlaceholder = computed(() => {
  if (!ready.value) return pageError.value ? '连接失败，请点击上方重试' : '正在连接分析服务…';
  if (currentTask.value) return '可以先写下一个问题，回复完成后再发送';
  if (turns.value.length) return '继续追问…';
  return generalMode.value ? '有什么可以帮你？' : '想了解哪台设备，或核对哪条告警？';
});
let selection = 0;
let streamVersion = 0;
let selectionController: AbortController | undefined;
let streamController: AbortController | undefined;
let panelController: AbortController | undefined;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let renderFrame = 0;

const accountName = computed(() => activeSession.value?.name || status.value?.username || '账号');
const generalMode = computed(() => hasPermission(permission.chat) && !hasPermission(permission.analysis));
const showWelcome = computed(() => !turns.value.length && !loading.value && !conversation.value?.readOnly);
const hasCompressedContext = computed(() => Boolean(turns.value[turns.value.length - 1]?.context?.archivedTurnCount));
const analysisDevices = computed(() => devices.value.filter((device) => deviceAllows(device, permission.analysis)));
const abnormalDevices = computed(() => analysisDevices.value.filter((device) => device.status !== 'normal'));
const contextDevices = computed(() => {
  const term = normalizeSearch(contextSearch.value);
  return analysisDevices.value.filter(d => normalizeSearch(d.name + d.code).includes(term))
    .sort((a, b) => Number(b.code === deviceCode.value) - Number(a.code === deviceCode.value));
});
const alertDevices = computed(() => new Set(hasPermission(permission.alarms)
  ? analysisDevices.value.filter(d => deviceAllows(d, permission.alarms)).map(d => d.code) : []));
const contextAlerts = computed(() => {
  const term = normalizeSearch(contextSearch.value);
  return alerts.value.filter(al => alertDevices.value.has(al.deviceCode)
    && (includeClosed.value || al.dispositionStatus !== 'resolved')
    && [al.id, al.title, al.deviceName, al.deviceCode].some(s => normalizeSearch(s).includes(term)))
    .sort((a, b) => Number(b.deviceCode === deviceCode.value) - Number(a.deviceCode === deviceCode.value)
      || Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
});

const scopePillLabel = computed(() => {
  if (!deviceCode.value) return '自动选择设备';
  const name =
    analysisDevices.value.find((device) => device.code === deviceCode.value)?.name ||
    devices.value.find((device) => device.code === deviceCode.value)?.name ||
    deviceCode.value;
  return '关注 ' + name;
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
  for (const item of filteredHistory.value.items) {
    const diff = todayIdx - shanghaiDayIndex(item.updatedAt);
    if (diff <= 0) buckets[0].items.push(item);
    else if (diff === 1) buckets[1].items.push(item);
    else if (diff <= 7) buckets[2].items.push(item);
    else buckets[3].items.push(item);
  }
  return buckets.filter((group) => group.items.length > 0);
});

const welcomeTitle = computed(() => {
  if (generalMode.value) return "有什么可以帮你？";
  const ctx = attachedContext.value;
  if (ctx?.alertId) return '核查告警';
  if (ctx?.kind === 'order') return '核对检修工单';
  if (ctx?.kind === 'trend') return ctx.pair ? '对比设备趋势' : '分析采样趋势';
  return deviceCode.value ? '分析设备工况' : '产线运行分析';
});
const comparableDevices = computed(() => analysisDevices.value.filter(d =>
  deviceAllows(d, permission.telemetry) && d.metrics.length));
const suggestions = computed(() => generalMode.value ? [] : analysisSuggestions(analysisDevices.value, deviceCode.value, attachedContext.value));
watch([deviceCode, attachedContext, showWelcome], () => { comparing.value = false; });

function primaryReading(device: Device): string {
  const metric = featuredMetric(device);
  if (!metric) return '';
  return metric.name + ' ' + formatValue(device.latest[metric.key]) + ' ' + metric.unit;
}

function triageDevice(device: Device) {
  const metricText = featuredMetric(device)?.name ?? '运行状态';
  const task = deviceAllows(device, permission.telemetry) ? '变化趋势，核对越限时间与排查建议' : '末次读数与阈值';
  void useSuggestion(`分析 ${device.name}（${device.code}）的${metricText}${task}。`, device.code);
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

// A dialog or request may finish after the account's permissions change.
function captureAccess() {
  const user = activeSession.value?.username;
  const revision = activeSession.value?.accessRevision;
  return () => !stopped && user === activeSession.value?.username && revision === activeSession.value?.accessRevision;
}

async function refreshContextSources() {
  if (contextLoading.value) return;
  const stillCurrent = captureAccess();
  contextLoading.value = true;
  contextErrors.value = { alerts: '', devices: '' };
  try {
    const [assets, alarmList] = await Promise.allSettled([
      getDevices(true),
      alertDevices.value.size ? getAlerts(true) : Promise.resolve([] as Alert[]),
    ]);
    if (!stillCurrent()) return;
    if (assets.status === 'fulfilled') {
      devices.value = assets.value;
    } else {
      contextErrors.value.devices = '设备工况读取失败';
    }
    if (alarmList.status === 'fulfilled' && assets.status === 'fulfilled') {
      alerts.value = alarmList.value;
    } else {
      contextErrors.value.alerts = assets.status === 'rejected' ? '设备权限核对失败' : '告警列表读取失败';
    }
  } finally {
    contextLoading.value = false;
  }
}

function toggleComposerMenu(kind: ComposerMenu, event: MouseEvent) {
  if (openComposerMenu.value === kind) {
    openComposerMenu.value = null;
    return;
  }
  effortDragPos.value = null;
  effortDragging = false;
  if (kind === 'context') {
    contextSearch.value = '';
    includeClosed.value = false;
    contextTab.value = alertDevices.value.size ? 'alerts' : 'devices';
    void refreshContextSources();
  }
  const trigger = event.currentTarget as HTMLElement | null;
  if (trigger) {
    const desiredWidth = kind === 'context' ? 404 : kind === 'reasoning' ? 304 : 304;
    const rect = trigger.getBoundingClientRect();
    const pad = 12;
    const gap = 8;
    const spaceAbove = rect.top - pad - gap;
    const spaceBelow = window.innerHeight - rect.bottom - pad - gap;
    const preferDown = kind === 'reasoning'
      ? spaceAbove < 320 && spaceBelow > spaceAbove
      : showWelcome.value ? spaceBelow >= 270 || spaceBelow > spaceAbove : spaceAbove < 280 && spaceBelow > spaceAbove;
    const clampedWidth = Math.min(desiredWidth, window.innerWidth - pad * 2);
    const anchorLeft = kind === 'reasoning' ? rect.right - clampedWidth : rect.left;
    const left = Math.max(pad, Math.min(anchorLeft, window.innerWidth - clampedWidth - pad));
    const availableHeight = Math.max(0, preferDown ? spaceBelow : spaceAbove);
    const maxHeight = `${Math.min(390, Math.floor(availableHeight))}px`;
    if (preferDown) {
      popoverDirection.value = 'down';
      popoverStyle.value = {
        top: `${Math.round(rect.bottom + gap)}px`,
        left: `${Math.round(left)}px`,
        width: `${Math.round(clampedWidth)}px`,
        maxHeight,
      };
    } else {
      popoverDirection.value = 'up';
      popoverStyle.value = {
        bottom: `${Math.round(window.innerHeight - rect.top + gap)}px`,
        left: `${Math.round(left)}px`,
        width: `${Math.round(clampedWidth)}px`,
        maxHeight,
      };
    }
  }
  openComposerMenu.value = kind;
  if (kind === 'reasoning' && event.detail === 0) {
    void nextTick(() => {
      popoverElRef.value?.querySelector<HTMLButtonElement>('.acp-model-row[aria-selected="true"]')?.focus({ preventScroll: true });
    });
  }
}

function selectModel(modelId: string) {
  if (modelSelectionDisabled.value || !availableModels.value.some((item) => item.id === modelId)) return;
  const same = selectedModel.value === modelId;
  selectedModel.value = modelId;
  if (status.value) {
    localStorage.setItem('industrial-model:' + status.value.username, modelId);
  }
  if (same) {
    openComposerMenu.value = null;
    settingsTriggerRef.value?.focus({ preventScroll: true });
  }
}

function stepReasoning(delta: number) {
  if (modelSelectionDisabled.value || !selectedModelSupportsThinking.value) return;
  const max = reasoningOptions.value.length - 1;
  const nextIdx = Math.max(0, Math.min(max, reasoningIndex.value + delta));
  const nextLevel = reasoningOptions.value[nextIdx]?.value;
  if (nextLevel) setReasoning(nextLevel);
}

function effortPosFromClientX(track: HTMLElement, clientX: number): number {
  const rect = track.getBoundingClientRect();
  const pad = 9;
  const innerW = Math.max(1, rect.width - pad * 2);
  const ratio = (clientX - (rect.left + pad)) / innerW;
  return Math.max(0, Math.min(2, ratio * 2));
}

function onEffortPointerDown(event: PointerEvent) {
  if (event.button !== 0 || modelSelectionDisabled.value || !selectedModelSupportsThinking.value) return;
  const track = effortTrackRef.value;
  if (!track) return;
  effortDragging = true;
  effortDragMoved = false;
  effortDragStartX = event.clientX;
  try {
    track.setPointerCapture(event.pointerId);
  } catch { /* synthetic or unsupported capture */ }
}

function onEffortPointerMove(event: PointerEvent) {
  if (!effortDragging) return;
  const track = effortTrackRef.value;
  if (!track) return;
  if (!effortDragMoved && Math.abs(event.clientX - effortDragStartX) < 3) return;
  effortDragMoved = true;
  const clamped = effortPosFromClientX(track, event.clientX);
  effortDragPos.value = clamped;
  const nearest = Math.round(clamped);
  const nextLevel = reasoningOptions.value[nearest]?.value;
  if (nextLevel && nextLevel !== reasoningLevel.value) setReasoning(nextLevel);
}

function onEffortPointerUp(event: PointerEvent) {
  if (!effortDragging) return;
  effortDragging = false;
  const track = effortTrackRef.value;
  if (track) {
    try {
      if (track.hasPointerCapture(event.pointerId)) track.releasePointerCapture(event.pointerId);
    } catch { /* ignore */ }
    const target = effortDragMoved ? (effortDragPos.value ?? reasoningIndex.value) : effortPosFromClientX(track, event.clientX);
    const nearest = Math.round(target);
    const nextLevel = reasoningOptions.value[nearest]?.value;
    if (nextLevel) setReasoning(nextLevel);
  }
  effortDragPos.value = null;
}

function onEffortPointerCancel() {
  effortDragging = false;
  effortDragMoved = false;
  effortDragPos.value = null;
}

// Only discard an untouched shortcut. Keep anything the user has edited.
function clearSuggestedQuestion() {
  if (suggestedText.value && question.value === suggestedText.value) question.value = '';
  suggestedText.value = '';
}

function removeContext() {
  clearSuggestedQuestion();
  attachedContext.value = undefined;
}

function attachAlertContext(alert: Alert) {
  const device = analysisDevices.value.find(d => d.code === alert.deviceCode);
  if (!device || !alertDevices.value.has(device.code)) return;
  clearSuggestedQuestion();
  const readingPart =
    alert.value !== undefined && Number.isFinite(alert.value)
      ? `读数 ${formatValue(alert.value)} ${alert.unit}，`
      : '';
  attachedContext.value = {
    deviceCode: alert.deviceCode,
    alertId: alert.id,
    label: `${alert.deviceCode} · ${formatTick(Date.parse(alert.occurredAt))}`,
    spec: `告警「${alert.title}」，${alert.deviceName} ${alert.deviceCode}，触发时刻 ${formatDate(alert.occurredAt)}，${readingPart}阈值 ${formatValue(alert.threshold)} ${alert.unit}｜告警编号 ${alert.id}`,
  };
  deviceCode.value = device.code;
  if (!question.value.trim()) {
    question.value = suggestedText.value = deviceAllows(device, permission.telemetry)
      ? '分析该越限告警的变化过程、关联设备影响及排查步骤。' : '根据这条告警和末次工况，列出待核查问题。';
  }
  openComposerMenu.value = null;
  void nextTick(() => composerInput.value?.focus());
}

function attachDeviceContext(device: Device) {
  if (!authorizedFocus(device.code)) return;
  clearSuggestedQuestion();
  const readings = device.metrics
    .filter((m) => Number.isFinite(device.latest[m.key]))
    .map((m) => `${m.name} ${formatValue(device.latest[m.key])} ${m.unit}`)
    .join('，');
  attachedContext.value = {
    deviceCode: device.code,
    label: `${device.code} · 末次工况`,
    spec: `设备 ${device.name}（${device.code}），末次工况时间 ${formatDate(device.updatedAt)}，状态：${statusText[device.status]}${readings ? `，末次观测：${readings}` : ''}`,
  };
  deviceCode.value = device.code;
  openComposerMenu.value = null;
  void nextTick(() => composerInput.value?.focus());
}

function selectDeviceScope(code: string) {
  if (code !== deviceCode.value) removeContext();
  deviceCode.value = code;
  openComposerMenu.value = null;
}

function closeOnOutside(event: PointerEvent) {
  if (!(event.target instanceof Node)) return;
  if (
    historyMenu.value &&
    !historyMenuElRef.value?.contains(event.target) &&
    !historyMenuTriggerEl?.contains(event.target)
  ) {
    historyMenu.value = null;
    historyMenuTriggerEl = null;
  }
  if (!openComposerMenu.value) return;
  if (
    composerMenusRef.value?.contains(event.target) ||
    popoverElRef.value?.contains(event.target)
  ) {
    return;
  }
  openComposerMenu.value = null;
}

function closePopoverOnResize() {
  if (openComposerMenu.value) openComposerMenu.value = null;
  if (historyMenu.value) historyMenu.value = null;
}

function closeOnEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (historyMenu.value) {
    historyMenu.value = null;
    return;
  }
  if (openComposerMenu.value) {
    if (openComposerMenu.value === 'reasoning') settingsTriggerRef.value?.focus();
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
  if (conversation.value?.readOnly || (!question.value.trim() && !attachedContext.value)) return;
  drafts.value.set(selectedId.value, {
    text: question.value, suggested: !!suggestedText.value && question.value === suggestedText.value,
    deviceCode: deviceCode.value, context: attachedContext.value,
  });
}

// Only inactive drafts are kept, in memory for this workbench instance.
function canUseContext(ctx: ContextReference) {
  if (ctx.pair && (ctx.pair.length !== 2 || ctx.pair[0] === ctx.pair[1] || ctx.deviceCode)) return false;
  return (ctx.pair ?? [ctx.deviceCode]).every(code => {
    const device = analysisDevices.value.find(d => d.code === code);
    return !!device && (!ctx.alertId || deviceAllows(device, permission.alarms))
      && (ctx.kind !== 'trend' || deviceAllows(device, permission.telemetry))
      && (ctx.kind !== 'order' || canReadOrders(device));
  });
}

function restoreDraft(id: string, defaultDevice?: string) {
  const draft = drafts.value.get(id);
  drafts.value.delete(id);
  question.value = draft?.text ?? '';
  deviceCode.value = authorizedFocus(draft?.deviceCode ?? defaultDevice);
  const context = draft?.context;
  suggestedText.value = draft?.suggested ? draft.text : '';
  attachedContext.value = context && canUseContext(context) ? context : undefined;
  if ((context && !attachedContext.value) || (draft?.deviceCode && !deviceCode.value)) clearSuggestedQuestion();
}

async function updateRoute(id: string) {
  if (stopped || route.path !== '/agent' || route.query.conversation === (id || undefined)) return;
  const query = { ...route.query };
  if (id) query.conversation = id;
  else delete query.conversation;
  await router.replace({ path: '/agent', query });
}

async function refreshList() {
  const stillCurrent = captureAccess();
  const request = ++listRequest;
  listError.value = '';
  listLoading.value = true;
  try {
    const list = await getConversations();
    if (request === listRequest && stillCurrent()) {
      conversations.value = list;
      const current = list.find((item) => item.id === selectedId.value);
      if (current && conversation.value?.id === current.id) conversation.value = current;
    }
  } catch {
    if (request === listRequest && stillCurrent()) {
      listError.value = conversations.value.length ? '刷新失败，仍显示上次列表' : '历史对话读取失败';
    }
  } finally {
    if (request === listRequest) listLoading.value = false;
  }
}

async function initialize() {
  ready.value = false;
  pageError.value = '';
  try {
    const [connection, assets] = await Promise.all([
      getAgentStatus(), hasPermission(permission.analysis) ? getDevices() : Promise.resolve([] as Device[]),
    ]);
    void getSession()
      .then(() => {
        void loadProfileAvatar().catch(() => {});
      })
      .catch(() => {});
    if (stopped) return;
    status.value = connection;
    devices.value = assets;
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
    ready.value = true;

    const presetPrompt = typeof route.query.prompt === 'string' ? route.query.prompt.trim() : '';
    const presetDevice = typeof route.query.device === 'string' ? route.query.device : '';
    const presetCtxLabel = typeof route.query.ctxLabel === 'string' ? route.query.ctxLabel.trim() : '';
    const presetCtxSpec = typeof route.query.ctxSpec === 'string' ? route.query.ctxSpec.trim() : '';
    const alertId = typeof route.query.alertId === 'string' ? route.query.alertId : undefined;
    if (!route.query.conversation && presetPrompt) {
      const draftOnly = route.query.draft === '1';
      const kind = route.query.origin === 'trend' ? 'trend' : route.query.origin === 'order' ? 'order' : 'device';
      const pair = Array.isArray(route.query.pair) ? route.query.pair.filter((v): v is string => !!v) : undefined;
      const ctx = presetCtxLabel && presetCtxSpec
        ? { label: presetCtxLabel, spec: presetCtxSpec, alertId, deviceCode: presetDevice, kind, pair } as ContextReference
        : undefined;
      if ((presetDevice && !authorizedFocus(presetDevice)) || (ctx && !canUseContext(ctx))) {
        await router.replace({ path: '/agent' });
        ElMessage.info('当前账号无法使用该工况，请重新选择。');
        return;
      }
      if (presetDevice || pair) deviceCode.value = presetDevice;
      attachedContext.value = ctx;
      question.value = presetPrompt;
      suggestedText.value = ctx ? presetPrompt : '';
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
      await selectConversation(routeId, false, previousReading);
    } else {
      await nextTick(() => composerInput.value?.focus());
    }
  } catch (error) {
    if (!stopped) pageError.value = agentError(error);
  }
}

async function selectConversation(id: string, navigate = true, reading?: typeof previousReading) {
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
  question.value = '';
  deviceCode.value = '';
  pageError.value = '';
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
    if (data.conversation.readOnly) drafts.value.delete(id);
    restoreDraft(id, data.conversation.deviceCode);
    turns.value = data.turns;
    loading.value = false;
    await nextTick();
    if (stopped || version !== selection) return;
    const running = turns.value.find(active);
    if (reading?.conversation === id && !data.conversation.readOnly) {
      const panel = turns.value.find(task => task.id === reading.panel);
      const viewport = messageViewport.value;
      const anchor = Array.from(viewport?.querySelectorAll<HTMLElement>('.chat-turn') ?? [])
        .find(node => node.dataset.taskId === reading.task);
      restoringReading = !!(anchor && viewport);
      if (panel) void inspect(panel, reading.tab, reading.reference);
      if (anchor && viewport) {
        await nextTick();
        restoringReading = false;
        if (stopped || version !== selection) return;
        viewport.scrollTop += anchor.getBoundingClientRect().top - viewport.getBoundingClientRect().top - reading.offset;
        onScroll();
        if (running) listen(running.id);
        return;
      }
    }
    // Start at the latest question when a saved answer spans more than one screen.
    const last = messageViewport.value?.querySelector<HTMLElement>('.chat-turn:last-child');
    if (!running && last && last.offsetHeight > (messageViewport.value?.clientHeight ?? 0)) {
      last.scrollIntoView({ block: 'start' });
      onScroll();
    } else {
      await scrollLatest();
    }
    if (running && !stopped && version === selection) listen(running.id);
  } catch (error) {
    if (controller.signal.aborted || stopped || version !== selection) return;
    if (isAxiosError(error) && [403,404].includes(error.response?.status ?? 0)) {
      newConversation();
      ElMessage.info('这条对话在当前账号下不可用，已返回新对话。');
      return;
    }
    pageError.value = agentError(error);
  } finally {
    if (version === selection) loading.value = false;
  }
}

function newConversation() {
  historyQuery.value = '';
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
  restoreDraft('', analysisDevices.value.length === 1 ? analysisDevices.value[0].code : '');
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

const tickets = new SubmissionTickets();
function listen(id: string, cursor = {lastId:0}) {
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
  }, cursor)
    .then(() => {
      if (stopped || controller.signal.aborted || version !== streamVersion) return;
      if (turns.value.some((item) => item.id === id && active(item))) throw new Error('消息连接已断开，正在恢复…');
      streamError.value = '';
      void refreshList();
    })
    .catch((error) => {
      if (stopped || controller.signal.aborted || version !== streamVersion) return;
      if (error instanceof AgentStreamError && [401,403,404].includes(error.status)) {
        const previousId = selectedId.value;
        newConversation();
        drafts.value.delete(previousId);
        conversations.value = conversations.value.filter(item => item.id !== previousId);
        panelTask.value = undefined;
        ElMessage.info('这条对话在当前账号下不可用，已返回新对话。');
        void getSession(true).catch(() => {});
        void refreshList();
        return;
      }
      streamError.value = agentError(error);
      reconnectTimer = setTimeout(() => listen(id, cursor), 2500);
    });
}

function resumeStream() {
  if (currentTask.value) listen(currentTask.value.id);
}

async function submit(retry?: AgentTask) {
  const text = retry?.prompt ?? question.value.trim();
  if (composerDisabled.value || currentTask.value || conversation.value?.readOnly || text.length < 2) return;
  const outboundText = retry?.prompt ?? outboundPrompt.value;
  if (outboundText.length > promptLimit) return;
  if (!retry && attachedContext.value && !canUseContext(attachedContext.value)) {
    sendError.value = '该工况已不可用，请移除后重新选择。';
    return;
  }
  if (!status.value) {
    sendError.value = '分析服务尚未连接成功，请稍候或点击上方重试。';
    return;
  }
  openComposerMenu.value = null;
  sending.value = true;
  sendError.value = '';
  const stillCurrent = captureAccess();
  try {
    if (!selectedId.value) {
      const created = await createConversation(deviceCode.value);
      if (!stillCurrent() || stopped) return;
      conversation.value = created;
      selectedId.value = created.id;
      await updateRoute(created.id);
    }
    const id=selectedId.value;
    const alert=retry ? retry.alertId : attachedContext.value?.alertId;
    const ticket=tickets.begin(id,[outboundText,reasoningLevel.value,deviceCode.value,selectedModel.value || undefined,alert,retry?.id]);
    const task = await sendConversationMessage(
      id,
      outboundText,
      reasoningLevel.value,
      deviceCode.value,
      selectedModel.value || undefined,
      alert, ticket,
    );
    tickets.finish(id,ticket);
    if (stopped || id!==selectedId.value || !stillCurrent()) return;
    upsert(task);
    if (!retry) {
      question.value = '';
      attachedContext.value = undefined;
    }
    atBottom.value = true;
    await scrollLatest();
    listen(task.id);
    void refreshList();
  } catch (error) {
    // A timeout can occur after the message transaction commits. Keep both
    // conversation and ticket so retrying cannot create a second task.
    if (stopped || !stillCurrent()) return;
    sendError.value = agentError(error);
  } finally {
    sending.value = false;
    void nextTick(() => composerInput.value?.focus());
  }
}

async function cancel() {
  if (!currentTask.value || cancelling.value) return;
  const version = selection;
  const id = currentTask.value.id;
  cancelling.value = true;
  try {
    const updated = await cancelAgentTask(id);
    if (!stopped && selection === version && currentTask.value?.id === id) upsert(updated);
  } catch (error) {
    if (!stopped && selection === version && currentTask.value?.id === id) sendError.value = agentError(error);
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

async function useSuggestion(prompt: string, scopedDevice?: string) {
  if (sending.value || currentTask.value || loading.value) return;
  const draft = question.value;
  const context = attachedContext.value;
  const replaceContext = !!context && scopedDevice !== undefined;
  if (replaceContext || (draft.trim() && draft !== prompt && draft !== suggestedText.value)) {
    const version = selection;
    const stillCurrent = captureAccess();
    try {
      await ElMessageBox.confirm(replaceContext ? '将替换当前文字和引用工况。' : '将替换已输入的问题。', '替换当前草稿？', {
        confirmButtonText: '替换草稿', cancelButtonText: '保留草稿',
      });
    } catch {
      composerInput.value?.focus();
      return;
    }
    if (!stillCurrent() || selection !== version || sending.value || currentTask.value ||
        draft !== question.value || context !== attachedContext.value) return;
  }
  if (scopedDevice !== undefined) {
    if (scopedDevice && !authorizedFocus(scopedDevice)) return;
    attachedContext.value = undefined;
    deviceCode.value = scopedDevice;
  }
  comparing.value = false;
  question.value = suggestedText.value = prompt;
  void nextTick(() => composerInput.value?.focus());
}

function setReasoning(value: ReasoningLevel) {
  if (!selectedModelSupportsThinking.value || currentTask.value || sending.value) return;
  reasoningLevel.value = value;
  if (status.value) localStorage.setItem('industrial-reasoning:' + status.value.username, value);
}

function placeHistoryMenu(item: AgentConversation, anchorX: number, anchorY: number) {
  const menuW = 168;
  const menuH = 128;
  const pad = 10;
  const left = Math.max(pad, Math.min(anchorX, window.innerWidth - menuW - pad));
  const top = Math.max(pad, Math.min(anchorY, window.innerHeight - menuH - pad));
  openComposerMenu.value = null;
  historyMenu.value = {
    item,
    style: { left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, width: `${menuW}px` },
  };
}

function openHistoryMenu(event: MouseEvent, item: AgentConversation) {
  if (renamingId.value === item.id || sending.value) return;
  historyMenuTriggerEl = null;
  placeHistoryMenu(item, event.clientX, event.clientY);
}

function openHistoryMenuFromButton(event: MouseEvent, item: AgentConversation) {
  if (historyMenu.value?.item.id === item.id) {
    historyMenu.value = null;
    historyMenuTriggerEl = null;
    return;
  }
  const el = event.currentTarget as HTMLElement | null;
  if (!el) return;
  historyMenuTriggerEl = el;
  const rect = el.getBoundingClientRect();
  placeHistoryMenu(item, rect.right + 6, rect.top);
}

async function startRename(item: AgentConversation) {
  historyMenu.value = null;
  cancelRenameGuard = false;
  renamingId.value = item.id;
  renameDraft.value = item.title;
  await nextTick();
  const raw = renameInputRef.value;
  const input = Array.isArray(raw) ? raw[0] : raw;
  input?.focus();
  input?.select();
}

function cancelRename() {
  cancelRenameGuard = true;
  renamingId.value = '';
  renameDraft.value = '';
}

async function commitRename(item: AgentConversation) {
  if (cancelRenameGuard) {
    cancelRenameGuard = false;
    return;
  }
  if (renamingId.value !== item.id || renamingBusy.value) return;
  const nextTitle = renameDraft.value.replace(/[\r\n\t]+/g, ' ').trim();
  if (!nextTitle || nextTitle === item.title) {
    renamingId.value = '';
    renameDraft.value = '';
    return;
  }
  renamingBusy.value = true;
  try {
    const updated = await renameConversation(item.id, nextTitle);
    conversations.value = conversations.value.map((row) =>
      row.id === item.id ? { ...row, title: updated.title } : row,
    );
    if (conversation.value?.id === item.id) {
      conversation.value = { ...conversation.value, title: updated.title };
    }
    renamingId.value = '';
    renameDraft.value = '';
  } catch (error) {
    pageError.value = agentError(error);
  } finally {
    renamingBusy.value = false;
  }
}

function archiveFromMenu(item: AgentConversation) {
  historyMenu.value = null;
  void removeConversation(item);
}

function purgeFromMenu(item: AgentConversation) {
  historyMenu.value = null;
  void confirmPurgeConversation(item, false);
}

async function removeConversation(item: AgentConversation) {
  const running = item.lastStatus === 'running' || item.lastStatus === 'cancelling';
  if (running) {
    try {
      await ElMessageBox.confirm('该对话正在分析中，归档后会自动停止当前任务，后续可在「归档与回收站」恢复。', '归档对话', {
        confirmButtonText: '归档',
        cancelButtonText: '取消',
        type: 'warning',
      });
    } catch {
      return;
    }
  }
  deleting.value = item.id;
  try {
    await deleteConversation(item.id);
    if (selectedId.value === item.id) newConversation();
    drafts.value.delete(item.id);
    await refreshList();
  } catch (error) {
    pageError.value = agentError(error);
  } finally {
    deleting.value = '';
  }
}

async function confirmPurgeConversation(item: AgentConversation, fromTrash: boolean) {
  try {
    await ElMessageBox.confirm(
      `将彻底删除「${item.title}」及其全部对话记录与过程证据，此操作不可恢复（已创建的工单与通报不受影响）。`,
      '永久删除对话',
      {
        confirmButtonText: '永久删除',
        cancelButtonText: '取消',
        type: 'error',
        confirmButtonClass: 'el-button--danger',
      },
    );
  } catch {
    return;
  }
  purging.value = item.id;
  try {
    await permanentlyDeleteConversation(item.id);
    if (fromTrash) {
      deletedConversations.value = deletedConversations.value.filter((row) => row.id !== item.id);
      if (restoredNotice.value?.id === item.id) restoredNotice.value = undefined;
    } else {
      if (selectedId.value === item.id) newConversation();
      await refreshList();
    }
    drafts.value.delete(item.id);
  } catch (error) {
    if (fromTrash) trashError.value = agentError(error);
    else pageError.value = agentError(error);
  } finally {
    purging.value = '';
  }
}

function openTrash() {
  trashOpen.value = true;
  void loadTrash();
}

async function loadTrash() {
  if (trashLoading.value) return;
  const stillCurrent = captureAccess();
  trashLoading.value = true;
  trashError.value = '';
  restoredNotice.value = undefined;
  try {
    const list = await getDeletedConversations();
    if (stillCurrent()) deletedConversations.value = list;
  } catch (error) {
    if (stillCurrent()) trashError.value = agentError(error);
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

async function resumeInterrupted(task:AgentTask) {
  if (currentTask.value || sending.value || !task.resumable) return;
  const version=selection;
  sending.value=true;
  sendError.value='';
  try {
    const resumed=await resumeAgentTask(task.id);
    if (stopped || version!==selection) return;
    upsert(resumed);
    listen(task.id);
  } catch (error) {
    if (!stopped && version===selection) sendError.value=agentError(error);
  } finally { sending.value=false; }
}

function retryQuestion(task: AgentTask) {
  if (!currentTask.value && !sending.value) {
    void submit(task);
  }
}

function jumpToTurn(event: Event) {
  const select = event.target as HTMLSelectElement;
  const target = messageViewport.value?.querySelectorAll<HTMLElement>('.chat-turn')[Number(select.value)];
  select.value = '';
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start' });
  onScroll();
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

async function inspect(task: AgentTask, tab: 'sources' | 'process', reference?: string, origin?: HTMLElement) {
  const requestedRef = reference || '';
  // Toggle off cleanly if clicking the same tab/reference button while docked panel is already showing it.
  if (
    panelOpen.value &&
    !panelError.value &&
    dockedEvidence.value &&
    panelTask.value?.id === task.id &&
    panelTab.value === tab &&
    focusReference.value === requestedRef &&
    !reference
  ) {
    panelOpen.value = false;
    return;
  }
  const { source, id } = citationTarget(turns.value, task, reference);
  citationOrigin.value = origin;
  focusReference.value = id;
  panelTab.value = tab;
  panelOpen.value = true;
  panelError.value = '';
  panelController?.abort();
  const controller = new AbortController();
  panelController = controller;
  if (!source) {
    panelLoading.value = false;
    panelTask.value = undefined;
    panelError.value = '未找到该引用对应的历史轮次';
    return;
  }
  panelTask.value = source;
  panelLoading.value = true;
  try {
    const full = await getAgentTask(source.id, controller.signal);
    if (!stopped && !controller.signal.aborted) {
      // Never replace a newer stream snapshot with an earlier detail response.
      if (panelTask.value !== source) return;
      if (active(source)) panelTask.value = full;
      else {
        if (dockedEvidence.value) preserveReadingPosition();
        upsert(full);
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) panelError.value = agentError(error);
  } finally {
    if (!controller.signal.aborted) panelLoading.value = false;
  }
}

function switchPanelTurn(turn: AgentTask) {
  if (panelTask.value?.id === turn.id && !panelError.value) return;
  void inspect(turn, panelTab.value);
}

function retryEvidence() {
  if (panelTask.value) void inspect(panelTask.value, panelTab.value, focusReference.value, citationOrigin.value);
}

// Preserve the line being read when docking changes the width of all preceding turns.
function preserveReadingPosition() {
  // Opening the restored panel and restoring the message anchor must not both scroll.
  if (restoringReading) return;
  const viewport = messageViewport.value;
  if (!viewport) return;
  const rect = viewport.getBoundingClientRect();
  const focused = document.activeElement;
  const anchor = focused && viewport.contains(focused) && focused.matches('a, button')
    ? focused
    : document.elementsFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 3)
        .find(el => viewport.contains(el) && el.matches('p, li, tr, h1, h2, h3, .user-message, .message-actions'));
  const before = anchor?.getBoundingClientRect().top;
  const follow = atBottom.value && !anchor;
  void nextTick(() => {
    if (viewport !== messageViewport.value) return;
    if (anchor?.isConnected && before !== undefined) {
      viewport.scrollTop += anchor.getBoundingClientRect().top - before;
    } else if (follow) {
      viewport.scrollTop = viewport.scrollHeight;
    }
    onScroll();
  });
}

watch(() => dockedEvidence.value && panelOpen.value, preserveReadingPosition);
watch(panelOpen, open => {
  if (!open) {
    citationOrigin.value = undefined;
    panelController?.abort();
    panelLoading.value = false;
    panelTask.value = undefined;
    focusReference.value = '';
  }
});

watch(
  () => route.query.conversation,
  (id) => {
    if (route.path !== '/agent' || !ready.value || sending.value) return;
    if (typeof id === 'string' && id !== selectedId.value) void selectConversation(id, false);
    else if (id === undefined && selectedId.value) newConversation();
  },
);

watch(() => activeSession.value?.username, (_, previous) => {
  if (!previous || stopped) return;
  selection++;
  haltStream();
  selectionController?.abort();
  panelController?.abort();
  memoryController?.abort();
  panelOpen.value = memoryOpen.value = trashOpen.value = false;
  historyMenu.value = null;
  restoredNotice.value = undefined;
  conversation.value = undefined;
  selectedId.value = '';
  turns.value = [];
  loading.value = false;
  deviceCode.value = '';
  question.value = '';
  historyQuery.value = '';
});

watch(
  [() => activeSession.value?.username, () => activeSession.value?.accessRevision],
  async ([username], [previous]) => {
    if (!previous || stopped) return;
    tickets.clear();
    drafts.value.clear();
    removeContext();
    openComposerMenu.value = null;
    const stillCurrent = captureAccess();
    alerts.value = [];
    devices.value = [];
    conversations.value = [];
    listError.value = '';
    deletedConversations.value = [];
    trashOpen.value = false;
    if (!username) return;
    try {
      const assets = hasPermission(permission.analysis) ? await getDevices(true) : [];
      if (!stillCurrent()) return;
      devices.value = assets;
      deviceCode.value = authorizedFocus(deviceCode.value);
    } catch {
      if (stillCurrent()) deviceCode.value = '';
    }
    if (stillCurrent()) await refreshList();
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
  clearTimeout(flashTimer);
  flashedCitation?.removeAttribute('data-reading-flash');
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
.acp-filters { display: flex; gap: 10px; align-items: center; margin: 2px 4px 6px; }
.acp-filters input[type=search] { min-width: 0; flex: 1; height: 32px; color: var(--ink); background: var(--surface);
  font-size: 13px; border-radius: 7px; border: 1px solid var(--border-strong); padding: 0 9px; }
.acp-filters input:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.acp-filters label { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); font-size: 12px; cursor: pointer; }
.acp-filters input[type=checkbox] { accent-color: var(--action); }
.acp-state { color: var(--accent); font-size: 12px; font-weight: 550; }
.acp-state.closed { color: var(--muted); }
.agent-composer-popover .acp-tabs {
  flex: none;
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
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
.agent-composer-popover.model-popover {
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--border-strong) 80%, transparent);
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(26px) saturate(1.4);
  -webkit-backdrop-filter: blur(26px) saturate(1.4);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.95),
    0 18px 44px rgba(15, 25, 40, 0.13),
    0 3px 10px rgba(15, 25, 40, 0.05);
}
html.dark .agent-composer-popover.model-popover {
  background: rgba(23, 33, 46, 0.92);
  border-color: rgba(74, 98, 126, 0.56);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 22px 54px rgba(4, 9, 16, 0.58);
}

/* Direct 1-click Antigravity/Codex Model List */
.acp-cmd-models {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  padding: 6px;
}
.acp-cmd-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 9px 5px;
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 580;
  letter-spacing: 0.02em;
}
.acp-cmd-count {
  font-size: 11px;
  opacity: 0.72;
}
.acp-model-list {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.acp-model-row {
  width: 100%;
  height: 36px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  font-family: inherit;
  font-size: 13px;
  font-weight: 530;
  text-align: left;
  cursor: pointer;
  transition: background-color 130ms ease, color 130ms ease;
}
.acp-model-row:hover:not(:disabled):not(.selected) {
  background: color-mix(in srgb, var(--ink) 4.5%, transparent);
}
html.dark .acp-model-row:hover:not(:disabled):not(.selected) {
  background: rgba(255, 255, 255, 0.06);
}
.acp-model-row.selected {
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}
.acp-model-row:disabled {
  opacity: 0.5;
  cursor: default;
}
.acp-model-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -2px;
}
.acp-model-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  letter-spacing: -0.01em;
}
.acp-model-right {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
.acp-model-tier {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--muted);
  letter-spacing: 0.01em;
}
.acp-model-row.selected .acp-model-tier {
  color: color-mix(in srgb, var(--accent) 78%, var(--muted));
}
.acp-model-check-slot {
  width: 14px;
  height: 14px;
  display: inline-grid;
  place-items: center;
  color: var(--accent);
  font-size: 13.5px;
}
.acp-model-note {
  margin: 0;
  padding: 5px 4px 2px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}

/* Effort Zone — Codex Precision Stepped Pull-Bar */
.acp-cmd-effort {
  flex: none;
  padding: 11px 12px 11px;
  border-top: 1px solid color-mix(in srgb, var(--border) 88%, transparent);
  background: color-mix(in srgb, var(--surface-raised) 58%, transparent);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
html.dark .acp-cmd-effort {
  background: rgba(11, 18, 28, 0.36);
}
.acp-effort-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  font-weight: 580;
  color: var(--muted);
}
.acp-effort-hint {
  font-weight: 480;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.acp-effort-bar {
  position: relative;
  height: 26px;
  padding: 0 9px;
  display: flex;
  align-items: center;
  touch-action: none;
  user-select: none;
  cursor: grab;
  border-radius: 7px;
}
.acp-effort-bar.dragging {
  cursor: grabbing;
}
.acp-effort-bar.disabled {
  opacity: 0.5;
  pointer-events: none;
}
.acp-effort-bar:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.acp-effort-rail {
  position: relative;
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ink) 11%, transparent);
}
html.dark .acp-effort-rail {
  background: rgba(255, 255, 255, 0.14);
}
.acp-effort-fill {
  position: absolute;
  inset: 0 auto 0 0;
  width: var(--bar-pct);
  border-radius: 999px;
  background: var(--active-grad);
  transition: width 210ms var(--ease-out);
}
.acp-effort-bar.dragging .acp-effort-fill {
  transition: none;
}
.acp-effort-tick {
  position: absolute;
  top: calc(100% + 4px);
  width: 1.5px;
  height: 4px;
  border-radius: 1px;
  transform: translateX(-50%);
  background: color-mix(in srgb, var(--muted) 38%, transparent);
  transition: background-color 160ms ease;
}
.acp-effort-tick.active {
  background: color-mix(in srgb, var(--accent) 68%, transparent);
}
.acp-effort-knob {
  position: absolute;
  top: 50%;
  left: var(--bar-pct);
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: #ffffff;
  border: 0.5px solid rgba(15, 25, 40, 0.18);
  box-shadow:
    0 1px 4px rgba(15, 25, 40, 0.22),
    0 0.5px 1px rgba(15, 25, 40, 0.12);
  transform: translate(-50%, -50%);
  transition: left 210ms var(--ease-out), transform 140ms var(--ease-out), box-shadow 140ms ease;
}
html.dark .acp-effort-knob {
  background: #f0f6ff;
  border-color: rgba(255, 255, 255, 0.36);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.52);
}
.acp-effort-bar:hover .acp-effort-knob {
  transform: translate(-50%, -50%) scale(1.08);
  box-shadow:
    0 0 0 4px color-mix(in srgb, var(--accent) 14%, transparent),
    0 2px 6px rgba(15, 25, 40, 0.22);
}
.acp-effort-bar.dragging .acp-effort-knob {
  transition: transform 140ms var(--ease-out), box-shadow 140ms ease;
  transform: translate(-50%, -50%) scale(1.13);
  box-shadow:
    0 0 0 5px color-mix(in srgb, var(--accent) 22%, transparent),
    0 2px 8px rgba(15, 25, 40, 0.26);
}
.acp-effort-labels {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin-top: 2px;
}
.acp-effort-stop {
  padding: 2px 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--muted);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: color 140ms ease;
}
.acp-effort-stop:first-child {
  text-align: left;
}
.acp-effort-stop:last-child {
  text-align: right;
}
.acp-effort-stop:hover:not(:disabled) {
  color: var(--ink);
}
.acp-effort-stop.active {
  color: var(--accent);
  font-weight: 620;
}
.acp-effort-stop:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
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
@media (prefers-reduced-motion: reduce) {
  .model-popover,
  .model-popover *,
  .history-context-menu {
    transition: none !important;
  }
}

/* Conversation Right-Click / Overflow Context Menu */
.history-context-menu {
  position: fixed;
  z-index: 2200;
  padding: 5px;
  border: 1px solid color-mix(in srgb, var(--border-strong) 82%, transparent);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(24px) saturate(1.4);
  -webkit-backdrop-filter: blur(24px) saturate(1.4);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.96),
    0 16px 38px rgba(15, 25, 40, 0.14),
    0 2px 8px rgba(15, 25, 40, 0.06);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
html.dark .history-context-menu {
  background: rgba(24, 35, 49, 0.94);
  border-color: rgba(74, 98, 126, 0.58);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.08),
    0 18px 44px rgba(4, 9, 16, 0.56);
}
.history-context-menu .hcm-item {
  width: 100%;
  height: 33px;
  padding: 0 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ink);
  font-family: inherit;
  font-size: 13px;
  font-weight: 520;
  display: flex;
  align-items: center;
  gap: 8px;
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease;
}
.history-context-menu .hcm-item:hover {
  background: color-mix(in srgb, var(--ink) 5.5%, transparent);
}
html.dark .history-context-menu .hcm-item:hover {
  background: rgba(255, 255, 255, 0.07);
}
.history-context-menu .hcm-item .el-icon {
  font-size: 14px;
  color: var(--muted);
}
.history-context-menu .hcm-item.danger {
  color: #dc2626;
}
.history-context-menu .hcm-item.danger .el-icon {
  color: #dc2626;
}
.history-context-menu .hcm-item.danger:hover {
  background: rgba(220, 38, 38, 0.1);
}
html.dark .history-context-menu .hcm-item.danger,
html.dark .history-context-menu .hcm-item.danger .el-icon {
  color: #ff5b57;
}
html.dark .history-context-menu .hcm-item.danger:hover {
  background: rgba(255, 91, 87, 0.14);
}
.history-context-menu .hcm-divider {
  height: 1px;
  margin: 3px 6px;
  background: var(--border);
}
</style>
