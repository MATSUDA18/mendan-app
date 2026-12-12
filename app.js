'use strict';

// ===== ここだけ書き換えてください（手順Cでお知らせします） =====
const CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycby1nkM-vLoSczLXFATxnd7tGG9FqyVoZiQrfig1bTnoCOrsINWZCNpm7bY7lD04x8zv/exec',
  CLIENT_ID: '411509566689-hdlqrdv2lm1clc9ua1v5qk47drqf76mo.apps.googleusercontent.com',
};
// ==========================================================

const IDLE_MS = 15 * 60 * 1000;
const state = { token: null, user: null, pending: null, lastActive: Date.now(), view: 'home', adminTab: 'users' };

// ---------- 小さな道具 ----------
function $(id) { return document.getElementById(id); }

function el(tag, attrs, ...children) {
  const e = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v == null) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, v);
    }
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    e.append(c.nodeType ? c : String(c));
  }
  return e;
}

function field(labelText, input) {
  return el('div', { class: 'field' }, el('label', { for: input.id }, labelText), input);
}

function setMsg(id, text, isErr) {
  const m = $(id);
  if (!m) return;
  m.textContent = text || '';
  m.classList.toggle('err', !!isErr);
}

function show(name) {
  for (const s of document.querySelectorAll('[data-screen]')) s.hidden = s.dataset.screen !== name;
  window.scrollTo(0, 0);
}

function isPhone() { return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent); }

function configured() {
  return CONFIG.API_URL.startsWith('https://') && !CONFIG.CLIENT_ID.startsWith('ここに');
}

// ---------- サーバーとのやりとり ----------
async function call(action, data) {
  const body = JSON.stringify(Object.assign({ action, token: state.token }, data || {}));
  let res;
  try {
    res = await fetch(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body,
      redirect: 'follow',
      credentials: 'omit',
    });
  } catch (e) {
    throw new Error('通信できませんでした。電波の状態を確認してください。');
  }
  return res.json().catch(() => ({ ok: false, error: 'サーバーの応答を読み取れませんでした。' }));
}

async function api(action, data) {
  const json = await call(action, data);
  if (!json.ok) {
    if (json.code === 'auth') { signOut(json.error, true); }
    else if (json.code === 'restart') { restartLogin(json.error); }
    throw new Error(json.error || 'エラーが起きました。');
  }
  state.lastActive = Date.now();
  return json;
}

