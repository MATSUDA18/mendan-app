'use strict';

// ===== ここだけ書き換えてください（手順Cでお知らせします） =====
const CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycby1nkM-vLoSczLXFATxnd7tGG9FqyVoZiQrfig1bTnoCOrsINWZCNpm7bY7lD04x8zv/exec',
  CLIENT_ID: '411509566689-hdlqrdv2lm1clc9ua1v5qk47drqf76mo.apps.googleusercontent.com',
};
// ==========================================================

const IDLE_MS = 15 * 60 * 1000;
const JOBS = ['管理者', 'サービス管理責任者', '看護師', '世話人', '支援員', 'ドライバー'];
const KINDS = ['フォローアップ面談', '新入職員面談', '役職者面談'];
const SCOPES = [
  ['tantou', '担当者だけ', '面談した担当者と管理者のみ'],
  ['kyoiku', '教育部だけ', '教育部の全員'],
  ['riji', '理事だけ', '理事の全員'],
  ['tokatsu', '統括だけ', '統括の全員'],
  ['all', '共有メンバー全員', 'このアプリの利用者全員'],
  ['custom', '選んだ人だけ', '下で選んだ人のみ'],
];
const WRITER_ROLES = ['admin', 'kyoiku'];
const state = {
  token: null, user: null, pending: null, secret: '', lastActive: Date.now(), view: 'home', adminTab: 'users',
  recordId: null, search: { from: '', to: '', office_id: '', kind: '', name: '', keyword: '' }, offices: null,
};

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
  state.secret = r.secret;
  $('secretText').textContent = r.secret.match(/.{1,4}/g).join(' ');
  setMsg('copyMsg', '');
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

function canWrite() { return state.user && WRITER_ROLES.includes(state.user.role); }

