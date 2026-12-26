/** OceanHub content access is independent from the shared Pro billing catalog. */

const DEFAULT_SCOPE_CATALOG = [
  { key: 'map_internal', labelZh: '内部机会地图' },
  { key: 'intel_layers', labelZh: '内部情报图层' },
  { key: 'kb', labelZh: 'Geotech 知识库' },
  { key: 'supplier_review', labelZh: '供应商评审' },
  { key: 'workspace_edit', labelZh: '数据导入与编辑' },
  { key: 'publish_review', labelZh: '审核与发布' },
  { key: 'member_manage', labelZh: '成员与权限管理' }
];

const EDITABLE_SCOPE_KEYS = [
  'map_internal',
  'intel_layers',
  'kb',
  'supplier_review',
  'workspace_edit',
  'publish_review'
];

const ROLE_DEFAULTS = {
  admin: { map_internal: true, intel_layers: true, kb: true, supplier_review: true, workspace_edit: true, publish_review: true, member_manage: false },
  analyst: { map_internal: true, intel_layers: true, kb: true, supplier_review: false, workspace_edit: true, publish_review: false, member_manage: false },
  viewer: { map_internal: true, intel_layers: true, kb: true, supplier_review: false, workspace_edit: false, publish_review: false, member_manage: false }
};

function resolveEffectiveScopes(memberRole, globalRole, overrides = {}) {
  if (globalRole === 'owner' || globalRole === 'operator') {
    return Object.fromEntries(DEFAULT_SCOPE_CATALOG.map(item => [item.key, true]));
  }
  const base = ROLE_DEFAULTS[memberRole];
  if (!base) return Object.fromEntries(DEFAULT_SCOPE_CATALOG.map(item => [item.key, false]));
  const out = { ...base };
  for (const key of EDITABLE_SCOPE_KEYS) {
    if (typeof overrides?.[key] === 'boolean') out[key] = overrides[key];
  }
  out.member_manage = false;
  return out;
}

function roleLabel(member) {
  if (member?.is_owner || member?.global_role === 'owner' || member?.workspace_role === 'owner') {
    return 'Owner · 最高权限';
  }
  if (member?.global_role === 'operator') return 'Admin · 全局运营';
  if (member?.role === 'admin') return 'Admin · 管理员';
  if (member?.role === 'analyst') return 'Analyst · 分析编辑';
  if (member?.role === 'viewer') return 'Viewer · 只读';
  return String(member?.role || '—');
}