// ---------- ログイン ----------
function initGoogle() {
  if (!configured()) {
    setMsg('loginMsg', '設定がまだ完了していません（管理者向け：app.js の API_URL と CLIENT_ID）。', true);
    return;
  }
  if (!window.google || !google.accounts || !google.accounts.id) { setTimeout(initGoogle, 200); return; }
  google.accounts.id.initialize({ client_id: CONFIG.CLIENT_ID, callback: onGoogle, auto_select: false, ux_mode: 'popup' });
  google.accounts.id.renderButton($('gbtn'), { theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', locale: 'ja' });
}

async function onGoogle(resp) {
  setMsg('loginMsg', '確認しています…');
  try {
    const r = await api('login', { idToken: resp.credential });
    state.pending = r.pending;
    setMsg('loginMsg', '');
    if (r.step === 'enroll') showEnroll(r);
    else { $('codeInput').value = ''; setMsg('codeMsg', ''); show('code'); $('codeInput').focus(); }
  } catch (e) {
    setMsg('loginMsg', e.message, true);
  }
}

function showEnroll(r) {
  $('otpLink').href = r.otpauth;
  $('otpLink').hidden = !isPhone();
  $('secretText').textContent = r.secret.match(/.{1,4}/g).join(' ');
  const qr = $('qr');
  qr.replaceChildren();
  if (window.QRCode) new QRCode(qr, { text: r.otpauth, width: 200, height: 200, correctLevel: QRCode.CorrectLevel.M });
  else qr.hidden = true;
  $('enrollCode').value = '';
  setMsg('enrollMsg', '');
  show('enroll');
}

async function submitCode(inputId, msgId, btn) {
  const code = $(inputId).value.replace(/\D/g, '');
  if (code.length !== 6) { setMsg(msgId, '6桁の数字を入力してください。', true); return; }
  btn.disabled = true;
  setMsg(msgId, '確認しています…');
  try {
    const r = await api('verifyCode', { pending: state.pending, code });
    state.token = r.token;
    state.user = r.user;
    state.pending = null;
    try { sessionStorage.setItem('mtoken', r.token); } catch (e) { /* 保存できなくても続ける */ }
    startApp();
  } catch (e) {
    setMsg(msgId, e.message, true);
  } finally {
    btn.disabled = false;
  }
}

function restartLogin(message) {
  state.pending = null;
  show('login');
  setMsg('loginMsg', message || '', !!message);
}

function signOut(message, isErr) {
  const token = state.token;
  state.token = null;
  state.user = null;
  try { sessionStorage.removeItem('mtoken'); } catch (e) { /* 無視 */ }
  if (token) call('logout', { token }).catch(() => {});
  $('wm').replaceChildren();
  $('view').replaceChildren();
  if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
  show('login');
  setMsg('loginMsg', message || '', !!isErr);
}

// ---------- アプリ本体 ----------
function startApp() {
  $('whoName').textContent = state.user.name + '（' + state.user.roleLabel + '）';
  for (const b of document.querySelectorAll('[data-admin-only]')) b.hidden = state.user.role !== 'admin';
  show('app');
  drawWatermark();
  go('home');
}

function go(view) {
  if (view === 'admin' && state.user.role !== 'admin') view = 'home';
  state.view = view;
  for (const b of document.querySelectorAll('nav [data-view]')) {
    if (b.dataset.view === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  if (view === 'admin') renderAdmin(); else renderHome();
}

function drawWatermark() {
  if (!state.user) return;
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const text = state.user.name + '　' + d.getFullYear() + '/' + p(d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  const wm = $('wm');
  wm.replaceChildren();
  for (let i = 0; i < 60; i++) wm.append(el('span', null, text));
}

async function renderHome() {
  const view = $('view');
  const officeList = el('ul', { class: 'steps' }, el('li', null, '読み込み中…'));
  view.replaceChildren(
    el('h1', null, 'ホーム'),
    el('div', { class: 'card' },
      el('h2', null, 'ようこそ、' + state.user.name + 'さん'),
      el('p', null, 'いまは準備段階です。ログイン・6桁コード・利用者と事業所の管理まで使えます。'),
      el('p', { class: 'muted' }, '面談記録・確認チェック・コメント・課題一覧・同意画面は、この後の段階で追加します。')
    ),
    el('div', { class: 'card' }, el('h2', null, '登録されている事業所'), officeList)
  );
  try {
    const r = await api('offices');
    officeList.replaceChildren(...r.offices.map((o) => el('li', null, o.name)));
  } catch (e) {
    officeList.replaceChildren(el('li', null, e.message));
  }
}

// ---------- 管理（松田さんだけ） ----------
function renderAdmin() {
  const view = $('view');
  const body = el('div', { class: 'list' });
  const tabs = [['users', '利用者'], ['offices', '事業所'], ['logs', 'ログイン・操作の記録']];
  view.replaceChildren(
    el('h1', null, '管理'),
    el('p', { class: 'muted' }, 'この画面は管理者だけに表示されます。'),
    el('div', { class: 'tabs', role: 'tablist' }, tabs.map(([key, label]) =>
      el('button', { type: 'button', role: 'tab', 'aria-selected': String(state.adminTab === key), onclick: () => { state.adminTab = key; renderAdmin(); } }, label))),
    body
  );
  body.append(el('p', { class: 'muted' }, '読み込み中…'));
  const loaders = { users: adminUsers, offices: adminOffices, logs: adminLogs };
  loaders[state.adminTab](body).catch((e) => body.replaceChildren(el('p', { class: 'msg err' }, e.message)));
}

function roleSelect(id, roles, value, disabled) {
  return el('select', { id, disabled: !!disabled },
    Object.entries(roles).map(([k, v]) => el('option', { value: k, selected: k === value }, v)));
}

async function adminUsers(box) {
  const r = await api('adminUsers');
  const roles = r.roles;
  const form = el('form', { class: 'card' },
    el('h2', null, '利用者を追加'),
    el('div', { class: 'grid' },
      field('Gmailアドレス', el('input', { id: 'nuEmail', type: 'email', required: true, autocomplete: 'off', autocapitalize: 'off' })),
      field('氏名', el('input', { id: 'nuName', required: true, autocomplete: 'off' })),
      field('区分', roleSelect('nuRole', roles, 'riji'))
    ),
    el('button', { class: 'btn primary', type: 'submit' }, '追加する'),
    el('p', { id: 'nuMsg', class: 'msg', role: 'status' }),
    el('p', { class: 'muted' }, '追加した方は、そのGmailでログインすると、最初に6桁コードの登録画面が出ます。')
  );
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    setMsg('nuMsg', '追加しています…');
    try {
      await api('adminAddUser', { email: $('nuEmail').value, name: $('nuName').value, role: $('nuRole').value });
      renderAdmin();
    } catch (e) { setMsg('nuMsg', e.message, true); }
  });

  const rows = r.users.map((u) => {
    const self = u.email === state.user.email;
    const msgId = 'um_' + Math.random().toString(36).slice(2);
    const sel = roleSelect('', roles, u.role, self);
    sel.setAttribute('aria-label', u.name + 'の区分');
    sel.addEventListener('change', async () => {
      try { await api('adminUpdateUser', { email: u.email, role: sel.value }); renderAdmin(); }
      catch (e) { setMsg(msgId, e.message, true); sel.value = u.role; }
    });
    const toggle = el('button', { type: 'button', class: 'btn small' + (u.active ? ' danger' : ''), disabled: self }, u.active ? '利用停止' : '利用再開');
    toggle.addEventListener('click', async () => {
      if (u.active && !window.confirm(u.name + 'さんの利用を停止しますか？すぐにログインできなくなります。')) return;
      try { await api('adminUpdateUser', { email: u.email, active: !u.active }); renderAdmin(); }
      catch (e) { setMsg(msgId, e.message, true); }
    });
    const reset = el('button', { type: 'button', class: 'btn small', disabled: !u.hasCode }, '6桁コードを再設定');
    reset.addEventListener('click', async () => {
      if (!window.confirm(u.name + 'さんの6桁コードを再設定しますか？次のログイン時に登録し直しになります。')) return;
      try { await api('adminResetCode', { email: u.email }); renderAdmin(); }
      catch (e) { setMsg(msgId, e.message, true); }
    });
    return el('div', { class: 'row' },
      el('div', { class: 'main' },
        el('div', { class: 'name' }, u.name, ' ',
          el('span', { class: 'badge' + (u.active ? '' : ' off') }, u.active ? '利用中' : '停止中'), ' ',
          u.hasCode ? null : el('span', { class: 'badge warn' }, '6桁コード未登録')),
        el('div', { class: 'sub' }, u.email)),
      sel, toggle, reset,
      el('p', { id: msgId, class: 'msg', role: 'status', style: 'flex-basis:100%' }));
  });

  box.replaceChildren(form, el('h2', null, '登録されている利用者（' + r.users.length + '名）'), ...rows);
}

async function adminOffices(box) {
  const r = await api('adminOffices');
  const form = el('form', { class: 'card' },
    el('h2', null, '事業所を追加'),
    field('事業所名', el('input', { id: 'noName', required: true, autocomplete: 'off' })),
    el('button', { class: 'btn primary', type: 'submit' }, '追加する'),
    el('p', { id: 'noMsg', class: 'msg', role: 'status' })
  );
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    setMsg('noMsg', '追加しています…');
    try { await api('adminAddOffice', { name: $('noName').value }); renderAdmin(); }
    catch (e) { setMsg('noMsg', e.message, true); }
  });
  const rows = r.offices.map((o) => {
    const btn = el('button', { type: 'button', class: 'btn small' }, o.active ? '非表示にする' : '表示に戻す');
    btn.addEventListener('click', async () => {
      try { await api('adminUpdateOffice', { id: o.id, active: !o.active }); renderAdmin(); }
      catch (e) { window.alert(e.message); }
    });
    return el('div', { class: 'row' },
      el('div', { class: 'main' }, el('span', { class: 'name' }, o.name), ' ',
        el('span', { class: 'badge' + (o.active ? '' : ' off') }, o.active ? '表示中' : '非表示')),
      btn);
  });
  box.replaceChildren(form, el('p', { class: 'muted' }, '非表示にしても、過去の記録は残ります。'), ...rows);
}

async function adminLogs(box) {
  const r = await api('adminLogs', { limit: 300 });
  const table = el('div', { class: 'table-box' },
    el('table', null,
      el('thead', null, el('tr', null, el('th', null, '日時'), el('th', null, '利用者'), el('th', null, '操作'), el('th', null, '内容'))),
      el('tbody', null, r.logs.length
        ? r.logs.map((l) => el('tr', null,
          el('td', { style: 'white-space:nowrap' }, l.at),
          el('td', null, l.name || l.email),
          el('td', null, l.action),
          el('td', null, l.detail)))
        : el('tr', null, el('td', { colspan: '4' }, 'まだ記録はありません。')))));
  box.replaceChildren(el('p', { class: 'muted' }, '新しい順に最大300件を表示しています。'), table);
}

// ---------- 起動 ----------
document.addEventListener('DOMContentLoaded', async () => {
  $('enrollForm').addEventListener('submit', (ev) => { ev.preventDefault(); submitCode('enrollCode', 'enrollMsg', ev.submitter || ev.target.querySelector('[type=submit]')); });
  $('codeForm').addEventListener('submit', (ev) => { ev.preventDefault(); submitCode('codeInput', 'codeMsg', ev.submitter || ev.target.querySelector('[type=submit]')); });
  for (const b of document.querySelectorAll('[data-restart]')) b.addEventListener('click', () => restartLogin(''));
  for (const b of document.querySelectorAll('nav [data-view]')) b.addEventListener('click', () => go(b.dataset.view));
  $('logoutBtn').addEventListener('click', () => signOut('ログアウトしました。', false));

  // 右クリック禁止（記録の持ち出し防止のため）
  document.addEventListener('contextmenu', (ev) => { if (state.token) ev.preventDefault(); });

  // 一定時間操作がなければログアウト・透かしの時刻を更新
  setInterval(() => {
    if (!state.token) return;
    if (Date.now() - state.lastActive > IDLE_MS) signOut('一定時間操作がなかったため、ログアウトしました。', false);
    else drawWatermark();
  }, 30 * 1000);

  initGoogle();

  // 同じタブで再読み込みした場合は、ログイン状態を引き継ぐ
  let saved = null;
  try { saved = sessionStorage.getItem('mtoken'); } catch (e) { /* 無視 */ }
  if (saved && configured()) {
    state.token = saved;
    try {
      const r = await api('me');
      state.user = r.user;
      startApp();
    } catch (e) { /* ログイン画面のまま */ }
  }
});