function go(view, opts) {
  if (view === 'admin' && state.user.role !== 'admin') view = 'home';
  if (view === 'recordForm' && !canWrite()) view = 'records';
  state.view = view;
  if (opts && 'id' in opts) state.recordId = opts.id;
  const navKey = view.startsWith('record') ? 'records' : view;
  for (const b of document.querySelectorAll('nav [data-view]')) {
    if (b.dataset.view === navKey) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
  const renderers = { home: renderHome, records: renderRecords, recordForm: renderRecordForm, recordDetail: renderRecordDetail, admin: renderAdmin };
  (renderers[view] || renderHome)();
}

async function loadOffices() {
  if (!state.offices) state.offices = (await api('offices')).offices;
  return state.offices;
}

function recCard(r) {
  return el('button', { type: 'button', class: 'rec', onclick: () => go('recordDetail', { id: r.id }) },
    el('div', { class: 'top' },
      el('span', { class: 'title' }, r.subject_name),
      el('span', { class: 'badge' }, r.kind)),
    el('div', { class: 'meta' }, r.held_at + '　' + r.office_name + '　' + r.job),
    el('div', { class: 'meta' }, '担当：' + r.created_by_name + '　共有範囲：' + r.scope_label +
      (r.next_date ? '　次回：' + r.next_date : '')));
}

function select(id, options, value, emptyLabel) {
  const s = el('select', { id });
  if (emptyLabel != null) s.append(el('option', { value: '' }, emptyLabel));
  for (const o of options) {
    const [v, label] = Array.isArray(o) ? o : [o, o];
    s.append(el('option', { value: v, selected: v === value }, label));
  }
  return s;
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
  const recent = el('div', { class: 'list' }, el('p', { class: 'muted' }, '読み込み中…'));
  const upcoming = el('div', { class: 'list' }, el('p', { class: 'muted' }, '読み込み中…'));
  view.replaceChildren(
    el('div', { class: 'head-row' },
      el('h1', null, 'ホーム'),
      canWrite() ? el('button', { type: 'button', class: 'btn primary', onclick: () => go('recordForm', { id: null }) }, '面談記録を登録する') : null),
    el('div', { class: 'notice' }, '試験運用中です。同意画面ができるまでは、実際の面談記録ではなく仮のデータで試してください。'),
    el('div', { class: 'card' }, el('h2', null, '最近の面談記録'), recent,
      el('button', { type: 'button', class: 'btn', onclick: () => go('records') }, 'すべての記録を見る・検索する')),
    el('div', { class: 'card' }, el('h2', null, '今後2週間の次回面談予定'), upcoming)
  );
  try {
    const r = await api('home');
    recent.replaceChildren(...(r.recent.length ? r.recent.map(recCard) : [el('p', { class: 'muted' }, 'まだ記録はありません。')]));
    upcoming.replaceChildren(...(r.upcoming.length
      ? r.upcoming.map((x) => el('button', { type: 'button', class: 'rec', onclick: () => go('recordDetail', { id: x.id }) },
        el('div', { class: 'top' }, el('span', { class: 'title' }, x.next_date), el('span', null, x.subject_name)),
        el('div', { class: 'meta' }, x.office_name + '　前回：' + x.held_at.slice(0, 10) + '（' + x.kind + '）')))
      : [el('p', { class: 'muted' }, '予定はありません。')]));
  } catch (e) {
    recent.replaceChildren(el('p', { class: 'msg err' }, e.message));
    upcoming.replaceChildren();
  }
}

// ---------- 面談記録：一覧と検索 ----------
async function renderRecords() {
  const view = $('view');
  const s = state.search;
  const results = el('div', { class: 'list' }, el('p', { class: 'muted' }, '読み込み中…'));
  const count = el('p', { class: 'muted', role: 'status' });
  let offices = [];
  try { offices = await loadOffices(); } catch (e) { /* 下で表示 */ }

  const form = el('form', { class: 'card' },
    el('h2', null, '検索・絞り込み'),
    el('div', { class: 'grid' },
      field('実施日（から）', el('input', { id: 'sFrom', type: 'date', value: s.from })),
      field('実施日（まで）', el('input', { id: 'sTo', type: 'date', value: s.to })),
      field('事業所', select('sOffice', offices.map((o) => [o.id, o.name]), s.office_id, '全事業所')),
      field('面談の種類', select('sKind', KINDS, s.kind, 'すべて')),
      field('対象者氏名', el('input', { id: 'sName', value: s.name, autocomplete: 'off' })),
      field('面談内容のキーワード', el('input', { id: 'sWord', value: s.keyword, autocomplete: 'off' }))),
    el('div', { class: 'actions' },
      el('button', { type: 'submit', class: 'btn primary' }, '検索'),
      el('button', { type: 'button', class: 'btn', onclick: () => { state.search = { from: '', to: '', office_id: '', kind: '', name: '', keyword: '' }; renderRecords(); } }, '条件をクリア')));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    state.search = { from: $('sFrom').value, to: $('sTo').value, office_id: $('sOffice').value, kind: $('sKind').value, name: $('sName').value.trim(), keyword: $('sWord').value.trim() };
    runSearch(results, count);
  });

  view.replaceChildren(
    el('div', { class: 'head-row' },
      el('h1', null, '面談記録'),
      canWrite() ? el('button', { type: 'button', class: 'btn primary', onclick: () => go('recordForm', { id: null }) }, '面談記録を登録する') : null),
    form, count, results);
  runSearch(results, count);
}

async function runSearch(results, count) {
  results.replaceChildren(el('p', { class: 'muted' }, '検索しています…'));
  try {
    const r = await api('searchRecords', state.search);
    count.textContent = r.total + '件' + (r.total > r.items.length ? '（新しい順に' + r.items.length + '件を表示）' : '') + '　※あなたが見られる記録だけが表示されます。';
    results.replaceChildren(...(r.items.length ? r.items.map(recCard) : [el('p', { class: 'muted' }, '該当する記録はありません。')]));
  } catch (e) {
    results.replaceChildren(el('p', { class: 'msg err' }, e.message));
  }
}