export function createOceanHubMembershipPanel({ client, publishableKey, endpoint, onMembersLoaded } = {}) {
  const form = document.getElementById('oceanhub-member-form');
  const list = document.getElementById('oceanhub-members-list');
  const status = document.getElementById('oceanhub-members-status');
  const email = document.getElementById('oceanhub-member-email');
  const role = document.getElementById('oceanhub-member-role');
  const membershipStatus = document.getElementById('oceanhub-member-status');
  const reason = document.getElementById('oceanhub-member-reason');
  const refresh = document.getElementById('oceanhub-members-refresh');
  const scopesGrid = document.getElementById('oceanhub-scopes-grid');
  const resetScopesBtn = document.getElementById('oceanhub-scopes-reset');
  const userSummaryEl = document.getElementById('user-oceanhub-summary');
  const userEditBtn = document.getElementById('user-oceanhub-edit');

  let generation = 0;
  let operatorRole = '';
  let currentMembers = [];
  let scopeCatalog = DEFAULT_SCOPE_CATALOG;
  let selectedId = null;
  let selectedUser = null;
  let busy = false;
  let scopeOverridesActive = false;

  const scopeInputs = new Map();

  function scopeLabel(key) {
    return scopeCatalog.find(item => item.key === key)?.labelZh || key;
  }

  function buildScopeCheckboxes() {
    if (!scopesGrid) return;
    scopesGrid.replaceChildren();
    scopeInputs.clear();
    for (const key of EDITABLE_SCOPE_KEYS) {
      const label = document.createElement('label');
      label.className = 'scope-toggle';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.scopeKey = key;
      input.addEventListener('change', () => { scopeOverridesActive = true; });
      const text = document.createElement('span');
      text.textContent = scopeLabel(key);
      label.append(input, text);
      scopesGrid.append(label);
      scopeInputs.set(key, input);
    }
    syncScopeCheckboxesFromRole();
  }

  function syncScopeCheckboxesFromRole(overrides = null) {
    const defaults = ROLE_DEFAULTS[role.value] || ROLE_DEFAULTS.viewer;
    for (const [key, input] of scopeInputs.entries()) {
      input.checked = overrides && typeof overrides[key] === 'boolean' ? overrides[key] : Boolean(defaults[key]);
    }
    scopeOverridesActive = Boolean(overrides && Object.keys(overrides).length > 0);
  }

  function collectScopePayload() {
    if (!scopeOverridesActive || !scopeInputs.size) return {};
    const defaults = ROLE_DEFAULTS[role.value] || ROLE_DEFAULTS.viewer;
    const overrides = {};
    for (const [key, input] of scopeInputs.entries()) {
      if (input.checked !== Boolean(defaults[key])) {
        overrides[key] = input.checked;
      }
    }
    return overrides;
  }

  function isSelectedProtectedOwner() {
    if (!selectedId) return false;
    const m = currentMembers.find(item => item.user_id === selectedId);
    return Boolean(m?.protected || m?.is_owner || m?.global_role === 'owner');
  }

  function setStatus(message, kind = '') {
    status.textContent = message;
    status.dataset.kind = kind;
  }

  function updateControls() {
    const canManage = ['owner', 'operator'].includes(operatorRole);
    const lockedByOwnerProtection = isSelectedProtectedOwner() && operatorRole !== 'owner';
    const disabled = busy || !canManage || lockedByOwnerProtection;
    form.querySelectorAll('input,select,button').forEach(element => { element.disabled = disabled; });
    refresh.disabled = busy || !operatorRole;
    if (userEditBtn) userEditBtn.disabled = !selectedUser;
  }

  async function call(action, payload = {}) {
    const { data, error } = await client.auth.getSession();
    if (error || !data.session?.access_token) throw new Error('登录会话不可用，请重新登录。');
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${data.session.access_token}`, apikey: publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `OceanHub 请求失败（${response.status}）`);
    return result;
  }

  function renderUser360(user) {
    if (!userSummaryEl) return;
    userSummaryEl.replaceChildren();
    if (!user) {
      const p = document.createElement('p');
      p.className = 'empty-copy';
      p.textContent = '尚未选择用户。';
      userSummaryEl.append(p);
      return;
    }
    const member = currentMembers.find(item => item.user_id === (user.id || user.user_id));
    if (!member) {
      const p = document.createElement('p');
      p.className = 'empty-copy';
      p.textContent = '尚未开通 OceanHub 内部工作空间权限（仅可见公开内容）。';
      userSummaryEl.append(p);
      return;
    }
    const roleChip = document.createElement('span');
    roleChip.className = `chip${(member.is_owner || member.global_role === 'owner') ? ' is-owner' : ''}`;
    roleChip.textContent = `${roleLabel(member)} · ${member.status}`;
    userSummaryEl.append(roleChip);

    const eff = member.effective_scopes || resolveEffectiveScopes(
      member.status === 'active' ? member.role : null,
      member.global_role,
      member.scopes
    );
    for (const item of scopeCatalog) {
      if (eff[item.key]) {
        const chip = document.createElement('span');
        chip.className = 'chip';
        chip.textContent = item.labelZh;
        userSummaryEl.append(chip);
      }
    }
    if (member.status === 'suspended' && !member.is_owner && !member.global_role) {
      const note = document.createElement('p');
      note.className = 'subtle';
      note.textContent = '该账号已被暂停访问内部模块。';
      userSummaryEl.append(note);
    }
  }

  function selectUser(user) {
    selectedUser = user || null;
    selectedId = user?.id || user?.user_id || null;
    email.value = user?.email || '';
    const membership = currentMembers.find(item => item.user_id === selectedId);
    role.value = membership?.role || 'viewer';
    membershipStatus.value = membership?.status === 'suspended' ? 'suspended' : 'active';
    reason.value = '';
    syncScopeCheckboxesFromRole(membership?.scopes || null);
    renderUser360(user);
    updateControls();
  }

  function render() {
    list.replaceChildren();
    if (!currentMembers.length) {
      const empty = document.createElement('p');
      empty.className = 'empty-copy';
      empty.textContent = '尚无单独登记的 OceanHub 成员。';
      list.append(empty);
      return;
    }
    currentMembers.forEach(member => {
      const row = document.createElement('article'); row.className = 'record';
      const copy = document.createElement('div'); copy.className = 'record-main';
      const titleRow = document.createElement('div'); titleRow.className = 'record-title';
      const title = document.createElement('strong'); title.textContent = member.email || member.user_id;
      titleRow.append(title);
      if (member.is_owner || member.global_role === 'owner') {
        const badge = document.createElement('span');
        badge.className = 'badge owner-badge';
        badge.textContent = 'OWNER';
        titleRow.append(badge);
      } else if (member.global_role === 'operator') {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = 'GLOBAL OPERATOR';
        titleRow.append(badge);
      }
      const detail = document.createElement('p');
      detail.className = 'subtle';
      const customCount = member.scopes && typeof member.scopes === 'object' ? Object.keys(member.scopes).length : 0;
      detail.textContent = `${member.role} · ${member.status}${customCount ? ` · 自定义模块(${customCount})` : ''}`;

      const chips = document.createElement('div');
      chips.className = 'chip-list compact-chips';
      const eff = member.effective_scopes || resolveEffectiveScopes(
        member.status === 'active' ? member.role : null,
        member.global_role,
        member.scopes
      );
      for (const item of scopeCatalog) {
        if (!eff[item.key]) continue;
        const c = document.createElement('span');
        c.className = 'chip mini-chip';
        c.textContent = item.labelZh;
        chips.append(c);
      }
      copy.append(titleRow, detail, chips);

      const choose = document.createElement('button'); choose.type = 'button'; choose.className = 'mini-button';
      const locked = Boolean((member.protected || member.is_owner || member.global_role === 'owner') && operatorRole !== 'owner');
      choose.textContent = locked ? '受保护 (Owner)' : '选择成员';
      choose.disabled = locked;
      choose.addEventListener('click', () => { selectUser(member); email.focus(); });
      row.append(copy, choose); list.append(row);
    });
  }

  async function load(actorRole = operatorRole) {
    operatorRole = actorRole;
    const requestGeneration = ++generation;
    busy = true; updateControls(); setStatus('正在读取 OceanHub 成员…');
    try {
      const result = await call('members');
      if (requestGeneration !== generation) return;
      currentMembers = Array.isArray(result.members) ? result.members : [];
      if (Array.isArray(result.scopeCatalog) && result.scopeCatalog.length) {
        scopeCatalog = result.scopeCatalog;
      }
      render();
      if (selectedUser) renderUser360(selectedUser);
      if (typeof onMembersLoaded === 'function') onMembersLoaded(currentMembers);
      setStatus(`${currentMembers.length} 名 OceanHub 成员。${operatorRole === 'viewer' ? '当前管理员角色仅可查看。' : ''}`, 'success');
    } catch (error) {
      if (requestGeneration !== generation) return;
      currentMembers = []; list.replaceChildren();
      if (selectedUser) renderUser360(selectedUser);
      setStatus(error.message || '无法读取 OceanHub 成员。', 'error');
    } finally {
      if (requestGeneration === generation) { busy = false; updateControls(); }
    }
  }

  function reset() {
    generation++; operatorRole = ''; currentMembers = []; selectedId = null; selectedUser = null; busy = false;
    form.reset(); list.replaceChildren(); setStatus('');
    syncScopeCheckboxesFromRole(null);
    if (userSummaryEl) userSummaryEl.replaceChildren();
    updateControls();
  }

  email.addEventListener('input', () => { selectedId = null; updateControls(); });
  role.addEventListener('change', () => {
    if (!scopeOverridesActive) syncScopeCheckboxesFromRole(null);
  });
  resetScopesBtn?.addEventListener('click', () => syncScopeCheckboxesFromRole(null));
  refresh.addEventListener('click', () => void load());
  userEditBtn?.addEventListener('click', () => {
    if (selectedUser) selectUser(selectedUser);
    document.getElementById('oceanhub-members')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    email.focus();
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !['owner', 'operator'].includes(operatorRole)) return;
    if (isSelectedProtectedOwner() && operatorRole !== 'owner') return;
    const requestGeneration = ++generation;
    busy = true; updateControls(); setStatus('正在保存 OceanHub 工作权限…');
    try {
      const payload = {
        ...(selectedId ? { userId: selectedId } : { email: email.value.trim() }),
        role: role.value,
        status: membershipStatus.value,
        reason: reason.value.trim(),
        scopes: collectScopePayload()
      };
      await call('set_member', payload);
      if (requestGeneration !== generation) return;
      busy = false;
      await load();
    } catch (error) {
      if (requestGeneration !== generation) return;
      busy = false; updateControls(); setStatus(error.message || '无法保存工作权限。', 'error');
    }
  });

  buildScopeCheckboxes();
  reset();
  return { load, reset, selectUser, updateControls, renderUser360 };
}
