<template>
  <section class="admin-page governance-page" aria-label="系统管理" v-loading="loading" element-loading-text="正在读取权限配置" :aria-busy="loading">
    <header class="workspace-toolbar">
      <div class="workspace-tabs" role="group" aria-label="系统管理视图">
        <button
          v-for="item in navTabs"
          :key="item.key"
          type="button"
          :aria-pressed="tab === item.key"
          @click="tab = item.key"
        >
          <span>{{ item.label }}</span>
          <em class="mono">{{ item.badge }}</em>
        </button>
      </div>

      <div class="admin-toolbar">
        <el-input
          v-model.trim="keyword"
          clearable
          class="admin-search"
          :placeholder="searchPlaceholder"
          aria-label="筛选记录"
        >
          <template #prefix>
            <el-icon><Search /></el-icon>
          </template>
        </el-input>

        <button type="button" class="sys-btn" :disabled="loading" title="刷新权限数据" @click="load">
          <el-icon><Refresh /></el-icon>
          <span>刷新</span>
        </button>

        <button type="button" class="sys-btn primary" @click="openCreator">
          <el-icon><Plus /></el-icon>
          <span>{{ createLabel }}</span>
        </button>
      </div>
    </header>

    <LiveSamplingControl class="sampling-admin" />
    <div v-if="error" class="surface-sheet admin-error" role="alert">
      <span>{{ error }}</span>
      <button type="button" class="sys-btn" @click="load">重试</button>
    </div>

    <section v-if="pendingRequests.length || requestError" class="request-strip" aria-label="协查待办">
      <button v-if="pendingRequests.length" class="request-heading" type="button" :aria-expanded="requestsOpen" @click="requestsOpen = !requestsOpen">
        <strong>协查权限申请</strong>
        <span>{{ pendingRequests.length }} 项待审批</span>
        <el-icon :class="{ turned:requestsOpen }"><ArrowDown /></el-icon>
      </button>
      <p v-if="requestError" role="alert">{{ requestError }} <button type="button" @click="loadRequests">重试</button></p>
      <div v-if="requestsOpen" class="request-list">
        <article v-for="item in pendingRequests" :key="item.id">
          <div><strong>{{ item.requester }} 申请 {{ item.roleName || roleNameById(item.roleId ?? '') }}</strong>
            <small>{{ item.deviceCode ? deviceLabel(item.deviceCode, settings?.deviceNames[item.deviceCode]) : item.groupId ? groupLabel(item.groupId, item.groupName) : '产线范围' }} · #{{ item.id }}</small>
            <p>{{ item.reason }}</p>
          </div>
          <div class="request-actions">
            <el-button :disabled="!!reviewing" size="small" @click="reviewRequest(item.id, 'rejected')">拒绝</el-button>
            <el-button :loading="reviewing === item.id" :disabled="!!reviewing" size="small" type="primary" @click="reviewRequest(item.id, 'approved')">批准</el-button>
          </div>
        </article>
      </div>
    </section>
    <div v-if="settings && !error" class="admin-body">
      <Transition name="view-swap" mode="out-in">
        <!-- ==================== SUBVIEW 1: ACCOUNTS & MERGED GRANTS ==================== -->
        <div v-if="tab === 'users'" key="users" class="surface-sheet table-sheet">
          <div class="sheet-scroll">
            <table class="full-ledger">
              <thead>
                <tr>
                  <th scope="col" class="col-user">账号</th>
                  <th scope="col" class="col-state">状态</th>
                  <th scope="col" class="col-grants">角色与授权范围</th>
                  <th scope="col" class="col-cov num">设备覆盖</th>
                  <th scope="col" class="col-act num">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="user in pagedUsers" :key="user.username">
                <td class="col-user">
                  <div class="user-cell">
                    <span class="user-monogram">{{ user.name.slice(0, 1) }}</span>
                    <div>
                      <div class="user-title-line">
                        <strong>{{ user.name }}</strong>
                        <em v-if="activeSession?.username === user.username" class="self-tag">当前</em>
                      </div>
                      <span class="user-login mono">{{ user.username }}</span>
                    </div>
                  </div>
                </td>

                <td class="col-state">
                  <span class="state-signal" :class="userDotClass(user)">
                    <i aria-hidden="true" />
                    {{ userStateText(user) }}
                  </span>
                </td>

                <td class="col-grants">
                  <div v-if="groupedUserGrants(user).length" class="grant-pill-list">
                    <span
                      v-for="item in groupedUserGrants(user)"
                      :key="item.roleId"
                      class="grant-pill"
                      :class="{ 'is-platform': item.isPlatform }"
                    >
                      <b>{{ item.roleName }}</b>
                      <span>· {{ item.scopeSummary }}</span>
                    </span>
                  </div>
                  <span v-else class="muted-text">暂未分配角色与设备范围</span>
                </td>

                <td class="col-cov num mono">
                  <span class="compact-caption">覆盖设备</span>
                  <span
                    class="cov-num"
                    :class="{
                      'is-partial': coveredDeviceCount(user) > 0 && coveredDeviceCount(user) < totalDeviceCount && user.username === 'admin',
                    }"
                  >
                    {{ coveredDeviceCount(user) }} / {{ totalDeviceCount }} 台
                  </span>
                  <small v-if="ungrantedGroupHint(user)" class="cov-hint">未含 {{ ungrantedGroupHint(user) }}</small>
                </td>

                <td class="col-act num">
                  <div class="row-actions">
                    <button type="button" class="link-btn" @click="openEditUser(user)">配置授权</button>
                    <button
                      v-if="user.username !== 'admin'"
                      type="button"
                      class="link-btn muted"
                      @click="openPasswordReset(user.username)"
                    >
                      重置密码
                    </button>
                  </div>
                </td>
              </tr>
                <tr v-if="!filteredUsers.length">
                  <td colspan="5" class="empty-cell"><WorkspaceState title="没有匹配的账号记录" :filtered="!!keyword" @action="keyword = ''" /></td>
                </tr>
              </tbody>
            </table>
          </div>
          <footer v-if="filteredUsers.length > 10" class="table-footer" aria-label="账号分页栏">
            <span class="table-footer-meta mono" aria-live="polite">
              共 <strong>{{ filteredUsers.length }}</strong> 个账号 · 第 <strong>{{ userPage }}</strong> / <strong>{{ userTotalPages }}</strong> 页
            </span>
            <el-pagination
              v-model:current-page="userPage"
              v-model:page-size="userPageSize"
              :page-sizes="[10, 20, 50]"
              :pager-count="5"
              :total="filteredUsers.length"
              background
              layout="sizes, prev, pager, next"
              @size-change="userPage = 1"
            />
          </footer>
        </div>

        <!-- ==================== SUBVIEW 2: EQUAL-COLUMN ASSET GROUPS BOARD ==================== -->
        <div v-else-if="tab === 'groups'" key="groups" class="groups-wrap">
          <div class="groups-board">
            <article
              v-for="group in filteredGroups"
              :key="group.id"
              class="group-col"
              :class="{ 'is-ungranted': groupMembers(group.id).length > 0 && groupGrantUserCount(group.id) === 0 }"
            >
              <header class="group-col-head">
                <div class="group-col-title">
                  <div>
                    <h2>{{ group.name }}</h2>
                    <p>{{ groupGrantUserCount(group.id) }} 个账号已绑定此组</p>
                  </div>
                  <div class="group-head-right">
                    <span class="group-count mono">{{ groupMembers(group.id).length }} 台</span>
                  </div>
                </div>

                <p
                  v-if="groupMembers(group.id).length > 0 && groupGrantUserCount(group.id) === 0"
                  class="ungranted-banner"
                >
                  尚无账号绑定此组授权，组内设备在业务视图中将暂不可见
                </p>

                <div class="group-col-actions">
                  <button type="button" class="link-btn" @click="openEditGroup(group)">修改组名</button>
                  <button
                    type="button"
                    class="link-btn danger"
                    :disabled="groupUsage.has(group.id)"
                    :title="groupUsage.has(group.id) ? '请先迁出组内设备并解除关联账号授权' : '删除此空分组'"
                    @click="openDeleteGroup(group)"
                  >
                    删除空组
                  </button>
                </div>
              </header>

              <ul class="group-device-list">
                <li v-for="dev in groupMembers(group.id)" :key="dev.code" class="group-device-row">
                  <div class="dev-ident">
                    <strong>{{ settings.deviceNames[dev.code] ?? dev.code }}</strong>
                    <span class="mono dev-code-tag">{{ dev.code }}</span>
                  </div>

                  <el-select
                    class="dev-group-select"
                    size="small"
                    :model-value="dev.groupId"
                    :disabled="saving"
                    aria-label="调整设备所属分组"
                    @change="(targetId: string) => transferDevice(dev.code, targetId)"
                  >
                    <el-option v-for="g in groups" :key="g.id" :label="g.name" :value="g.id" />
                  </el-select>
                </li>
                <li v-if="!groupMembers(group.id).length" class="group-empty">当前分组暂无设备</li>
              </ul>

              <footer v-if="otherGroupDevices(group.id).length" class="group-col-foot">
                <el-select
                  model-value=""
                  placeholder="+ 从其他组调入设备…"
                  :disabled="saving"
                  @change="(code: string) => transferDevice(code, group.id)"
                >
                  <el-option
                    v-for="d in otherGroupDevices(group.id)"
                    :key="d.code"
                    :label="`${settings.deviceNames[d.code] ?? d.code}（现属 ${groupNameById(d.groupId)}）`"
                    :value="d.code"
                  />
                </el-select>
              </footer>
            </article>
          </div>
          <div v-if="!filteredGroups.length" class="surface-sheet empty-cell"><WorkspaceState title="没有匹配的设备分组" :filtered="!!keyword" @action="keyword = ''" /></div>
        </div>

        <div v-else key="roles" class="surface-sheet table-sheet">
          <div class="sheet-scroll">
            <table class="full-ledger role-ledger">
              <thead>
                <tr>
                  <th scope="col" class="role-column">角色</th>
                  <th scope="col">已开通权限</th>
                  <th scope="col" class="role-count">关联账号</th>
                  <th scope="col" class="role-actions">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="role in pagedRoles" :key="role.id">
                <td>
                  <div class="role-title-cell">
                    <strong>{{ role.name }}</strong>
                    <em v-if="role.builtIn" class="builtin-tag">内置</em>
                    <em v-if="role.id === 'basic_user'" class="builtin-tag">注册默认</em>
                  </div>
                </td>
                <td class="role-scope-summary">
                  <span v-for="item in roleSummary(role)" :key="item.title">{{ item.title }} · {{ item.count }} 项</span>
                  <span v-if="!role.permissions.length" class="muted-text">未选权限</span>
                </td>
                <td class="role-count mono"><span class="compact-caption">关联账号</span>{{ roleUsers.get(role.id) ?? 0 }}</td>
                <td class="role-actions">
                  <div v-if="role.id !== 'administrator' && role.id !== 'basic_user'" class="row-actions">
                    <button type="button" class="link-btn" @click="openEditRole(role)">配置权限</button>
                    <button v-if="!role.builtIn" type="button" class="link-btn danger"
                      :disabled="!!roleUsers.get(role.id)"
                      :title="roleUsers.get(role.id) ? '请先移除引用该角色的账号授权' : '删除角色'"
                      @click="openDeleteRole(role)">删除</button>
                  </div>
                  <span v-else class="muted-text">内置锁定</span>
                </td>
              </tr>
                <tr v-if="!filteredRoles.length">
                  <td colspan="4" class="empty-cell"><WorkspaceState title="没有匹配的角色记录" :filtered="!!keyword" @action="keyword = ''" /></td>
                </tr>
              </tbody>
            </table>
          </div>
          <footer v-if="filteredRoles.length > 10" class="table-footer" aria-label="角色分页栏">
            <span class="table-footer-meta mono" aria-live="polite">
              共 <strong>{{ filteredRoles.length }}</strong> 个角色 · 第 <strong>{{ rolePage }}</strong> / <strong>{{ roleTotalPages }}</strong> 页
            </span>
            <el-pagination
              v-model:current-page="rolePage"
              v-model:page-size="rolePageSize"
              :page-sizes="[10, 20, 50]"
              :pager-count="5"
              :total="filteredRoles.length"
              background
              layout="sizes, prev, pager, next"
              @size-change="rolePage = 1"
            />
          </footer>
        </div>
      </Transition>
    </div>

    <!-- Drawer for Editing User Grants / Creating Entities / Password Reset -->
    <el-drawer
      v-model="drawerOpen"
      :title="drawerTitle"
      :size="modal?.kind === 'user' || modal?.kind === 'role' ? 'min(620px, 100vw)' : 'min(460px, 100vw)'"
      :close-on-click-modal="!saving"
      :close-on-press-escape="!saving"
      :show-close="!saving"
      @closed="clearModal"
    >
      <form v-if="modal" id="access-editor" class="drawer-form" @submit.prevent="submitModal">

        <!-- Edit or Create User & Scoped Grants -->
        <template v-if="modal.kind === 'user'">
          <div class="drawer-two-col">
            <div class="field-item">
              <label for="u-username">登录账号</label>
              <el-input
                id="u-username"
                v-model.trim="modal.username"
                :disabled="!modal.create"
                placeholder="如 op_flue"
                autocomplete="off"
              />
            </div>
            <div class="field-item">
              <label for="u-fullname">显示姓名</label>
              <el-input id="u-fullname" v-model.trim="modal.name" maxlength="50" placeholder="请输入姓名" />
            </div>
          </div>

          <div v-if="modal.create" class="field-item">
            <label for="u-pwd">初始登录密码（6–72 位）</label>
            <el-input
              id="u-pwd"
              v-model="modal.password"
              type="password"
              show-password
              placeholder="设置初始密码"
              autocomplete="new-password"
            />
          </div>

          <div v-else class="switch-row">
            <span>账号登录权限</span>
            <el-switch
              v-model="modal.enabled"
              :disabled="modal.username === 'admin'"
              aria-label="允许账号登录"
              :active-text="modal.enabled ? '允许登录' : ''"
              :inactive-text="modal.enabled ? '' : '已停用'"
            />
          </div>

          <div class="drawer-section">
            <div class="drawer-sec-head">
              <div>
                <strong>角色与设备范围</strong>
                <small>同一设备的权限合并生效。</small>
              </div>
              <button
                type="button"
                class="sys-btn compact-btn"
                @click="modal.entries.push({ roleId: '', scope: '' })"
              >
                <el-icon><Plus /></el-icon>添加授权
              </button>
            </div>

            <div class="drawer-grant-list">
              <div v-if="modal.username === 'admin'" class="fixed-admin-row">
                <span><strong>系统管理员</strong> · 全平台</span>
                <small>固定保留</small>
              </div>

              <div
                v-for="(entry, idx) in modal.entries"
                :key="idx"
                class="drawer-grant-item"
                :class="{ 'is-dup': modalDuplicateSet.has(idx) }"
              >
                <el-select v-model="entry.roleId" :aria-label="'第 ' + (idx + 1) + ' 条授权角色'" placeholder="选择角色" @change="fitGrantScope(entry)">
                  <el-option v-for="r in assignableRoles" :key="r.id" :label="r.name" :value="r.id" />
                </el-select>

                <div v-if="entry.scope === 'platform'" class="scope-note">全平台</div>
                <el-select v-else v-model="entry.scope" filterable :aria-label="'第 ' + (idx + 1) + ' 条授权范围'" placeholder="选择生效范围" :disabled="!entry.roleId">
                  <el-option-group label="按设备组授权">
                    <el-option v-for="g in groups" :key="g.id" :label="`${g.name}（${groupMembers(g.id).length} 台）`" :value="'g:' + g.id" />
                  </el-option-group>
                  <el-option-group label="按单台设备授权">
                    <el-option
                      v-for="d in settings?.devices ?? []"
                      :key="d.code"
                      :label="`${settings?.deviceNames[d.code] ?? d.code}（${d.code}）`"
                      :value="'d:' + d.code"
                    />
                  </el-option-group>
                </el-select>

                <button type="button" class="link-btn danger" @click="modal.entries.splice(idx, 1)">移除</button>
              </div>

              <p v-if="!modal.entries.length && modal.username !== 'admin'" class="muted-text">
                暂未绑定业务设备范围，点击「添加授权」分配权限。
              </p>
            </div>

            <p v-if="modalDuplicateSet.size" class="dup-msg" role="status">
              存在重复的「角色 + 范围」组合，请移除重复项。
            </p>
          </div>

          <div class="drawer-section">
            <div class="drawer-sec-head">
              <div>
                <strong>授权预览</strong>
                <small>按当前配置计算，保存后生效。</small>
              </div>
            </div>
            <p v-if="!modal.enabled" class="scope-note">账号停用后无法访问工作台和 AI。</p>
            <details v-if="draftPreview && modal.enabled" class="preview-pages">
              <summary>工作台入口 · {{ draftPages.length }} 项</summary>
              <p class="role-entry-preview">{{ draftPages.join(" · ") || "无工作台入口" }}</p>
            </details>
            <p v-if="removedPages.length" class="scope-note">将隐藏 {{ removedPages.join("、") }}。</p>
            <dl class="scope-summary">
              <div><dt>覆盖设备</dt><dd>{{ devicePreview.length }} 台</dd></div>
              <div><dt>可用 AI 分析</dt><dd>{{ devicePreview.filter((device) => device.analysis).length }} 台</dd></div>
              <div><dt>AI 可读历史采样</dt><dd>{{ devicePreview.filter((device) => device.analysis && device.telemetry).length }} 台</dd></div>
            </dl>
            <p v-if="!devicePreview.length" class="scope-note">尚未覆盖设备。</p>
            <ul v-else class="scope-device-list" aria-label="逐台设备的授权预览">
              <li v-for="device in devicePreview" :key="device.code">
                <details>
                  <summary>
                    <span class="scope-device">
                      <strong>{{ device.name }}</strong>
                      <span>{{ device.workorderAccess }}</span>
                      <span>{{ device.analysis ? (device.telemetry ? "AI 可查历史" : "AI 无历史读权") : "无 AI 权限" }}</span>
                    </span>
                    <el-icon><ArrowDown /></el-icon>
                  </summary>
                  <div class="device-sources">
                    <p>授权来源　{{ device.sources.join('、') }}</p>
                    <p v-if="device.workorderManagers.length">工单管理　{{ device.workorderManagers.join('、') }}</p>
                    <p>{{ device.telemetry ? "可读历史采样" : "无历史采样权限" }} · {{ device.alarms ? "可读告警记录" : "无告警查看权限" }}</p>
                  </div>
                </details>
              </li>
            </ul>
            <p v-if="modal.enabled && uncoveredGroups.length" class="scope-note">
              整组未授权：{{ uncoveredGroups.join('、') }}。
            </p>
            <details v-if="modal.enabled && draftPreview" class="scope-crypto">
              <summary>密文能力预览 · 当前权限版本 {{ draftPreview.revision }}</summary>
              <div class="scope-crypto-details" v-for="(actor, key) in draftPreview.actors" :key="key">
                <strong>{{ actorLabels[key] ?? key }}</strong>
                <p>{{ actor.resources.length ? actor.resources.map(productText).join("、") : "没有可读取的在线密文" }}</p>
                <p v-if="removedResources(key).length">将失去 {{ removedResources(key).join("、") }} 的读取权。</p>
                <p v-for="chapter in actor.locked" :key="chapter.title">{{ chapter.title }} · 缺少 {{ chapter.missing.join("、") }} 的访问条件</p>
                <details>
                  <summary>查看派生属性</summary>
                  <ul><li v-for="attribute in actor.attributes" :key="attribute"><code>{{ attribute }}</code></li></ul>
                </details>
              </div>
            </details>
            <p v-if="previewError" class="scope-note" role="alert">{{ previewError }}</p>
          </div>
        </template>

        <!-- Create or Rename Group -->
        <template v-else-if="modal.kind === 'group'">
          <div class="field-item">
            <label for="g-name">分组名称</label>
            <el-input id="g-name" v-model.trim="modal.name" maxlength="50" placeholder="如：精轧检化验组" />
          </div>
          <div class="field-item">
            <label for="g-id">分组编码</label>
            <el-input id="g-id" v-model.trim="modal.id" :disabled="!modal.create" placeholder="如：hsm1-inspection" />
            <small v-if="modal.create" class="field-hint">2–40 位小写字母开头；新建后可在「账号授权」中绑定给账号</small>
          </div>
        </template>

        <!-- Create or Rename Role -->
        <template v-else-if="modal.kind === 'role'">
          <div class="drawer-two-col">
            <div class="field-item">
              <label for="r-name">角色名称</label>
              <el-input id="r-name" v-model.trim="modal.name" maxlength="50" placeholder="如：烟气只读巡检" />
            </div>
            <div class="field-item">
              <label for="r-id">角色编码</label>
              <el-input id="r-id" v-model.trim="modal.id" :disabled="!modal.create" placeholder="如：flue_reader" />
            </div>
          </div>
          <div class="field-item">
            <label for="r-scope">角色生效范围</label>
            <el-select id="r-scope" v-model="modal.scope" :disabled="!modal.create" @change="modal.permissions = []">
              <el-option label="设备组 / 单台设备" value="device" />
              <el-option label="平台级" value="platform" />
            </el-select>
          </div>
          <p v-if="modal.scope === 'device'" class="scope-note">
            角色决定可以执行的操作，账号授权决定适用设备。同一设备上的多个角色权限会合并。
          </p>
          <details class="preview-pages">
            <summary>工作台入口 · {{ roleEntryPreview.length }} 项</summary>
            <p class="role-entry-preview">{{ roleEntryPreview.join(" · ") || "未开启工作台入口" }}</p>
          </details>
          <div class="role-sections">
            <details v-for="section in rolePermissionSections" :key="section.title" class="role-permission-section"
              :open="rolePermissionSections.length === 1">
              <summary class="role-permission-head">
                <strong>{{ section.title }}</strong>
                <span>已开启 {{ section.selected }} / {{ section.items.length }}</span>
                <el-icon><ArrowDown /></el-icon>
              </summary>
              <div v-if="section.items.length > 1" class="role-selection">
                <button type="button" class="link-btn" :disabled="!section.canAdd"
                  @click="setPermissionGroup(section.items.map(cap => cap.id), true)">开启常规项</button>
                <button type="button" class="link-btn muted" :disabled="!section.selected"
                  @click="setPermissionGroup(section.items.map(cap => cap.id), false)">清空本组</button>
              </div>
              <div v-for="cap in section.items" :key="cap.id" class="drawer-cap-row">
                <div>
                  <strong>{{ permissionDisplay(cap).name }}<span v-if="explicitActions.has(cap.id)" class="manual-permission">需单独开启</span></strong>
                  <small>{{ permissionDisplay(cap).description }}</small>
                </div>
                <el-switch
                  :model-value="modal.permissions.includes(cap.id)"
                  :aria-label="permissionDisplay(cap).name"
                  @change="setRolePermission(cap.id, Boolean($event))"
                />
              </div>
            </details>
          </div>
        </template>

        <template v-else-if="modal.kind === 'reset-password'">
          <p class="drawer-notice">
            为 <strong>{{ modal.username }}</strong> 设置新的登录密码。密码立即生效，旧会话会失效。
          </p>
          <div class="field-item">
            <label for="reset-pwd">新密码</label>
            <el-input id="reset-pwd" v-model="modal.password" type="password" show-password autocomplete="new-password" />
          </div>
        </template>

        <!-- Delete Confirmation -->
        <template v-else-if="modal.kind === 'delete-role' || modal.kind === 'delete-group'">
          <p class="drawer-notice">
            确认永久删除{{ modal.kind === "delete-role" ? "角色" : "空分组" }}
            <strong>「{{ modal.name }}」</strong>吗？
          </p>
        </template>

      </form>
      <template #footer>
        <p v-if="modalError" role="alert" class="drawer-feedback">{{ modalError }}</p>
        <footer v-if="modal" class="drawer-actions">
          <button type="button" class="sys-btn" :disabled="saving" @click="drawerOpen = false">取消</button>
          <button
            type="submit" form="access-editor"
            class="sys-btn"
            :class="modal.kind.startsWith('delete-') ? 'danger-solid' : 'primary'"
            :disabled="saving || modalDuplicateSet.size > 0"
          >
            {{ saving ? "处理中…" : modalSubmitLabel }}
          </button>
        </footer>
      </template>
    </el-drawer>
  </section>
