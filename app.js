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
const ISSUE_STATUSES = ['継続して面談を実施', 'その他の助言・対応が必要', '解決済み'];
const state = {
  token: null, user: null, pending: null, secret: '', lastActive: Date.now(), view: 'home', adminTab: 'users',
  recordId: null, issueFilter: { status: '', office_id: '' }, search: { from: '', to: '', office_id: '', kind: '', name: '', keyword: '' }, offices: null,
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
    setMsg('loginMsg', '');
    if (r.step === 'done') { finishLogin(r); return; }   // 見るだけの方はGmailだけで完了
    state.pending = r.pending;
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
    finishLogin(r);
  } catch (e) {
    setMsg(msgId, e.message, true);
  } finally {
    btn.disabled = false;
  }
}

function finishLogin(r) {
  state.token = r.token;
  state.user = r.user;
  state.pending = null;
  try { sessionStorage.setItem('mtoken', r.token); } catch (e) { /* 保存できなくても続ける */ }
  startApp();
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
  for (const b of document.querySelectorAll('[data-admin-only]')) b.hidden = !WRITER_ROLES.includes(state.user.role);
  show('app');
  drawWatermark();
  go('home');
}

function canWrite() { return state.user && WRITER_ROLES.includes(state.user.role); }

function go(view, opts) {
  if (view === 'admin' && !canWrite()) view = 'home';
  if (view === 'recordForm' && !canWrite()) view = 'records';
  state.view = view;
  if (opts && 'id' in opts) state.recordId = opts.id;
  const navKey = view.startsWith('record') ? 'records' : view;
  for (const b of document.querySelectorAll('nav [data-view]')) {
    if (b.dataset.view === navKey) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
  const renderers = { home: renderHome, issues: renderIssues, records: renderRecords, recordForm: renderRecordForm, recordDetail: renderRecordDetail, admin: renderAdmin };
  (renderers[view] || renderHome)();
}

async function loadOffices() {
  if (!state.offices) state.offices = (await api('offices')).offices;
  return state.offices;
}

function heldText(r) {
  return r.held_at + (r.end_time ? '〜' + r.end_time : '') + (r.duration_min ? '（' + r.duration_min + '分）' : '');
}

function recCard(r) {
  return el('button', { type: 'button', class: 'rec', onclick: () => go('recordDetail', { id: r.id }) },
    el('div', { class: 'top' },
      el('span', { class: 'title' }, r.subject_name),
      el('span', { class: 'badge' }, r.kind),
      r.confirmed === false ? el('span', { class: 'badge warn' }, '未確認') : null,
      r.unread_comments ? el('span', { class: 'badge warn' }, '未読コメント ' + r.unread_comments) : null),
    el('div', { class: 'meta' }, heldText(r) + '　' + r.office_name + '　' + r.job),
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
  const todo = el('div', { class: 'list' });
  view.replaceChildren(
    el('div', { class: 'head-row' },
      el('h1', null, 'ホーム'),
      canWrite() ? el('button', { type: 'button', class: 'btn primary', onclick: () => go('recordForm', { id: null }) }, '面談記録を登録する') : null),
    el('div', { class: 'notice' }, '試験運用中です。同意画面ができるまでは、実際の面談記録ではなく仮のデータで試してください。'),
    todo,
    el('div', { class: 'card' }, el('h2', null, '最近の面談記録'), recent,
      el('button', { type: 'button', class: 'btn', onclick: () => go('records') }, 'すべての記録を見る・検索する')),
    el('div', { class: 'card' }, el('h2', null, '今後2週間の次回面談予定'), upcoming)
  );
  try {
    const r = await api('home');
    const boxes = [];
    if (r.unconfirmed_count) boxes.push(el('div', { class: 'card' }, el('h2', null, 'まだ確認していない面談記録（' + r.unconfirmed_count + '件）'), ...r.unconfirmed.map(recCard)));
    if (r.issue_counts) {
      const c = r.issue_counts;
      boxes.push(el('div', { class: 'card' },
        el('h2', null, '課題の状況'),
        el('div', { class: 'chips' }, ISSUE_STATUSES.map((s, i) =>
          el('button', { type: 'button', onclick: () => { state.issueFilter = { status: s, office_id: '' }; go('issues'); } },
            s + '：' + (c[s] || 0) + '件')))));
    }
    if (r.unread_comment_count) boxes.push(el('div', { class: 'card' }, el('h2', null, '未読のコメントがある記録（' + r.unread_comment_count + '件）'), ...r.unread_comments.map(recCard)));
    todo.replaceChildren(...boxes);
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
        el('div', null, el('dt', null, '実施日時・面談時間'), el('dd', null, r.duration_min ? heldText(r) : r.held_at + '（面談時間：未入力）')),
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
        del)),
    r.issues ? issuesCard(r) : null,
    r.reads ? readsCard(r) : null,
    r.comments ? commentsCard(r) : null);
}