// ---------- 面談記録：詳細 ----------
async function renderRecordDetail() {
  const view = $('view');
  view.replaceChildren(el('p', { class: 'muted' }, '読み込み中…'));
  let r;
  try { r = (await api('getRecord', { id: state.recordId })).record; }
  catch (e) {
    view.replaceChildren(el('p', { class: 'msg err' }, e.message), el('button', { type: 'button', class: 'btn', onclick: () => go('records') }, '一覧へ戻る'));
    return;
  }
  const scopeText = r.scope === 'custom' ? '選んだ人だけ（' + r.scope_member_names.join('、') + '）' : r.scope_label;
  const del = r.can_delete ? el('button', { type: 'button', class: 'btn danger' }, 'この記録を削除') : null;
  if (del) del.addEventListener('click', async () => {
    if (!window.confirm('この記録を削除しますか？一覧や検索に表示されなくなります。')) return;
    try { await api('adminDeleteRecord', { id: r.id }); go('records'); } catch (e) { window.alert(e.message); }
  });
  view.replaceChildren(
    el('button', { type: 'button', class: 'btn', style: 'align-self:flex-start', onclick: () => go('records') }, '← 面談記録の一覧へ'),
    el('div', { class: 'card' },
      el('div', { class: 'top', style: 'display:flex;flex-wrap:wrap;gap:10px;align-items:center' },
        el('h1', null, r.subject_name), el('span', { class: 'badge' }, r.kind)),
      el('dl', { class: 'info' },
        el('div', null, el('dt', null, '実施日時'), el('dd', null, r.held_at)),
        el('div', null, el('dt', null, '事業所'), el('dd', null, r.office_name)),
        el('div', null, el('dt', null, '職種'), el('dd', null, r.job)),
        el('div', null, el('dt', null, '担当'), el('dd', null, r.created_by_name)),
        el('div', null, el('dt', null, '次回面談予定日'), el('dd', null, r.next_date || '未定'))),
      el('div', { class: 'scope-box' }, el('strong', null, '共有範囲：' + scopeText), '（担当者と管理者は常に閲覧できます）'),
      el('h2', null, '面談内容'),
      el('div', { class: 'content' }, r.content || '（未入力）'),
      r.updated_at ? el('p', { class: 'muted' }, '最終更新：' + r.updated_at) : null,
      el('div', { class: 'actions' },
        r.can_edit ? el('button', { type: 'button', class: 'btn primary', onclick: () => go('recordForm', { id: r.id }) }, '編集する') : null,
        del)));
}

// ---------- 面談記録：登録・編集 ----------
function nowLocal() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
}