</template>

<script setup lang="ts">
import WorkspaceState from "./WorkspaceState.vue";
import { productText } from "../../utils/productText";
import { ArrowDown, Plus, Refresh, Search } from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { deviceLabel, groupLabel, roleLabel } from "./displayLabels";
import LiveSamplingControl from "./LiveSamplingControl.vue";
import { getBusinessRecords, reviewAccessRequest, type BusinessRecord } from "../../api/thesis/actions";
import {
  activeSession,
  deleteAccessGroup,
  deleteAccessRole,
  errorMessage,
  getAccessSettings,
  getSession,
  moveAccessDevice,
  pagePermission,
  permission,
  previewAccess,
  resetAccessPassword,
  saveAccessGroup,
  saveAccessRole,
  saveAccessUser,
} from "../../api/thesis";
import type { AccessDraftPreview, AccessRole, AccessSettings, AccessUser, RoleGrant } from "../../api/thesis";

type TabKey = "users" | "groups" | "roles";
type GrantEntry = { roleId: string; scope: string };

interface MergedRoleGrant {
  roleId: string;
  roleName: string;
  isPlatform: boolean;
  scopeSummary: string;
}

type ModalState =
  | { kind: "user"; create: boolean; username: string; name: string; enabled: boolean; password: string; entries: GrantEntry[] }
  | { kind: "group"; create: boolean; id: string; name: string }
  | { kind: "role"; create: boolean; id: string; name: string; scope: "device" | "platform"; permissions: string[]; builtIn?: boolean }
  | { kind: "reset-password"; username: string; password: string }
  | { kind: "delete-role"; id: string; name: string }
  | { kind: "delete-group"; id: string; name: string };

