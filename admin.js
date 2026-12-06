import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.111.0/+esm';
import { createOceanHubMembershipPanel } from './oceanhub-admin.js';

const config = Object.freeze({
  supabaseUrl: 'https://blgwlycfcwvsupmqyqwn.supabase.co',
  publishableKey: 'sb_publishable_n1Va-c_alpkQ0zNuJYUaxA_J0u68RVW',
  adminFunctionUrl: 'https://blgwlycfcwvsupmqyqwn.supabase.co/functions/v1/membership-admin',
  redirectUrl: 'https://liuh886.github.io/admin/'
});

const client = createClient(config.supabaseUrl, config.publishableKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' }
});
const oceanHubMembers = createOceanHubMembershipPanel({
  client,
  publishableKey: config.publishableKey,
  endpoint: `${config.supabaseUrl}/functions/v1/oceanhub-data`
});

const state = {
  bootstrap: null,
  member: null,
  pendingPayment: null,
  pendingSubscription: null,
  busy: false
};
let authGeneration = 0;

const $ = (selector) => document.querySelector(selector);
const els = {
  authGate: $('#auth-gate'), console: $('#console'), googleLogin: $('#google-login'),
  authStatus: $('#auth-status'), consoleStatus: $('#console-status'), signOut: $('#sign-out'),
  operatorEmail: $('#operator-email'), operatorRole: $('#operator-role'),
  statUsers: $('#stat-users'), statSubscriptions: $('#stat-subscriptions'),
  statGrants: $('#stat-grants'), statActions: $('#stat-actions'),
  searchForm: $('#member-search'), searchEmail: $('#search-email'),
  userList: $('#user-360-list'), userNote: $('#user-360-note'),
  emptyWorkspace: $('#empty-workspace'), memberWorkspace: $('#member-workspace'),
  memberEmail: $('#member-email'), memberMeta: $('#member-meta'), memberTier: $('#member-tier'),
  giftForm: $('#gift-form'), giftProduct: $('#gift-product'), giftDuration: $('#gift-duration'),
  giftReason: $('#gift-reason'), entitlementList: $('#entitlement-list'), grantList: $('#grant-list'),
  subscriptionList: $('#subscription-list'), paymentList: $('#payment-list'),
  activityList: $('#activity-list'), recentActions: $('#recent-actions'),
  refundDialog: $('#refund-dialog'), refundForm: $('#refund-form'), refundSummary: $('#refund-summary'),
  refundCurrency: $('#refund-currency'), refundAmount: $('#refund-amount'), refundReason: $('#refund-reason'),
  refundSubscriptionAction: $('#refund-subscription-action'), refundSubscription: $('#refund-subscription'),
  refundConfirmation: $('#refund-confirmation'), cancelDialog: $('#cancel-dialog'),
  cancelForm: $('#cancel-form'), cancelSummary: $('#cancel-summary'), cancelMode: $('#cancel-mode'),
  cancelConfirmation: $('#cancel-confirmation')
};

const escapeHtml = (value) => String(value ?? '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;').replaceAll("'", '&#039;');

function formatDate(value, fallback = '—') {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
  }).format(date);
}

function formatMoney(amount, currency = 'usd') {
  return new Intl.NumberFormat('zh-CN', {
    style: 'currency', currency: String(currency).toUpperCase()
  }).format(Number(amount || 0) / 100);
}

function setStatus(element, message = '', kind = '') {
  element.textContent = message;
  if (kind) element.dataset.kind = kind;
  else delete element.dataset.kind;
}

function setBusy(value, message = '') {
  state.busy = Boolean(value);
  document.querySelectorAll('button, input, select').forEach((element) => {
    element.disabled = state.busy;
  });
  oceanHubMembers.updateControls();
  if (message) setStatus(els.consoleStatus, message);
}