// ---------- 課題 ----------
function statusBadge(s) {
  return el('span', { class: 'st st-' + Math.max(0, ISSUE_STATUSES.indexOf(s)) }, s);
}

function issueBox(x, opts) {
  const msg = el('p', { class: 'msg', role: 'status' });
  const sel = el('select', { 'aria-label': '対応ステータス' }, ISSUE_STATUSES.map((s) => el('option', { value: s, selected: s === x.status }, s)));
  sel.addEventListener('change', async () => {
    sel.disabled = true;
    try { await api('updateIssue', { id: x.id, status: sel.value }); opts.reload(); }
    catch (e) { msg.textContent = e.message; msg.classList.add('err'); sel.value = x.status; sel.disabled = false; }
  });
  let editBtn = null, delBtn = null;
  if (x.can_edit) {
    editBtn = el('button', { type: 'button', class: 'btn small' }, '文面を直す');
    editBtn.addEventListener('click', async () => {
      const t = window.prompt('課題の内容', x.text);
      if (t == null || t.trim() === x.text) return;
      try { await api('updateIssue', { id: x.id, text: t }); opts.reload(); }
      catch (e) { msg.textContent = e.message; msg.classList.add('err'); }
    });
    delBtn = el('button', { type: 'button', class: 'btn small danger' }, '削除');
    delBtn.addEventListener('click', async () => {
      if (!window.confirm('この課題を削除しますか？')) return;
      try { await api('deleteIssue', { id: x.id }); opts.reload(); }
      catch (e) { msg.textContent = e.message; msg.classList.add('err'); }
    });
  }
  return el('div', { class: 'issue' },
    el('div', { class: 'top', style: 'display:flex;flex-wrap:wrap;gap:8px;align-items:center' }, statusBadge(x.status)),
    el('div', { class: 'text' }, x.text),
    opts.showRecord ? el('button', { type: 'button', class: 'btn small', style: 'align-self:flex-start', onclick: () => go('recordDetail', { id: x.record_id }) },
      x.subject_name + '（' + x.office_name + '・' + x.held_at + '）の記録を開く') : null,
    el('div', { class: 'muted' }, '最終更新：' + x.updated_by_name + '　' + x.updated_at + '（登録：' + x.created_by_name + '）'),
    el('div', { class: 'actions', style: 'align-items:center' }, sel, editBtn, delBtn),
    msg);
}