const idPattern = /^[a-z][a-z0-9_-]{1,39}$/;

const tab = ref<TabKey>("users");
const keyword = ref("");
const userPage = ref(1);
const userPageSize = ref(10);
const rolePage = ref(1);
const rolePageSize = ref(10);
const settings = ref<AccessSettings>();
const pendingRequests = ref<BusinessRecord[]>([]);
const requestsOpen = ref(false);
const requestError = ref("");
const reviewing = ref("");
async function loadRequests() {
  requestError.value="";
  try {pendingRequests.value=(await getBusinessRecords("access-requests")).filter(item=>item.status==="pending");}
  catch (cause) {requestError.value=errorMessage(cause);}
}
async function reviewRequest(id:string,decision:"approved"|"rejected") {
  if (reviewing.value) return;
  reviewing.value=id;
  requestError.value="";
  try {
    await reviewAccessRequest(id,decision);
    pendingRequests.value=pendingRequests.value.filter(item=>item.id!==id);
    await refreshAll();
  } catch (cause) {requestError.value=errorMessage(cause);}
  finally {reviewing.value="";}
}

const loading = ref(false);
const saving = ref(false);
const error = ref("");


const drawerOpen = ref(false);
const modal = ref<ModalState>();
const modalError = ref("");

const groups = computed(() => settings.value?.groups ?? []);
const totalDeviceCount = computed(() => settings.value?.devices.length ?? 0);
const permissionCopy: Record<string, { name: string; short: string; description: string }> = {
  [permission.assets]: {
    name: "设备查看",
    short: "设备查看",
    description: "按授权范围查看设备信息，页面入口由相应的页面权限控制。",
  },
  [permission.telemetry]: {
    name: "历史数据与回放",
    short: "历史数据",
    description: "允许读取授权设备的历史采样。解密时还需满足对应资料的访问策略。",
  },
  [permission.alarms]: {
    name: "告警查看",
    short: "告警查看",
    description: "查看越限告警列表、异常详情与大屏告警提示。",
  },
  [permission.workorderRead]: {
    name: "查看工单", short: "查看工单", description: "查看授权设备的检修工单，不含创建和处理操作。",
  },
  [permission.workorders]: {
    name: "创建与流转工单", short: "工单管理", description: "查看、创建和处理授权设备的工单。完成工单后，关联告警需单独核实关闭。",
  },
  [permission.analysis]: {
    name: "AI 智能分析",
    short: "AI 分析",
    description: "使用 AI 助手对话，仅分析该角色获授权的设备。读取历史数值还需同一设备的历史采样权限。",
  },
  [permission.knowledge]: {
    name: "基础操作手册",
    short: "基础手册",
    description: "允许 AI 查阅设备日常点检与标准操作指南。",
  },
  [permission.knowledgeL2]: {
    name: "故障排查手册",
    short: "故障手册",
    description: "允许 AI 查阅联锁与故障排查手册。加密数值章节还需同一设备的历史采样权限。",
  },
  [permission.knowledgeL3]: {
    name: "内部工艺资料",
    short: "工艺资料",
    description: "允许 AI 查阅授权设备的内部工艺与事故复盘资料。",
  },

};
function permissionDisplay(cap: { id: string; name: string; description: string }) {
  return permissionCopy[cap.id] ?? { name: cap.name, short: cap.name, description: cap.description };
}
const assignableRoles = computed(() => settings.value?.roles.filter((r) => r.id !== "administrator") ?? []);
const sections = [
  { title: "基础功能", ids: [permission.linePreview, permission.chat, permission.ownAccessRequest] },
  { title: "生产监控", ids: [permission.overview, permission.board, permission.devices, permission.trends, permission.replay] },
  { title: "现场运维", ids: [permission.alarms, permission.alarmClose, permission.workorderRead, permission.workorders, permission.noticeRead, permission.noticePublish, permission.accessRequest] },
  { title: "AI 分析", ids: [permission.analysis] },
  { title: "规程资料", ids: [permission.knowledge, permission.knowledgeL2, permission.knowledgeL3] },
  { title: "安全与治理", ids: [permission.security, permission.sandbox, permission.audit, permission.auditExport, permission.manage] },
];
const explicitActions = new Set<string>([permission.alarmClose, permission.workorders, permission.noticePublish, permission.accessRequest,
  permission.sandbox, permission.auditExport, permission.manage]);