async function callAdmin(action, payload = {}) {
  const { data, error } = await client.auth.getSession();
  if (error || !data.session?.access_token) throw new Error('登录会话不可用，请重新登录。');
  const response = await fetch(config.adminFunctionUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${data.session.access_token}`,
      apikey: config.publishableKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ action, ...payload })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || `管理请求失败（${response.status}）`);
  return result;
}

async function secureBootstrap() {
  showGate('正在验证管理员权限…');
  const generation = authGeneration;
  try {
    const bootstrapData = await callAdmin('bootstrap');
    if (generation !== authGeneration) return;
    state.bootstrap = bootstrapData;
    renderBootstrap();
    showConsole();
    setStatus(els.consoleStatus, '运营台已连接 Live Mode。', 'success');
  } catch (error) {
    if (generation !== authGeneration) return;
    showGate(error.message || '管理员身份验证失败。', 'error');
  }
}

function showGate(message = '', kind = '') {
  authGeneration++;
  state.bootstrap = null;
  state.member = null;
  state.pendingPayment = null;
  state.pendingSubscription = null;
  oceanHubMembers.reset();
  els.authGate.hidden = false;
  els.console.hidden = true;
  setStatus(els.authStatus, message, kind);
}

function showConsole() {
  els.authGate.hidden = true;
  els.console.hidden = false;
}

function renderUserSummaries(users) {
  if (!els.userList) return;
  const rows = Array.isArray(users) ? users : [];
  if (els.userNote) els.userNote.textContent = rows.length ? `最近 ${rows.length} 个账户` : '暂无账户';
  els.userList.innerHTML = rows.length ? rows.map((user) => {
    const products = (user.products || []).length ? user.products.join(' · ') : '尚无产品活动';
    const activity = user.last_activity_at || user.last_sign_in_at || user.created_at;
    return `
      <button class="user-summary" type="button" data-user-id="${escapeHtml(user.id)}">
        <span class="user-summary-identity"><strong>${escapeHtml(user.display_name || user.email || user.id)}</strong><small>${escapeHtml(user.email || user.id)}</small></span>
        <span class="user-summary-products">${escapeHtml(products)}</span>
        <span class="user-summary-metrics"><b>${escapeHtml(String(user.active_entitlements || 0))}</b> 权益 · <b>${escapeHtml(String(user.active_subscriptions || 0))}</b> 订阅</span>
        <span class="user-summary-time">${escapeHtml(formatDate(activity))}</span>
      </button>`;
  }).join('') : '<p class="empty-copy">还没有可显示的 Supabase 用户。</p>';
}

function renderBootstrap() {
  const data = state.bootstrap;
  if (!data) return;
  els.operatorEmail.textContent = data.actor.email || data.actor.id;
  els.operatorRole.textContent = data.actor.role;
  els.statUsers.textContent = data.counts.users;
  els.statSubscriptions.textContent = data.counts.active_subscriptions;
  els.statGrants.textContent = data.counts.active_grants;
  els.statActions.textContent = data.counts.admin_actions;
  renderUserSummaries(data.users || []);
  void oceanHubMembers.load(data.actor.role);
  const membershipProducts = new Set((data.mappings || []).map(mapping => mapping.product_code));
  els.giftProduct.innerHTML = [
    '<option value="all">全部产品 · Hao Apps</option>',
    ...(data.products || []).filter(product => membershipProducts.has(product.product_code)).map((product) => `<option value="${escapeHtml(product.product_code)}">${escapeHtml(product.name)}</option>`)
  ].join('');
  const recent = data.recent_actions || [];
  els.recentActions.innerHTML = recent.length
    ? recent.map((item) => `
      <article class="recent-item">
        <span>${escapeHtml(formatDate(item.created_at))}</span>
        <strong>${escapeHtml(item.action_type)} · ${escapeHtml(item.target_email || 'system')}</strong>
        <span>${escapeHtml(item.product_code || item.reason || item.status)}</span>
      </article>`).join('')
    : '<p class="empty-copy">尚无管理操作。</p>';
}

function groupGrants(grants) {
  const groups = new Map();
  for (const grant of grants || []) {
    const key = `${grant.source}:${grant.source_ref}`;
    if (!groups.has(key)) groups.set(key, { ...grant, entitlements: [] });
    groups.get(key).entitlements.push(grant.entitlement_code);
    if (!grant.active) groups.get(key).active = false;
  }
  return [...groups.values()];
}

function renderEntitlements(member) {
  const active = (member.entitlements || []).filter((item) => item.active);
  els.entitlementList.innerHTML = active.length
    ? active.map((item) => `<span class="chip" title="${escapeHtml(item.valid_until ? `有效至 ${formatDate(item.valid_until)}` : '永久有效')}">${escapeHtml(item.entitlement_code)}</span>`).join('')
    : '<p class="empty-copy">当前没有有效的 Pro 权益。</p>';
  els.memberTier.textContent = active.length ? 'PRO' : 'FREE';
  els.memberTier.classList.toggle('is-pro', active.length > 0);
}

function renderGrants(member) {
  const groups = groupGrants(member.grants);
  els.grantList.innerHTML = groups.length ? groups.map((grant) => {
    const isManual = grant.source === 'manual_gift';
    return `
      <article class="record">
        <div class="record-main">
          <div class="record-title">
            <span>${escapeHtml(grant.entitlements.join(' · '))}</span>
            <span class="badge ${escapeHtml(grant.source)}">${escapeHtml(grant.source)}</span>
            <span class="badge ${grant.active ? 'active' : 'inactive'}">${grant.active ? '有效' : '已撤销'}</span>
          </div>
          <div class="record-meta">
            <span>${grant.valid_until ? `有效至 ${escapeHtml(formatDate(grant.valid_until))}` : '永久有效'}</span>
            <span>${escapeHtml(grant.source_ref)}</span>
            ${grant.metadata?.reason ? `<span>${escapeHtml(grant.metadata.reason)}</span>` : ''}
          </div>
        </div>
        <div class="record-actions">
          ${isManual && grant.active ? `
            <button class="mini-button" type="button" data-action="extend" data-source-ref="${escapeHtml(grant.source_ref)}" data-days="30">+30 天</button>
            <button class="mini-button" type="button" data-action="extend" data-source-ref="${escapeHtml(grant.source_ref)}" data-days="365">+1 年</button>
            <button class="mini-button danger" type="button" data-action="revoke" data-source-ref="${escapeHtml(grant.source_ref)}">撤销</button>` : ''}
        </div>
      </article>`;
  }).join('') : '<p class="empty-copy">没有授权来源记录。</p>';
}

function renderSubscriptions(member) {
  const subscriptions = member.subscriptions || [];
  els.subscriptionList.innerHTML = subscriptions.length ? subscriptions.map((subscription) => `
    <article class="record">
      <div class="record-main">
        <div class="record-title">
          <span>${escapeHtml(subscription.product_code)}</span>
          <span class="badge ${escapeHtml(subscription.status)}">${escapeHtml(subscription.status)}</span>
          ${subscription.cancel_at_period_end ? '<span class="badge canceled">期末取消</span>' : ''}
        </div>
        <div class="record-meta">
          <span>${escapeHtml(subscription.id)}</span>
          <span>周期结束 ${escapeHtml(formatDate(subscription.current_period_end))}</span>
        </div>
      </div>
      <div class="record-actions">
        ${['active', 'trialing', 'past_due'].includes(subscription.status) ? `<button class="mini-button danger" type="button" data-action="cancel" data-subscription-id="${escapeHtml(subscription.id)}">取消订阅</button>` : ''}
      </div>
    </article>`).join('') : '<p class="empty-copy">没有 Stripe 订阅。</p>';
}

function renderPayments(member) {
  const payments = member.payments || [];
  els.paymentList.innerHTML = payments.length ? payments.map((payment) => {
    const remaining = Math.max(0, payment.amount - payment.amount_refunded);
    return `
      <article class="record">
        <div class="record-main">
          <div class="record-title">
            <span>${escapeHtml(formatMoney(payment.amount, payment.currency))}</span>
            <span class="badge ${escapeHtml(payment.status)}">${escapeHtml(payment.status)}</span>
            ${payment.amount_refunded ? `<span class="badge">已退 ${escapeHtml(formatMoney(payment.amount_refunded, payment.currency))}</span>` : ''}
          </div>
          <div class="record-meta">
            <span>${escapeHtml(formatDate(payment.created_at))}</span>
            <span>${escapeHtml(payment.payment_intent)}</span>
            ${payment.receipt_url ? `<a href="${escapeHtml(payment.receipt_url)}" target="_blank" rel="noreferrer">收据</a>` : ''}
          </div>
        </div>
        <div class="record-actions">
          ${remaining > 0 && payment.payment_intent ? `<button class="mini-button danger" type="button" data-action="refund" data-payment-intent="${escapeHtml(payment.payment_intent)}">退款</button>` : ''}
        </div>
      </article>`;
  }).join('') : '<p class="empty-copy">没有可显示的 Stripe 付款。</p>';
}

function renderActivity(member) {
  const actions = member.actions || [];
  els.activityList.innerHTML = actions.length ? actions.map((item) => `
    <article class="record">
      <div class="record-main">
        <div class="record-title"><span>${escapeHtml(item.action_type)}</span><span class="badge ${escapeHtml(item.status)}">${escapeHtml(item.status)}</span></div>
        <div class="record-meta">
          <span>${escapeHtml(formatDate(item.created_at))}</span>
          <span>${escapeHtml(item.product_code || item.reason || '')}</span>
          ${item.amount ? `<span>${escapeHtml(formatMoney(item.amount, item.currency))}</span>` : ''}
        </div>
      </div>
    </article>`).join('') : '<p class="empty-copy">该用户尚无管理操作。</p>';
}

function renderMember() {
  const member = state.member;
  if (!member) {
    els.memberWorkspace.hidden = true;
    els.emptyWorkspace.hidden = false;
    return;
  }
  els.emptyWorkspace.hidden = true;
  els.memberWorkspace.hidden = false;
  els.memberEmail.textContent = member.user.email || member.user.id;
  els.memberMeta.textContent = `注册 ${formatDate(member.user.created_at)} · 最近登录 ${formatDate(member.user.last_sign_in_at)} · Stripe ${member.customer?.customer_id || '未建立'}`;
  renderEntitlements(member);
  renderGrants(member);
  renderSubscriptions(member);
  renderPayments(member);
  renderActivity(member);
  oceanHubMembers.selectUser(member.user);
}

async function refreshMember() {
  if (!state.member?.user?.id) return;
  const generation = authGeneration;
  const member = await callAdmin('search_user', { user_id: state.member.user.id });
  if (generation !== authGeneration) return;
  state.member = member;
  renderMember();
}

async function refreshBootstrap() {
  const generation = authGeneration;
  const bootstrap = await callAdmin('bootstrap');
  if (generation !== authGeneration) return;
  state.bootstrap = bootstrap;
  renderBootstrap();
}

els.googleLogin.addEventListener('click', async () => {
  setStatus(els.authStatus, '正在跳转 Google…');
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google', options: { redirectTo: config.redirectUrl }
  });
  if (error) setStatus(els.authStatus, error.message, 'error');
});

els.signOut.addEventListener('click', async () => {
  showGate('正在退出管理员账户…');
  const { error } = await client.auth.signOut();
  if (error) { showGate(error.message || '退出失败，请重试。', 'error'); return; }
  showGate('已退出管理员账户。', 'success');
});

async function openMember(criteria) {
  const generation = authGeneration;
  const member = await callAdmin('search_user', criteria);
  if (generation !== authGeneration) return;
  state.member = member;
  renderMember();
  setStatus(els.consoleStatus, `已打开 ${state.member.user.email || state.member.user.id}。`, 'success');
}

els.searchForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  setBusy(true, '正在检索用户与 Stripe 记录…');
  try {
    await openMember({ email: els.searchEmail.value.trim() });
  } catch (error) {
    setStatus(els.consoleStatus, error.message, 'error');
  } finally {
    setBusy(false);
  }
});

els.userList?.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-user-id]');
  if (!button) return;
  setBusy(true, '正在打开用户档案…');
  try {
    await openMember({ user_id: button.dataset.userId });
  } catch (error) {
    setStatus(els.consoleStatus, error.message, 'error');
  } finally {
    setBusy(false);
  }
});

els.giftForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!state.member) return;
  const productName = els.giftProduct.options[els.giftProduct.selectedIndex]?.textContent || els.giftProduct.value;
  if (!window.confirm(`确认向 ${state.member.user.email} 赠送 ${productName}？`)) return;
  setBusy(true, '正在写入人工授权…');
  try {
    const result = await callAdmin('grant', {
      user_id: state.member.user.id,
      product_code: els.giftProduct.value,
      duration_days: els.giftDuration.value === '' ? null : Number(els.giftDuration.value),
      reason: els.giftReason.value.trim()
    });
    state.member = result.member;
    renderMember();
    await refreshBootstrap();
    setStatus(els.consoleStatus, '会员赠送已生效。', 'success');
  } catch (error) {
    setStatus(els.consoleStatus, error.message, 'error');
  } finally {
    setBusy(false);
  }
});

els.grantList.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button || !state.member) return;
  const sourceRef = button.dataset.sourceRef;
  const action = button.dataset.action;
  const days = Number(button.dataset.days || 0);
  if (action === 'extend' && !window.confirm(`确认延长 ${days} 天？`)) return;
  if (action === 'revoke' && !window.confirm('确认撤销这份人工赠送？其他 Stripe 或赠送来源不会受影响。')) return;
  setBusy(true, action === 'extend' ? '正在延长赠送权益…' : '正在撤销赠送权益…');
  try {
    const result = action === 'extend'
      ? await callAdmin('extend_grant', { user_id: state.member.user.id, source_ref: sourceRef, duration_days: days })
      : await callAdmin('revoke_grant', { user_id: state.member.user.id, source_ref: sourceRef, reason: 'Revoked from membership operations console' });
    state.member = result.member;
    renderMember();
    await refreshBootstrap();
    setStatus(els.consoleStatus, action === 'extend' ? `已延长 ${days} 天。` : '人工赠送已撤销。', 'success');
  } catch (error) {
    setStatus(els.consoleStatus, error.message, 'error');
  } finally {
    setBusy(false);
  }
});

els.subscriptionList.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action="cancel"]');
  if (!button || !state.member) return;
  state.pendingSubscription = state.member.subscriptions.find((item) => item.id === button.dataset.subscriptionId);
  if (!state.pendingSubscription) return;
  els.cancelSummary.textContent = `${state.member.user.email} · ${state.pendingSubscription.product_code} · ${state.pendingSubscription.id}`;
  els.cancelMode.value = 'period_end';
  els.cancelConfirmation.value = '';
  els.cancelDialog.showModal();
});

els.paymentList.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action="refund"]');
  if (!button || !state.member) return;
  state.pendingPayment = state.member.payments.find((item) => item.payment_intent === button.dataset.paymentIntent);
  if (!state.pendingPayment) return;
  const remaining = Math.max(0, state.pendingPayment.amount - state.pendingPayment.amount_refunded);
  els.refundSummary.textContent = `${state.member.user.email} · ${state.pendingPayment.payment_intent} · 可退 ${formatMoney(remaining, state.pendingPayment.currency)}`;
  els.refundCurrency.textContent = state.pendingPayment.currency.toUpperCase();
  els.refundAmount.value = (remaining / 100).toFixed(2);
  els.refundAmount.max = (remaining / 100).toFixed(2);
  els.refundConfirmation.value = '';
  els.refundSubscription.innerHTML = [
    '<option value="">不关联订阅</option>',
    ...(state.member.subscriptions || []).map((subscription) => `<option value="${escapeHtml(subscription.id)}">${escapeHtml(subscription.product_code)} · ${escapeHtml(subscription.status)}</option>`)
  ].join('');
  const active = state.member.subscriptions.find((subscription) => ['active', 'trialing', 'past_due'].includes(subscription.status));
  els.refundSubscription.value = active?.id || '';
  els.refundSubscriptionAction.value = active ? 'cancel_now' : 'keep';
  els.refundDialog.showModal();
});

els.refundForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (event.submitter?.value === 'cancel') {
    els.refundDialog.close();
    return;
  }
  if (!state.member || !state.pendingPayment) return;
  if (els.refundConfirmation.value !== 'REFUND') {
    setStatus(els.consoleStatus, '请输入 REFUND 确认退款。', 'error');
    return;
  }
  setBusy(true, '正在向 Stripe 提交退款…');
  try {
    await callAdmin('refund', {
      user_id: state.member.user.id,
      payment_intent: state.pendingPayment.payment_intent,
      amount: Math.round(Number(els.refundAmount.value) * 100),
      refund_reason: els.refundReason.value,
      subscription_id: els.refundSubscription.value || null,
      subscription_action: els.refundSubscriptionAction.value,
      confirmation: els.refundConfirmation.value,
      reason: 'Refund from membership operations console'
    });
    els.refundDialog.close();
    await refreshMember();
    await refreshBootstrap();
    setStatus(els.consoleStatus, '退款请求已提交，Stripe 状态已刷新。', 'success');
  } catch (error) {
    setStatus(els.consoleStatus, error.message, 'error');
  } finally {
    setBusy(false);
  }
});

els.cancelForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (event.submitter?.value === 'cancel') {
    els.cancelDialog.close();
    return;
  }
  if (!state.member || !state.pendingSubscription) return;
  if (els.cancelConfirmation.value !== 'CANCEL') {
    setStatus(els.consoleStatus, '请输入 CANCEL 确认取消。', 'error');
    return;
  }
  setBusy(true, '正在更新 Stripe 订阅…');
  try {
    await callAdmin('cancel_subscription', {
      user_id: state.member.user.id,
      subscription_id: state.pendingSubscription.id,
      mode: els.cancelMode.value,
      confirmation: els.cancelConfirmation.value,
      reason: 'Cancellation from membership operations console'
    });
    els.cancelDialog.close();
    await refreshMember();
    await refreshBootstrap();
    setStatus(els.consoleStatus, '订阅取消设置已提交。', 'success');
  } catch (error) {
    setStatus(els.consoleStatus, error.message, 'error');
  } finally {
    setBusy(false);
  }
});

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((item) => item.classList.toggle('is-active', item === tab));
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.classList.toggle('is-active', panel.dataset.panel === tab.dataset.tab);
    });
  });
});

for (const dialog of [els.refundDialog, els.cancelDialog]) {
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

client.auth.onAuthStateChange((_event, session) => {
  // Invalidate requests immediately, before the deferred bootstrap can run.
  showGate();
  const generation = authGeneration;
  if (session) window.setTimeout(() => {
    if (generation === authGeneration) void secureBootstrap();
  }, 0);
});

const { data, error } = await client.auth.getSession();
if (error) showGate(error.message, 'error');
else if (data.session) await secureBootstrap();
else showGate();
