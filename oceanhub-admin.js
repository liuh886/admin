/** OceanHub content access is independent from the shared Pro billing catalog. */
export function createOceanHubMembershipPanel({ client, publishableKey, endpoint }) {
  const form = document.getElementById('oceanhub-member-form');
  const list = document.getElementById('oceanhub-members-list');
  const status = document.getElementById('oceanhub-members-status');
  const email = document.getElementById('oceanhub-member-email');
  const role = document.getElementById('oceanhub-member-role');
  const membershipStatus = document.getElementById('oceanhub-member-status');
  const reason = document.getElementById('oceanhub-member-reason');
  const refresh = document.getElementById('oceanhub-members-refresh');
  let generation = 0;
  let operatorRole = '';
  let currentMembers = [];
  let selectedId = null;
  let busy = false;

  function setStatus(message, kind = '') {
    status.textContent = message;
    status.dataset.kind = kind;
  }
  function updateControls() {
    const canManage = ['owner', 'operator'].includes(operatorRole);
    form.querySelectorAll('input,select,button').forEach(element => { element.disabled = busy || !canManage; });
    refresh.disabled = busy || !operatorRole;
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
  function selectUser(user) {
    selectedId = user?.id || user?.user_id || null;
    email.value = user?.email || '';
    const membership = currentMembers.find(item => item.user_id === selectedId);
    role.value = membership?.role || 'viewer';
    membershipStatus.value = membership?.status === 'suspended' ? 'suspended' : 'active';
    reason.value = '';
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
      const title = document.createElement('strong'); title.textContent = member.email || member.user_id;
      const detail = document.createElement('p'); detail.className = 'subtle'; detail.textContent = `${member.role} · ${member.status}`;
      copy.append(title, detail);
      const choose = document.createElement('button'); choose.type = 'button'; choose.className = 'mini-button';
      choose.textContent = '选择成员';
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
      render();
      setStatus(`${currentMembers.length} 名 OceanHub 成员。${operatorRole === 'viewer' ? '当前管理员角色仅可查看。' : ''}`, 'success');
    } catch (error) {
      if (requestGeneration !== generation) return;
      currentMembers = []; list.replaceChildren();
      setStatus(error.message || '无法读取 OceanHub 成员。', 'error');
    } finally {
      if (requestGeneration === generation) { busy = false; updateControls(); }
    }
  }
  function reset() {
    generation++; operatorRole = ''; currentMembers = []; selectedId = null; busy = false;
    form.reset(); list.replaceChildren(); setStatus(''); updateControls();
  }
  email.addEventListener('input', () => { selectedId = null; });
  refresh.addEventListener('click', () => void load());
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !['owner', 'operator'].includes(operatorRole)) return;
    const requestGeneration = ++generation;
    busy = true; updateControls(); setStatus('正在保存 OceanHub 工作权限…');
    try {
      await call('set_member', {
        ...(selectedId ? { userId: selectedId } : { email: email.value.trim() }),
        role: role.value,
        status: membershipStatus.value,
        reason: reason.value.trim()
      });
      if (requestGeneration !== generation) return;
      busy = false;
      await load();
    } catch (error) {
      if (requestGeneration !== generation) return;
      busy = false; updateControls(); setStatus(error.message || '无法保存工作权限。', 'error');
    }
  });
  reset();
  return { load, reset, selectUser, updateControls };
}