const operationsIds = new Set<string>([permission.workorderRead, permission.workorders, permission.noticeRead, permission.noticePublish, permission.accessRequest, permission.ownAccessRequest]);
const rolePermissionSections = computed(() => {
  const draft = modal.value;
  if (draft?.kind !== "role") return [];
  const visible = settings.value?.permissions.filter((item) => item.scope === draft.scope) ?? [];
  return sections.map(({ title, ids }) => {
    const items = ids.flatMap((id) => visible.filter((cap) => cap.id === id));
    return {
      title, items,
      selected: items.filter(cap => draft.permissions.includes(cap.id)).length,
      canAdd: items.some(cap => !explicitActions.has(cap.id) && !draft.permissions.includes(cap.id)),
    };
  }).filter(section => section.items.length);
});
function roleSummary(role: AccessRole) {
  return sections.map(({ title, ids }) => ({
    title,
    count: ids.filter((id) => role.permissions.includes(id)).length,
  })).filter((item) => item.count);
}
function fitGrantScope(entry: GrantEntry) {
  const role = assignableRoles.value.find((item) => item.id === entry.roleId);
  if (role?.scope === "platform") entry.scope = "platform";
  else if (entry.scope === "platform") entry.scope = "";
}
function toGrant({ roleId, scope }: GrantEntry): RoleGrant {
  if (scope.startsWith("g:")) return { roleId, groupId: scope.slice(2) };
  if (scope.startsWith("d:")) return { roleId, deviceCode: scope.slice(2) };
  return { roleId };
}

const roleWorkspaces = [
  { path: "/homePage", label: "产线总览" },
  { path: "/device", label: "设备台账" },
  { path: "/visualization", label: "大屏" },
  { path: "/dataCenter", label: "数据趋势" },
  { path: "/replay", label: "时空回放" },
  { path: "/alerts", label: "告警中心" },
  { path: "/agent", label: "AI 分析" },
  { path: "/operations", label: "运维协同" },
  { path: "/security", label: "加密与凭证" },
  { path: "/audit-bench", label: "审计与性能" },
  { path: "/system", label: "系统管理" },
];
function roleHasPage(permissions: string[], path: string) {
  return permissions.includes(pagePermission(path, true)) ||
    (path === "/homePage" && permissions.includes(permission.linePreview)) ||
    (path === "/agent" && permissions.includes(permission.chat)) ||
    (path === "/operations" && permissions.some(id => operationsIds.has(id)));
}
const roleEntryPreview = computed(() => {
  const draft = modal.value;
  if (draft?.kind !== "role") return [];
  return roleWorkspaces
    .filter(({ path }) => roleHasPage(draft.permissions, path))
    .map(({ label }) => label);
});