function issuesCard(r) {
  const list = el('div', { class: 'list' }, r.issues.length ? r.issues.map((x) => issueBox(x, { reload: renderRecordDetail }))
    : [el('p', { class: 'muted' }, 'この面談から出た課題はまだありません。')]);
  let addBox = null;
  if (r.can_add_issue) {
    const input = el('textarea', { id: 'newIssue', maxlength: '500', style: 'min-height:80px' });
    const st = el('select', { id: 'newIssueStatus' }, ISSUE_STATUSES.map((s) => el('option', { value: s }, s)));
    const btn = el('button', { type: 'button', class: 'btn primary' }, '課題を追加');
    const msg = el('p', { class: 'msg', role: 'status' });
    btn.addEventListener('click', async () => {
      const text = input.value.trim();
      if (!text) { msg.textContent = '課題の内容を入力してください。'; msg.classList.add('err'); return; }
      btn.disabled = true;
      try { await api('addIssue', { record_id: r.id, text, status: st.value }); renderRecordDetail(); }
      catch (e) { msg.textContent = e.message; msg.classList.add('err'); btn.disabled = false; }
    });
    addBox = el('div', { class: 'card', style: 'padding:14px' },
      field('新しい課題', input), field('対応ステータス', st), el('div', { class: 'actions' }, btn), msg);
  }
  return el('div', { class: 'card' },
    el('h2', null, 'この面談から出た課題（' + r.issues.length + '件）'), list, addBox,
    el('p', { class: 'muted' }, '課題は、この記録を見られる方だけに表示されます。対応ステータスは見られる方なら誰でも変更でき、変更した人と日時が残ります。'));
}

async function renderIssues() {
  const view = $('view');
  const f = state.issueFilter;
  const list = el('div', { class: 'list' }, el('p', { class: 'muted' }, '読み込み中…'));
  let offices = [];
  try { offices = await loadOffices(); } catch (e) { /* 下で表示 */ }
  const officeSel = select('iOffice', offices.map((o) => [o.id, o.name]), f.office_id, '全事業所');
  officeSel.addEventListener('change', () => { state.issueFilter.office_id = officeSel.value; renderIssues(); });
  const chips = el('div', { class: 'chips', role: 'group', 'aria-label': 'ステータスで絞り込み' });
  view.replaceChildren(
    el('h1', null, '課題一覧'),
    el('p', { class: 'muted' }, '面談記録から切り出した課題です。元の面談記録を見られる方だけに表示されます。'),
    el('div', { class: 'card' }, field('事業所', officeSel), chips),
    list);
  try {
    const r = await api('listIssues', { status: f.status, office_id: f.office_id });
    const total = ISSUE_STATUSES.reduce((n, s) => n + (r.counts[s] || 0), 0);
    const opts = [['', 'すべて', total]].concat(ISSUE_STATUSES.map((s) => [s, s, r.counts[s] || 0]));
    chips.replaceChildren(...opts.map(([v, label, n]) => el('button', { type: 'button', 'aria-pressed': String(f.status === v),
      onclick: () => { state.issueFilter.status = v; renderIssues(); } }, label + ' ' + n)));
    list.replaceChildren(...(r.items.length ? r.items.map((x) => issueBox(x, { reload: renderIssues, showRecord: true }))
      : [el('p', { class: 'muted' }, '該当する課題はありません。')]));
  } catch (e) {
    list.replaceChildren(el('p', { class: 'msg err' }, e.message));
  }
}

// 「確認しました」と、見られる人全員の確認状況
function readsCard(r) {
  const btn = el('button', { type: 'button', class: 'btn primary', disabled: r.confirmed }, r.confirmed ? '確認済みです' : '確認しました');
  const msg = el('p', { class: 'msg', role: 'status' });
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try { await api('confirmRecord', { id: r.id }); renderRecordDetail(); }
    catch (e) { msg.textContent = e.message; msg.classList.add('err'); btn.disabled = false; }
  });
  const done = r.reads.filter((x) => x.confirmed).length;
  return el('div', { class: 'card' },
    el('div', { class: 'head-row' }, el('h2', null, '確認状況（' + done + '/' + r.reads.length + '人）'), btn),
    msg,
    el('div', { class: 'list' }, r.reads.map((x) => el('div', { class: 'row' },
      el('div', { class: 'main' }, el('span', { class: 'name' }, x.name + (x.me ? '（あなた）' : '')), ' ', el('span', { class: 'muted' }, x.role_label)),
      el('span', { class: 'badge' + (x.confirmed ? '' : ' warn') }, x.confirmed ? '確認済み ' + x.at : '未確認')))),
    el('p', { class: 'muted' }, 'この記録を見られる方だけが表示されます。'));
}