async function renderRecordForm() {
  const view = $('view');
  view.replaceChildren(el('p', { class: 'muted' }, '読み込み中…'));
  const editing = !!state.recordId;
  let rec = { held_raw: nowLocal(), office_id: '', subject_name: '', job: '', kind: '', content: '', next_raw: '', scope: '', scope_members: [] };
  let offices, members;
  try {
    [offices, members] = await Promise.all([loadOffices(), api('members').then((x) => x.members)]);
    if (editing) rec = (await api('getRecord', { id: state.recordId })).record;
  } catch (e) {
    view.replaceChildren(el('p', { class: 'msg err' }, e.message));
    return;
  }
  // 編集中の記録の事業所が非表示になっていても選べるようにする
  if (editing && rec.office_id && !offices.some((o) => o.id === rec.office_id)) offices = offices.concat([{ id: rec.office_id, name: rec.office_name + '（非表示）' }]);

  const memberBox = el('div', { class: 'member-grid', hidden: rec.scope !== 'custom' },
    members.filter((m) => m.email !== state.user.email).map((m) =>
      el('label', { class: 'choice' },
        el('input', { type: 'checkbox', name: 'member', value: m.email, checked: rec.scope_members.includes(m.email) }),
        m.name + '（' + m.roleLabel + '）')));
  const scopeChoices = el('div', { class: 'choices' }, SCOPES.map(([key, label, note]) => {
    const input = el('input', { type: 'radio', name: 'scope', value: key, checked: rec.scope === key, required: true });
    return el('label', { class: 'choice' + (rec.scope === key ? ' on' : '') }, input,
      el('span', null, el('strong', null, label), el('br'), el('span', { class: 'muted' }, note)));
  }));
  scopeChoices.addEventListener('change', () => {
    const v = (scopeChoices.querySelector('input:checked') || {}).value;
    for (const l of scopeChoices.querySelectorAll('.choice')) l.classList.toggle('on', l.querySelector('input').checked);
    memberBox.hidden = v !== 'custom';
  });

  const form = el('form', { class: 'card' },
    el('div', { class: 'grid' },
      field('面談実施日時', el('input', { id: 'fHeld', type: 'datetime-local', value: rec.held_raw, required: true })),
      field('事業所', select('fOffice', offices.map((o) => [o.id, o.name]), rec.office_id, '選んでください')),
      field('対象者氏名', el('input', { id: 'fName', value: rec.subject_name, maxlength: '50', required: true, autocomplete: 'off' })),
      field('職種', select('fJob', JOBS, rec.job, '選んでください')),
      field('面談の種類', select('fKind', KINDS, rec.kind, '選んでください')),
      field('次回面談予定日（未定なら空欄）', el('input', { id: 'fNext', type: 'date', value: rec.next_raw }))),
    field('面談内容', el('textarea', { id: 'fContent', maxlength: '20000' })),
    el('fieldset', { style: 'border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:8px' },
      el('legend', { style: 'font-size:14px;font-weight:600;padding:0 0 8px' }, '共有範囲（対象者の同意に合わせて選んでください）'),
      scopeChoices, memberBox,
      el('p', { class: 'muted' }, 'どの範囲を選んでも、担当者（あなた）と管理者は閲覧できます。')),
    el('div', { class: 'actions' },
      el('button', { type: 'submit', class: 'btn primary' }, editing ? '変更を保存する' : '登録する'),
      el('button', { type: 'button', class: 'btn', onclick: () => (editing ? go('recordDetail', { id: rec.id }) : go('records')) }, 'やめる')),
    el('p', { id: 'fMsg', class: 'msg', role: 'status' }));
  form.querySelector('#fContent').value = rec.content;
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const scope = (form.querySelector('input[name=scope]:checked') || {}).value || '';
    const data = {
      id: editing ? rec.id : '',
      held_at: $('fHeld').value, office_id: $('fOffice').value, subject_name: $('fName').value.trim(),
      job: $('fJob').value, kind: $('fKind').value, next_date: $('fNext').value, content: $('fContent').value,
      scope, scope_members: [...form.querySelectorAll('input[name=member]:checked')].map((x) => x.value),
    };
    const btn = ev.submitter || form.querySelector('[type=submit]');
    btn.disabled = true;
    setMsg('fMsg', '保存しています…');
    try {
      const r = await api('saveRecord', { record: data });
      go('recordDetail', { id: r.id });
    } catch (e) {
      setMsg('fMsg', e.message, true);
      btn.disabled = false;
    }
  });

  view.replaceChildren(el('h1', null, editing ? '面談記録の編集' : '面談記録の登録'), form);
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
  $('copySecret').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(state.secret);
      setMsg('copyMsg', 'コピーしました。Google Authenticatorに貼り付けてください。');
    } catch (e) {
      setMsg('copyMsg', 'コピーできませんでした。灰色の欄の文字を長押ししてコピーしてください。', true);
    }
  });
  for (const b of document.querySelectorAll('nav [data-view]')) b.addEventListener('click', () => go(b.dataset.view));
  $('logoutBtn').addEventListener('click', () => signOut('ログアウトしました。', false));

  // 右クリック禁止（記録の持ち出し防止のため）
  document.addEventListener('contextmenu', (ev) => { if (state.token) ev.preventDefault(); });

  // 入力や操作をしている間は、ログイン状態を保つ（記録を書いている途中でログアウトしないように）
  let lastTouch = Date.now();
  for (const ev of ['keydown', 'input', 'pointerdown', 'scroll']) document.addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true, capture: true });
  setInterval(() => {
    if (state.token && Date.now() - lastTouch < 4 * 60 * 1000) api('me').catch(() => {});
  }, 4 * 60 * 1000);

  // 一定時間操作がなければログアウト・透かしの時刻を更新
  setInterval(() => {
    if (!state.token) return;
    if (Date.now() - Math.max(state.lastActive, lastTouch) > IDLE_MS) signOut('一定時間操作がなかったため、ログアウトしました。', false);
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