const draftPreview = ref<AccessDraftPreview>();
const previewError = ref("");
const actorLabels: Record<string, string> = { human: "人工会话", data: "数据专家", maintenance: "运维专家" };
const draftPages = computed(() => roleWorkspaces
  .filter(({ path }) => !!draftPreview.value && roleHasPage(draftPreview.value.permissions, path))
  .map(({ label }) => label));
const removedPages = computed(() => roleWorkspaces
  .filter(({ path }) => !!draftPreview.value?.before && roleHasPage(draftPreview.value.before.permissions, path) &&
    !roleHasPage(draftPreview.value.permissions, path))
  .map(({ label }) => label));
function removedResources(actor: string) {
  const before = draftPreview.value?.before?.actors[actor]?.resources ?? [];
  const now = draftPreview.value?.actors[actor]?.resources ?? [];
  return before.filter((name) => !now.includes(name)).map(productText);
}
const draftGrants = computed(() => {
  const draft = modal.value;
  if (draft?.kind !== "user" || !draft.enabled || !activeSession.value?.granularAccess) return undefined;
  const grants = draft.entries.filter((item) => item.roleId && item.scope).map(toGrant);
  if (draft.create && !grants.length && assignableRoles.value.some(role => role.id === "basic_user")) grants.push({ roleId: "basic_user" });
  if (draft.username === "admin") grants.push({ roleId: "administrator" });
  return { username: draft.create ? "" : draft.username, grants };
});
watch(draftGrants, (draft, _, onCleanup) => {
  previewError.value = "";
  draftPreview.value = undefined;
  if (!draft) return;
  const request = new AbortController();
  const timer = setTimeout(async () => {
    try {
      const result = await previewAccess(draft.username, draft.grants, request.signal);
      if (!request.signal.aborted) draftPreview.value = result;
    } catch (cause) {
      if (!request.signal.aborted) previewError.value = errorMessage(cause);
    }
  }, 160);
  onCleanup(() => { clearTimeout(timer); request.abort(); });
});

const devicePreview = computed(() => {
  const draft = modal.value;
  const current = settings.value;
  if (draft?.kind !== "user" || !draft.enabled || !current) return [];

  const roleById = new Map(assignableRoles.value.map((role) => [role.id, role]));
  return current.devices.flatMap((device) => {
    const permissions = new Set<string>();
    const sources = new Set<string>();
    const workorderManagers = new Set<string>();
    for (const entry of draft.entries) {
      const fromGroup = entry.scope === "g:" + device.groupId;
      if (!fromGroup && entry.scope !== "d:" + device.code) continue;
      const role = roleById.get(entry.roleId);
      if (!role) continue;
      for (const id of role.permissions) permissions.add(id);
      const source = role.name + "（" + (fromGroup ? groupNameById(device.groupId) : "单台授权") + "）";
      sources.add(source);
      if (role.permissions.includes(permission.workorders)) workorderManagers.add(source);
    }
    if (!permissions.size) return [];
    return [{
      code: device.code,
      name: deviceLabel(device.code, current.deviceNames[device.code]),
      groupId: device.groupId,
      sources: [...sources],
      workorderManagers: [...workorderManagers],
      workorderAccess: workorderManagers.size ? "可创建与流转工单" :
        permissions.has(permission.workorderRead) || (!activeSession.value?.granularAccess && permissions.has(permission.assets))
          ? "仅查看工单" : "无工单权限",
      analysis: permissions.has(permission.analysis),
      telemetry: [permission.telemetry, permission.trends, permission.replay].some((id) => permissions.has(id)),
      alarms: permissions.has(permission.alarms),
    }];
  });
});
const uncoveredGroups = computed(() => {
  const covered = new Set(devicePreview.value.map((device) => device.groupId));
  return groups.value.filter((group) => !covered.has(group.id) && groupMembers(group.id).length).map((group) => group.name);
});

const navTabs = computed(() => [
  { key: "users" as const, label: "账号授权", badge: `${settings.value?.users.length ?? 0}` },
  { key: "groups" as const, label: "设备分组", badge: `${groups.value.length}` },
  { key: "roles" as const, label: "角色权限", badge: `${settings.value?.roles.length ?? 0}` },
]);

const searchPlaceholder = computed(() =>
  tab.value === "users" ? "搜索姓名、账号或角色…" : tab.value === "groups" ? "搜索分组或设备…" : "搜索角色名称…",
);

const createLabel = computed(() =>
  tab.value === "users" ? "新增账号" : tab.value === "groups" ? "新建分组" : "新增角色",
);

const filteredUsers = computed(() => {
  const kw = keyword.value.toLowerCase();
  const list = settings.value?.users ?? [];
  if (!kw) return list;
  return list.filter((u) => {
    const grantText = u.grants.map((g) => `${roleNameById(g.roleId)} ${scopeLabel(g)}`).join(" ");
    return `${u.name} ${u.username} ${grantText}`.toLowerCase().includes(kw);
  });
});

const userTotalPages = computed(() => Math.max(1, Math.ceil(filteredUsers.value.length / userPageSize.value)));
const pagedUsers = computed(() => {
  const start = (userPage.value - 1) * userPageSize.value;
  return filteredUsers.value.slice(start, start + userPageSize.value);
});

const filteredGroups = computed(() => {
  const kw = keyword.value.toLowerCase();
  if (!kw) return groups.value;
  return groups.value.filter((g) => {
    const memberText = groupMembers(g.id)
      .map((d) => `${d.code} ${settings.value?.deviceNames[d.code] ?? ""}`)
      .join(" ");
    return `${g.name} ${g.id} ${memberText}`.toLowerCase().includes(kw);
  });
});

const filteredRoles = computed(() => {
  const kw = keyword.value.toLowerCase();
  const list = settings.value?.roles ?? [];
  if (!kw) return list;
  return list.filter((r) => `${r.name} ${r.id}`.toLowerCase().includes(kw));
});

const roleTotalPages = computed(() => Math.max(1, Math.ceil(filteredRoles.value.length / rolePageSize.value)));
const pagedRoles = computed(() => {
  const start = (rolePage.value - 1) * rolePageSize.value;
  return filteredRoles.value.slice(start, start + rolePageSize.value);
});

watch(tab, () => { keyword.value = ""; });
watch(keyword, () => {
  userPage.value = 1;
  rolePage.value = 1;
});
watch(() => filteredUsers.value.length, () => {
  if (userPage.value > userTotalPages.value) userPage.value = 1;
});
watch(() => filteredRoles.value.length, () => {
  if (rolePage.value > roleTotalPages.value) rolePage.value = 1;
});

const groupUsage = computed(() => {
  const used = new Set(settings.value?.devices.map((d) => d.groupId));
  for (const u of settings.value?.users ?? []) {
    for (const g of u.grants) if (g.groupId) used.add(g.groupId);
  }
  return used;
});

const roleUsers = computed(() => {
  const counts = new Map<string, number>();
  for (const u of settings.value?.users ?? []) {
    for (const rId of new Set(u.grants.map((g) => g.roleId))) {
      counts.set(rId, (counts.get(rId) ?? 0) + 1);
    }
  }
  return counts;
});

const modalDuplicateSet = computed(() => {
  const dups = new Set<number>();
  const m = modal.value;
  if (m?.kind !== "user") return dups;
  const seen = new Map<string, number>();
  m.entries.forEach(({ roleId, scope }, idx) => {
    if (!roleId || !scope) return;
    const key = `${roleId}|${scope}`;
    const prev = seen.get(key);
    if (prev === undefined) seen.set(key, idx);
    else {
      dups.add(prev);
      dups.add(idx);
    }
  });
  return dups;
});

const drawerTitle = computed(() => {
  const m = modal.value;
  if (!m) return "";
  switch (m.kind) {
    case "user": return m.create ? "新增平台账号" : `配置账号授权 · ${m.name}`;
    case "group": return m.create ? "新建设备分组" : "修改分组名称";
    case "role": return m.create ? "新增自定义角色" : `配置角色权限 · ${m.name}`;
    case "reset-password": return "重置密码";
    case "delete-role": return "删除角色";
    case "delete-group": return "删除空分组";
  }
});