function commentsCard(r) {
  const list = el('div', { class: 'list' });
  if (!r.comments.length) list.append(el('p', { class: 'muted' }, 'まだコメントはありません。'));
  for (const c of r.comments) {
    const msg = el('p', { class: 'msg', role: 'status' });
    const ok = c.mine ? null : el('button', { type: 'button', class: 'btn small' + (c.confirmed ? '' : ' primary'), disabled: c.confirmed }, c.confirmed ? '確認済み' : '確認しました');
    if (ok) ok.addEventListener('click', async () => {
      ok.disabled = true;
      try { await api('confirmComment', { comment_id: c.id }); renderRecordDetail(); }
      catch (e) { msg.textContent = e.message; msg.classList.add('err'); ok.disabled = false; }
    });
    const del = c.can_delete ? el('button', { type: 'button', class: 'btn small danger' }, '削除') : null;
    if (del) del.addEventListener('click', async () => {
      if (!window.confirm('このコメントを削除しますか？')) return;
      try { await api('deleteComment', { comment_id: c.id }); renderRecordDetail(); }
      catch (e) { msg.textContent = e.message; msg.classList.add('err'); }
    });
    const seen = c.reads.filter((x) => x.confirmed).map((x) => x.name);
    const notYet = c.reads.filter((x) => !x.confirmed).map((x) => x.name);
    list.append(el('div', { class: 'card', style: 'padding:14px;gap:8px' + (c.confirmed ? '' : ';border:2px solid #d9a13b') },
      el('div', { class: 'muted' }, el('strong', { style: 'color:var(--ink)' }, c.name), '　' + c.at),
      el('div', { class: 'content' }, c.text),
      el('div', { class: 'muted' }, '確認した人：' + (seen.length ? seen.join('、') : 'まだいません') + (notYet.length ? '　／　未確認：' + notYet.join('、') : '')),
      el('div', { class: 'actions' }, ok, del),
      msg));
  }
  const input = el('textarea', { id: 'cmText', maxlength: '2000', style: 'min-height:110px' });
  const send = el('button', { type: 'button', class: 'btn primary' }, 'コメントを送る');
  const smsg = el('p', { class: 'msg', role: 'status' });
  send.addEventListener('click', async () => {
    const text = input.value.trim();
    if (!text) { smsg.textContent = 'コメントを入力してください。'; smsg.classList.add('err'); return; }
    send.disabled = true;
    try { await api('addComment', { id: r.id, text }); renderRecordDetail(); }
    catch (e) { smsg.textContent = e.message; smsg.classList.add('err'); send.disabled = false; }
  });
  return el('div', { class: 'card' },
    el('h2', null, 'コメント（' + r.comments.length + '件）'), list,
    field('コメントを書く', input), el('div', { class: 'actions' }, send), smsg,
    el('p', { class: 'muted' }, 'コメントと確認状況は、この記録を見られる方全員に表示されます。'));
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
  let rec = { held_raw: nowLocal(), duration_min: 0, office_id: '', subject_name: '', job: '', kind: '', content: '', next_raw: '', scope: '', scope_members: [] };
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

  const memberBox = el('div', { class: 'member-grid', hidden: rec.scope !== 'custom' });
  function drawMembers() {
    const officeId = $('fOffice') ? $('fOffice').value : rec.office_id;
    const checked = new Set([...memberBox.querySelectorAll('input:checked')].map((x) => x.value).concat(memberBox.dataset.init ? [] : rec.scope_members));
    memberBox.dataset.init = '1';
    const list = members.filter((m) => m.email !== state.user.email && (m.allOffices || m.offices.includes(officeId)));
    memberBox.replaceChildren(...(list.length ? list.map((m) =>
      el('label', { class: 'choice' },
        el('input', { type: 'checkbox', name: 'member', value: m.email, checked: checked.has(m.email) }),
        m.name + '（' + m.roleLabel + '）')) : [el('p', { class: 'muted' }, officeId ? 'この事業所を見られる人がいません。' : '先に事業所を選んでください。')]));
  }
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

  // 面談時間：よく使う時間はボタン1回、それ以外は「その他」で分数を入力
  const PRESETS = [15, 30, 45, 60, 90];
  let duration = Number(rec.duration_min) || 0;
  const other = el('input', { id: 'fDurOther', type: 'number', inputmode: 'numeric', min: '1', max: '600', step: '1', placeholder: '例：20', style: 'max-width:140px' });
  const otherBox = el('div', { style: 'display:flex;align-items:center;gap:8px', hidden: true }, other, el('span', null, '分'));
  const endText = el('p', { class: 'muted', role: 'status', style: 'margin:0' });
  const chips = el('div', { class: 'chips', role: 'group', 'aria-label': '面談時間' });
  const chipBtns = PRESETS.map((m) => el('button', { type: 'button', 'data-min': String(m) }, m + '分')).concat([el('button', { type: 'button', 'data-min': 'other' }, 'その他')]);
  chips.append(...chipBtns);
  function drawDuration(usingOther) {
    const isPreset = PRESETS.includes(duration);
    const showOther = usingOther || (duration > 0 && !isPreset);
    for (const b of chipBtns) b.setAttribute('aria-pressed', String(b.dataset.min === 'other' ? showOther : !showOther && Number(b.dataset.min) === duration));
    otherBox.hidden = !showOther;
    const held = $('fHeld') ? $('fHeld').value : rec.held_raw;
    const m = /T(\d{2}):(\d{2})/.exec(held || '');
    if (duration > 0 && m) {
      const t = Number(m[1]) * 60 + Number(m[2]) + duration;
      const p = (x) => String(x).padStart(2, '0');
      endText.textContent = m[1] + ':' + m[2] + '〜' + p(Math.floor(t / 60) % 24) + ':' + p(t % 60) + '（' + duration + '分）';
    } else endText.textContent = duration > 0 ? duration + '分' : '面談時間を選んでください。';
  }
  for (const b of chipBtns) b.addEventListener('click', () => {
    if (b.dataset.min === 'other') { duration = Number(other.value) || 0; drawDuration(true); other.focus(); }
    else { duration = Number(b.dataset.min); other.value = ''; drawDuration(false); }
  });
  other.addEventListener('input', () => { duration = Math.round(Number(other.value)) || 0; drawDuration(true); });
  if (duration > 0 && !PRESETS.includes(duration)) other.value = String(duration);
  const durationField = el('div', { class: 'field' },
    el('span', { style: 'font-size:14px;font-weight:600' }, '面談時間'), chips, otherBox, endText);

  const form = el('form', { class: 'card' },
    el('div', { class: 'grid' },
      field('面談実施日時', el('input', { id: 'fHeld', type: 'datetime-local', value: rec.held_raw, required: true }))),
    durationField,
    el('div', { class: 'grid' },
      field('事業所', select('fOffice', offices.map((o) => [o.id, o.name]), rec.office_id, '選んでください')),
      field('対象者氏名', el('input', { id: 'fName', value: rec.subject_name, maxlength: '50', required: true, autocomplete: 'off' })),
      field('職種', select('fJob', JOBS, rec.job, '選んでください')),
      field('面談の種類', select('fKind', KINDS, rec.kind, '選んでください')),
      field('次回面談予定日（未定なら空欄）', el('input', { id: 'fNext', type: 'date', value: rec.next_raw }))),
    field('面談内容', el('textarea', { id: 'fContent', maxlength: '20000' })),
    el('fieldset', { style: 'border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:8px' },
      el('legend', { style: 'font-size:14px;font-weight:600;padding:0 0 8px' }, '共有範囲（対象者の同意に合わせて選んでください）'),
      scopeChoices, memberBox,
      el('p', { class: 'muted' }, 'どの範囲を選んでも、担当者（あなた）と管理者は閲覧できます。理事・統括の方は、この記録の事業所を担当している方にだけ表示されます。')),
    el('div', { class: 'actions' },
      el('button', { type: 'submit', class: 'btn primary' }, editing ? '変更を保存する' : '登録する'),
      el('button', { type: 'button', class: 'btn', onclick: () => (editing ? go('recordDetail', { id: rec.id }) : go('records')) }, 'やめる')),
    el('p', { id: 'fMsg', class: 'msg', role: 'status' }));
  form.querySelector('#fContent').value = rec.content;
  view.replaceChildren(el('h1', null, editing ? '面談記録の編集' : '面談記録の登録'), form);
  drawMembers();
  $('fOffice').addEventListener('change', drawMembers);
  drawDuration(false);
  $('fHeld').addEventListener('input', () => drawDuration(!otherBox.hidden));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const scope = (form.querySelector('input[name=scope]:checked') || {}).value || '';
    const data = {
      id: editing ? rec.id : '',
      held_at: $('fHeld').value, duration_min: duration, office_id: $('fOffice').value, subject_name: $('fName').value.trim(),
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

}

// ---------- 管理（利用者：教育部と管理者／事業所・記録：管理者だけ） ----------
function renderAdmin() {
  state.offices = null;   // 事業所の追加・非表示をすぐ反映する
  const view = $('view');
  const body = el('div', { class: 'list' });
  const isAdmin = state.user.role === 'admin';
  const tabs = isAdmin ? [['users', '利用者'], ['offices', '事業所'], ['logs', 'ログイン・操作の記録']] : [['users', '見るだけの方の登録']];
  if (!tabs.some(([k]) => k === state.adminTab)) state.adminTab = 'users';
  view.replaceChildren(
    el('h1', null, '管理'),
    el('p', { class: 'muted' }, isAdmin ? 'この画面は管理者だけに表示されます（教育部には「見るだけの方の登録」だけが表示されます）。'
      : '理事・統括など、見るだけの方のGmailと、見られる事業所を登録します。登録・変更・停止はすべて管理者に記録されます。'),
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

function officeChecks(name, offices, selected) {
  const all = selected.includes('*');
  const allBox = el('input', { type: 'checkbox', value: '*', checked: all });
  const boxes = offices.map((o) => el('input', { type: 'checkbox', name, value: o.id, checked: !all && selected.includes(o.id), disabled: all }));
  allBox.addEventListener('change', () => { for (const b of boxes) { b.disabled = allBox.checked; if (allBox.checked) b.checked = false; } });
  const wrap = el('div', { class: 'member-grid', style: 'padding-left:0' },
    el('label', { class: 'choice' }, allBox, el('strong', null, '全事業所')),
    offices.map((o, i) => el('label', { class: 'choice' }, boxes[i], o.name)));
  wrap.value = () => (allBox.checked ? ['*'] : boxes.filter((b) => b.checked).map((b) => b.value));
  return wrap;
}

async function adminUsers(box) {
  const [r, offices] = await Promise.all([api('manageUsers'), loadOffices()]);
  const roles = r.roles;
  const isViewerRole = (role) => role === 'riji' || role === 'tokatsu';
  const newOffices = officeChecks('nuOffice', offices, []);
  const newOfficeField = el('div', { class: 'field' }, el('span', { style: 'font-size:14px;font-weight:600' }, '見られる事業所（複数選べます）'), newOffices);
  const roleSel = roleSelect('nuRole', roles, 'riji');
  roleSel.addEventListener('change', () => { newOfficeField.hidden = !isViewerRole(roleSel.value); });
  const form = el('form', { class: 'card' },
    el('h2', null, r.isAdmin ? '利用者を追加' : '見るだけの方を追加'),
    el('div', { class: 'grid' },
      field('Gmailアドレス', el('input', { id: 'nuEmail', type: 'email', required: true, autocomplete: 'off', autocapitalize: 'off' })),
      field('氏名', el('input', { id: 'nuName', required: true, autocomplete: 'off' })),
      field('区分', roleSel)),
    newOfficeField,
    el('button', { class: 'btn primary', type: 'submit' }, '追加する'),
    el('p', { id: 'nuMsg', class: 'msg', role: 'status' }),
    el('p', { class: 'muted' }, '理事・統括の方は、登録したGmailでGoogleログインするだけで使えます（6桁コードは不要）。教育部の方は、初回ログイン時に6桁コードの登録が必要です。'),
    el('p', { class: 'muted' }, 'Google Cloudが「テスト中」の間は、Google Cloudの「対象 → テストユーザー」にも同じGmailの登録が必要です（管理者が行います）。'));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    setMsg('nuMsg', '追加しています…');
    try {
      await api('manageAddUser', { email: $('nuEmail').value, name: $('nuName').value, role: roleSel.value, offices: newOffices.value() });
      renderAdmin();
    } catch (e) { setMsg('nuMsg', e.message, true); }
  });

  const rows = r.users.map((u) => {
    const msgId = 'um_' + Math.random().toString(36).slice(2);
    const sel = roleSelect('', roles[u.role] ? roles : Object.assign({ [u.role]: u.roleLabel }, roles), u.role, !u.canEdit);
    sel.setAttribute('aria-label', u.name + 'の区分');
    sel.addEventListener('change', async () => {
      try { await api('manageUpdateUser', { email: u.email, role: sel.value }); renderAdmin(); }
      catch (e) { setMsg(msgId, e.message, true); sel.value = u.role; }
    });
    const toggle = el('button', { type: 'button', class: 'btn small' + (u.active ? ' danger' : ''), disabled: !u.canEdit }, u.active ? '利用停止' : '利用再開');
    toggle.addEventListener('click', async () => {
      if (u.active && !window.confirm(u.name + 'さんの利用を停止しますか？すぐに見られなくなります。')) return;
      try { await api('manageUpdateUser', { email: u.email, active: !u.active }); renderAdmin(); }
      catch (e) { setMsg(msgId, e.message, true); }
    });
    // 見られる事業所の変更（見るだけの方のみ）
    const editor = el('div', { class: 'card', hidden: true, style: 'flex-basis:100%;padding:14px' });
    const editBtn = isViewerRole(u.role) && u.canEdit ? el('button', { type: 'button', class: 'btn small' }, '見られる事業所を変更') : null;
    if (editBtn) editBtn.addEventListener('click', () => {
      if (!editor.hidden) { editor.hidden = true; return; }
      const checks = officeChecks('eo_' + msgId, offices, u.offices);
      const save = el('button', { type: 'button', class: 'btn primary small' }, '保存する');
      save.addEventListener('click', async () => {
        try { await api('manageUpdateUser', { email: u.email, offices: checks.value() }); renderAdmin(); }
        catch (e) { setMsg(msgId, e.message, true); }
      });
      editor.replaceChildren(el('strong', null, u.name + 'さんが見られる事業所'), checks, el('div', { class: 'actions' }, save,
        el('button', { type: 'button', class: 'btn small', onclick: () => { editor.hidden = true; } }, 'やめる')));
      editor.hidden = false;
    });
    const reset = r.isAdmin && u.isWriter && u.canEdit ? el('button', { type: 'button', class: 'btn small', disabled: !u.hasCode }, '6桁コードを再設定') : null;
    if (reset) reset.addEventListener('click', async () => {
      if (!window.confirm(u.name + 'さんの6桁コードを再設定しますか？次のログイン時に登録し直しになります。')) return;
      try { await api('adminResetCode', { email: u.email }); renderAdmin(); }
      catch (e) { setMsg(msgId, e.message, true); }
    });
    return el('div', { class: 'row' },
      el('div', { class: 'main' },
        el('div', { class: 'name' }, u.name, ' ',
          el('span', { class: 'badge' + (u.active ? '' : ' off') }, u.active ? '利用中' : '停止中'), ' ',
          u.isWriter && !u.hasCode ? el('span', { class: 'badge warn' }, '6桁コード未登録') : null),
        el('div', { class: 'sub' }, u.email),
        el('div', { class: 'sub' }, '見られる事業所：' + u.officeNames.join('、'))),
      sel, editBtn, toggle, reset, editor,
      el('p', { id: msgId, class: 'msg', role: 'status', style: 'flex-basis:100%' }));
  });

  box.replaceChildren(form, el('h2', null, '登録されている' + (r.isAdmin ? '利用者' : '見るだけの方') + '（' + r.users.length + '名）'), ...rows);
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