const modalSubmitLabel = computed(() => {
  const m = modal.value;
  if (!m) return "保存";
  if (m.kind === "reset-password") return "确认重置";
  if (m.kind.startsWith("delete-")) return "确认删除";
  if ("create" in m && m.create) return "创建";
  return "保存";
});

function roleNameById(roleId: string): string {
  return roleLabel(roleId, settings.value?.roles.find((r) => r.id === roleId)?.name);
}

function groupNameById(groupId: string): string {
  return groupLabel(groupId, groups.value.find((g) => g.id === groupId)?.name);
}

function scopeLabel(g: RoleGrant): string {
  if (g.groupId) return groupNameById(g.groupId);
  if (g.deviceCode) return settings.value?.deviceNames[g.deviceCode] ?? g.deviceCode;
  return "全平台";
}

function groupedUserGrants(user: AccessUser): MergedRoleGrant[] {
  const map = new Map<string, { roleName: string; isPlatform: boolean; scopes: string[] }>();
  for (const g of user.grants) {
    const label = scopeLabel(g);
    const existing = map.get(g.roleId);
    if (existing) {
      if (!existing.scopes.includes(label)) existing.scopes.push(label);
    } else {
      map.set(g.roleId, {
        roleName: roleNameById(g.roleId),
        isPlatform: !g.groupId && !g.deviceCode,
        scopes: [label],
      });
    }
  }
  const result: MergedRoleGrant[] = [];
  for (const [roleId, val] of map.entries()) {
    result.push({
      roleId,
      roleName: val.roleName,
      isPlatform: val.isPlatform,
      scopeSummary: val.scopes.join(" / "),
    });
  }
  result.sort((a, b) => Number(b.isPlatform) - Number(a.isPlatform));
  return result;
}

function groupMembers(groupId: string) {
  return (settings.value?.devices ?? []).filter((d) => d.groupId === groupId);
}

function otherGroupDevices(groupId: string) {
  return (settings.value?.devices ?? []).filter((d) => d.groupId !== groupId);
}

function groupGrantUserCount(groupId: string): number {
  let count = 0;
  for (const u of settings.value?.users ?? []) {
    if (u.grants.some((g) => g.groupId === groupId)) count++;
  }
  return count;
}

function coveredDeviceCount(user: AccessUser): number {
  const groupSet = new Set(user.grants.filter((g) => g.groupId).map((g) => g.groupId!));
  const devSet = new Set(user.grants.filter((g) => g.deviceCode).map((g) => g.deviceCode!));
  let count = 0;
  for (const dev of settings.value?.devices ?? []) {
    if (groupSet.has(dev.groupId) || devSet.has(dev.code)) count++;
  }
  return count;
}

function ungrantedGroupHint(user: AccessUser): string {
  if (user.username !== "admin") return "";
  const groupSet = new Set(user.grants.filter((g) => g.groupId).map((g) => g.groupId!));
  const devSet = new Set(user.grants.filter((g) => g.deviceCode).map((g) => g.deviceCode!));
  const missing = groups.value.filter(
    (g) => !groupSet.has(g.id) && groupMembers(g.id).some((d) => !devSet.has(d.code)),
  );
  return missing.map((g) => g.name).join("、");
}

function userDotClass(u: AccessUser): string {
  if (!u.enabled) return "muted";
  return "normal";
}

function userStateText(u: AccessUser): string {
  if (!u.enabled) return "已停用";
  return "正常";
}

function setRolePermission(id: string, checked: boolean) {
  const draft = modal.value;
  if (draft?.kind !== "role") return;
  if (checked && !draft.permissions.includes(id)) draft.permissions.push(id);
  if (!checked) draft.permissions = draft.permissions.filter((permissionId) => permissionId !== id);
}

function setPermissionGroup(ids: string[], checked: boolean) {
  for (const id of ids) {
    if (!checked || !explicitActions.has(id)) setRolePermission(id, checked);
  }
}

async function transferDevice(code: string, groupId: string) {
  if (!code || !groupId || saving.value) return;
  saving.value = true;
  try {
    await moveAccessDevice(code, groupId);
    await refreshAll();
    ElMessage.success(`已调至「${groupNameById(groupId)}」`);
  } catch (cause) {
    ElMessage.error(errorMessage(cause));
  } finally {
    saving.value = false;
  }
}

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const data = await getAccessSettings();
    settings.value = data;
  } catch (cause) {
    error.value = errorMessage(cause);
  } finally {
    loading.value = false;
  }
}

async function refreshAll() {
  await Promise.allSettled([load(), getSession(true)]);
}

function openCreator() {
  modalError.value = "";
  if (tab.value === "users") {
    modal.value = {
      kind: "user",
      create: true,
      username: "",
      name: "",
      enabled: true,
      password: "",
      entries: assignableRoles.value.some(role => role.id === "basic_user") ? [{ roleId: "basic_user", scope: "platform" }] : [],
    };
  } else if (tab.value === "groups") {
    modal.value = { kind: "group", create: true, id: "", name: "" };
  } else {
    modal.value = { kind: "role", create: true, id: "", name: "", scope: "device", permissions: [] };
  }
  drawerOpen.value = true;
}

function openEditUser(user: AccessUser) {
  modalError.value = "";
  modal.value = {
    kind: "user",
    create: false,
    username: user.username,
    name: user.name,
    enabled: user.enabled,
    password: "",
    entries: user.grants
      .filter((g) => g.roleId !== "administrator")
      .map((g) => ({
        roleId: g.roleId,
        scope: g.groupId ? "g:" + g.groupId : g.deviceCode ? "d:" + g.deviceCode : "platform",
      })),
  };
  drawerOpen.value = true;
}

function openEditGroup(group: { id: string; name: string }) {
  modalError.value = "";
  modal.value = { kind: "group", create: false, id: group.id, name: group.name };
  drawerOpen.value = true;
}

function openEditRole(role: AccessRole) {
  modalError.value = "";
  modal.value = {
    kind: "role",
    create: false,
    id: role.id,
    name: role.name,
    scope: role.scope ?? "device",
    permissions: [...role.permissions],
    builtIn: role.builtIn,
  };
  drawerOpen.value = true;
}

function openPasswordReset(username: string) {
  modalError.value = "";
  modal.value = { kind: "reset-password", username, password: "" };
  drawerOpen.value = true;
}

function openDeleteGroup(group: { id: string; name: string }) {
  modalError.value = "";
  modal.value = { kind: "delete-group", id: group.id, name: group.name };
  drawerOpen.value = true;
}

function openDeleteRole(role: AccessRole) {
  modalError.value = "";
  modal.value = { kind: "delete-role", id: role.id, name: role.name };
  drawerOpen.value = true;
}

function clearModal() {
  if (!drawerOpen.value) modal.value = undefined;
}

async function submitModal() {
  const m = modal.value;
  if (!m || saving.value || modalDuplicateSet.value.size) return;
  modalError.value = "";
  saving.value = true;
  try {
    if (m.kind === "reset-password") {
      const size = new TextEncoder().encode(m.password).length;
      if (size < 6 || size > 72) {
        modalError.value = "新密码长度须为 6–72 字节";
        return;
      }
      await resetAccessPassword(m.username, m.password);
      ElMessage.success("密码已重置");
      drawerOpen.value = false;
      return;
    }
    if (m.kind === "user") {
      if (!idPattern.test(m.username)) {
        modalError.value = "登录账号须以小写字母开头（2–40 位小写字母、数字、_ 或 -）";
        return;
      }
      if (!m.name) {
        modalError.value = "请填写显示姓名";
        return;
      }
      if (m.create && (m.password.length < 6 || m.password.length > 72)) {
        modalError.value = "初始密码长度须为 6–72 位";
        return;
      }
      if (m.entries.some((e) => !e.roleId || !e.scope)) {
        modalError.value = "请完整选择每条授权的角色与生效范围";
        return;
      }
      const grants = m.entries.map(toGrant);
      await saveAccessUser(
        { username: m.username, name: m.name, enabled: m.enabled, grants },
        m.create ? m.password : undefined,
      );
      ElMessage.success(m.create ? "新账号已创建" : "账号授权已更新");
    } else if (m.kind === "group") {
      if (!idPattern.test(m.id) || !m.name) {
        modalError.value = "请填写分组名称与合法编码（小写字母开头，2–40 位）";
        return;
      }
      await saveAccessGroup(m.id, m.name, m.create);
      ElMessage.success(m.create ? "设备分组已创建" : "分组名称已更新");
    } else if (m.kind === "role") {
      if (!idPattern.test(m.id) || !m.name) {
        modalError.value = "请填写角色名称与合法编码（小写字母开头，2–40 位）";
        return;
      }
      await saveAccessRole({ id: m.id, name: m.name, scope: m.scope, permissions: m.permissions, builtIn: m.builtIn }, m.create);
      ElMessage.success(m.create ? "自定义角色已创建" : "角色权限已更新");
    } else if (m.kind === "delete-group") {
      await deleteAccessGroup(m.id);
      ElMessage.success("空分组已删除");
    } else if (m.kind === "delete-role") {
      await deleteAccessRole(m.id);
      ElMessage.success("角色已删除");
    }
    drawerOpen.value = false;
    await refreshAll();
  } catch (cause) {
    modalError.value = errorMessage(cause);
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  void load();
  void loadRequests();
  window.addEventListener("thesis-business-updated",loadRequests);
});
onUnmounted(() => window.removeEventListener("thesis-business-updated",loadRequests));
</script>

<style scoped>
.role-permission-section, .scope-device-list li { border-bottom: 1px solid var(--border); }
.role-permission-head, .scope-device-list summary {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 15px 2px;
  cursor: pointer;
  list-style: none;
}
.role-permission-head::-webkit-details-marker, .scope-device-list summary::-webkit-details-marker { display: none; }
.role-permission-head:hover, .scope-device-list summary:hover, .preview-pages summary:hover { color: var(--accent); }
.role-permission-head span, .preview-pages summary { color: var(--muted); font-size: 13px; cursor: pointer; }
.role-permission-head span { margin-left: auto; }
details[open] > summary .el-icon { transform: rotate(180deg); }
.role-selection { display: flex; justify-content: flex-end; gap: 16px; }
.manual-permission { margin-left: 10px; color: var(--muted); font-size: 12px; font-weight: 450; }
.role-sections, .scope-device-list, .drawer-section { min-width: 0; }
.role-permission-head strong { font-size: 15px; }
.role-permission-section[open] > summary { color: var(--accent); }
.drawer-cap-row > div:first-child { min-width: 0; }
.drawer-cap-row :deep(.el-switch) { flex-shrink: 0; }
.role-permission-head span { font-variant-numeric: tabular-nums; white-space: nowrap; }
.preview-pages p { margin: 8px 0 0; line-height: 1.7; }
.scope-crypto {
  border-top: 1px solid var(--border);
  padding-top: 10px;
  font-size: 13px;
}
.role-scope-summary span { display: inline-block; margin-inline-end: 12px; font-size: 13px; }
.scope-crypto summary { cursor: pointer; }
.scope-crypto-details { padding: 8px 0; overflow-wrap: anywhere; }
.scope-crypto-details p { margin: 4px 0; color: var(--muted); }

.request-strip { margin: 4px 0 12px; padding: 9px 15px; border:1px solid var(--border); border-inline-start:3px solid var(--accent); background:var(--surface); border-radius:7px; font-size:14px; }
.request-strip > button,.request-strip > p button { border:0; padding:3px 0; background:none; color:var(--accent); cursor:pointer; font:inherit; }
 .request-strip p { margin:4px 0; }
.request-heading { display:flex; width:100%; align-items:center; gap:10px; text-align:left; }
.request-heading span { margin-left:auto; font-size:13.5px; }
.request-heading .turned { transform:rotate(180deg); }
.request-list small { font-size:13px; }
.request-list p { font-size:14px; line-height:1.65; }
.request-list article { border-top:1px solid var(--border); padding:10px 0; display:flex; justify-content:space-between; align-items:center; gap:12px; }
.request-list small { margin-inline-start:8px; color:var(--muted); }
.request-list p { overflow-wrap:anywhere; }
.request-actions { flex-shrink:0; }

.admin-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  flex: 1;
  min-height: 0;
  gap: 16px;
  color: var(--ink);
}

.admin-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.admin-search {
  width: clamp(190px, 18vw, 240px);
  --el-input-height: 36px;
}
.admin-search :deep(.el-input__wrapper) {
  min-height: 36px;
  border-radius: 9px;
}

.admin-body {
  flex: 1;
  min-height: 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.surface-sheet {
  width: 100%;
  border: 1px solid var(--border);
  border-radius: var(--panel-radius);
  background: var(--surface);
  overflow-x: auto;
}
.table-sheet {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.sheet-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
}
.groups-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
}

@media (prefers-reduced-motion: no-preference) {
  .view-swap-enter-active {
    transition: opacity 180ms ease, transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .view-swap-leave-active {
    transition: opacity 90ms ease;
  }
  .view-swap-enter-from {
    opacity: 0;
    transform: translate3d(0, 6px, 0);
  }
  .view-swap-leave-to {
    opacity: 0;
  }
}

/* ==================== Clean Elevated Tables ==================== */
.full-ledger {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}
.full-ledger thead th {
  position: sticky;
  top: 0;
  z-index: 2;
  padding: 13px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--surface-raised);
  color: var(--muted);
  font-size: 13px;
  font-weight: 620;
  text-align: left;
  white-space: nowrap;
}
.full-ledger thead th:first-child,
.full-ledger tbody td:first-child {
  padding-left: 20px;
}
.full-ledger thead th:last-child,
.full-ledger tbody td:last-child {
  padding-right: 20px;
}
.full-ledger tbody td {
  padding: 16px;
  border-bottom: 1px solid var(--border);
  vertical-align: middle;
}
.full-ledger tbody tr:last-child td {
  border-bottom: 0;
}
.full-ledger tbody tr:hover td {
  background: color-mix(in srgb, var(--surface-raised) 60%, var(--surface));
}
.full-ledger .num {
  text-align: right;
}

.col-user { width: 22%; min-width: 190px; }
.col-state { width: 12%; min-width: 110px; white-space: nowrap; }
.col-grants { width: 42%; }
.col-cov { width: 12%; min-width: 115px; white-space: nowrap; }
.col-act { width: 12%; min-width: 140px; white-space: nowrap; }

.user-cell {
  display: flex;
  align-items: center;
  gap: 12px;
}
.user-monogram {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  flex: none;
  display: grid;
  place-items: center;
  background: var(--accent-soft);
  color: var(--accent);
  font-size: 15px;
  font-weight: 700;
}
.user-title-line {
  display: flex;
  align-items: center;
  gap: 7px;
}
.user-title-line strong {
  font-size: 15px;
  font-weight: 660;
}
.user-login {
  display: block;
  margin-top: 2px;
  font-size: 13px;
  color: var(--muted);
}

.self-tag,
.builtin-tag {
  font-style: normal;
  font-size: 13px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 5px;
  background: var(--accent-soft);
  color: var(--accent);
}
.builtin-tag {
  background: var(--inset);
  color: var(--muted);
}
.state-signal {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13.5px;
  font-weight: 580;
}
.state-signal i {
  width: 7.5px;
  height: 7.5px;
  border-radius: 50%;
  background: var(--status-normal);
}
.state-signal.normal { color: var(--status-normal); }
.state-signal.warning { color: var(--status-warning); }
.state-signal.warning i { background: var(--status-warning); }
.state-signal.muted { color: var(--muted); }
.state-signal.muted i { background: var(--muted); }

.grant-pill-list { display: grid; gap: 8px; }
.grant-pill { display: flex; flex-wrap: wrap; gap: 4px; align-items: baseline; font-size: 13.5px; }
.grant-pill b { font-weight: 610; }
.grant-pill.is-platform b { color: var(--accent); }
.grant-pill span { color: var(--muted); font-size: 13px; overflow-wrap: anywhere; }
.cov-num {
  font-size: 15px;
  font-weight: 660;
  color: var(--ink);
}
.cov-num.is-partial {
  color: var(--status-warning);
}
.cov-hint {
  display: block;
  margin-top: 3px;
  font-size: 13px;
  color: var(--status-warning);
}

.row-actions {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 14px;
}

/* ==================== Equal-Column Groups Board ==================== */
.groups-wrap {
  width: 100%;
}
.groups-board {
  display: grid;
  width: 100%;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 295px), 1fr));
  gap: 16px;
  align-items: stretch;
}

.group-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: var(--panel-radius);
  background: var(--surface);
  padding: 18px 20px;
}
.group-col.is-ungranted {
  border-color: color-mix(in srgb, var(--status-warning) 55%, var(--border));
}

.group-col-head {
  padding-bottom: 12px;
  border-bottom: 1px solid var(--border);
}
.group-col-title {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.group-col-title h2 {
  margin: 0;
  font-size: 17px;
  font-weight: 680;
}
.group-col-title p {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--muted);
}
.group-count {
  font-size: 17px;
  font-weight: 700;
  color: var(--ink);
}

.ungranted-banner {
  margin: 10px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--heat-soft);
  color: var(--status-warning);
  font-size: 13px;
  line-height: 1.45;
}

.group-col-actions {
  display: flex;
  gap: 14px;
  margin-top: 10px;
}

.group-device-list {
  flex: 1;
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}
.group-device-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 0;
  border-bottom: 1px solid var(--border);
}
.group-device-row:last-child {
  border-bottom: 0;
}
.dev-ident {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}
.dev-ident strong {
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dev-code-tag {
  flex: none;
  font-size: 13px;
  color: var(--muted);
}
.dev-group-select {
  width: 116px;
  flex: none;
}
.group-empty {
  padding: 20px 0;
  font-size: 13.5px;
  color: var(--muted);
}

.group-col-foot {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px dashed var(--border-strong);
}
.group-col-foot :deep(.el-select) {
  width: 100%;
}

.table-sheet { container-type: inline-size; }
.compact-caption { display: none; }
.role-ledger { table-layout: fixed; }
.role-ledger .role-column { width: 17%; }
.role-ledger .role-count { width: 84px; text-align: center; }
.role-ledger .role-actions { width: 106px; text-align: right; }
.role-ledger .role-actions .row-actions { flex-wrap: wrap; row-gap: 4px; }
.role-title-cell { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; }
.role-title-cell strong { font-size: 15px; font-weight: 660; overflow-wrap: anywhere; }

@container (max-width: 740px) {
  .full-ledger, .full-ledger tbody { display: block; }
  .full-ledger thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .full-ledger tbody tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    padding: 16px;
    gap: 12px;
    overflow-wrap: anywhere;
  }
  .full-ledger tbody tr + tr { border-top: 1px solid var(--border); }
  .table-sheet .full-ledger tbody tr td {
    border: 0;
    padding: 0;
    min-width: 0;
    width: auto;
    white-space: normal;
    text-align: left;
  }
  .full-ledger tbody tr:hover td { background: transparent; }
  .full-ledger :is(.col-grants, .role-scope-summary, .empty-cell) { grid-column: 1 / -1; }
  .table-sheet .full-ledger tbody tr :is(.col-act, .role-actions) { text-align: right; }
  .user-title-line { flex-wrap: wrap; }
  .user-cell > div { min-width: 0; }
  .compact-caption { display: inline; color: var(--muted); margin-right: 6px; font-size: 13px; }
  .row-actions { flex-wrap: wrap; gap: 6px 12px; }
  .row-actions button { min-height: 32px; }
  .role-scope-summary { line-height: 1.85; }
}
@container (max-width: 320px) {
  .full-ledger :is(.col-act, .role-actions) { grid-column: 1 / -1; }
}

/* ==================== Shared Buttons & Drawer ==================== */
.sys-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-control);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: 13.5px;
  font-weight: 560;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: var(--specular-card);
  transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;
}
.sys-btn.compact-btn {
  height: 31px;
  padding: 0 11px;
  font-size: 13px;
}
.sys-btn:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.sys-btn.primary {
  border-color: var(--action);
  background: var(--action);
  color: #ffffff;
  box-shadow: var(--specular-button);
}
.sys-btn.primary:hover:not(:disabled) {
  border-color: var(--action-hover);
  background: var(--action-hover);
  color: #ffffff;
}
.sys-btn.danger-solid {
  border-color: var(--status-critical);
  background: var(--status-critical);
  color: #ffffff;
}
.sys-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.link-btn {
  border: 0;
  padding: 2px 0;
  background: none;
  color: var(--accent);
  font: inherit;
  font-size: 13.5px;
  font-weight: 580;
  cursor: pointer;
  white-space: nowrap;
}
.link-btn.muted { color: var(--muted); }
.link-btn.danger { color: var(--status-critical); }
.link-btn:disabled { color: var(--muted); opacity: 0.45; cursor: not-allowed; }
.link-btn:not(:disabled):hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.muted-text,
.empty-cell {
  color: var(--muted);
  font-size: 13.5px;
}
.empty-cell {
  padding: 0 !important;
  text-align: center;
}
.admin-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 18px 22px;
  color: var(--status-critical);
  font-size: 14px;
}

/* Drawer Form */
.drawer-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 16px;
}
.drawer-two-col {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.field-item {
  display: grid;
  gap: 6px;
}
.field-item label {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}
.field-hint {
  font-size: 13px;
  color: var(--muted);
  line-height: 1.45;
}
.switch-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 0;
  font-size: 13.5px;
  font-weight: 580;
}
.drawer-section {
  display: grid;
  gap: 10px;
  padding-top: 14px;
  border-top: 1px solid var(--border);
}
.drawer-sec-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.drawer-sec-head strong {
  display: block;
  font-size: 14px;
}
.drawer-sec-head small {
  display: block;
  margin-top: 2px;
  font-size: 13px;
  color: var(--muted);
}
.drawer-grant-list {
  display: grid;
  gap: 8px;
}
.fixed-admin-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--inset);
  font-size: 13px;
}
.fixed-admin-row small {
  color: var(--muted);
}
.drawer-grant-item {
  display: grid;
  grid-template-columns: minmax(110px, 0.8fr) minmax(150px, 1.3fr) auto;
  align-items: center;
  gap: 8px;
}
.drawer-grant-item.is-dup :deep(.el-select__wrapper) {
  box-shadow: 0 0 0 1px var(--status-critical) inset !important;
}
.dup-msg {
  margin: 0;
  font-size: 13px;
  color: var(--status-critical);
}
.drawer-cap-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
}
.drawer-cap-row strong {
  display: block;
  font-size: 13.5px;
}
.drawer-cap-row small {
  display: block;
  line-height: 1.6;
  margin-top: 2px;
  font-size: 13px;
  color: var(--muted);
}
.role-entry-preview,
.scope-note {
  margin: 0;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.55;
}
.role-entry-preview {
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--inset);
  color: var(--ink);
}
.drawer-cap-row:last-child { border-bottom: 0; }
.drawer-cap-row .permission-constraint {
  margin-top: 4px;
  color: var(--accent);
}
.scope-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--inset);
}
.scope-summary div { flex: 1 0 max-content; }
.scope-summary dt {
  color: var(--muted);
  font-size: 13px;
}
.scope-summary dd {
  margin: 2px 0 0;
  font-size: 15px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}
.scope-device-list {
  display: grid;
  gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}
.scope-device {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) 120px 105px;
  align-items: baseline;
  gap: 6px 12px;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.scope-device strong { font-size: 14px; font-weight: 600; }
.scope-device span, .device-sources { color: var(--muted); }
.device-sources { font-size: 13px; line-height: 1.6; padding: 0 0 12px; }
.device-sources p { margin: 3px 0; }
@media (max-width: 570px) {
  .scope-device { grid-template-columns: 1fr 1fr; }
  .scope-device strong { grid-column: 1 / -1; }
}
.drawer-notice {
  margin: 0;
  font-size: 14px;
  line-height: 1.65;
}


@media (max-width: 600px) {
  .admin-toolbar { width: 100%; }
  .admin-toolbar .admin-search { width: 100%; }
  .request-list article { flex-wrap: wrap; }
  .admin-body { min-height: 240px; }
}
@media (max-width: 860px) {
  .admin-search { width: 160px; }
  .drawer-two-col { grid-template-columns: 1fr; }
}

@media (max-width: 480px) {
  .drawer-grant-item { grid-template-columns: minmax(0, 1fr) auto; }
  .drawer-grant-item :deep(.el-select) { grid-column: 1; }
  .drawer-grant-item .link-btn { grid-column: 2; grid-row: 1 / span 2; }
}
</style>
