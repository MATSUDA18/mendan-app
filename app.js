'use strict';

// ===== ここだけ書き換えてください（手順Cでお知らせします） =====
const CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycby1nkM-vLoSczLXFATxnd7tGG9FqyVoZiQrfig1bTnoCOrsINWZCNpm7bY7lD04x8zv/exec',
  CLIENT_ID: '411509566689-hdlqrdv2lm1clc9ua1v5qk47drqf76mo.apps.googleusercontent.com',
};
// ==========================================================

// 見る用（?mode=view）：教育部の方が、結果・進み具合・予定をさっと見るための入口。入力や変更のボタンは出さない
const VIEW_MODE = new URLSearchParams(location.search).get('mode') === 'view';
if (VIEW_MODE) {
  try {
    const set = (sel, attr, v) => { const n = document.querySelector(sel); if (n) n.setAttribute(attr, v); };
    set('link[rel="apple-touch-icon"]', 'href', 'apple-touch-icon-view.png');
    set('link[rel="manifest"]', 'href', 'manifest-view.webmanifest');
    set('meta[name="apple-mobile-web-app-title"]', 'content', '面談 見る用');
    document.title = '友の会 面談共有（見る用）';
    document.documentElement.classList.add('view-mode');
  } catch (e) { /* 切り替えられなくても使える */ }
}

// ログインは24時間有効（サーバー側で期限を管理）。端末に覚えておき、アプリを閉じてもそのまま入れる
const TOKEN_KEY = 'mtoken';
function saveToken(t) { try { localStorage.setItem(TOKEN_KEY, t); sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* 保存できなくても続ける */ } }
function loadToken() { try { return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }
function dropToken() { try { localStorage.removeItem(TOKEN_KEY); sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* 無視 */ } }
const JOBS = ['管理者', 'サービス管理責任者', '看護師', '世話人', '支援員', 'ドライバー'];
const KINDS = ['フォローアップ面談', '新入職員面談', '役職者面談'];
const SCOPES = [
  ['tantou', '担当者だけ', '面談した担当者と管理者のみ（ほかとは一緒に選べません）'],
  ['kyoiku', '教育部', '教育部の全員'],
  ['riji', '理事', '理事の全員'],
  ['tokatsu', '統括', '統括の全員'],
  ['all', '共有メンバー全員', 'このアプリの利用者全員'],
  ['custom', '選んだ人', '下で選んだ人'],
];
// 共有範囲は複数選べる（「kyoiku,riji」のように並べて送る）。「担当者だけ」「共有メンバー全員」はそれだけで選ぶ
const scopeHas = (scope, key) => String(scope || '').split(',').includes(key);
function scopeCheckboxes(name, initial, onChange) {
  const box = el('div', { class: 'choices' }, SCOPES.map(([k, label, note]) => el('label', { class: 'choice' + (scopeHas(initial, k) ? ' on' : '') },
    el('input', { type: 'checkbox', name, value: k, checked: scopeHas(initial, k) }), el('span', null, el('strong', null, label), el('br'), el('span', { class: 'muted' }, note)))));
  box.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t && t.checked) {
      const alone = t.value === 'tantou' || t.value === 'all';
      for (const x of box.querySelectorAll('input')) if (x !== t && (alone || x.value === 'tantou' || x.value === 'all')) x.checked = false;
    }
    for (const l of box.querySelectorAll('.choice')) l.classList.toggle('on', l.querySelector('input').checked);
    if (onChange) onChange();
  });
  box.value = () => [...box.querySelectorAll('input:checked')].map((x) => x.value).join(',');
  return box;
}
const WRITER_ROLES = ['admin', 'kyoiku'];
const ISSUE_STATUSES = ['継続して面談を実施', 'その他の助言・対応が必要', '解決済み'];

// 同意画面の説明文（案）。文面を変えたら CONSENT_VERSION も変える（どの文面で同意したかを記録するため）
const CONSENT_VERSION = 'draft-2026-12-24';
const CONSENT_IS_DRAFT = true;
const CONSENT_TEXT = [
  'この面談は、働きやすい職場づくりと、困りごとの早い解決のために行います。',
  '面談の内容は、法人の面談記録アプリに記録します。',
  '録音は、記録を正確に作るためだけに使います。記録を作ったあとは、担当者のスマートフォンから削除します。',
  '録音の文字起こしと内容の整理に、担当者が使うAIサービス（入力した内容を学習に使わない設定にしたもの）を使うことがあります。あなたのお名前はAIに入力しません。',
  '記録を見られるのは、下で選んでいただく範囲の人と、面談の担当者、アプリの管理者（教育部 松田）だけです。理事・統括は、担当する事業所の記録だけを見られます。',
  '録音やAIの利用はお断りいただけます。お断りいただいても、不利益になることはありません。',
  '同意の内容は、あとから変更・取り消しができます。教育部にお申し出ください。',
  '記録の保管期間は、面談を行った日から3年間です。3年を過ぎた記録は削除します。',
];
const CONSENT_GROUP_TEXT = 'この面談は、複数の方と一緒に行う同時面談です。記録には他の参加者の発言も含まれるため、記録を見られるのは、参加者全員が選んだ範囲の重なる部分（いちばん狭い範囲）になります。';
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

// 中身を入れ替える（空の部分＝null は表示しない）
function fill(node, ...kids) {
  node.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));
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
    else if (json.code === 'needcode') { openUpgrade(); }
    else if (json.code === 'restart') { restartLogin(json.error); }
    throw new Error(json.error || 'エラーが起きました。');
  }
  state.lastActive = Date.now();
  return viewOnly(json);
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
    const r = await api('login', { idToken: resp.credential, mode: VIEW_MODE ? 'view' : '' });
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
  saveToken(r.token);
  startApp();
}

function restartLogin(message) {
  state.pending = null;
  show('login');
  setMsg('loginMsg', message || '', !!message);
}

function signOut(message, isErr) {
  if (state.locked) setLocked(false);
  state.consents = null;
  state.consentDraft = null;
  state.drafts = {};
  const token = state.token;
  state.token = null;
  state.user = null;
  dropToken();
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
  for (const b of document.querySelectorAll('[data-admin-only]')) b.hidden = VIEW_MODE || !WRITER_ROLES.includes(state.user.role);
  // 教育部の方：見る用の画面、または6桁コードなしでログインしているときは「記録する」ボタン
  const rec = $('recBtn');
  if (rec) rec.hidden = !(canWriteRole() && (VIEW_MODE || state.user.view));
  if (!VIEW_MODE && state.user.view && canWriteRole()) setTimeout(openUpgrade, 0);
  show('app');
  drawWatermark();
  go('home');
}

function canWriteRole() { return !!(state.user && WRITER_ROLES.includes(state.user.role)); }
function canWrite() { return !VIEW_MODE && state.user && !state.user.view && WRITER_ROLES.includes(state.user.role); }
// 見る用では、サーバーが「変更できる」と答えても、変更のボタンは出さない
function viewOnly(json) {
  if (!VIEW_MODE || !json || typeof json !== 'object') return json;
  const walk = (o) => {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (!o || typeof o !== 'object') return;
    for (const k of Object.keys(o)) {
      if (k === 'can_edit' || k === 'canWrite' || k === 'canEdit') o[k] = false;
      else if (o[k] && typeof o[k] === 'object') walk(o[k]);
    }
  };
  walk(json);
  return json;
}

// ---------- 書きかけの保存 ----------
// 入力画面から別のタブへ移っても、画面をそのまま取っておき、戻ったら続きを書ける。
// 端末には保存しない（ログアウト・再読み込みで消える）。
const FORM_VIEWS = { recordForm: '面談記録', trainingForm: '研修記録' };
function formKey(view) {
  if (view === 'recordForm') return 'rec:' + (state.recordId || '') + ':' + (state.recordId ? '' : (state.consents || []).map((c) => c.id).join(','));
  if (view === 'trainingForm') return 'tr:' + (state.trainingId || '') + ':' + ((!state.trainingId && state.trainingPrefill && state.trainingPrefill.schedule_id) || '');
  return '';
}
// 保存した・やめたときは、書きかけを残さない
function leaveForm() { state.formExit = true; }
function stashForm() {
  const cur = state.view;
  if (!FORM_VIEWS[cur]) return;
  state.drafts = state.drafts || {};
  const key = formKey(cur);
  if (state.formExit) { delete state.drafts[key]; state.formExit = false; return; }
  const nodes = [...$('view').childNodes];
  if (!nodes.length || !$('view').querySelector('textarea, input')) return;
  // 書きかけは1件ずつ別に取っておく（別の方の面談を始めても、前の書きかけは消えない）
  const label = cur === 'recordForm'
    ? ((state.consents && !state.recordId) ? state.consents.map((c) => c.subject_name).join('・') + ' さん' : '記録の編集')
    : (state.trainingId ? '記録の編集' : '新しい研修');
  state.drafts[key] = { view: cur, label, nodes, scroll: window.scrollY, recordId: state.recordId, trainingId: state.trainingId,
    consents: state.consents, prefill: state.trainingPrefill, at: new Date() };
}
function resumeDraft(key) {
  const d = state.drafts && state.drafts[key];
  if (!d) return;
  state.recordId = d.recordId; state.trainingId = d.trainingId;
  if (d.consents) state.consents = d.consents;
  state.trainingPrefill = d.prefill;
  go(d.view);
}
function discardDraft(key) { if (state.drafts) delete state.drafts[key]; }
// ホームや一覧に出す「書きかけがあります」
function draftNotices(only) {
  const ds = state.drafts || {};
  const keys = Object.keys(ds).filter((k) => !only || ds[k].view === only);
  // 端末に残っている研修記録の控え（画面を取っておいたものと重ならないもの）
  const dev = (!only || only === 'trainingForm') ? Object.entries(trDraftAll()).filter(([k, d]) => state.user && d.email === state.user.email && !ds[k]) : [];
  const recDev = (!only || only === 'recordForm') ? Object.entries(recDraftAll()).filter(([k, d]) => state.user && d.email === state.user.email && !ds[k]) : [];
  const recNotes = recDev.map(([k, d]) => el('div', { class: 'notice draft-note' },
    el('strong', null, '保存されていない面談記録の書きかけがあります'), el('span', { class: 'muted' }, '（' + d.label + '・' + new Date(d.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + 'ごろ）'),
    el('div', { class: 'actions', style: 'margin-top:6px' },
      el('button', { type: 'button', class: 'btn primary small', onclick: () => {
        if (d.consents) { state.consents = d.consents; state.recordId = null; state.scheduleId = d.scheduleId || null; go('recordForm', { id: null }); }
        else go('recordForm', { id: d.recordId });
      } }, '開いて続きを書く'),
      el('button', { type: 'button', class: 'btn small', onclick: () => { if (window.confirm('この書きかけを消しますか？（同意は残ります）')) { recDraftPut(k, null); go(state.view); } } }, '消す'))));
  const devNotes = dev.map(([k, d]) => el('div', { class: 'notice draft-note' },
    el('strong', null, '保存されていない研修記録の書きかけがあります'), el('span', { class: 'muted' }, '（' + new Date(d.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + 'ごろ）'),
    el('div', { class: 'actions', style: 'margin-top:6px' },
      el('button', { type: 'button', class: 'btn primary small', onclick: () => {
        const m = k.match(/^tr:([^:]*):(.*)$/) || [];
        state.trainingId = m[1] || ''; state.trainingPrefill = m[2] ? { schedule_id: m[2] } : null;
        go('trainingForm');
      } }, '開いて続きを書く'))));
  if (!keys.length && !devNotes.length && !recNotes.length) return null;
  return el('div', { class: 'list' }, recNotes, devNotes, keys.map((k) => {
    const d = ds[k];
    const tm = d.at.getHours() + ':' + String(d.at.getMinutes()).padStart(2, '0');
    return el('div', { class: 'notice draft-note' },
      el('strong', null, '書きかけの' + FORM_VIEWS[d.view] + 'があります'), el('span', { class: 'muted' }, '（' + d.label + '・' + tm + 'ごろ）'),
      el('div', { class: 'actions', style: 'margin-top:6px' },
        el('button', { type: 'button', class: 'btn primary small', onclick: () => resumeDraft(k) }, '続きを書く'),
        el('button', { type: 'button', class: 'btn small', onclick: () => {
          if (!window.confirm('書きかけの' + FORM_VIEWS[d.view] + '（' + d.label + '）を消しますか？')) return;
          discardDraft(k); go(state.view);
        } }, '書きかけを消す')));
  }));
}

function go(view, opts) {
  if (state.locked && view !== 'consent' && view !== 'handback' && view !== 'passNext') return;   // 対象者が操作中は、他の画面に移れない
  stashForm();
  if ((view === 'admin' || view === 'consents') && !canWrite()) view = 'home';
  if ((view === 'consentPrep' || view === 'consent') && !canWrite()) view = 'home';
  if (view === 'recordForm' && !canWrite()) view = 'records';
  if ((view === 'trainingForm' || view === 'trainingReport') && !canWrite()) view = 'trainings';
  if (opts && 'tid' in opts) state.trainingId = opts.tid;
  state.view = view;
  if (opts && 'id' in opts) state.recordId = opts.id;
  const navKey = view.startsWith('record') || view === 'report' ? 'records' : view.startsWith('training') ? 'trainings' : view;
  for (const b of document.querySelectorAll('nav [data-view]')) {
    if (b.dataset.view === navKey) { b.setAttribute('aria-current', 'page'); b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    else b.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
  $('view').classList.toggle('wide', view === 'report' || view === 'trainingReport' || view === 'schedule' || view === 'stats');
  // 書きかけがあれば、作り直さずにそのまま戻す
  const dkey = FORM_VIEWS[view] ? formKey(view) : '';
  const dr = dkey && state.drafts && state.drafts[dkey];
  if (dr) {
    $('view').replaceChildren(...dr.nodes);
    delete state.drafts[dkey];
    requestAnimationFrame(() => window.scrollTo(0, dr.scroll || 0));
    return;
  }
  const renderers = { schedule: renderSchedule, report: renderReport, stats: renderStats, home: renderHome, consentPrep: renderConsentPrep, consent: renderConsent, passNext: renderPassNext, handback: renderHandback, issues: renderIssues, records: renderRecords, recordForm: renderRecordForm, recordDetail: renderRecordDetail, admin: renderAdmin,
    trainings: renderTrainings, trainingForm: renderTrainingForm, trainingDetail: renderTrainingDetail, trainingReport: renderTrainingReport, consents: renderConsents };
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
      el('span', { class: 'badge done-rec' }, '面談'),
      el('span', { class: 'badge' }, r.kind),
      r.participant_count > 1 ? el('span', { class: 'badge' }, '同時面談 ' + r.participant_count + '名') : null,
      r.concern ? el('span', { class: 'badge warn' }, '要フォロー') : null,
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
  // あいさつ（時間帯で変える）と、今日の予定の件数
  const now = new Date();
  const hr = now.getHours();
  const hello = hr < 10 ? 'おはようございます' : hr < 18 ? 'こんにちは' : 'おつかれさまです';
  const todayText = (now.getMonth() + 1) + '月' + now.getDate() + '日（' + '日月火水木金土'[now.getDay()] + '）';
  const todayPill = el('span', { class: 'pill today' }, '今日の面談予定 …');
  const linkBox = el('div');
  const todaySub = el('div', { class: 'sub' }, el('span', { class: 'pill' }, todayText), todayPill);
  const hero = el('div', { class: 'hero' },
    el('h1', null, hello + '、', el('span', { class: 'nm' }, state.user.name.split(/\s/)[0] + 'さん')),
    todaySub);
  const viewBar = VIEW_MODE ? el('div', { class: 'view-bar' },
    el('span', null, el('strong', null, '見る用の画面です。'), '入力や変更のボタンは表示されません。'),
    canWriteRole() ? el('button', { type: 'button', class: 'btn small primary', onclick: openUpgrade }, '記録する画面へ（6桁コード）') : null) : null;
  fill(view,
    viewBar,
    hero,
    draftNotices(),
    openConsentsCard(),
    VIEW_MODE && canWriteRole() ? viewIconCard('home') : null,
    canWrite() ? el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn primary', onclick: () => go('consentPrep') }, '面談を始める')) : null,
    linkBox,
    el('div', { class: 'notice' }, '試験運用中です。同意画面ができるまでは、実際の面談記録ではなく仮のデータで試してください。'),
    todo,
    el('div', { class: 'card' }, el('h2', null, '最近の面談記録'), recent,
      el('button', { type: 'button', class: 'btn', onclick: () => go('records') }, 'すべての記録を見る・検索する')),
    el('div', { class: 'card' }, el('h2', null, '今後2週間の予定'), upcoming,
      el('button', { type: 'button', class: 'btn', onclick: () => go('schedule') }, 'カレンダーで見る')),
    appUrlCard()
  );
  try {
    api('links').then((lr) => {
      if (!lr.items || !lr.items.length) return;
      fill(linkBox, el('div', { class: 'card app-links' }, el('h2', null, 'ほかのアプリ'),
        el('div', { class: 'actions' }, lr.items.map((x) => el('a', { class: 'btn app-link', href: x.url, target: '_blank', rel: 'noopener noreferrer' }, x.name, ' ↗')))));
    }).catch(() => { /* まだサーバーが古いときは出さない */ });
    const r = await api('home');
    const ymd = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    const todayCount = (r.schedules || []).filter((x) => x.date === ymd).length;
    todayPill.textContent = '今日の面談予定 ' + todayCount + '件';
    const boxes = [];
    if (r.expired_count) boxes.push(el('div', { class: 'notice' },
      el('strong', null, '保存期間（3年）を過ぎた面談記録が' + r.expired_count + '件あります。'), ' ',
      el('button', { type: 'button', class: 'btn', style: 'margin-top:8px', onclick: () => { state.adminTab = 'retention'; go('admin'); } }, '確認して削除する')));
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
    fill(todo, ...boxes);
    fill(recent, ...(r.recent.length ? r.recent.map(recCard) : [el('p', { class: 'muted' }, 'まだ記録はありません。')]));
    const sch = (r.schedules || []).map((x) => el('button', { type: 'button', class: 'rec', onclick: () => { state.calMonth = { y: +x.date.slice(0, 4), m: +x.date.slice(5, 7) - 1 }; state.calDay = x.date; go('schedule'); } },
      el('div', { class: 'top' }, el('span', { class: 'title' }, x.date.replace(/-/g, '/').slice(5) + (x.time ? ' ' + x.time : '')), el('span', null, schedTitle(x)), el('span', { class: 'badge' + (x.type === '研修' ? ' train' : '') }, x.type === '研修' ? '研修' : '予定')),
      el('div', { class: 'meta' }, schedPlace(x) + (x.kind ? '　' + x.kind : '') + '　' + schedStaff(x))));
    fill(upcoming, sch, ...(r.upcoming.length
      ? r.upcoming.map((x) => el('button', { type: 'button', class: 'rec', onclick: () => go('recordDetail', { id: x.id }) },
        el('div', { class: 'top' }, el('span', { class: 'title' }, x.next_date), el('span', null, x.subject_name)),
        el('div', { class: 'meta' }, x.office_name + '　前回：' + x.held_at.slice(0, 10) + '（' + x.kind + '）')))
      : sch.length ? [] : [el('p', { class: 'muted' }, '予定はありません。')]));
  } catch (e) {
    fill(recent, el('p', { class: 'msg err' }, e.message));
    upcoming.replaceChildren();
  }
}

// パソコン・iPadで開くときのアドレス（いつでも確認・コピーできるように）
function appUrlCard() {
  const url = location.origin + location.pathname.replace(/index\.html$/, '');
  const msg = el('p', { class: 'msg', role: 'status' });
  const copy = el('button', { type: 'button', class: 'btn small' }, 'アドレスをコピー');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(url); msg.textContent = 'コピーしました。パソコンのブラウザに貼り付けて開いてください。'; }
    catch (e) { msg.textContent = 'コピーできませんでした。上のアドレスを書き写してください。'; }
  });
  return el('div', { class: 'card' },
    el('h2', null, 'パソコン・iPadで開くとき'),
    el('p', null, 'パソコンやiPadのブラウザ（Chrome・Safari・Edgeなど）で、次のアドレスを開いてください。スマホと同じGmailでログインできます' + (canWrite() ? '（教育部・管理者は6桁コードも入力します）' : '') + '。'),
    el('div', { class: 'secret', style: 'user-select:all;-webkit-user-select:all' }, url),
    el('div', { class: 'actions' }, copy), msg);
}

// ---------- 面談記録：一覧と検索 ----------
async function renderRecords() {
  const view = $('view');
  const s = state.search;
  const results = el('div', { class: 'list' }, el('p', { class: 'muted' }, '読み込み中…'));
  const count = el('p', { class: 'muted', role: 'status' });
  let offices = [];
  try { offices = await loadOffices(); } catch (e) { /* 下で表示 */ }
  const quick = el('input', { id: 'sQuick', value: s.quick || '', autocomplete: 'off', placeholder: '氏名・キーワード（例：大原、夜勤）', 'aria-label': '氏名・キーワード' });
  const both = el('input', { type: 'checkbox', id: 'sBoth', checked: !!state.searchBoth });
  const detailOn = !!(s.from || s.to || s.office_id || s.kind || s.name || s.keyword);
  const form = el('form', { class: 'card search-card' },
    el('div', { class: 'quick-row' }, quick, el('button', { type: 'submit', class: 'btn primary' }, '検索')),
    el('label', { class: 'choice' }, both, '研修記録も探す'),
    el('details', { class: 'more', open: detailOn },
      el('summary', null, '詳しい条件（期間・事業所・種類など）' + (detailOn ? '　※指定あり' : '')),
      el('div', { class: 'grid' },
        field('実施日（から）', el('input', { id: 'sFrom', type: 'date', value: s.from })),
        field('実施日（まで）', el('input', { id: 'sTo', type: 'date', value: s.to })),
        field('事業所', select('sOffice', offices.map((o) => [o.id, o.name]), s.office_id, '全事業所')),
        field('面談の種類', select('sKind', KINDS, s.kind, 'すべて')),
        field('対象者氏名', el('input', { id: 'sName', value: s.name, autocomplete: 'off' })),
        field('面談内容のキーワード', el('input', { id: 'sWord', value: s.keyword, autocomplete: 'off' }))),
      el('div', { class: 'actions' },
        el('button', { type: 'submit', class: 'btn primary' }, 'この条件で検索'),
        el('button', { type: 'button', class: 'btn', onclick: () => { state.search = { from: '', to: '', office_id: '', kind: '', name: '', keyword: '', quick: '' }; renderRecords(); } }, '条件をクリア'))));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    state.searchBoth = both.checked;
    state.search = { from: $('sFrom').value, to: $('sTo').value, office_id: $('sOffice').value, kind: $('sKind').value, name: $('sName').value.trim(), keyword: $('sWord').value.trim(), quick: quick.value.trim() };
    runSearch(results, count);
  });
  both.addEventListener('change', () => { state.searchBoth = both.checked; runSearch(results, count); });

  fill(view,
    draftNotices('recordForm'),
    el('div', { class: 'head-row' },
      el('h1', null, '面談記録'),
      canWrite() ? el('button', { type: 'button', class: 'btn primary', onclick: () => go('consentPrep') }, '面談を始める') : null),
    form, count, results);
  runSearch(results, count);
}

// 面談記録の検索（「氏名・キーワード」は、氏名と面談内容のどちらに当てはまっても出す）。研修記録もまとめて探せる
async function runSearch(results, count) {
  fill(results, el('p', { class: 'muted' }, '検索しています…'));
  const s = state.search;
  const base = { from: s.from, to: s.to, office_id: s.office_id, kind: s.kind, name: s.name, keyword: s.keyword };
  try {
    let items = [], total = 0;
    if (s.quick) {
      const [a, b] = await Promise.all([api('searchRecords', Object.assign({}, base, { name: s.quick })), api('searchRecords', Object.assign({}, base, { keyword: s.quick }))]);
      const seen = new Set();
      for (const x of a.items.concat(b.items)) if (!seen.has(x.id)) { seen.add(x.id); items.push(x); }
      total = items.length;
    } else {
      const r = await api('searchRecords', base);
      items = r.items; total = r.total;
    }
    let trs = [];
    if (state.searchBoth) {
      const tr = await api('listTrainings', { from: s.from, to: s.to, office_id: s.office_id, q: s.quick || s.name || s.keyword || '' });
      trs = tr.items;
    }
    const mixed = items.map((x) => ({ at: x.held_at, card: recCard(x) })).concat(trs.map((t) => ({ at: t.held_at, card: trCard(t) })))
      .sort((p, q) => (p.at < q.at ? 1 : p.at > q.at ? -1 : 0));
    count.textContent = '面談記録 ' + total + '件' + (state.searchBoth ? '・研修記録 ' + trs.length + '件' : '') + (total > items.length ? '（新しい順に' + items.length + '件を表示）' : '') + '　※面談記録は、あなたが見られるものだけです。';
    fill(results, ...(mixed.length ? mixed.map((m) => m.card) : [el('p', { class: 'muted' }, '該当する記録はありません。')]));
  } catch (e) {
    fill(results, el('p', { class: 'msg err' }, e.message));
  }
}

// ---------- 面談記録：詳細 ----------
async function renderRecordDetail() {
  const view = $('view');
  fill(view, el('p', { class: 'muted' }, '読み込み中…'));
  let r;
  try { r = (await api('getRecord', { id: state.recordId })).record; }
  catch (e) {
    fill(view, el('p', { class: 'msg err' }, e.message), el('button', { type: 'button', class: 'btn', onclick: () => go('records') }, '一覧へ戻る'));
    return;
  }
  const cleanup = state.afterSave ? el('div', { class: 'notice' }, el('strong', null, '保存しました。'), 'スマホの録音ファイルと、AIとの会話を削除してください。') : null;
  state.afterSave = false;
  const scopeText = scopeHas(r.scope, 'custom') ? r.scope_label + '（' + r.scope_member_names.join('、') + '）' : r.scope_label;
  const del = r.can_delete ? el('button', { type: 'button', class: 'btn danger' }, 'この記録を削除') : null;
  if (del) del.addEventListener('click', async () => {
    if (!window.confirm('この記録を削除しますか？一覧や検索に表示されなくなります。')) return;
    try { await api('adminDeleteRecord', { id: r.id }); go('records'); } catch (e) { window.alert(e.message); }
  });
  fill(view,
    el('button', { type: 'button', class: 'btn', style: 'align-self:flex-start', onclick: () => go('records') }, '← 面談記録の一覧へ'),
    cleanup,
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
      r.themes ? el('h2', null, '話し合ったテーマ') : null,
      r.themes ? el('div', { class: 'content' }, r.themes) : null,
      r.updated_at ? el('p', { class: 'muted' }, '最終更新：' + r.updated_at) : null,
      el('div', { class: 'actions' },
        r.can_edit ? el('button', { type: 'button', class: 'btn primary', onclick: () => go('recordForm', { id: r.id }) }, '編集する') : null,
        r.can_report ? el('button', { type: 'button', class: 'btn', onclick: () => go('report', { id: r.id }) }, '報告書・LINE') : null,
        del)),
    participantsBox(r),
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
  fill(view,
    el('h1', null, '課題一覧'),
    el('p', { class: 'muted' }, '面談記録から切り出した課題です。元の面談記録を見られる方だけに表示されます。'),
    el('div', { class: 'card' },
      periodPicker({ from: f.from || '', to: f.to || '' }, (a, b) => { state.issueFilter.from = a; state.issueFilter.to = b; renderIssues(); }),
      field('事業所', officeSel), chips),
    el('h2', { class: 'period-now' }, periodText(f.from || '', f.to || '') + (f.from || f.to ? '（課題が出た面談の実施日）' : '')),
    list);
  try {
    const r = await api('listIssues', { status: f.status, office_id: f.office_id, from: f.from || '', to: f.to || '' });
    const total = ISSUE_STATUSES.reduce((n, s) => n + (r.counts[s] || 0), 0);
    const opts = [['', 'すべて', total]].concat(ISSUE_STATUSES.map((s) => [s, s, r.counts[s] || 0]));
    fill(chips, ...opts.map(([v, label, n]) => el('button', { type: 'button', 'aria-pressed': String(f.status === v),
      onclick: () => { state.issueFilter.status = v; renderIssues(); } }, label + ' ' + n)));
    const statuses = r.statuses || ISSUE_STATUSES;
    const offName = (offices.find((o) => o.id === f.office_id) || {}).name;
    const byOff = (r.by_office || []).filter((x) => !f.office_id || x.office === offName);
    const totalAll = r.counts_all ? statuses.reduce((n, st) => n + (r.counts_all[st] || 0), 0) : total;
    const chartsCard = totalAll ? el('div', { class: 'viz-grid' },
      vizCard('対応状況の割合', r.counts_all ? '全事業所の課題の数です（下の一覧は、あなたが見られる課題だけです）。' : null, donutChart(statuses.map((st) => ({ key: st, count: (r.counts_all || r.counts)[st] || 0 })), (k) => ISSUE_COLORS[k], { label: '課題の対応状況', icon: (k) => ISSUE_ICONS[k] })),
      byOff.length ? vizCard('事業所ごとの課題', null,
        legend(statuses.map((st) => [ISSUE_ICONS[st] + ' ' + st, ISSUE_COLORS[st]])),
        stackedBarsH(byOff.map((x) => x.office), statuses, (o, st) => ((byOff.find((x) => x.office === o) || {}).counts || {})[st] || 0, (st) => ISSUE_COLORS[st], { label: '事業所ごとの課題' })) : null) : null;
    fill(list, chartsCard, ...(r.items.length ? r.items.map((x) => issueBox(x, { reload: renderIssues, showRecord: true }))
      : [el('p', { class: 'muted' }, '該当する課題はありません。')]));
    drawCharts();
  } catch (e) {
    fill(list, el('p', { class: 'msg err' }, e.message));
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

// AIに渡す指示文（貼り付けたときに、見出しごとに各欄へ振り分ける）
const AI_PROMPT = [
  '以下は職員面談の録音の文字起こしです。次の見出しの形で、日本語で整理してください。',
  '・見出しは【】も含めて、そのまま使ってください。',
  '・分からない項目は「不明」と書いてください。',
  '・人の名前は書かず、「対象者」（複数の場合は「参加者A」「参加者B」）と書いてください。',
  '・話に出ていない内容を、推測で足さないでください。',
  '',
  '【面談の種類】フォローアップ面談／新入職員面談／役職者面談 のどれか1つ',
  '【面談時間】分の数字だけ（例：30）',
  '【面談内容】要点を箇条書きで',
  '【話し合ったテーマ】短い言葉で3〜5個、箇条書きで（例：夜勤の引き継ぎ）',
  '【課題】1行に1つ。なければ「なし」',
  '【次回面談予定日】話に出ていれば日付（例：2027年1月20日）。なければ「なし」',
  '',
  '――ここから文字起こし――',
].join('\n');

const GUIDE = {
  iphone: [
    '「ボイスメモ」で面談を録音します（画面を消しても止まりません）。',
    '録音を選び「…」→「文字起こしを表示」を開き、文字を長押しして「すべてを選択」→「コピー」します。',
    'AIアプリ（ChatGPT・Claude・Geminiなど。学習に使う設定はオフ）を開き、下の「指示文をコピー」で指示文を貼り付け、続けて文字起こしを貼り付けて送ります。',
    'AIの返事をすべてコピーし、下の欄に貼り付けて「各欄に振り分ける」を押します。',
    '内容を確認して保存したら、ボイスメモの録音と、AIとの会話を削除します。',
  ],
  android: [
    '標準の録音アプリ（「レコーダー」「ボイスレコーダー」など。機種で名前が違います）で録音します。',
    '文字起こし機能があれば、文字にしてコピーします。ない場合は、AIアプリ（学習に使う設定はオフ）に録音ファイルを渡します。',
    'AIアプリに、下の「指示文をコピー」で指示文を貼り付け、続けて文字起こし（または録音ファイル）を渡して送ります。',
    'AIの返事をすべてコピーし、下の欄に貼り付けて「各欄に振り分ける」を押します。',
    '内容を確認して保存したら、録音ファイルと、AIとの会話を削除します。',
  ],
};

function applyDict(text, dict) {
  let out = text;
  for (const d of [...dict].sort((a, b) => b.wrong.length - a.wrong.length)) out = out.split(d.wrong).join(d.right);
  return out;
}

// AIの返事を見出しごとに分ける
function parseAi(text, heldRaw) {
  const parts = {};
  const re = /【([^】]+)】/g;
  let m, last = null, lastEnd = 0;
  while ((m = re.exec(text))) {
    if (last) parts[last] = text.slice(lastEnd, m.index).trim();
    last = m[1].trim(); lastEnd = re.lastIndex;
  }
  if (last) parts[last] = text.slice(lastEnd).trim();
  const get = (k) => { for (const key of Object.keys(parts)) if (key.indexOf(k) >= 0) return parts[key]; return ''; };
  const none = (v) => !v || /^(不明|なし|特になし|ない)$/.test(v.replace(/[。．\s]/g, ''));
  const out = { found: Object.keys(parts).length };
  const kind = get('種類');
  out.kind = KINDS.find((k) => kind.indexOf(k) >= 0) || '';
  const dur = get('時間').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const dm = /(\d{1,3})/.exec(dur);
  out.duration = dm && !none(dur) ? Number(dm[1]) : 0;
  out.content = none(get('面談内容')) ? '' : get('面談内容');
  out.themes = none(get('テーマ')) ? '' : get('テーマ');
  out.issues = none(get('課題')) ? [] : get('課題').split(/\n/).map((l) => l.replace(/^\s*([・\-\*●○■□]|\d+[\.\)．、]|[①-⑳])\s*/, '').trim()).filter((l) => l && !none(l));
  const nx = get('次回').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  out.next = '';
  if (!none(nx)) {
    const p2 = (n) => String(n).padStart(2, '0');
    const baseY = Number((heldRaw || '').slice(0, 4)) || new Date().getFullYear();
    const baseM = Number((heldRaw || '').slice(5, 7)) || (new Date().getMonth() + 1);
    let y, mo, d;
    let mm = /(\d{4})\s*[年\/\-.]\s*(\d{1,2})\s*[月\/\-.]\s*(\d{1,2})/.exec(nx);
    if (mm) { y = +mm[1]; mo = +mm[2]; d = +mm[3]; }
    else if ((mm = /(\d{1,2})\s*[月\/]\s*(\d{1,2})/.exec(nx))) { mo = +mm[1]; d = +mm[2]; y = mo < baseM ? baseY + 1 : baseY; }
    if (y && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) out.next = y + '-' + p2(mo) + '-' + p2(d);
  }
  out.transcript = get('文字起こし');
  return out;
}

function participantEditor(p, i, total, feelOpts) {
  const pre = 'p' + i + '_';
  const overall = el('div', { class: 'chips', role: 'group', 'aria-label': '全体の感触' });
  let ov = p.overall || '';
  const ovBtns = feelOpts.feel_overall.map((v) => el('button', { type: 'button', 'aria-pressed': String(v === ov) }, v));
  ovBtns.forEach((b, k) => b.addEventListener('click', () => {
    ov = ov === feelOpts.feel_overall[k] ? '' : feelOpts.feel_overall[k];
    ovBtns.forEach((x, j) => x.setAttribute('aria-pressed', String(feelOpts.feel_overall[j] === ov)));
  }));
  overall.append(...ovBtns);
  const feelBox = el('div', { class: 'member-grid', style: 'padding-left:0' }, feelOpts.feelings.map((f) =>
    el('label', { class: 'choice' }, el('input', { type: 'checkbox', name: pre + 'feel', value: f, checked: (p.feelings || []).includes(f) }), f)));
  const note = el('textarea', { id: pre + 'note', maxlength: '2000', style: 'min-height:90px' });
  note.value = p.note || '';
  const jobSel = select(pre + 'job', JOBS, p.job, '選んでください');
  const box = el('div', { class: 'card', style: 'padding:14px;gap:10px' },
    total > 1 ? el('h3', null, '参加者' + (i + 1) + '：' + p.name) : null,
    field('職種', jobSel),
    el('details', { open: !!(p.overall || (p.feelings || []).length || p.note) },
      el('summary', { style: 'cursor:pointer;font-weight:700;padding:6px 0' }, '面談者の感触（面談のあとに記入）'),
      el('div', { style: 'display:flex;flex-direction:column;gap:10px;padding-top:6px' },
        el('span', { style: 'font-size:14px;font-weight:600' }, '全体の感触'), overall,
        el('span', { style: 'font-size:14px;font-weight:600' }, '気づいたこと（あてはまるものをすべて）'), feelBox,
        field('所感（自由に記入）', note))));
  box.value = () => ({ job: jobSel.value, overall: ov, feelings: [...feelBox.querySelectorAll('input:checked')].map((x) => x.value), note: note.value });
  return box;
}

async function renderRecordForm() {
  const view = $('view');
  fill(view, el('p', { class: 'muted' }, '読み込み中…'));
  const editing = !!state.recordId;
  if (!editing && !(state.consents && state.consents.length)) { go('consentPrep'); return; }   // 新しい記録は、先に同意が必要
  let rec, offices, members, feelOpts, dict = [];
  try {
    [offices, members, feelOpts] = await Promise.all([loadOffices(), api('members').then((x) => x.members), api('options')]);
    dict = await api('dictList').then((x) => x.items).catch(() => []);
    if (editing) rec = (await api('getRecord', { id: state.recordId })).record;
  } catch (e) {
    fill(view, el('p', { class: 'msg err' }, e.message));
    return;
  }
  if (!editing) {
    const cs = state.consents;
    rec = {
      held_raw: nowLocal(), duration_min: 0, office_id: cs[0].office_id, office_name: cs[0].office_name, kind: '', content: '', next_raw: '',
      participants: cs.map((c) => ({ name: c.subject_name, job: '', overall: '', feelings: [], note: '', consent: { recording: c.recording, ai_ok: c.ai_ok }, scope_label: c.scope_label })),
    };
    rec.scope_label = cs.length > 1 ? '同時面談（参加者全員の同意が重なる範囲）' : cs[0].scope_label;
  }
  const parts = rec.participants || [];
  const legacy = editing && parts.length === 1 && !parts[0].consent;   // 同意を取る前に登録した記録
  if (legacy && rec.office_id && !offices.some((o) => o.id === rec.office_id)) offices = offices.concat([{ id: rec.office_id, name: rec.office_name + '（非表示）' }]);
  const noRec = parts.some((p) => p.consent && p.consent.recording === false);
  const noAi = parts.some((p) => p.consent && p.consent.ai_ok === false);

  // 共有範囲（古い記録だけ選べる）
  const memberBox = el('div', { class: 'member-grid', hidden: !scopeHas(rec.scope, 'custom') });
  function drawMembers() {
    const officeId = $('fOffice') ? $('fOffice').value : rec.office_id;
    const checked = new Set([...memberBox.querySelectorAll('input:checked')].map((x) => x.value).concat(memberBox.dataset.init ? [] : (rec.scope_members || [])));
    memberBox.dataset.init = '1';
    const list = members.filter((m) => m.email !== state.user.email && (m.allOffices || m.offices.includes(officeId)));
    fill(memberBox, ...(list.length ? list.map((m) =>
      el('label', { class: 'choice' }, el('input', { type: 'checkbox', name: 'member', value: m.email, checked: checked.has(m.email) }), m.name + '（' + m.roleLabel + '）'))
      : [el('p', { class: 'muted' }, officeId ? 'この事業所を見られる人がいません。' : '先に事業所を選んでください。')]));
  }
  const scopeChoices = scopeCheckboxes('scope', rec.scope, () => { memberBox.hidden = !scopeHas(scopeChoices.value(), 'custom'); });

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
    const showOther = usingOther || (duration > 0 && !PRESETS.includes(duration));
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
  function setDuration(n) {
    duration = n;
    if (n > 0 && !PRESETS.includes(n)) other.value = String(n); else other.value = '';
    drawDuration(n > 0 && !PRESETS.includes(n));
  }
  for (const b of chipBtns) b.addEventListener('click', () => {
    if (b.dataset.min === 'other') { duration = Number(other.value) || 0; drawDuration(true); other.focus(); }
    else { duration = Number(b.dataset.min); other.value = ''; drawDuration(false); }
  });
  other.addEventListener('input', () => { duration = Math.round(Number(other.value)) || 0; drawDuration(true); });
  if (duration > 0 && !PRESETS.includes(duration)) other.value = String(duration);

  const editors = parts.map((p, i) => participantEditor(p, i, parts.length, feelOpts));
  const contentArea = el('textarea', { id: 'fContent', maxlength: '20000' });
  contentArea.value = rec.content || '';
  const themesArea = el('textarea', { id: 'fThemes', maxlength: '1000', style: 'min-height:90px', placeholder: '・夜勤の引き継ぎ\n・研修の進め方' });
  themesArea.value = rec.themes || '';
  const kindSel = select('fKind', KINDS, rec.kind, '選んでください');
  const nextInput = el('input', { id: 'fNext', type: 'date', value: rec.next_raw || '' });

  // ---- AIの結果を貼り付けて振り分ける ----
  const issueCands = el('div', { class: 'list' });
  let pasteBox = null;
  if (!noAi) {
    let os = /Android/i.test(navigator.userAgent) ? 'android' : 'iphone';
    const steps = el('ol', { class: 'steps' });
    const osBtns = [['iphone', 'iPhone'], ['android', 'Android']].map(([k, label]) => el('button', { type: 'button' }, label));
    const drawSteps = () => {
      osBtns.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0 ? 'iphone' : 'android') === os)));
      fill(steps, ...GUIDE[os].map((t) => el('li', null, t)));
    };
    osBtns.forEach((b, i) => b.addEventListener('click', () => { os = i === 0 ? 'iphone' : 'android'; drawSteps(); }));
    drawSteps();
    const copyBtn = el('button', { type: 'button', class: 'btn' }, '指示文をコピー');
    const copyMsg = el('p', { class: 'msg', role: 'status' });
    copyBtn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(AI_PROMPT); copyMsg.textContent = 'コピーしました。AIアプリに貼り付けてください。'; copyMsg.classList.remove('err'); }
      catch (e) { copyMsg.textContent = 'コピーできませんでした。'; copyMsg.classList.add('err'); }
    });
    const paste = el('textarea', { id: 'fPaste', style: 'min-height:160px', placeholder: 'ここにAIの返事を貼り付け' });
    const parseMsg = el('p', { class: 'msg', role: 'status' });
    const transcript = el('div', { class: 'content', style: 'font-size:14px' });
    const transBox = el('details', { hidden: true }, el('summary', { style: 'cursor:pointer' }, '文字起こし（参考。保存されません）'), transcript);
    const parseBtn = el('button', { type: 'button', class: 'btn primary' }, '各欄に振り分ける');
    parseBtn.addEventListener('click', () => {
      const text = applyDict(paste.value, dict);
      paste.value = text;
      const r = parseAi(text, $('fHeld').value);
      if (!r.found) { parseMsg.textContent = '【面談内容】などの見出しが見つかりませんでした。AIの返事をそのまま貼り付けてください。'; parseMsg.classList.add('err'); return; }
      const filled = [];
      if (r.kind) { kindSel.value = r.kind; filled.push('面談の種類'); }
      if (r.duration > 0 && r.duration <= 600) { setDuration(r.duration); filled.push('面談時間'); }
      if (r.content) { contentArea.value = r.content; filled.push('面談内容'); }
      if (r.themes) { themesArea.value = r.themes; filled.push('話し合ったテーマ'); }
      if (r.next) { nextInput.value = r.next; filled.push('次回面談予定日'); }
      fill(issueCands, ...r.issues.map((t) => el('label', { class: 'choice' }, el('input', { type: 'checkbox', name: 'newIssue', value: t, checked: true }), t)));
      if (r.issues.length) filled.push('課題の候補' + r.issues.length + '件');
      transcript.textContent = r.transcript;
      transBox.hidden = !r.transcript;
      parseMsg.classList.remove('err');
      parseMsg.textContent = filled.length ? filled.join('・') + 'を入れました。必ず内容を確認・修正してから保存してください。' : '入れられる項目がありませんでした。';
    });
    // 選んだ文字を、用語辞書に登録
    const dictBtn = el('button', { type: 'button', class: 'btn small' }, '選んだ文字を辞書に登録');
    dictBtn.addEventListener('click', async () => {
      const wrong = paste.value.slice(paste.selectionStart, paste.selectionEnd).trim();
      if (!wrong) { parseMsg.textContent = '貼り付け欄で、間違っている文字を選んでから押してください。'; parseMsg.classList.add('err'); return; }
      const right = window.prompt('「' + wrong + '」の正しい書き方（手書き入力も使えます）', '');
      if (!right || !right.trim()) return;
      try {
        await api('dictAdd', { wrong, right: right.trim() });
        dict = dict.filter((x) => x.wrong !== wrong).concat([{ wrong, right: right.trim() }]);
        paste.value = applyDict(paste.value, dict);
        parseMsg.classList.remove('err');
        parseMsg.textContent = '「' + wrong + '」→「' + right.trim() + '」を辞書に登録しました。次回からも自動で直ります。';
      } catch (e) { parseMsg.textContent = e.message; parseMsg.classList.add('err'); }
    });
    pasteBox = el('details', { class: 'card', open: !editing },
      el('summary', { style: 'cursor:pointer;font-weight:700;font-size:17px' }, 'AIで整理した結果を貼り付けて入力する'),
      el('div', { style: 'display:flex;flex-direction:column;gap:12px;padding-top:10px' },
        el('div', { class: 'chips', role: 'group', 'aria-label': 'スマホの種類' }, osBtns), steps,
        el('div', { class: 'actions' }, copyBtn), copyMsg,
        noRec ? el('p', { class: 'notice' }, '録音しない同意の方がいます。録音はせず、メモをもとにAIで整理する場合だけ使ってください。') : null,
        field('AIの返事', paste), el('div', { class: 'actions' }, parseBtn, dictBtn), parseMsg, transBox));
  }

  const form = el('form', { class: 'card' },
    el('div', { class: 'grid' },
      field('面談実施日時', el('input', { id: 'fHeld', type: 'datetime-local', value: rec.held_raw, required: true }))),
    el('div', { class: 'field' }, el('span', { style: 'font-size:14px;font-weight:600' }, '面談時間'), chips, otherBox, endText),
    el('div', { class: 'grid' },
      field('事業所', legacy ? select('fOffice', offices.map((o) => [o.id, o.name]), rec.office_id, '選んでください')
        : el('input', { id: 'fOfficeShow', value: rec.office_name, readonly: true })),
      legacy ? field('対象者氏名', el('input', { id: 'fName', value: parts[0].name, maxlength: '50', required: true, autocomplete: 'off' })) : null,
      field('面談の種類', kindSel),
      field('次回面談予定日（未定なら空欄）', nextInput)),
    el('h2', null, parts.length > 1 ? '参加者（' + parts.length + '名・同時面談）' : '対象者' + (legacy ? '' : '：' + parts[0].name)),
    ...editors,
    field('面談内容' + (parts.length > 1 ? '（全体）' : ''), contentArea),
    field('話し合ったテーマ（箇条書き。LINEでの報告に使います）', themesArea),
    el('div', { class: 'field', hidden: false }, el('span', { style: 'font-size:14px;font-weight:600' }, '課題の候補（チェックしたものを、保存と同時に課題一覧に登録します）'), issueCands),
    legacy
      ? el('fieldset', { style: 'border:0;padding:0;margin:0;display:flex;flex-direction:column;gap:8px' },
        el('legend', { style: 'font-size:14px;font-weight:600;padding:0 0 8px' }, '共有範囲（同意を取る前に登録した記録のため、ここで選びます）'),
        scopeChoices, memberBox)
      : el('div', { class: 'scope-box' }, el('strong', null, '共有範囲：' + (rec.scope_label || '')), '（対象者の同意で決まっています。変える場合は、記録の画面から同意を取り直してください）',
        noRec ? el('div', { style: 'margin-top:6px;font-weight:700' }, '録音：しない（同意していない方がいます）') : null,
        noAi ? el('div', { style: 'margin-top:6px;font-weight:700' }, 'AIでの整理：しない（同意していない方がいます）') : null),
    el('div', { class: 'actions' },
      el('button', { type: 'submit', class: 'btn primary' }, editing ? '変更を保存する' : '登録する'),
      el('button', { type: 'button', class: 'btn', onclick: () => { if (editing) { recDraftPut(formKey('recordForm'), null); leaveForm(); go('recordDetail', { id: rec.id }); } else go('home'); } }, editing ? 'やめる' : 'あとで入力する')),
    editing ? null : el('p', { class: 'muted' }, '「あとで入力する」を押したり、アプリを閉じたりしても、同意はサーバーに残っています。ホームの「同意済みで、記録がまだの方」から続きを書けます（同意から' + 7 + '日以内）。書きかけの文章もこの端末に控えています。'),
    el('p', { id: 'fMsg', class: 'msg', role: 'status' }));
  if (issueCands.childElementCount === 0) issueCands.append(el('p', { class: 'muted' }, 'AIの返事を振り分けると、ここに課題の候補が出ます。記録の画面からも追加できます。'));

  // ---- 書きかけの控え（この端末。アプリを閉じても戻せる。保存・やめる・ログアウトで消す） ----
  const rkey = formKey('recordForm');
  const recSnap = () => ({
    email: state.user.email, at: Date.now(), label: editing ? '記録の編集' : state.consents.map((c) => c.subject_name).join('・') + ' さん',
    consents: editing ? null : state.consents, recordId: editing ? rec.id : '', duration, scheduleId: editing ? '' : (state.scheduleId || ''),
    issues: issueCands ? [...issueCands.querySelectorAll('input[name=newIssue]')].map((i) => ({ t: i.value, on: i.checked })) : [],
    controls: snapControls(form, '[name=newIssue]'), paste: $('fPaste') ? $('fPaste').value : '',
  });
  let rtimer = 0;
  const rkeep = () => { clearTimeout(rtimer); rtimer = setTimeout(() => { if (view.contains(form)) recDraftPut(rkey, recSnap()); }, 800); };
  const rsaved = recDraftGet(rkey);
  const recRestoreBar = rsaved ? el('div', { class: 'notice draft-note' },
    el('strong', null, '保存されていない書きかけがこの端末に残っています'),
    el('span', { class: 'muted' }, '（' + new Date(rsaved.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + 'ごろ）'),
    el('div', { class: 'actions', style: 'margin-top:6px' },
      el('button', { type: 'button', class: 'btn primary small', onclick: () => {
        restoreControls(form, rsaved.controls, '[name=newIssue]');
        if (rsaved.duration) setDuration(rsaved.duration);
        if (issueCands && rsaved.issues && rsaved.issues.length) fill(issueCands, ...rsaved.issues.map((x) => el('label', { class: 'choice' }, el('input', { type: 'checkbox', name: 'newIssue', value: x.t, checked: x.on }), x.t)));
        if ($('fPaste') && rsaved.paste) $('fPaste').value = rsaved.paste;
        recRestoreBar.remove();
      } }, '書きかけを戻す'),
      el('button', { type: 'button', class: 'btn small', onclick: () => { if (window.confirm('この書きかけを消しますか？')) { recDraftPut(rkey, null); recRestoreBar.remove(); } } }, '消す'))) : null;
  fill(view, recRestoreBar, el('h1', null, editing ? '面談記録の編集' : '面談記録の登録'), pasteBox, form);
  for (const ev of ['input', 'change']) { form.addEventListener(ev, rkeep); if (pasteBox) pasteBox.addEventListener(ev, rkeep); }
  form.addEventListener('click', rkeep);
  if (legacy) { drawMembers(); $('fOffice').addEventListener('change', drawMembers); }
  drawDuration(false);
  $('fHeld').addEventListener('input', () => drawDuration(!otherBox.hidden));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const data = {
      id: editing ? rec.id : '',
      consent_ids: editing ? [] : state.consents.map((c) => c.id),
      held_at: $('fHeld').value, duration_min: duration, kind: kindSel.value, next_date: nextInput.value, content: contentArea.value, themes: themesArea.value,
      participants: editors.map((e) => e.value()),
      new_issues: [...form.querySelectorAll('input[name=newIssue]:checked')].map((x) => x.value),
    };
    if (legacy) {
      data.office_id = $('fOffice').value; data.subject_name = $('fName').value.trim();
      data.scope = scopeChoices.value();
      data.scope_members = [...form.querySelectorAll('input[name=member]:checked')].map((x) => x.value);
    }
    const btn = ev.submitter || form.querySelector('[type=submit]');
    btn.disabled = true;
    setMsg('fMsg', '保存しています…');
    try {
      // 予定から始めた面談は、その予定のidも送る（予定を「済み」にしてつなぐのはサーバー。わからないときは同じ日・同じ方の予定を探す）
      if (!editing && state.scheduleId) data.schedule_id = state.scheduleId;
      const r = await api('saveRecord', { record: data });
      if (!editing) { state.consents = null; state.scheduleId = null; }
      state.afterSave = !!(pasteBox && $('fPaste') && $('fPaste').value.trim());
      recDraftPut(rkey, null);
      leaveForm();
      go('recordDetail', { id: r.id });
    } catch (e) {
      setMsg('fMsg', e.message, true);
      btn.disabled = false;
      saveFailed(e);
    }
  });
}

// 保存できなかったときは、見落とさないよう画面の真ん中で知らせる（入力した内容はそのまま）
function saveFailed(e) {
  window.alert('保存できませんでした。\n\n' + e.message + '\n\n入力した内容は消えていません。直してから、もう一度「保存」を押してください。');
}

// ---------- 同意 ----------
function participantsBox(r) {
  if (!r.participants) return null;                    // サーバーが古い場合
  const many = r.participants.length > 1;
  const box = el('div', { class: 'card' }, el('h2', null, many ? '参加者（' + r.participants.length + '名・同時面談）' : '対象者・同意・面談者の感触'));
  for (const p of r.participants) {
    const c = p.consent;
    const card = el('div', { class: 'scope-box', style: 'display:flex;flex-direction:column;gap:6px' },
      el('div', null, el('strong', { style: 'font-size:16px' }, p.name), p.job ? '　' + p.job : ''));
    if (c) {
      const st = c.status === 'withdrawn' ? '取り消し済み（' + c.withdrawn_at + '）' : '署名済み';
      card.append(el('div', null, '同意：' + st + '　' + c.signed_at + '　（取得：' + c.taken_by_name + '）'),
        el('div', null, '録音：' + (c.recording ? 'してよい' : 'しない') + '　／　AIでの整理：' + (c.ai_ok ? 'してよい' : 'しない') +
          '　／　見てよい人：' + (scopeHas(p.scope, 'custom') ? p.scope_label + '（' + p.member_names.join('、') + '）' : p.scope_label)));
      if (c.signature) card.append(el('img', { src: c.signature, alt: p.name + 'さんの署名', style: 'max-width:260px;width:100%;background:#fff;border:1px solid #dedcd5;border-radius:8px' }));
    } else {
      card.append(el('div', { class: 'muted' }, '同意の記録はありません（同意画面ができる前に登録した記録です）。'));
    }
    if (p.overall || p.feelings.length || p.note) {
      card.append(...[el('div', { style: 'margin-top:4px' }, el('strong', null, '面談者の感触：'), p.overall ? el('span', { class: 'badge' + (p.overall === '気になる' ? ' warn' : '') }, p.overall) : null),
        p.feelings.length ? el('div', { style: 'display:flex;flex-wrap:wrap;gap:6px' }, p.feelings.map((f) => el('span', { class: 'badge' }, f))) : null,
        p.note ? el('div', { class: 'content', style: 'font-size:15px' }, p.note) : null].filter(Boolean));   // null をそのまま渡すと「null」と表示されるため
    }
    if (r.can_edit) {
      const again = el('button', { type: 'button', class: 'btn small', onclick: () => startReconsent(r, p) }, c ? '同意を取り直す' : '同意を取る');
      const withdraw = c && c.status === 'active' ? el('button', { type: 'button', class: 'btn small danger' }, '同意の取り消し') : null;
      if (withdraw) withdraw.addEventListener('click', async () => {
        const msg = many ? p.name + 'さんの同意を取り消しますか？同時面談のため、この記録全体が担当者と管理者だけが見られる状態になります。'
          : '同意を取り消しますか？この記録は、担当者と管理者だけが見られる状態になります。';
        if (!window.confirm(msg)) return;
        try { await api('withdrawConsent', { record_id: r.id, participant_index: p.index }); renderRecordDetail(); } catch (e) { window.alert(e.message); }
      });
      card.append(el('div', { class: 'actions' }, again, withdraw));
    }
    box.append(card);
  }
  if (r.can_edit) box.append(el('p', { class: 'muted' }, '署名は担当者と管理者だけに表示されます。対象者から変更・取り消しの申し出があったときは、その方の「同意を取り直す」「同意の取り消し」を使ってください。'));
  return box;
}

function startReconsent(r, p) {
  state.consentDraft = { record_id: r.id, participant_index: p.index, office_id: r.office_id, office_name: r.office_name, names: [p.name], index: 0, done: [] };
  go('consent');
}

async function renderConsentPrep() {
  const view = $('view');
  let offices = [];
  try { offices = await loadOffices(); } catch (e) { fill(view, el('p', { class: 'msg err' }, e.message)); return; }
  const resume = state.consents && state.consents.length ? el('div', { class: 'notice' },
    el('div', null, '入力の途中の同意があります：' + state.consents.map((c) => c.subject_name).join('・') + ' さん（' + state.consents[0].office_name + '）'),
    el('div', { class: 'actions', style: 'margin-top:8px' },
      el('button', { type: 'button', class: 'btn small primary', onclick: () => go('recordForm', { id: null }) }, 'この同意で記録を入力する'))) : null;
  const nameList = el('div', { class: 'list' });
  const addName = (v) => {
    if (nameList.childElementCount >= 6) return;
    const n = nameList.childElementCount + 1;
    const input = el('input', { maxlength: '50', autocomplete: 'off', value: v || '', 'aria-label': '参加者' + n + 'の氏名' });
    const del = el('button', { type: 'button', class: 'btn small', 'aria-label': '参加者' + n + 'を削除' }, '削除');
    const row = el('div', { style: 'display:flex;gap:8px;align-items:center' }, el('span', { style: 'min-width:3.5em;font-size:14px' }, n + '人目'), input, del);
    del.addEventListener('click', () => { if (nameList.childElementCount > 1) { row.remove(); renumber(); } });
    nameList.append(row);
    renumber();
  };
  const renumber = () => {
    [...nameList.children].forEach((row, i) => { row.firstChild.textContent = (i + 1) + '人目'; });
    addBtn.hidden = nameList.childElementCount >= 6;
  };
  const addBtn = el('button', { type: 'button', class: 'btn small' }, '＋ 参加者を追加（同時面談・6名まで）');
  addBtn.addEventListener('click', () => addName(''));
  const form = el('form', { class: 'card' },
    el('p', null, '面談の前に、対象者の方に同意をいただきます。まず担当者が事業所と対象者の氏名を入れてから、端末を対象者の方に渡してください。'),
    field('事業所', select('cpOffice', offices.map((o) => [o.id, o.name]), '', '選んでください')),
    el('div', { class: 'field' }, el('span', { style: 'font-size:14px;font-weight:600' }, '対象者氏名（同時面談の場合は全員）'), nameList, addBtn),
    el('button', { type: 'submit', class: 'btn primary' }, '同意画面を開いて、対象者に渡す'),
    el('p', { id: 'cpMsg', class: 'msg', role: 'status' }),
    el('p', { class: 'muted' }, '同時面談では、1人ずつ順番に同意していただきます。同意画面を開いている間は、他の画面には移れません。全員が終わったら、担当者の6桁コード（Google Authenticator）を入力して戻ります。'));
  const pre = state.prepPrefill;
  state.prepPrefill = null;
  (pre && pre.names && pre.names.length ? pre.names : ['']).slice(0, 6).forEach((n) => addName(n));
  if (pre) setTimeout(() => { if ($('cpOffice')) $('cpOffice').value = pre.office_id; }, 0);
  state.scheduleId = pre ? pre.schedule_id : null;
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const officeId = $('cpOffice').value;
    const names = [...nameList.querySelectorAll('input')].map((x) => x.value.trim()).filter(Boolean);
    if (!officeId || !names.length) { setMsg('cpMsg', '事業所と対象者氏名を入れてください。', true); return; }
    if (new Set(names).size !== names.length) { setMsg('cpMsg', '同じ氏名が重なっています。', true); return; }
    const o = offices.find((x) => x.id === officeId);
    state.consentDraft = { record_id: '', office_id: officeId, office_name: o ? o.name : '', names, index: 0, done: [] };
    go('consent');
  });
  fill(view, el('h1', null, '面談を始める'), resume, form);
}

function setLocked(on) {
  state.locked = on;
  document.querySelector('header.top').hidden = on;
}

async function renderConsent() {
  const view = $('view');
  const d = state.consentDraft;
  if (!d) { go('home'); return; }
  let members = [];
  try { members = (await api('members')).members; } catch (e) { fill(view, el('p', { class: 'msg err' }, e.message)); return; }
  setLocked(true);
  window.scrollTo(0, 0);
  const name = d.names[d.index];
  const group = d.names.length > 1 || (d.record_id && false);

  const radio = (nm, value, label, note) => el('label', { class: 'choice' },
    el('input', { type: 'radio', name: nm, value }), el('span', null, el('strong', null, label), note ? el('br') : null, note ? el('span', { class: 'muted' }, note) : null));
  const recBox = el('div', { class: 'choices' }, radio('cRec', 'yes', '録音してよい'), radio('cRec', 'no', '録音しないでほしい', '担当者が手で記録します'));
  const aiBox = el('div', { class: 'choices' }, radio('cAi', 'yes', 'AIで整理してよい'), radio('cAi', 'no', 'AIは使わないでほしい'));
  const scopeBox = scopeCheckboxes('cScope', '', () => { memberBox.hidden = !scopeHas(scopeBox.value(), 'custom'); });
  const people = members.filter((m) => m.email !== state.user.email && (m.allOffices || m.offices.includes(d.office_id)));
  const memberBox = el('div', { class: 'member-grid', hidden: true }, people.length ? people.map((m) =>
    el('label', { class: 'choice' }, el('input', { type: 'checkbox', name: 'cMember', value: m.email }), m.name + '（' + m.roleLabel + '）'))
    : [el('p', { class: 'muted' }, 'この事業所を見られる人がいません。')]);
  for (const box of [recBox, aiBox]) box.addEventListener('change', () => {
    for (const l of box.querySelectorAll('.choice')) l.classList.toggle('on', l.querySelector('input').checked);
  });

  // 署名欄（指で書く）
  const canvas = el('canvas', { width: '900', height: '300', 'aria-label': '署名欄', style: 'width:100%;height:180px;background:#fbfaf7;border:2px dashed #8f8c83;border-radius:10px;touch-action:none;display:block' });
  const ctx = canvas.getContext('2d');
  let drawing = false, drawn = false, last = null;
  const pos = (ev) => { const b = canvas.getBoundingClientRect(); return [(ev.clientX - b.left) * canvas.width / b.width, (ev.clientY - b.top) * canvas.height / b.height]; };
  canvas.addEventListener('pointerdown', (ev) => { drawing = true; last = pos(ev); canvas.setPointerCapture(ev.pointerId); ev.preventDefault(); });
  canvas.addEventListener('pointermove', (ev) => {
    if (!drawing) return;
    const p = pos(ev);
    ctx.strokeStyle = '#1f2a28'; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
    last = p; drawn = true; ev.preventDefault();
  });
  const stop = () => { drawing = false; };
  canvas.addEventListener('pointerup', stop); canvas.addEventListener('pointercancel', stop);
  const clearBtn = el('button', { type: 'button', class: 'btn small' }, '書き直す');
  clearBtn.addEventListener('click', () => { ctx.clearRect(0, 0, canvas.width, canvas.height); drawn = false; });
  const signatureData = () => {
    for (const w of [360, 300, 240]) {
      const c2 = document.createElement('canvas');
      c2.width = w; c2.height = Math.round(w / 3);
      const x = c2.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c2.width, c2.height);
      x.drawImage(canvas, 0, 0, c2.width, c2.height);
      const url = c2.toDataURL('image/png');
      if (url.length < 44000) return url;
    }
    return '';
  };

  const nameInput = el('input', { id: 'cSigner', maxlength: '50', autocomplete: 'off', value: name });
  const msg = el('p', { class: 'msg', role: 'status' });
  const isLast = d.index === d.names.length - 1;
  const submit = el('button', { type: 'button', class: 'btn primary', style: 'min-height:56px;font-size:18px' }, isLast ? '同意して、担当者に戻す' : '同意して、次の方に渡す');
  submit.addEventListener('click', async () => {
    const recV = (recBox.querySelector('input:checked') || {}).value;
    const aiV = (aiBox.querySelector('input:checked') || {}).value;
    const scope = scopeBox.value();
    const err = !recV ? '録音について選んでください。' : !aiV ? 'AIでの整理について選んでください。' : !scope ? '記録を見てよい人を選んでください。' : scopeHas(scope, 'custom') && !memberBox.querySelector('input:checked') ? '「選んだ人」の場合は、見てよい人を下で1人以上選んでください。'
      : !nameInput.value.trim() ? 'お名前を入力してください。' : !drawn ? '署名欄に、指でお名前を書いてください。' : '';
    if (err) { msg.textContent = err; msg.classList.add('err'); return; }
    const sig = signatureData();
    if (!sig) { msg.textContent = '署名をもう少し簡単に書いてください（「書き直す」を押してから）。'; msg.classList.add('err'); return; }
    submit.disabled = true;
    msg.classList.remove('err'); msg.textContent = '保存しています…';
    try {
      const r = await api('saveConsent', {
        record_id: d.record_id, participant_index: d.participant_index, office_id: d.office_id, subject_name: name, signer_name: nameInput.value.trim(),
        recording: recV === 'yes', ai_ok: aiV === 'yes', scope, scope_members: [...memberBox.querySelectorAll('input:checked')].map((x) => x.value),
        signature: sig, text_version: CONSENT_VERSION,
      });
      d.done.push(r.consent);
      if (!isLast) { d.index++; state.handback = null; go('passNext'); return; }
      state.handback = { consents: d.done, record_id: d.record_id };
      go('handback');
    } catch (e) { msg.textContent = e.message; msg.classList.add('err'); submit.disabled = false; }
  });
  const quit = el('button', { type: 'button', class: 'btn' }, '同意しない・やめる');
  quit.addEventListener('click', () => {
    if (group && !window.confirm('この方の同意をやめて、担当者に戻しますか？')) return;
    state.handback = { consents: d.done, record_id: d.record_id, quit: true };
    go('handback');
  });

  const section = (title, ...kids) => el('section', { class: 'card' }, el('h2', null, title), ...kids);
  fill(view,
    el('h1', null, '面談の記録と共有についての確認'),
    el('p', { style: 'font-size:18px;font-weight:700' }, name + ' さん（' + d.office_name + '）' + (d.names.length > 1 ? '　' + (d.index + 1) + '／' + d.names.length + '人目' : '')),
    CONSENT_IS_DRAFT ? el('p', { class: 'muted' }, '※この説明文は確認中の案です。') : null,
    section('1　ご説明', el('ul', { class: 'steps' }, CONSENT_TEXT.concat(d.names.length > 1 ? [CONSENT_GROUP_TEXT] : []).map((t) => el('li', null, t)))),
    section('2　録音について', recBox, d.names.length > 1 ? el('p', { class: 'muted' }, '同時面談では、お一人でも「録音しない」を選んだ場合は録音しません。') : null),
    section('3　AIでの整理について', aiBox, d.names.length > 1 ? el('p', { class: 'muted' }, '同時面談では、お一人でも「使わない」を選んだ場合はAIを使いません。') : null),
    section('4　記録を見てよい人', el('p', { style: 'margin:0;font-weight:600' }, 'いくつでも選べます（例：教育部と理事）。選んだ人のどなたも見られます。'), scopeBox, memberBox,
      el('p', { class: 'muted' }, 'どれを選んでも、面談の担当者とアプリの管理者は見ることができます。')),
    section('5　署名', field('お名前', nameInput), el('div', { style: 'font-size:14px;font-weight:600' }, '下の枠に、指でお名前を書いてください'),
      canvas, el('div', { class: 'actions' }, clearBtn)),
    msg, submit, quit);
}

// 同時面談：次の方に端末を渡す
function renderPassNext() {
  const d = state.consentDraft;
  const next = d.names[d.index];
  fill($('view'), el('div', { class: 'card', style: 'text-align:center;align-items:center;gap:16px' },
    el('h1', null, 'ありがとうございました'),
    el('p', { style: 'font-size:18px' }, '次の方（' + next + ' さん）に端末をお渡しください。'),
    el('p', { class: 'muted' }, (d.index) + '／' + d.names.length + '人が終わりました。'),
    el('button', { type: 'button', class: 'btn primary', style: 'min-height:56px;font-size:18px', onclick: () => go('consent') }, next + ' です。始めます')));
}

// 端末を担当者に戻す（担当者の6桁コードで確認）
function renderHandback() {
  const view = $('view');
  const h = state.handback || { consents: [] };
  const got = h.consents || [];
  const input = el('input', { id: 'hbCode', class: 'code-input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '7' });
  const msg = el('p', { class: 'msg', role: 'status' });
  const btn = el('button', { type: 'button', class: 'btn primary' }, '担当者の画面に戻る');
  btn.addEventListener('click', async () => {
    const code = input.value.replace(/\D/g, '');
    if (code.length !== 6) { msg.textContent = '6桁の数字を入力してください。'; msg.classList.add('err'); return; }
    btn.disabled = true;
    try {
      await api('verifyMyCode', { code });
      setLocked(false);
      state.consentDraft = null;
      if (h.record_id) { go('recordDetail', { id: h.record_id }); return; }
      if (got.length) { state.consents = got; go('recordForm', { id: null }); return; }
      go('home');
    } catch (e) { msg.textContent = e.message; msg.classList.add('err'); btn.disabled = false; }
  });
  const d = state.consentDraft || { names: [] };
  fill(view,
    el('div', { class: 'card', style: 'text-align:center;align-items:center' },
      el('h1', null, h.quit ? '同意を取りやめました' : 'ありがとうございました'),
      el('p', null, '端末を担当者にお戻しください。')),
    el('div', { class: 'card' },
      el('p', { class: 'muted' }, '担当者の方へ：Google Authenticatorに表示されている6桁の数字を入力してください。'),
      h.quit && got.length ? el('p', { class: 'notice' }, '同意した方：' + got.map((c) => c.subject_name).join('・') + '（' + got.length + '／' + d.names.length + '名）。戻ると、同意した方だけで記録を入力します。') : null,
      field('担当者の6桁コード', input), btn, msg));
}

// ---------- 面談の予定 ----------
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

// 事業所の管理者からの依頼文（LINEなど）から、日付・時刻・氏名・事業所・種類を読み取る
function parseRequest(text, offices, today, skipNames) {
  const z2h = (t) => t.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/：/g, ':').replace(/／/g, '/');
  const src = z2h(String(text || ''));
  const p2 = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const addDays = (n) => { const d = new Date(base); d.setDate(d.getDate() + n); return d; };
  const findDate = (line) => {
    let m;
    if ((m = /(\d{4})\s*[年\/\-.]\s*(\d{1,2})\s*[月\/\-.]\s*(\d{1,2})/.exec(line))) return new Date(+m[1], +m[2] - 1, +m[3]);
    if ((m = /(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(line)) || (m = /(?:^|[^\d:])(\d{1,2})\/(\d{1,2})(?![\d:])/.exec(line))) {
      const mo = +m[1], d = +m[2];
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
      let y = base.getFullYear();
      if (new Date(y, mo - 1, d) < addDays(-30)) y++;   // 年をまたぐ依頼（12月に1月の依頼など）
      return new Date(y, mo - 1, d);
    }
    if (/本日|今日/.test(line)) return addDays(0);
    if (/明後日|あさって/.test(line)) return addDays(2);
    if (/明日|あした/.test(line)) return addDays(1);
    if ((m = /(来週|再来週|今週)?\s*の?\s*([日月火水木金土])曜/.exec(line))) {
      const want = WEEK.indexOf(m[2]);
      let diff = (want - base.getDay() + 7) % 7;
      if (m[1] === '来週') diff = (want - base.getDay() + 7) % 7 + (want > base.getDay() ? 7 : 0) || 7;
      if (m[1] === '再来週') diff = ((want - base.getDay() + 7) % 7 || 7) + 7;
      if (!m[1] && diff === 0) diff = 7;
      return addDays(diff);
    }
    if ((m = /(?:^|[^\d月\/])(\d{1,2})\s*日/.exec(line))) {
      const d = +m[1];
      if (d < 1 || d > 31) return null;
      let dt = new Date(base.getFullYear(), base.getMonth(), d);
      if (dt < base) dt = new Date(base.getFullYear(), base.getMonth() + 1, d);
      return dt;
    }
    return null;
  };
  const findTime = (line) => {
    let m, h, mi = 0;
    if ((m = /(午前|午後|朝|夕方|夜)?\s*(\d{1,2})\s*時\s*(半|(\d{1,2})\s*分)?/.exec(line))) {
      h = +m[2]; mi = m[3] === '半' ? 30 : m[4] ? +m[4] : 0;
      if ((m[1] === '午後' || m[1] === '夕方' || m[1] === '夜') && h < 12) h += 12;
      else if (!m[1] && h >= 1 && h <= 7) h += 12;   // 「2時」は午後とみなす
    } else if ((m = /(\d{1,2}):(\d{2})/.exec(line))) { h = +m[1]; mi = +m[2]; if (h >= 1 && h <= 7) h += 12; }
    else return '';
    return h <= 23 && mi <= 59 ? p2(h) + ':' + p2(mi) : '';
  };
  const NOT_NAMES = ['皆', 'みな', '皆様', 'みなさん', '利用者', '職員', '管理者', '担当', 'お客', '新人', '各', 'ご本人', '本人', '先方', '上司', '事務', 'スタッフ', '方'];
  const findNames = (line) => {
    const out = [];
    const re = /([一-龥々ァ-ヶーぁ-ん]{1,6}?(?:\s?[一-龥々ァ-ヶーぁ-ん]{1,5})?)\s*(さん|様|さま|くん|君|氏)/g;
    let m;
    while ((m = re.exec(line))) {
      // 名前の前についた「〇日」「2時半に」「職員の」などを取り除く（助詞のあとに漢字・カタカナが続くところまで）
      let n = m[1].replace(/^.*[にとはがをでへやものら、。・](?=[一-龥々ァ-ヶ])/, '').replace(/^(日|月|時|分|半|曜日?|頃|ごろ)\s*/, '').replace(/^(と|や|の|は|を|に|で|、|。)+/, '').replace(/^.*(について|の件で|ですが|ので|から|まで|ます|して|ください|お願い|面談|次回|予定|今度|あと|それと|また)/, '').trim();
      if (/^(お疲れ|おつかれ|お世話|ご苦労|お手数|ご迷惑|お客|ご家族|皆)/.test(n)) continue;   // あいさつの「お疲れ様」などは名前ではない
      if (!n || NOT_NAMES.includes(n) || (skipNames || []).some((s) => s && n.indexOf(s) === 0)) continue;
      if (!out.includes(n)) out.push(n);
    }
    return out;
  };
  const findOffice = (t) => {
    const hits = [];
    for (const o of offices) {
      const keys = [o.name, o.name.replace(/\s/g, ''), o.name.replace(/^ほたるの/, '').replace(/\s/g, '')];
      if (keys.some((k) => k && t.replace(/\s/g, '').indexOf(k) >= 0)) hits.push(o);
    }
    if (hits.length === 1) return hits[0].id;
    const exact = hits.filter((o) => t.replace(/\s/g, '').indexOf(o.name.replace(/\s/g, '')) >= 0);
    return exact.length === 1 ? exact[0].id : '';
  };
  const findKind = (t) => (/新入|新人|入職/.test(t) ? '新入職員面談' : /役職|管理者面談|リーダー/.test(t) ? '役職者面談' : /フォロー/.test(t) ? 'フォローアップ面談' : '');

  // 日付が書かれた行ごとに1件。日付のない行は、直前の予定の続きとして読む
  const lines = src.split(/\n/).map((l) => l.trim()).filter(Boolean);
  const items = [];
  for (const line of lines) {
    const d = findDate(line);
    if (d) items.push({ date: ymd(d), lines: [line] });
    else if (items.length) items[items.length - 1].lines.push(line);
  }
  const wholeOffice = findOffice(src), wholeKind = findKind(src);
  const allNames = findNames(src);
  return items.map((it) => {
    const t = it.lines.join('\n');
    const names = findNames(t);
    return {
      date: it.date, time: findTime(t), office_id: findOffice(t) || wholeOffice, kind: findKind(t) || wholeKind,
      names: names.length ? names : (items.length === 1 ? allNames : []), memo: it.lines[0].slice(0, 100),
    };
  });
}

// 予定の見出し・場所・担当（カレンダー・一覧・ホームで共通）
function schedTitle(x) { return x.type === '研修' ? '研修：' + (x.training_kind || '') : (x.names || []).join('・') + ' さん'; }
function schedPlace(x) { return x.office_name || x.place || ''; }
function schedStaff(x) { return (x.staff_names || []).length ? '担当：' + x.staff_names.join('・') : '担当：未定'; }
function shortName(n) { return String(n || '').split(/\s/)[0]; }

function scheduleEditor(x, offices, onSaved, meta) {
  const m = meta || { staff: [], kinds: [] };
  const msg = el('p', { class: 'msg', role: 'status' });
  let type = x.type === '研修' ? '研修' : '面談';
  const date = el('input', { type: 'date', value: x.date || '' });
  const time = el('input', { type: 'time', value: x.time || '' });
  const office = select('', offices.map((o) => [o.id, o.name]), x.office_id || '', '選んでください');
  const names = el('input', { value: (x.names || []).join('、'), autocomplete: 'off', placeholder: '例：山田 花子、佐藤 一郎' });
  const kind = select('', KINDS, x.kind || '', '未定');
  const kinds = m.kinds.slice();
  if (x.training_kind && !kinds.includes(x.training_kind)) kinds.push(x.training_kind);
  const tkind = select('', kinds, x.training_kind || '', '選んでください');
  const place = el('input', { value: x.place || '', maxlength: '100', autocomplete: 'off', placeholder: '例：本部 会議室' });
  const memo = el('input', { value: x.memo || '', maxlength: '500', autocomplete: 'off' });
  const lab = (t, input) => el('label', { class: 'field' }, el('span', { style: 'font-size:14px;font-weight:600' }, t), input);
  const chosen = x.id ? (x.staff || []) : [state.user.email];
  const staffBoxes = m.staff.map((u) => el('input', { type: 'checkbox', value: u.email, checked: chosen.includes(u.email) }));
  const staffField = el('div', { class: 'field' }, el('span', { style: 'font-size:14px;font-weight:600' }, '担当する教育部（複数選べます）'),
    m.staff.length ? el('div', { class: 'member-grid', style: 'padding-left:0' }, m.staff.map((u, i) => el('label', { class: 'choice' }, staffBoxes[i], u.name)))
      : el('p', { class: 'muted' }, '担当者の候補を読み込めませんでした。'));
  const typeBtns = ['面談', '研修'].map((t) => el('button', { type: 'button', 'aria-pressed': String(t === type), onclick: () => { type = t; sync(); } }, t === '面談' ? '面談の予定' : '研修の予定'));
  const mendanBox = el('div', { class: 'grid' }, lab('事業所', office), lab('面談の種類', kind));
  const mendanNames = lab('面談する方（複数は「、」で区切る）', names);
  const trainBox = el('div', { class: 'grid' }, lab('研修の種類', tkind), lab('場所（事業所）', office.cloneNode(false)));
  // 研修の場所は、事業所を選ぶか、そのほかの場所を書く
  const tOffice = trainBox.querySelectorAll('select')[1];
  fill(tOffice, el('option', { value: '' }, '事業所以外（下に場所を書く）'), offices.map((o) => el('option', { value: o.id, selected: o.id === x.office_id }, o.name)));
  const placeField = lab('そのほかの場所', place);
  const sync = () => {
    for (const b of typeBtns) b.setAttribute('aria-pressed', String(b.textContent.startsWith(type)));
    mendanBox.hidden = mendanNames.hidden = type !== '面談';
    trainBox.hidden = type !== '研修';
    placeField.hidden = type !== '研修' || !!tOffice.value;
    if (x.id) typeBtns.forEach((b) => { b.disabled = true; });
  };
  tOffice.addEventListener('change', sync);
  const save = el('button', { type: 'button', class: 'btn primary' }, x.id ? '変更を保存' : 'この内容で予定に登録');
  save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      const isT = type === '研修';
      await api('saveSchedule', { schedule: { id: x.id || '', type, date: date.value, time: time.value,
        office_id: isT ? tOffice.value : office.value,
        names: isT ? [] : names.value.split(/[、,，\s]+/).map((n) => n.trim()).filter(Boolean),
        kind: isT ? '' : kind.value, training_kind: isT ? tkind.value : '', place: isT && !tOffice.value ? place.value : '',
        staff: staffBoxes.filter((b) => b.checked).map((b) => b.value),
        memo: memo.value, status: x.status || '予定', record_id: x.record_id || '' } });
      onSaved();
    } catch (e) { msg.textContent = e.message; msg.classList.add('err'); save.disabled = false; }
  });
  sync();
  return el('div', { class: 'card', style: 'padding:14px;gap:10px' },
    el('div', { class: 'chips' }, typeBtns),
    el('div', { class: 'grid' }, lab('日付', date), lab('時刻', time)),
    mendanBox, mendanNames, trainBox, placeField, staffField, lab('メモ', memo),
    el('div', { class: 'actions' }, save), msg);
}

async function renderSchedule() {
  const view = $('view');
  const now = new Date();
  const cur = state.calMonth || (state.calMonth = { y: now.getFullYear(), m: now.getMonth() });
  let offices = [];
  try { offices = await loadOffices(); } catch (e) { /* 下で表示 */ }
  const p2 = (n) => String(n).padStart(2, '0');
  const first = new Date(cur.y, cur.m, 1), last = new Date(cur.y, cur.m + 1, 0);
  const from = cur.y + '-' + p2(cur.m + 1) + '-01', to = cur.y + '-' + p2(cur.m + 1) + '-' + p2(last.getDate());
  const todayStr = now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate());
  let data;
  try { data = await api('listSchedules', { from, to }); } catch (e) { fill(view, el('h1', null, '予定'), el('p', { class: 'msg err' }, e.message)); return; }

  const meta = { staff: data.staff_options || [], kinds: data.training_kinds || [] };
  // ---- 依頼文の貼り付け ----
  let pasteCard = null;
  if (data.can_edit) {
    const area = el('textarea', { style: 'min-height:130px', placeholder: '例：お疲れ様です。12月20日（土）の14時から、山田さんと佐藤さんの面談をお願いできますか。よろしくお願いします。' });
    const out = el('div', { class: 'list' });
    const readBtn = el('button', { type: 'button', class: 'btn primary' }, '読み取る');
    const rmsg = el('p', { class: 'msg', role: 'status' });
    readBtn.addEventListener('click', async () => {
      let skip = [];
      try { skip = (await api('members')).members.map((m) => m.name.split(/\s/)[0]).concat([state.user.name.split(/\s/)[0]]); } catch (e) { /* 無視 */ }
      const found = parseRequest(area.value, offices, new Date(), skip);
      if (!found.length) {
        rmsg.textContent = '日付が見つかりませんでした。下の「手で予定を入れる」から入力してください。'; rmsg.classList.add('err');
        fill(out);
        return;
      }
      rmsg.classList.remove('err');
      rmsg.textContent = found.length + '件の予定を読み取りました。内容を確認・修正してから登録してください（読み取れなかった項目は空欄です）。';
      fill(out, found.map((x) => scheduleEditor(x, offices, () => { state.calMonth = { y: +x.date.slice(0, 4) || cur.y, m: (+x.date.slice(5, 7) || cur.m + 1) - 1 }; renderSchedule(); }, meta)));
    });
    const manual = el('button', { type: 'button', class: 'btn' }, '手で予定を入れる');
    manual.addEventListener('click', () => fill(out, scheduleEditor({ date: todayStr }, offices, renderSchedule, meta)));
    pasteCard = el('details', { class: 'card', open: true },
      el('summary', { style: 'cursor:pointer;font-weight:700;font-size:17px' }, '事業所からの依頼（LINEなど）を貼り付けて予定を作る'),
      el('div', { style: 'display:flex;flex-direction:column;gap:10px;padding-top:10px' },
        el('p', { class: 'muted' }, 'LINEの文章をそのまま貼り付けてください。あいさつなどが混ざっていても、日付・時刻・「〇〇さん」・事業所名・面談の種類を読み取ります。貼り付けた文章そのものは保存されません。'),
        area, el('div', { class: 'actions' }, readBtn, manual), rmsg, out));
  }

  // ---- カレンダー ----
  const byDay = {};
  for (const x of data.items) (byDay[x.date] = byDay[x.date] || { s: [], n: [] }).s.push(x);
  for (const x of data.next_dates) (byDay[x.date] = byDay[x.date] || { s: [], n: [] }).n.push(x);
  // 終わった記録（予定とつながっていないものも）。日付を押すと出す
  for (const r of (data.done_records || [])) { const e = (byDay[r.date] = byDay[r.date] || { s: [], n: [] }); (e.r = e.r || []).push(r); }
  const dayList = el('div', { class: 'list' });
  const showDay = (ds) => {
    const e = byDay[ds] || { s: [], n: [] };
    const d = new Date(ds);
    const head = el('h2', null, (+ds.slice(5, 7)) + '月' + (+ds.slice(8, 10)) + '日（' + WEEK[new Date(+ds.slice(0, 4), +ds.slice(5, 7) - 1, +ds.slice(8, 10)).getDay()] + '）の予定');
    const rows = [];
    for (const x of e.s) {
      const msg = el('p', { class: 'msg', role: 'status' });
      const acts = [];
      if (x.type === '研修' && x.record_id) {
        acts.push(el('button', { type: 'button', class: 'btn small', onclick: () => go('trainingDetail', { tid: x.record_id }) }, '研修の記録を見る'));
      }
      if (x.can_edit && x.status === '予定' && x.type === '研修') {
        acts.push(el('button', { type: 'button', class: 'btn primary small', onclick: () => {
          state.trainingPrefill = { schedule_id: x.id, date: x.date, time: x.time, training_kind: x.training_kind, office_id: x.office_id, place: x.place, staff: x.staff };
          go('trainingForm', { tid: '' });
        } }, 'この研修の記録を書く'));
      }
      if (x.can_edit && x.status === '予定' && x.type !== '研修') {
        acts.push(el('button', { type: 'button', class: 'btn small primary', onclick: () => {
          state.prepPrefill = { office_id: x.office_id, names: x.names, schedule_id: x.id };
          go('consentPrep');
        } }, 'この予定で面談を始める'));
      }
      if (x.can_edit && x.status === '予定') {
        acts.push(el('button', { type: 'button', class: 'btn small', onclick: async () => {
          if (!window.confirm('この予定を、記録を残さずに「済み」にしますか？')) return;
          try { await api('saveSchedule', { schedule: Object.assign({}, x, { status: '済み' }) }); renderSchedule(); }
          catch (er) { msg.textContent = er.message; msg.classList.add('err'); }
        } }, '記録なしで済みにする'));
      }
      if (x.can_edit) {
        const edit = el('button', { type: 'button', class: 'btn small' }, '変更');
        const box = el('div');
        edit.addEventListener('click', () => fill(box, scheduleEditor(x, offices, renderSchedule, meta)));
        const st = el('select', { 'aria-label': '予定の状態' }, ['予定', '済み', '中止'].map((v) => el('option', { value: v, selected: v === x.status }, v)));
        st.style.width = 'auto';
        st.addEventListener('change', async () => {
          try { await api('saveSchedule', { schedule: Object.assign({}, x, { status: st.value }) }); renderSchedule(); }
          catch (er) { msg.textContent = er.message; msg.classList.add('err'); }
        });
        const del = el('button', { type: 'button', class: 'btn small danger' }, '削除');
        del.addEventListener('click', async () => {
          if (!window.confirm('この予定を削除しますか？')) return;
          try { await api('deleteSchedule', { id: x.id }); renderSchedule(); } catch (er) { msg.textContent = er.message; msg.classList.add('err'); }
        });
        acts.push(edit, st, del);
        rows.push(el('div', { class: 'issue' },
          el('div', { class: 'top', style: 'display:flex;flex-wrap:wrap;gap:8px;align-items:center' },
            el('strong', { style: 'font-size:17px' }, (x.time || '時刻未定') + '　' + schedTitle(x)),
            x.type === '研修' ? el('span', { class: 'badge train' }, '研修') : null,
            el('span', { class: 'badge' + (x.status === '予定' ? '' : ' off') }, x.status), x.kind ? el('span', { class: 'badge' }, x.kind) : null),
          el('div', null, el('strong', null, schedStaff(x))),
          el('div', { class: 'muted' }, schedPlace(x) + (x.memo ? '　メモ：' + x.memo : '') + '　（登録：' + x.created_by_name + '）'),
          x.record_id && x.type !== '研修' ? el('button', { type: 'button', class: 'btn small', style: 'align-self:flex-start', onclick: () => go('recordDetail', { id: x.record_id }) }, '面談記録を開く') : null,
          el('div', { class: 'actions', style: 'align-items:center' }, acts), box, msg));
      } else {
        rows.push(el('div', { class: 'issue' }, el('strong', null, (x.time || '時刻未定') + '　' + schedTitle(x)), el('div', null, schedStaff(x)), el('div', { class: 'muted' }, schedPlace(x) + '・' + x.status),
          x.record_id ? el('button', { type: 'button', class: 'btn small', style: 'align-self:flex-start', onclick: () => (x.type === '研修' ? go('trainingDetail', { tid: x.record_id }) : go('recordDetail', { id: x.record_id })) }, x.type === '研修' ? '研修の記録を見る' : '面談記録を開く') : null));
      }
    }
    for (const n of e.n) {
      rows.push(el('button', { type: 'button', class: 'rec', onclick: () => go('recordDetail', { id: n.record_id }) },
        el('div', { class: 'top' }, el('span', { class: 'badge warn' }, '次回面談予定日'), el('span', { class: 'title' }, n.names.join('・') + ' さん')),
        el('div', { class: 'meta' }, n.office_name + '（面談記録に書かれた次回予定）')));
    }
    const recRows = (e.r || []).map((r) => el('button', { type: 'button', class: 'rec', onclick: () => (r.type === '研修' ? go('trainingDetail', { tid: r.id }) : go('recordDetail', { id: r.id })) },
      el('div', { class: 'top' }, el('span', { class: 'badge ' + (r.type === '研修' ? 'train' : 'done-rec') }, r.type === '研修' ? '研修記録' : '面談記録'),
        el('span', { class: 'title' }, (r.time ? r.time + '　' : '') + (r.type === '研修' ? r.kind : r.names.join('・') + ' さん'))),
      el('div', { class: 'meta' }, r.office_name + (r.type === '研修' ? '　参加 ' + (r.count || 0) + '名' : '　' + r.kind))));
    fill(dayList, head, rows.length ? rows : [el('p', { class: 'muted' }, 'この日の予定はありません。')],
      recRows.length ? el('h3', { style: 'margin:14px 0 4px' }, 'この日の記録（' + recRows.length + '件）') : null, recRows);
    state.calDay = ds;
  };
  const grid = el('div', { class: 'cal' }, WEEK.map((w, i) => el('div', { class: 'cal-h' + (i === 0 ? ' sun' : i === 6 ? ' sat' : '') }, w)));
  for (let i = 0; i < first.getDay(); i++) grid.append(el('div', { class: 'cal-d empty' }));
  for (let d = 1; d <= last.getDate(); d++) {
    const ds = cur.y + '-' + p2(cur.m + 1) + '-' + p2(d);
    const e = byDay[ds] || { s: [], n: [] };
    const wd = new Date(cur.y, cur.m, d).getDay();
    const live = e.s.filter((x) => x.status !== '中止');
    const cell = el('button', { type: 'button', class: 'cal-d' + (ds === todayStr ? ' today' : '') + (wd === 0 ? ' sun' : wd === 6 ? ' sat' : ''),
      'aria-label': (cur.m + 1) + '月' + d + '日 予定' + (live.length + e.n.length) + '件', onclick: () => showDay(ds) },
      el('span', { class: 'cal-num' }, String(d)),
      live.slice(0, 3).map((x) => el('span', { class: 'cal-item' + (x.type === '研修' ? ' train' : '') + (x.status === '済み' ? ' done' : ''), title: schedTitle(x) + '　' + schedPlace(x) },
        (x.status === '済み' ? '✓' : '') + (x.time ? x.time + ' ' : '') + (x.type === '研修' ? '研修 ' + x.training_kind + '（' + schedPlace(x) + '）' : schedPlace(x) + '　' + x.names.map((n) => n + 'さん').join('・')) + ((x.staff_names || []).length ? '〔' + x.staff_names.map(shortName).join('・') + '〕' : ''))),
      e.n.slice(0, 2).map((x) => el('span', { class: 'cal-item next' }, '次回 ' + x.names.join('・'))),
      live.length + e.n.length > 5 ? el('span', { class: 'cal-more' }, '他' + (live.length + e.n.length - 5) + '件') : null,
      (e.r || []).length ? el('span', { class: 'cal-item rec-mark' }, '記録 ' + e.r.length + '件') : null,
      live.length + e.n.length ? el('span', { class: 'cal-dot' }, String(live.length + e.n.length)) : null,
      (e.r || []).length ? el('span', { class: 'cal-dot rec-dot', 'aria-label': '記録' + e.r.length + '件' }, '✓') : null);
    grid.append(cell);
  }
  const addBox = el('div');
  const move = (k) => { const d = new Date(cur.y, cur.m + k, 1); state.calMonth = { y: d.getFullYear(), m: d.getMonth() }; state.calDay = null; renderSchedule(); };
  fill(view,
    el('h1', null, '面談の予定'),
    el('p', { class: 'muted' }, '面談と研修の予定は、教育部の動きを知っていただくため、ログインした全員が見られます。'),
    el('div', { class: 'card' },
      el('div', { class: 'head-row' },
        el('button', { type: 'button', class: 'btn small', onclick: () => move(-1) }, '‹ 前の月'),
        el('h2', null, cur.y + '年' + (cur.m + 1) + '月'),
        el('button', { type: 'button', class: 'btn small', onclick: () => move(1) }, '次の月 ›')),
      el('div', { class: 'cal-legend muted' }, el('span', { class: 'cal-item' }, '面談の予定'), el('span', { class: 'cal-item train' }, '研修'), el('span', { class: 'cal-item done' }, '✓ 済み'), el('span', { class: 'cal-item rec-mark' }, '記録あり'), el('span', { class: 'cal-item next' }, '次回面談予定日（記録から）'), el('span', null, '〔 〕は担当')),
      data.can_edit ? el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'btn small', onclick: () => fill(addBox, scheduleEditor({ date: state.calDay || todayStr }, offices, renderSchedule, meta)) }, '＋ 面談の予定'),
        el('button', { type: 'button', class: 'btn small', onclick: () => fill(addBox, scheduleEditor({ type: '研修', date: state.calDay || todayStr }, offices, renderSchedule, meta)) }, '＋ 研修の予定')) : null,
      addBox,
      grid,
      el('p', { class: 'muted' }, '日付を押すと、その日の予定が下に表示されます。')),
    el('div', { class: 'card' }, dayList),
    pasteCard);
  showDay(state.calDay && state.calDay.slice(0, 7) === from.slice(0, 7) ? state.calDay : (todayStr.slice(0, 7) === from.slice(0, 7) ? todayStr : from));
}

// ---------- 報告書（A4・1枚）とLINE ----------
function themeLines(r) {
  const src = (r.themes || '').trim() || (r.content || '');
  return src.split(/\n/).map((l) => l.replace(/^\s*([・\-\*●○■□]|\d+[\.\)．、]|[①-⑳])\s*/, '').trim()).filter(Boolean).slice(0, r.themes ? 10 : 5)
    .map((l) => (l.length > 40 ? l.slice(0, 40) + '…' : l));
}

function feelText(p) {
  const bits = [];
  if (p.overall) bits.push(p.overall);
  if (p.feelings && p.feelings.length) bits.push(p.feelings.join('、'));
  return bits.join('：');
}

function lineText(r, withFeel, withNote) {
  const lines = ['【面談報告】',
    '日時：' + heldText(r),
    '事業所：' + r.office_name,
    '対象者：' + r.participants.map((p) => p.name + (p.job ? '（' + p.job + '）' : '')).join('、'),
    '面談の種類：' + r.kind,
    '担当：' + r.created_by_name,
    '',
    '■話し合ったテーマ'];
  for (const t of themeLines(r)) lines.push('・' + t);
  if (withFeel) {
    const fl = r.participants.filter((p) => feelText(p) || (withNote && p.note));
    if (fl.length) {
      lines.push('', '■面談者の感触');
      for (const p of fl) {
        lines.push((r.participants.length > 1 ? p.name + '：' : '') + (feelText(p) || ''));
        if (withNote && p.note) lines.push('（所感）' + p.note);
      }
    }
  }
  lines.push('', '■次回面談：' + (r.next_date || '未定'));
  return lines.join('\n');
}

function a4Field(label, text, opts) {
  const body = el('div', { class: 'a4-edit' + (opts && opts.pre ? ' pre' : ''), contenteditable: 'true', spellcheck: 'false' });
  body.textContent = text || '';
  return el('div', { class: 'a4-block' }, el('div', { class: 'a4-label' }, label), body);
}

async function renderReport() {
  const view = $('view');
  fill(view, el('p', { class: 'muted' }, '読み込み中…'));
  let r;
  try { r = (await api('getRecord', { id: state.recordId })).record; }
  catch (e) { fill(view, el('p', { class: 'msg err' }, e.message)); return; }
  if (!r.can_report) { go('recordDetail', { id: r.id }); return; }
  const today = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const todayText = today.getFullYear() + '年' + (today.getMonth() + 1) + '月' + today.getDate() + '日';
  const many = r.participants.length > 1;

  // ---- A4の報告書（その場で書き換えられる） ----
  const toInput = el('input', { id: 'rpTo', maxlength: '60', autocomplete: 'off', placeholder: '例：〇〇市 障害福祉課 ご担当者様' });
  const toLine = el('div', { class: 'a4-to a4-edit', contenteditable: 'true' }, '　　　　　　　　　　様');
  toInput.addEventListener('input', () => { toLine.textContent = toInput.value ? toInput.value : '　　　　　　　　　　様'; });
  const overview = el('table', { class: 'a4-table' }, el('tbody', null,
    [['面談日時', heldText(r)], ['事業所', r.office_name],
      ['対象者', r.participants.map((p) => p.name + (p.job ? '（' + p.job + '）' : '')).join('、') + (many ? '　［同時面談' + r.participants.length + '名］' : '')],
      ['面談の種類', r.kind], ['担当（面談者）', r.created_by_name], ['次回面談予定', r.next_date || '未定']]
      .map(([k, v]) => el('tr', null, el('th', null, k), el('td', { contenteditable: 'true', class: 'a4-edit' }, v)))));
  const issuesText = (r.issues || []).map((x) => '・' + x.text + '（' + x.status + '）').join('\n') || 'なし';
  const feelLines = r.participants.map((p) => (many ? p.name + '：' : '') + (feelText(p) || '―') + (p.note ? '\n　' + p.note : '')).join('\n');
  const page = el('div', { class: 'a4' },
    el('div', { class: 'a4-head' },
      el('div', null, toLine),
      el('div', { style: 'text-align:right' }, el('div', { class: 'a4-edit', contenteditable: 'true' }, todayText),
        el('div', { class: 'a4-edit', contenteditable: 'true' }, '特定非営利活動法人 岐阜福祉事業支援友の会'),
        el('div', { class: 'a4-edit', contenteditable: 'true' }, '教育部　' + state.user.name))),
    el('h1', { class: 'a4-title a4-edit', contenteditable: 'true' }, '面談報告書'),
    overview,
    a4Field('面談の内容', r.content, { pre: true }),
    a4Field('話し合ったテーマ', themeLines(r).map((t) => '・' + t).join('\n'), { pre: true }),
    a4Field('課題と対応状況', issuesText, { pre: true }),
    a4Field('面談者の所見', feelLines, { pre: true }),
    a4Field('備考', '', { pre: true }));
  const sizer = el('div', { class: 'a4-sizer' }, page);
  const wrap = el('div', { class: 'a4-wrap' }, sizer);
  const over = el('p', { class: 'msg', role: 'status' });
  let zoom = 1;
  const fit = () => {
    // 画面の幅に合わせて表示（パソコン・iPadでは大きく。拡大・縮小ボタンでも変えられる）
    const w = (wrap.clientWidth || 826) - 32;
    const base = Math.min(w >= 900 ? 1.5 : 1, w / 794);
    const scale = base * zoom;
    page.style.transform = 'scale(' + scale + ')';
    sizer.style.width = (794 * scale) + 'px';
    sizer.style.height = (1123 * scale) + 'px';
    const tooLong = page.scrollHeight > 1123 + 2;
    over.textContent = tooLong ? 'A4の1枚に収まっていません。文章を短くするか、「文字を小さく」を押してください。' : 'A4の1枚に収まっています。';
    over.classList.toggle('err', tooLong);
  };
  page.addEventListener('input', fit);
  const zoomBtns = el('div', { class: 'actions' },
    el('button', { type: 'button', class: 'btn small', onclick: () => { zoom = Math.max(0.5, zoom / 1.15); fit(); } }, '縮小'),
    el('button', { type: 'button', class: 'btn small', onclick: () => { zoom = 1; fit(); } }, '画面に合わせる'),
    el('button', { type: 'button', class: 'btn small', onclick: () => { zoom = Math.min(2.5, zoom * 1.15); fit(); } }, '拡大'));
  let small = false;
  const sizeBtn = el('button', { type: 'button', class: 'btn small' }, '文字を小さく');
  sizeBtn.addEventListener('click', () => { small = !small; page.classList.toggle('small', small); sizeBtn.textContent = small ? '文字を標準に' : '文字を小さく'; fit(); });
  const printBtn = el('button', { type: 'button', class: 'btn primary' }, '印刷する');
  const pmsg = el('p', { class: 'msg', role: 'status' });
  printBtn.addEventListener('click', async () => {
    try { await api('reportLog', { id: r.id, kind: 'print', to: toInput.value }); }
    catch (e) { pmsg.textContent = e.message; pmsg.classList.add('err'); return; }
    document.body.classList.add('print-report');
    const done = () => { document.body.classList.remove('print-report'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(done, 1500);
  });

  const wordBtn = el('button', { type: 'button', class: 'btn primary' }, 'Wordで保存');
  wordBtn.addEventListener('click', () => saveReportWord(page, '面談報告書_' + String(r.held_at).slice(0, 10).replace(/\//g, '-') + '_' + r.subject_name, () => api('reportLog', { id: r.id, kind: 'word', to: toInput.value }), pmsg, wordBtn));

  // ---- LINE用の短い文章 ----
  const withFeel = el('input', { type: 'checkbox', checked: true });
  const withNote = el('input', { type: 'checkbox' });
  const lineArea = el('textarea', { id: 'rpLine', style: 'min-height:260px' });
  const drawLine = () => { lineArea.value = lineText(r, withFeel.checked, withNote.checked); };
  withFeel.addEventListener('change', drawLine); withNote.addEventListener('change', drawLine);
  drawLine();
  const lmsg = el('p', { class: 'msg', role: 'status' });
  const lineBtn = el('button', { type: 'button', class: 'btn primary', style: 'background:#06c755;border-color:#06c755' }, 'LINEで送る');
  lineBtn.addEventListener('click', async () => {
    try { await api('reportLog', { id: r.id, kind: 'line' }); } catch (e) { lmsg.textContent = e.message; lmsg.classList.add('err'); return; }
    // LINEアプリを開き、送る相手を選ぶ画面に文章を渡す
    window.open('https://line.me/R/share?text=' + encodeURIComponent(lineArea.value), '_blank', 'noopener');
    lmsg.classList.remove('err');
    lmsg.textContent = 'LINEが開かない場合は「文章をコピー」を押し、LINEに貼り付けて送ってください。';
  });
  const copyBtn = el('button', { type: 'button', class: 'btn' }, '文章をコピー');
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(lineArea.value);
      api('reportLog', { id: r.id, kind: 'copy' }).catch(() => {});
      lmsg.classList.remove('err'); lmsg.textContent = 'コピーしました。LINEなどに貼り付けて送ってください。';
    } catch (e) { lmsg.textContent = 'コピーできませんでした。文章を長押しして選び、コピーしてください。'; lmsg.classList.add('err'); }
  });

  const controls = el('div', { class: 'card' },
    el('h2', null, 'A4の報告書'),
    field('宛先', toInput),
    el('p', { class: 'muted' }, '報告書の点線で囲まれた部分を押すと、その場で書き直せます。書き直した内容はアプリには保存されず、印刷とWordにだけ使われます。'),
    el('div', { class: 'actions' }, printBtn, wordBtn, sizeBtn), over, pmsg,
    el('p', { class: 'muted' }, 'Wordで保存すると、パソコンでは「ダウンロード」に、iPhone・iPadでは共有メニューから「ファイルに保存」や「LINE」を選べます。'),
    el('span', { style: 'font-size:14px;font-weight:600' }, '表示の大きさ'), zoomBtns);
  const lineCard = el('div', { class: 'card' },
    el('h2', null, 'LINEで送る文章'),
    el('p', { class: 'muted' }, '日時・面談時間・担当・話し合ったテーマだけの短い文章です。面談内容の本文は入りません。送る前に、下の欄で書き直せます。'),
    el('label', { class: 'choice' }, withFeel, '面談者の感触を入れる'),
    el('label', { class: 'choice' }, withNote, '所感（自由記入）も入れる'),
    lineArea,
    el('div', { class: 'actions' }, lineBtn, copyBtn), lmsg);
  fill(view,
    el('button', { type: 'button', class: 'btn', style: 'align-self:flex-start', onclick: () => go('recordDetail', { id: r.id }) }, '← 記録に戻る'),
    el('h1', null, '報告書・LINE'),
    el('div', { class: 'notice' }, '報告書やLINEは、アプリの外に記録を出すものです。対象者が同意した範囲（' + r.scope_label + '）を超える相手に渡す場合は、事前にご本人の了承を得てください。印刷・Wordの保存・送信・コピーは、管理者のログに残ります。保存したWordファイルの扱い（送り先・保管・削除）にも気をつけてください。'),
    el('div', { class: 'report-layout' },
      el('div', { class: 'report-main' }, wrap),
      el('div', { class: 'report-side' }, controls, lineCard)));
  fit();
  const onResize = () => { if (state.view === 'report') fit(); else window.removeEventListener('resize', onResize); };
  window.addEventListener('resize', onResize);
}

// 画面のA4報告書をWordファイルにして保存する（先に管理者のログに残す）
async function saveReportWord(page, baseName, logFn, msgEl, btn) {
  if (!window.Docx) { msgEl.textContent = 'Wordの作成機能が読み込めませんでした。画面を読み込み直してください。'; msgEl.classList.add('err'); return; }
  btn.disabled = true;
  msgEl.classList.remove('err'); msgEl.textContent = 'Wordファイルを作っています…';
  try {
    try { await logFn(); }
    catch (e) {
      if (/不明な操作|unknown/i.test(e.message)) throw new Error('Wordで保存するには、サーバー側（Apps Script）を第24段階に更新してください。');
      throw e;
    }
    const title = (page.querySelector('h1') || {}).textContent || '報告書';
    const blob = window.Docx.build(window.Docx.fromA4(page), { title, author: state.user.name });
    const name = baseName.replace(/[\\/:*?"<>|\s]+/g, '').slice(0, 80) + '.docx';
    const how = await window.Docx.save(blob, name);
    msgEl.textContent = how === 'cancel' ? '保存をやめました。' : how === 'share' ? '「' + name + '」を作りました。保存先を選んでください。' : '「' + name + '」を保存しました（ダウンロードを確認してください）。';
  } catch (e) { msgEl.textContent = e.message; msgEl.classList.add('err'); }
  btn.disabled = false;
}

// ---------- 研修報告書（A4・印刷とWord） ----------
// 研修の内容の箇条（行頭の「・」「1.」などを外し、短くそろえる）
function trainingPoints(text, max) {
  const lines = String(text || '').split(/\n/).map((l) => l.replace(/^\s*([・\-\*●○■□◆◇]|\d+[\.\)．、]|[①-⑳]|[（(]\d+[）)])\s*/, '').trim()).filter(Boolean);
  let pts = lines;
  if (lines.length <= 1) pts = String(lines[0] || '').split(/(?<=。)/).map((x) => x.trim()).filter(Boolean);   // 1つの段落なら文ごとに
  return pts.slice(0, max || 5).map((l) => l.replace(/。$/, '')).map((l) => (l.length > 45 ? l.slice(0, 45) + '…' : l));
}
function jpDate(ymd) {
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(ymd || '');
  if (!m) return ymd || '';
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return m[1] + '年' + (+m[2]) + '月' + (+m[3]) + '日（' + WEEK[d.getDay()] + '）';
}
// 研修の概要（報告書・LINE用のまとめの文章）。画面で書き直せる
function trainingSummaryText(t) {
  const ps = t.participants || [];
  const zoom = ps.filter((p) => p.mode === 'Zoom').length;
  const offices = new Set(ps.map((p) => p.office_name).filter(Boolean)).size;
  const tr = timeRange(t);
  const out = [];
  out.push(jpDate(t.held_raw || t.held_at) + (tr ? tr.replace('〜', '～') : '') + '、' + placeText(t) + 'において「' + t.training_kind + '」を実施しました。');
  if (ps.length) out.push('参加者は' + ps.length + '名' + (zoom ? '（会場' + (ps.length - zoom) + '名・Zoom' + zoom + '名）' : '') + (offices > 1 ? 'で、' + offices + 'つの事業所から参加がありました。' : 'でした。'));
  const pts = trainingPoints(t.content, 4);
  if (pts.length) out.push('主な内容は、' + pts.map((x) => '「' + x + '」').join('') + (trainingPoints(t.content, 99).length > pts.length ? 'などでした。' : 'でした。'));
  const notes = trainingPoints(t.notes, 2);
  if (notes.length) out.push('振り返りとして「' + notes.join('。') + '」が挙がりました。');
  if (t.next_date) out.push('次回は' + jpDate(t.next_date) + (t.next_time ? t.next_time : '') + (t.next_office_name || t.next_place ? '、' + (t.next_office_name || t.next_place) : '') + 'で実施する予定です。');
  return out.join('').replace(/。。/g, '。');
}
function trainingLineText(t, summary, withNames) {
  const ps = t.participants || [];
  const zoom = ps.filter((p) => p.mode === 'Zoom').length;
  const lines = ['【研修報告】', '研修：' + t.training_kind,
    '日時：' + t.held_at.slice(0, 10).replace(/-/g, '/') + (timeRange(t) ? ' ' + timeRange(t) : ''),
    '場所：' + placeText(t), '担当：' + (t.staff_names.join('・') || '―'),
    '参加者：' + ps.length + '名' + (zoom ? '（うちZoom ' + zoom + '名）' : '')];
  if (withNames && ps.length) {
    const by = {};
    for (const p of ps) (by[p.office_name || '事業所なし'] = by[p.office_name || '事業所なし'] || []).push(p.name);
    for (const [k, v] of Object.entries(by)) lines.push('　' + k + '：' + v.join('、'));
  }
  lines.push('', '■概要', summary);
  const pts = trainingPoints(t.content, 6);
  if (pts.length) { lines.push('', '■主な内容'); for (const x of pts) lines.push('・' + x); }
  lines.push('', '■次回：' + (t.next_date ? t.next_date.replace(/-/g, '/') + (t.next_time ? ' ' + t.next_time : '') + (t.next_office_name || t.next_place ? '　' + (t.next_office_name || t.next_place) : '') : '未定'));
  return lines.join('\n');
}

async function renderTrainingReport() {
  const view = $('view');
  fill(view, el('p', { class: 'muted' }, '読み込み中…'));
  let t;
  try { t = (await api('getTraining', { id: state.trainingId })).training; }
  catch (e) { fill(view, el('p', { class: 'msg err' }, e.message)); return; }
  if (!t.can_edit) { go('trainingDetail', { tid: t.id }); return; }
  const today = new Date();
  const todayText = today.getFullYear() + '年' + (today.getMonth() + 1) + '月' + today.getDate() + '日';
  const ps = t.participants;
  const zoom = ps.filter((p) => p.mode === 'Zoom').length, late = ps.filter((p) => p.attend === '途中参加').length, left = ps.filter((p) => p.attend === '途中退出').length;
  const toInput = el('input', { id: 'trpTo', maxlength: '60', autocomplete: 'off', placeholder: '例：理事長 様' });
  const toLine = el('div', { class: 'a4-to a4-edit', contenteditable: 'true' }, '　　　　　　　　　　様');
  toInput.addEventListener('input', () => { toLine.textContent = toInput.value ? toInput.value : '　　　　　　　　　　様'; });
  const ed = (v) => el('td', { contenteditable: 'true', class: 'a4-edit' }, v);
  const overview = el('table', { class: 'a4-table' }, el('tbody', null,
    [['研修の種類', t.training_kind],
      ['実施日時', t.held_at.slice(0, 10).replace(/-/g, '/') + (timeRange(t) ? '　' + timeRange(t) : '')],
      ['場所', placeText(t)], ['担当', t.staff_names.join('・') || '―'],
      ['参加者', ps.length + '名' + (zoom ? '（うちZoom ' + zoom + '名）' : '') + (late ? '（途中参加 ' + late + '名）' : '') + (left ? '（途中退出 ' + left + '名）' : '')],
      ['次回の予定', t.next_date ? t.next_date.replace(/-/g, '/') + (t.next_time ? ' ' + t.next_time : '') + (t.next_office_name || t.next_place ? '　' + (t.next_office_name || t.next_place) : '') : '未定']]
      .map(([k, v]) => el('tr', null, el('th', null, k), ed(v)))));
  const grid = el('table', { class: 'a4-table a4-grid', 'data-widths': '5,17,24,18,11,14' },
    el('thead', null, el('tr', null, ['No', '氏名', '事業所', '職種', '参加方法', '参加の仕方'].map((h) => el('th', null, h)))),
    el('tbody', null, ps.length ? ps.map((p, i) => el('tr', null, el('td', null, String(i + 1)), ed(p.name), ed(p.office_name || ''), ed(p.job || ''), ed(p.mode || '会場'),
      ed((p.attend || '最初から') + (p.attend_time ? ' ' + p.attend_time : ''))))
      : [el('tr', null, el('td', null, '―'), ed('参加者の登録はありません'), ed(''), ed(''), ed(''), ed(''))]));
  const page = el('div', { class: 'a4' },
    el('div', { class: 'a4-head' },
      el('div', null, toLine),
      el('div', { style: 'text-align:right' }, el('div', { class: 'a4-edit', contenteditable: 'true' }, todayText),
        el('div', { class: 'a4-edit', contenteditable: 'true' }, '特定非営利活動法人 岐阜福祉事業支援友の会'),
        el('div', { class: 'a4-edit', contenteditable: 'true' }, '教育部　' + state.user.name))),
    el('h1', { class: 'a4-title a4-edit', contenteditable: 'true' }, '研修報告書'),
    overview,
    a4Field('研修の概要', trainingSummaryText(t), { pre: true }),
    a4Field('研修の内容', t.content, { pre: true }),
    a4Field('所感・次回に向けて', t.notes || '', { pre: true }),
    el('div', { class: 'a4-block' }, el('div', { class: 'a4-label' }, '参加者一覧（' + ps.length + '名）'), grid),
    a4Field('使用した資料', t.files.length ? t.files.map((f) => '・' + f.name).join('\n') : 'なし', { pre: true }),
    a4Field('備考', '', { pre: true }));
  const sizer = el('div', { class: 'a4-sizer' }, page);
  const wrap = el('div', { class: 'a4-wrap' }, sizer);
  const over = el('p', { class: 'msg', role: 'status' });
  let zoomV = 1;
  const fit = () => {
    const w = (wrap.clientWidth || 826) - 32;
    const scale = Math.min(w >= 900 ? 1.5 : 1, w / 794) * zoomV;
    page.style.transform = 'scale(' + scale + ')';
    sizer.style.width = (794 * scale) + 'px';
    const h = Math.max(1123, page.scrollHeight);
    sizer.style.height = (h * scale) + 'px';
    const pages = Math.max(1, Math.ceil((h - 4) / 1123));
    over.textContent = pages > 1 ? '印刷・Wordでは、およそ' + pages + '枚になります。' : 'A4の1枚に収まっています。';
    over.classList.remove('err');
  };
  page.addEventListener('input', fit);
  const zoomBtns = el('div', { class: 'actions' },
    el('button', { type: 'button', class: 'btn small', onclick: () => { zoomV = Math.max(0.5, zoomV / 1.15); fit(); } }, '縮小'),
    el('button', { type: 'button', class: 'btn small', onclick: () => { zoomV = 1; fit(); } }, '画面に合わせる'),
    el('button', { type: 'button', class: 'btn small', onclick: () => { zoomV = Math.min(2.5, zoomV * 1.15); fit(); } }, '拡大'));
  let small = false;
  const sizeBtn = el('button', { type: 'button', class: 'btn small' }, '文字を小さく');
  sizeBtn.addEventListener('click', () => { small = !small; page.classList.toggle('small', small); sizeBtn.textContent = small ? '文字を標準に' : '文字を小さく'; fit(); });
  const pmsg = el('p', { class: 'msg', role: 'status' });
  const printBtn = el('button', { type: 'button', class: 'btn primary' }, '印刷する');
  printBtn.addEventListener('click', async () => {
    try { await api('trainingReportLog', { id: t.id, kind: 'print', to: toInput.value }); }
    catch (e) { pmsg.textContent = /不明な操作|unknown/i.test(e.message) ? '印刷するには、サーバー側（Apps Script）を第24段階に更新してください。' : e.message; pmsg.classList.add('err'); return; }
    document.body.classList.add('print-report');
    const done = () => { document.body.classList.remove('print-report'); window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    window.print();
    setTimeout(done, 1500);
  });
  const wordBtn = el('button', { type: 'button', class: 'btn primary' }, 'Wordで保存');
  wordBtn.addEventListener('click', () => saveReportWord(page, '研修報告書_' + t.held_at.slice(0, 10).replace(/\//g, '-') + '_' + t.training_kind, () => api('trainingReportLog', { id: t.id, kind: 'word', to: toInput.value }), pmsg, wordBtn));
  // ---- LINEで送る文章 ----
  const withNames = el('input', { type: 'checkbox' });
  const lineArea = el('textarea', { id: 'trpLine', style: 'min-height:260px' });
  const summaryEl = [...page.querySelectorAll('.a4-block')].find((b) => b.querySelector('.a4-label').textContent === '研修の概要').querySelector('.a4-edit');
  let lineEdited = false;
  const drawLine = () => { if (!lineEdited) lineArea.value = trainingLineText(t, summaryEl.innerText.trim(), withNames.checked); };
  lineArea.addEventListener('input', () => { lineEdited = true; });
  withNames.addEventListener('change', () => { lineEdited = false; drawLine(); });
  summaryEl.addEventListener('input', drawLine);
  const lmsg = el('p', { class: 'msg', role: 'status' });
  const lineErr = (e) => { lmsg.textContent = /不明な操作|unknown/i.test(e.message) ? 'LINEで送るには、サーバー側（Apps Script）を第24段階に更新してください。' : e.message; lmsg.classList.add('err'); };
  const lineBtn = el('button', { type: 'button', class: 'btn primary', style: 'background:#06c755;border-color:#06c755' }, 'LINEで送る');
  lineBtn.addEventListener('click', async () => {
    try { await api('trainingReportLog', { id: t.id, kind: 'line' }); } catch (e) { lineErr(e); return; }
    window.open('https://line.me/R/share?text=' + encodeURIComponent(lineArea.value), '_blank', 'noopener');
    lmsg.classList.remove('err');
    lmsg.textContent = 'LINEが開かない場合は「文章をコピー」を押し、LINEに貼り付けて送ってください。';
  });
  const copyBtn = el('button', { type: 'button', class: 'btn' }, '文章をコピー');
  copyBtn.addEventListener('click', async () => {
    try { await api('trainingReportLog', { id: t.id, kind: 'copy' }); } catch (e) { lineErr(e); return; }
    try {
      await navigator.clipboard.writeText(lineArea.value);
      lmsg.classList.remove('err'); lmsg.textContent = 'コピーしました。LINEなどに貼り付けて送ってください。';
    } catch (e) { lmsg.textContent = 'コピーできませんでした。文章を長押しして選び、コピーしてください。'; lmsg.classList.add('err'); }
  });
  const lineCard = el('div', { class: 'card' },
    el('h2', null, 'LINEで送る'),
    el('p', { class: 'muted' }, '研修の概要と主な内容の短い文章です。報告書の「研修の概要」を書き直すと、こちらにも入ります。送る前に、下の欄で書き直せます。'),
    el('label', { class: 'choice' }, withNames, '参加者の氏名を入れる'),
    lineArea,
    el('div', { class: 'actions' }, lineBtn, copyBtn), lmsg,
    el('p', { class: 'muted' }, 'WordのファイルそのものをLINEで送るときは、iPhone・iPadで「Wordで保存」を押し、出てきた共有メニューで「LINE」を選んでください。'));
  drawLine();

  const controls = el('div', { class: 'card' },
    el('h2', null, '研修報告書'),
    field('宛先', toInput),
    el('p', { class: 'muted' }, '点線で囲まれた部分を押すと、その場で書き直せます。書き直した内容はアプリには保存されず、印刷とWordにだけ使われます。参加者が多いと2枚以上になります。'),
    el('div', { class: 'actions' }, printBtn, wordBtn, sizeBtn), over, pmsg,
    el('p', { class: 'muted' }, 'Wordで保存すると、パソコンでは「ダウンロード」に、iPhone・iPadでは共有メニューから「ファイルに保存」などで保存できます。'),
    el('span', { style: 'font-size:14px;font-weight:600' }, '表示の大きさ'), zoomBtns);
  fill(view,
    el('button', { type: 'button', class: 'btn', style: 'align-self:flex-start', onclick: () => go('trainingDetail', { tid: t.id }) }, '← 研修記録に戻る'),
    el('h1', null, '研修報告書'),
    el('div', { class: 'notice' }, '報告書には参加者の氏名が入ります。印刷・Wordの保存・LINEで送る・コピーは、管理者のログに残ります。送り先と、保存したファイルの扱いに気をつけてください。'),
    el('div', { class: 'report-layout' },
      el('div', { class: 'report-main' }, wrap),
      el('div', { class: 'report-side' }, controls, lineCard)));
  fit();
  const onResize = () => { if (state.view === 'trainingReport') fit(); else window.removeEventListener('resize', onResize); };
  window.addEventListener('resize', onResize);
}

// ---------- 集計 ----------
async function renderStats() {
  const view = $('view');
  const f = state.statsFilter || (state.statsFilter = { from: '', to: '', office_id: '' });
  let offices = [];
  try { offices = await loadOffices(); } catch (e) { /* 下で表示 */ }
  const result = el('div', { class: 'list' }, el('p', { class: 'muted' }, '集計しています…'));
  const office = select('stOffice', offices.map((o) => [o.id, o.name]), f.office_id, '全事業所');
  office.addEventListener('change', () => { state.statsFilter.office_id = office.value; renderStats(); });
  const offName = (offices.find((o) => o.id === f.office_id) || {}).name || '全事業所';
  fill(view,
    el('h1', null, '集計'),
    el('p', { class: 'muted' }, '全事業所の面談記録の「数」で集計しています（記録の中身や氏名は出ません）。散布図と3D散布図の点だけは、あなたが記録を見られる面談に限っています。期間や事業所を変えると、グラフと表がすべて描き直されます。'),
    el('div', { class: 'card' },
      periodPicker(f, (a, b) => { state.statsFilter.from = a; state.statsFilter.to = b; renderStats(); }),
      el('div', { class: 'grid' }, field('事業所', office))),
    el('h2', { class: 'period-now' }, periodText(f.from, f.to) + '　' + offName),
    result);
  let r;
  try { r = await api('stats', f); } catch (e) { fill(result, el('p', { class: 'msg err' }, e.message)); return; }
  const hm = (m) => (m >= 60 ? Math.floor(m / 60) + '時間' + (m % 60 ? (m % 60) + '分' : '') : m + '分');
  const bars = (title, rows, opts) => {
    const max = Math.max(1, ...rows.map((x) => x.count));
    return el('div', { class: 'card' }, el('h2', null, title),
      rows.length ? el('div', { class: 'bars' }, rows.map((x) => el('div', { class: 'bar-row' },
        el('div', { class: 'bar-label' }, opts && opts.label ? opts.label(x) : x.key),
        el('div', { class: 'bar-track' }, el('div', { class: 'bar-fill' + (opts && opts.warn && opts.warn(x) ? ' warn' : ''), style: 'width:' + Math.round(x.count / max * 100) + '%' })),
        el('div', { class: 'bar-num' }, x.count + (opts && opts.unit ? opts.unit : '件') + (x.minutes != null ? '・' + hm(x.minutes) : '')))))
        : el('p', { class: 'muted' }, 'データがありません。'));
  };
  if (!r.kinds || !r.month_kind) {
    fill(result, el('p', { class: 'msg err' }, 'グラフを表示するには、サーバー側（Apps Script）を第24段階に更新してください。'));
    return;
  }
  const t = r.total;
  const kindColor = (k) => VIZ.series[Math.max(0, r.kinds.indexOf(k)) % 3];
  const kinds = r.kinds.filter((k) => r.by_kind.some((x) => x.key === k));
  const kindLegend = legend(kinds.map((k) => [k, kindColor(k)]));
  const months = r.by_month.map((x) => x.key);
  const mk = {}; for (const x of r.month_kind) mk[x.a + '|' + x.b] = x.count;
  const ok_ = {}; for (const x of r.office_kind) ok_[x.a + '|' + x.b] = x.count;
  const om = {}; for (const x of r.office_month) om[x.office + '|' + x.month] = x;
  const oi = {}; for (const x of r.office_issue) oi[x.a + '|' + x.b] = x.count;
  const officeNames = r.by_office.map((x) => x.key);
  const issueOffices = officeNames.filter((o) => r.issue_statuses.some((s) => oi[o + '|' + s]));
  const empty = (msg) => el('p', { class: 'muted' }, msg || 'データがありません。');
  if (!t.records) {
    fill(result, el('div', { class: 'card' }, empty('この条件に当てはまる面談記録はありません。')));
    return;
  }
  fill(result,
    el('div', { class: 'stat-tiles' },
      [['面談の件数', t.records + '件'], ['面談した人数（延べ）', t.people + '人'], ['面談時間の合計', hm(t.minutes)],
        ['1件あたりの平均', t.records ? hm(Math.round(t.minutes / t.records)) : '―'], ['同時面談', t.groups + '件'], ['要フォローの記録', t.concern + '件']]
        .map(([k, v]) => el('div', { class: 'stat-tile' }, el('div', { class: 'muted' }, k), el('div', { class: 'stat-num' }, v)))),
    r.archived.records ? el('p', { class: 'notice' }, 'このうち ' + r.archived.records + ' 件（' + monthLabel(r.archived.first) + '〜' + monthLabel(r.archived.last) + '）は、保存期間を過ぎて削除した記録の統計です。統計は数だけを残しているので、月単位で集計し、散布図には出ません。') : null,

    vizCard('月ごとの面談件数', '棒の高さが件数、色が面談の種類です。',
      kindLegend,
      stackedColumns(months, kinds, (m, k) => mk[m + '|' + k] || 0, kindColor, { label: '月ごとの面談件数', catLabel: monthLabel, tick: shortMonth }),
      tableView(['月'].concat(kinds, ['合計']), months.map((m) => [monthLabel(m)].concat(kinds.map((k) => mk[m + '|' + k] || 0), [kinds.reduce((n, k) => n + (mk[m + '|' + k] || 0), 0)])))),

    el('div', { class: 'viz-grid' },
      vizCard('面談の種類', null, donutChart(r.kinds.map((k) => ({ key: k, count: (r.by_kind.find((x) => x.key === k) || {}).count || 0 })), kindColor, { label: '面談の種類' })),
      vizCard('職種（延べ人数）', null, donutChart(r.by_job.filter((x) => x.count), (k) => VIZ.series[Math.max(0, r.jobs.indexOf(k)) % 8], { unit: '人', label: '職種' })),
      vizCard('全体の感触（延べ人数）', '面談した方ごとに、担当者が選んだ全体の感触です。',
        donutChart(r.overall, (k) => FEEL_COLORS[k], { unit: '人', label: '全体の感触', icon: (k) => FEEL_ICONS[k] })),
      vizCard('課題の対応状況', null,
        donutChart(r.issues, (k) => ISSUE_COLORS[k], { label: '課題の対応状況', icon: (k) => ISSUE_ICONS[k] }))),

    vizCard('事業所ごとの面談件数', '棒の長さが件数、色が面談の種類です。',
      kindLegend.cloneNode(true),
      stackedBarsH(officeNames, kinds, (o, k) => ok_[o + '|' + k] || 0, kindColor, { label: '事業所ごとの面談件数' }),
      tableView(['事業所'].concat(kinds, ['合計', '面談時間']), r.by_office.map((x) => [x.key].concat(kinds.map((k) => ok_[x.key + '|' + k] || 0), [x.count, hm(x.minutes)])))),

    vizCard('事業所 × 月（バブル図）', '横が月、縦が事業所です。円の大きさが面談件数、色の濃さが「要フォロー」の割合です（白抜き＝要フォローなし）。どこで・いつ面談が多く、気になる方が多かったかを1枚で見られます。',
      el('div', { class: 'viz-legend' },
        el('span', { class: 'viz-key' }, el('span', { class: 'viz-sw', style: 'background:#fff;border:2px solid ' + VIZ.seq[3] }), '要フォローなし'),
        el('span', { class: 'viz-key' }, el('span', { class: 'viz-sw', style: 'background:' + VIZ.seq[3] }), '少し'),
        el('span', { class: 'viz-key' }, el('span', { class: 'viz-sw', style: 'background:' + VIZ.seq[6] }), '多い'),
        el('span', { class: 'viz-key muted' }, '円が大きいほど件数が多い')),
      bubbleMatrix(officeNames, months, (o, m) => om[o + '|' + m]),
      tableView(['事業所', '月', '面談件数', '要フォロー', '割合'], r.office_month.slice().sort((a, b) => (officeNames.indexOf(a.office) - officeNames.indexOf(b.office)) || (a.month < b.month ? -1 : 1))
        .map((x) => [x.office, monthLabel(x.month), x.count, x.concern, pct(x.concern, x.count)]))),

    vizCard('面談ごとの散布図', '1つの点が1回の面談です。横が面談日、縦が面談時間、点の大きさが人数（同時面談ほど大きい）、色が全体の感触です。長くかかった面談や、気になる方が続いた時期が見つけやすくなります。',
      legend([['○ 良い', FEEL_COLORS['良い']], ['－ ふつう', FEEL_COLORS['ふつう']], ['! 気になる', FEEL_COLORS['気になる']], ['感触の入力なし', VIZ.empty]]),
      r.points_all > r.points.length ? el('p', { class: 'muted viz-note' }, 'この期間の面談 ' + r.points_all + ' 件のうち、あなたが記録を見られる ' + r.points.length + ' 件を点で表示しています。') : null,
      r.points.length ? scatterPlot(r.points) : empty('点で表示できる面談記録がありません（保存期間を過ぎた分と、記録を見られない面談は散布図に出ません）。'),
      r.points.length ? tableView(['面談日', '事業所', '種類', '時間', '人数', '感触'], r.points.slice().sort((a, b) => (a.day < b.day ? -1 : 1))
        .map((p) => [p.day.replace(/-/g, '/'), p.office, p.kind, p.minutes ? p.minutes + '分' : '―', p.people + '人', p.overall || '―'])) : null),

    vizCard('回せる3Dグラフ', null, chart3d({ offices: officeNames, months, cells: r.office_month, points: r.points })),

    issueOffices.length ? vizCard('事業所ごとの課題の対応状況', '色が対応状況です。「その他の助言・対応が必要」が多い事業所から手当てできます。',
      legend(r.issue_statuses.map((st) => [ISSUE_ICONS[st] + ' ' + st, ISSUE_COLORS[st]])),
      stackedBarsH(issueOffices, r.issue_statuses, (o, st) => oi[o + '|' + st] || 0, (st) => ISSUE_COLORS[st], { label: '事業所ごとの課題' }),
      tableView(['事業所'].concat(r.issue_statuses), issueOffices.map((o) => [o].concat(r.issue_statuses.map((st) => oi[o + '|' + st] || 0))))) : null,

    el('div', { class: 'viz-grid' },
      bars('担当者別', r.by_staff),
      bars('面談者が気づいたこと（多い順）', r.feelings, { unit: '人' })));
  drawCharts();
}

// ---------- グラフ（外部の部品は使わず、SVGで描く） ----------
// 色：検証済みの基準色。種類などの区別＝青・オレンジ・水色…の順。状態（良い／要対応など）＝状態の色＋必ず文字を添える
const VIZ = {
  series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  seq: ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'],
  good: '#0aac23', warning: '#fbb315', serious: '#f18a59', critical: '#dc3c3d', neutral: '#9a9a9a', empty: '#e3e3e3',
  ink: '#191919', ink2: '#666666', grid: '#e7e7e7', axis: '#c2c2c2',
};
const FEEL_COLORS = { '良い': VIZ.good, 'ふつう': VIZ.neutral, '気になる': VIZ.critical, '': VIZ.empty };
const ISSUE_COLORS = { '継続して面談を実施': VIZ.warning, 'その他の助言・対応が必要': VIZ.critical, '解決済み': VIZ.good };
const ISSUE_ICONS = { '継続して面談を実施': '↻', 'その他の助言・対応が必要': '!', '解決済み': '✓' };
const FEEL_ICONS = { '良い': '○', 'ふつう': '－', '気になる': '!', '': '' };

function sv(tag, attrs, ...children) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) { if (v != null && v !== false) e.setAttribute(k, v); }
  for (const c of children.flat()) { if (c == null || c === false) continue; e.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return e;
}

// 点や棒に指を置く・マウスを乗せると、数を小さな吹き出しで表示
let vizTip = null;
function tipShow(ev, text) {
  if (!vizTip) { vizTip = el('div', { class: 'viz-tip', role: 'status' }); document.body.append(vizTip); }
  vizTip.textContent = text;
  vizTip.hidden = false;
  const x = ev.clientX, y = ev.clientY;
  const w = vizTip.offsetWidth, h = vizTip.offsetHeight;
  vizTip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2)) + 'px';
  vizTip.style.top = (y - h - 14 < 8 ? y + 18 : y - h - 14) + 'px';
}
function tipHide() { if (vizTip) vizTip.hidden = true; }
function tipOn(node, text) {
  node.setAttribute('tabindex', '0');
  node.setAttribute('aria-label', text);
  node.classList.add('viz-hit');
  node.addEventListener('pointerenter', (e) => tipShow(e, text));
  node.addEventListener('pointermove', (e) => tipShow(e, text));
  node.addEventListener('pointerleave', tipHide);
  node.addEventListener('click', (e) => { e.stopPropagation(); tipShow(e, text); });
  node.addEventListener('focus', () => { const r = node.getBoundingClientRect(); tipShow({ clientX: r.left + r.width / 2, clientY: r.top }, text); });
  node.addEventListener('blur', tipHide);
  return node;
}
document.addEventListener('click', tipHide);
window.addEventListener('scroll', tipHide, { passive: true });

function legend(items) {
  return el('div', { class: 'viz-legend' }, items.map(([label, color, extra]) =>
    el('span', { class: 'viz-key' }, el('span', { class: 'viz-sw', style: 'background:' + color }), label, extra ? el('span', { class: 'muted' }, extra) : null)));
}

function tableView(head, rows) {
  return el('details', { class: 'viz-table' }, el('summary', null, '表で見る'),
    el('div', { class: 'table-box' }, el('table', null,
      el('thead', null, el('tr', null, head.map((h) => el('th', null, h)))),
      el('tbody', null, rows.map((r) => el('tr', null, r.map((c, i) => el('td', { style: i ? 'text-align:right;font-variant-numeric:tabular-nums' : null }, c))))))));
}

// 幅に合わせて描き直すグラフの置き場
const vizCharts = new Set();
function chartBox(draw) {
  const box = el('div', { class: 'viz-box' });
  box._draw = draw;
  vizCharts.add(box);
  return box;
}
function drawCharts() {
  for (const box of [...vizCharts]) {
    if (!box.isConnected) { vizCharts.delete(box); continue; }
    const w = Math.max(260, Math.floor(box.clientWidth));
    if (box._w === w) continue;
    box._w = w;
    box.replaceChildren(box._draw(w));
  }
}
let vizResize = 0;
window.addEventListener('resize', () => { clearTimeout(vizResize); vizResize = setTimeout(drawCharts, 150); });

function vizCard(title, note, ...body) {
  return el('div', { class: 'card viz-card' }, el('h2', null, title), note ? el('p', { class: 'muted viz-note' }, note) : null, ...body);
}
function pct(n, total) { return total ? Math.round(n / total * 100) + '%' : '0%'; }
const monthLabel = (m) => m.slice(0, 4) + '年' + Number(m.slice(5, 7)) + '月';
const shortMonth = (m, i, all) => (i === 0 || m.slice(5, 7) === '01' || all[i - 1].slice(0, 4) !== m.slice(0, 4) ? m.slice(2, 4) + '/' : '') + Number(m.slice(5, 7));

// 円グラフ（ドーナツ型）：全体のうちの割合を見るとき
function donutChart(rows, colorOf, opts) {
  const o = opts || {};
  const total = rows.reduce((n, x) => n + x.count, 0);
  const unit = o.unit || '件';
  const size = 190, r = 80, rin = 52, cx = size / 2, cy = size / 2;
  const svg = sv('svg', { viewBox: '0 0 ' + size + ' ' + size, width: size, height: size, role: 'img', 'aria-label': (o.label || '') + ' 合計' + total + unit });
  if (!total) {
    svg.append(sv('circle', { cx, cy, r: (r + rin) / 2, fill: 'none', stroke: VIZ.empty, 'stroke-width': r - rin }));
  } else {
    let a0 = -Math.PI / 2;
    const live = rows.filter((x) => x.count);
    for (const x of live) {
      const a1 = a0 + (x.count / total) * Math.PI * 2;
      const big = a1 - a0 > Math.PI ? 1 : 0;
      const p = (rad, ang) => [cx + rad * Math.cos(ang), cy + rad * Math.sin(ang)].map((v) => v.toFixed(2)).join(' ');
      const d = live.length === 1
        ? 'M ' + p(r, 0) + ' A ' + r + ' ' + r + ' 0 1 1 ' + p(r, Math.PI) + ' A ' + r + ' ' + r + ' 0 1 1 ' + p(r, 0) + ' M ' + p(rin, 0) + ' A ' + rin + ' ' + rin + ' 0 1 0 ' + p(rin, Math.PI) + ' A ' + rin + ' ' + rin + ' 0 1 0 ' + p(rin, 0) + ' Z'
        : 'M ' + p(r, a0) + ' A ' + r + ' ' + r + ' 0 ' + big + ' 1 ' + p(r, a1) + ' L ' + p(rin, a1) + ' A ' + rin + ' ' + rin + ' 0 ' + big + ' 0 ' + p(rin, a0) + ' Z';
      svg.append(tipOn(sv('path', { d, fill: colorOf(x.key), stroke: '#fff', 'stroke-width': 2, 'fill-rule': 'evenodd' }), x.key + '：' + x.count + unit + '（' + pct(x.count, total) + '）'));
      a0 = a1;
    }
  }
  svg.append(sv('text', { x: cx, y: cy - 2, 'text-anchor': 'middle', 'font-size': 26, 'font-weight': 700, fill: VIZ.ink }, String(total)));
  svg.append(sv('text', { x: cx, y: cy + 18, 'text-anchor': 'middle', 'font-size': 12, fill: VIZ.ink2 }, o.centerLabel || ('合計（' + unit + '）')));
  const keys = el('ul', { class: 'donut-keys' }, rows.map((x) => el('li', null,
    el('span', { class: 'viz-sw', style: 'background:' + colorOf(x.key) }),
    el('span', { class: 'dk-label' }, (o.icon && o.icon(x.key) ? o.icon(x.key) + ' ' : '') + x.key),
    el('span', { class: 'dk-num' }, x.count + unit),
    el('span', { class: 'dk-pct muted' }, pct(x.count, total)))));
  return el('div', { class: 'donut' }, svg, keys);
}

// 縦の積み上げ棒：月ごとの変化と、その内訳を見るとき
function stackedColumns(cats, series, valueOf, colorOf, opts) {
  const o = opts || {};
  return chartBox((W) => {
    const left = 34, right = 8, top = 12, bottom = 34;
    const slot = Math.max(18, (W - left - right) / Math.max(1, cats.length));
    const width = Math.max(W, left + right + slot * cats.length);
    const H = 220;
    const totals = cats.map((c) => series.reduce((n, s) => n + valueOf(c, s), 0));
    const max = niceMax(Math.max(1, ...totals));
    const y = (v) => top + (H - top - bottom) * (1 - v / max);
    const svg = sv('svg', { width, height: H, viewBox: '0 0 ' + width + ' ' + H, role: 'img', 'aria-label': o.label || '' });
    for (const t of ticks(max)) {
      svg.append(sv('line', { x1: left, x2: width - right, y1: y(t), y2: y(t), stroke: t ? VIZ.grid : VIZ.axis, 'stroke-width': 1 }));
      svg.append(sv('text', { x: left - 6, y: y(t) + 4, 'text-anchor': 'end', 'font-size': 11, fill: VIZ.ink2 }, String(t)));
    }
    const bw = Math.min(28, slot * 0.62);
    cats.forEach((c, i) => {
      const x = left + slot * i + (slot - bw) / 2;
      let acc = 0;
      const segs = series.filter((s) => valueOf(c, s) > 0);
      segs.forEach((s, j) => {
        const v = valueOf(c, s);
        const y0 = y(acc), y1 = y(acc + v);
        acc += v;
        const h = Math.max(1, y0 - y1 - (j < segs.length - 1 ? 2 : 0));
        const last = j === segs.length - 1;
        const d = last ? roundTop(x, y1, bw, h, Math.min(4, bw / 2, h)) : rectPath(x, y0 - h, bw, h);
        svg.append(tipOn(sv('path', { d, fill: colorOf(s) }), (o.catLabel ? o.catLabel(c) : c) + '　' + s + '：' + v + (o.unit || '件')));
      });
      if (totals[i] && (cats.length <= 14 || totals[i] === Math.max(...totals))) {
        svg.append(sv('text', { x: x + bw / 2, y: y(totals[i]) - 4, 'text-anchor': 'middle', 'font-size': 11, fill: VIZ.ink }, String(totals[i])));
      }
      const every = Math.ceil(cats.length / Math.max(1, Math.floor(width / 44)));
      if (i % every === 0) svg.append(sv('text', { x: x + bw / 2, y: H - bottom + 16, 'text-anchor': 'middle', 'font-size': 11, fill: VIZ.ink2 }, o.tick ? o.tick(c, i, cats) : c));
    });
    return el('div', { class: 'viz-scroll' }, svg);
  });
}

// 横の積み上げ棒：事業所ごとに比べるとき
function stackedBarsH(cats, series, valueOf, colorOf, opts) {
  const o = opts || {};
  return chartBox((W) => {
    const labelW = Math.min(150, Math.max(90, W * 0.32)), right = 40, rowH = 30, top = 4;
    const H = top + rowH * cats.length + 4;
    const totals = cats.map((c) => series.reduce((n, s) => n + valueOf(c, s), 0));
    const max = Math.max(1, ...totals);
    const plotW = W - labelW - right;
    const svg = sv('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': o.label || '' });
    svg.append(sv('line', { x1: labelW, x2: labelW, y1: top, y2: H - 4, stroke: VIZ.axis }));
    cats.forEach((c, i) => {
      const yy = top + rowH * i + 6, bh = rowH - 12;
      svg.append(sv('text', { x: labelW - 8, y: yy + bh / 2 + 4, 'text-anchor': 'end', 'font-size': 12, fill: VIZ.ink }, clip(c, Math.floor(labelW / 12.5))));
      let acc = 0;
      const segs = series.filter((s) => valueOf(c, s) > 0);
      segs.forEach((s, j) => {
        const v = valueOf(c, s);
        const x0 = labelW + plotW * acc / max;
        const w = Math.max(1, plotW * v / max - (j < segs.length - 1 ? 2 : 0));
        acc += v;
        const last = j === segs.length - 1;
        svg.append(tipOn(sv('path', { d: last ? roundRight(x0, yy, w, bh, Math.min(4, w, bh / 2)) : rectPath(x0, yy, w, bh), fill: colorOf(s) }), c + '　' + s + '：' + v + (o.unit || '件')));
      });
      svg.append(sv('text', { x: labelW + plotW * totals[i] / max + 6, y: yy + bh / 2 + 4, 'font-size': 12, fill: VIZ.ink }, String(totals[i])));
    });
    return svg;
  });
}

// バブル図（4つの情報を1枚に）：横＝月、縦＝事業所、円の大きさ＝面談件数、色の濃さ＝要フォローの割合
function bubbleMatrix(offices, months, cell) {
  return chartBox((W) => {
    const labelW = Math.min(140, Math.max(84, W * 0.28)), top = 8, bottom = 30, right = 14, rowH = 40;
    const slot = Math.max(30, (W - labelW - right) / Math.max(1, months.length));
    const width = Math.max(W, labelW + right + slot * months.length);
    const H = top + rowH * offices.length + bottom;
    let maxC = 1;
    for (const of of offices) for (const m of months) { const c = cell(of, m); if (c) maxC = Math.max(maxC, c.count); }
    const rMax = Math.min(slot, rowH) / 2 - 2;
    const svg = sv('svg', { width, height: H, viewBox: '0 0 ' + width + ' ' + H, role: 'img', 'aria-label': '事業所と月ごとの面談件数と要フォローの割合' });
    offices.forEach((of, i) => {
      const cy = top + rowH * i + rowH / 2;
      svg.append(sv('line', { x1: labelW, x2: width - right, y1: cy, y2: cy, stroke: VIZ.grid }));
      svg.append(sv('text', { x: labelW - 8, y: cy + 4, 'text-anchor': 'end', 'font-size': 12, fill: VIZ.ink }, clip(of, Math.floor(labelW / 12.5))));
    });
    const every = Math.ceil(months.length / Math.max(1, Math.floor(width / 44)));
    months.forEach((m, j) => {
      const cx = labelW + slot * j + slot / 2;
      if (j % every === 0) svg.append(sv('text', { x: cx, y: H - 10, 'text-anchor': 'middle', 'font-size': 11, fill: VIZ.ink2 }, shortMonth(m, j, months)));
      offices.forEach((of, i) => {
        const c = cell(of, m);
        if (!c || !c.count) return;
        const cy = top + rowH * i + rowH / 2;
        const r = Math.max(4, rMax * Math.sqrt(c.count / maxC));
        const ratio = c.concern / c.count;
        const col = VIZ.seq[Math.min(VIZ.seq.length - 1, 2 + Math.round(ratio * 4))];
        svg.append(tipOn(sv('circle', { cx, cy, r, fill: ratio ? col : '#ffffff', stroke: ratio ? '#fff' : VIZ.seq[3], 'stroke-width': 2 }),
          of + '　' + monthLabel(m) + '：面談' + c.count + '件、要フォロー' + c.concern + '件（' + pct(c.concern, c.count) + '）'));
      });
    });
    return el('div', { class: 'viz-scroll' }, svg);
  });
}

// 散布図（4つの情報を1枚に）：横＝面談日、縦＝面談時間、点の大きさ＝人数、色＝全体の感触
function scatterPlot(points) {
  return chartBox((W) => {
    const left = 40, right = 14, top = 12, bottom = 34, H = 260;
    const days = points.map((p) => Date.parse(p.day + 'T00:00:00'));
    let d0 = Math.min(...days), d1 = Math.max(...days);
    if (d0 === d1) { d0 -= 15 * 864e5; d1 += 15 * 864e5; }
    const maxY = niceMax(Math.max(30, ...points.map((p) => p.minutes)));
    const x = (t) => left + (W - left - right) * (t - d0) / (d1 - d0);
    const y = (v) => top + (H - top - bottom) * (1 - v / maxY);
    const svg = sv('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '面談ごとの散布図' });
    for (const t of ticks(maxY)) {
      svg.append(sv('line', { x1: left, x2: W - right, y1: y(t), y2: y(t), stroke: t ? VIZ.grid : VIZ.axis }));
      svg.append(sv('text', { x: left - 6, y: y(t) + 4, 'text-anchor': 'end', 'font-size': 11, fill: VIZ.ink2 }, String(t)));
    }
    svg.append(sv('text', { x: left, y: 10, 'font-size': 11, fill: VIZ.ink2 }, '（分）'));
    // 横軸：月の目盛り
    const start = new Date(d0); const ms = [];
    for (let d = new Date(start.getFullYear(), start.getMonth() + 1, 1); d.getTime() <= d1; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) ms.push(d);
    const step = Math.ceil(ms.length / Math.max(1, Math.floor((W - left) / 52)));
    ms.forEach((d, i) => {
      if (i % step) return;
      const xx = x(d.getTime());
      svg.append(sv('line', { x1: xx, x2: xx, y1: H - bottom, y2: H - bottom + 4, stroke: VIZ.axis }));
      svg.append(sv('text', { x: xx, y: H - bottom + 17, 'text-anchor': 'middle', 'font-size': 11, fill: VIZ.ink2 }, (d.getMonth() === 0 || i === 0 ? String(d.getFullYear()).slice(2) + '/' : '') + (d.getMonth() + 1)));
    });
    const order = { '': 0, '良い': 1, 'ふつう': 2, '気になる': 3 };
    points.slice().sort((a, b) => (order[a.overall] || 0) - (order[b.overall] || 0)).forEach((p) => {
      const r = 4 + Math.sqrt(Math.max(1, p.people)) * 3;
      const col = FEEL_COLORS[p.overall] || VIZ.empty;
      svg.append(tipOn(sv('circle', { cx: x(Date.parse(p.day + 'T00:00:00')), cy: y(p.minutes), r, fill: col, 'fill-opacity': p.overall ? 0.85 : 1, stroke: p.overall ? '#fff' : VIZ.neutral, 'stroke-width': 2 }),
        p.day.replace(/-/g, '/') + '　' + p.office + '　' + p.kind + '：' + (p.minutes ? p.minutes + '分' : '時間未入力') + '・' + p.people + '人・感触 ' + (p.overall || '未入力')));
    });
    return svg;
  });
}

// 目盛りは「1・2・5・10…」の切りのよい整数で刻む
function niceStep(v) {
  const raw = Math.max(1, v / 4);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) if (raw <= m * p) return Math.max(1, m * p);
  return 10 * p;
}
function niceMax(v) { const st = niceStep(v); return Math.max(st, Math.ceil(v / st) * st); }
function ticks(max) { const st = niceStep(max); const out = []; for (let t = 0; t <= max + 1e-9; t += st) out.push(t); return out; }
function rectPath(x, y, w, h) { return 'M' + x + ' ' + y + 'h' + w + 'v' + h + 'h' + (-w) + 'Z'; }
function roundTop(x, y, w, h, r) { return 'M' + x + ' ' + (y + h) + 'V' + (y + r) + 'Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y + 'H' + (x + w - r) + 'Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + r) + 'V' + (y + h) + 'Z'; }
function roundRight(x, y, w, h, r) { return 'M' + x + ' ' + y + 'H' + (x + w - r) + 'Q' + (x + w) + ' ' + y + ' ' + (x + w) + ' ' + (y + r) + 'V' + (y + h - r) + 'Q' + (x + w) + ' ' + (y + h) + ' ' + (x + w - r) + ' ' + (y + h) + 'H' + x + 'Z'; }
// ---------- 期間の選び方（年・月で「から〜まで」） ----------
function ymdOf(d) { const p2 = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
function monthStart(y, m) { return ymdOf(new Date(y, m - 1, 1)); }
function monthEnd(y, m) { return ymdOf(new Date(y, m, 0)); }
function periodText(from, to) {
  const f = (s) => Number(s.slice(0, 4)) + '年' + Number(s.slice(5, 7)) + '月';
  if (!from && !to) return 'すべての期間';
  if (from && to && from.slice(0, 7) === to.slice(0, 7)) return f(from);
  return (from ? f(from) : 'はじめ') + '〜' + (to ? f(to) : '今');
}
// cur：{from, to}（YYYY-MM-DD）。onApply(from, to) で絞り込み直す
function periodPicker(cur, onApply) {
  const now = new Date();
  const Y = now.getFullYear(), M = now.getMonth() + 1;
  const fyY = M >= 4 ? Y : Y - 1;
  const back = (n) => { const d = new Date(Y, M - 1 - (n - 1), 1); return [d.getFullYear(), d.getMonth() + 1]; };
  const quick = [
    ['今月', monthStart(Y, M), monthEnd(Y, M)],
    ['先月', monthStart(...back(2)), monthEnd(...back(2))],
    ['直近3か月', monthStart(...back(3)), monthEnd(Y, M)],
    ['直近6か月', monthStart(...back(6)), monthEnd(Y, M)],
    ['直近1年', monthStart(...back(12)), monthEnd(Y, M)],
    ['今年度', monthStart(fyY, 4), monthEnd(fyY + 1, 3)],
    ['昨年度', monthStart(fyY - 1, 4), monthEnd(fyY, 3)],
    ['すべて', '', ''],
  ];
  const years = []; for (let y = Y + 1; y >= 2024; y--) years.push(y);
  const ySel = (v) => el('select', { 'aria-label': '年' }, el('option', { value: '' }, '―'), years.map((y) => el('option', { value: y, selected: String(y) === v }, y + '年')));
  const mSel = (v) => el('select', { 'aria-label': '月' }, el('option', { value: '' }, '―'), Array.from({ length: 12 }, (_, i) => el('option', { value: i + 1, selected: String(i + 1) === v }, (i + 1) + '月')));
  const fy = ySel(cur.from ? String(Number(cur.from.slice(0, 4))) : ''), fm = mSel(cur.from ? String(Number(cur.from.slice(5, 7))) : '');
  const ty = ySel(cur.to ? String(Number(cur.to.slice(0, 4))) : ''), tm = mSel(cur.to ? String(Number(cur.to.slice(5, 7))) : '');
  const msg = el('p', { class: 'msg', role: 'status' });
  const apply = () => {
    const a = fy.value && fm.value ? monthStart(Number(fy.value), Number(fm.value)) : '';
    const b = ty.value && tm.value ? monthEnd(Number(ty.value), Number(tm.value)) : '';
    if ((fy.value && !fm.value) || (!fy.value && fm.value) || (ty.value && !tm.value) || (!ty.value && tm.value)) {
      msg.classList.add('err'); msg.textContent = '年と月の両方を選んでください。'; return;
    }
    if (a && b && a > b) { msg.classList.add('err'); msg.textContent = '「から」が「まで」より後になっています。'; return; }
    onApply(a, b);
  };
  return el('div', { class: 'period' },
    el('div', { class: 'chips' }, quick.map(([label, a, b]) => el('button', { type: 'button', 'aria-pressed': String(cur.from === a && cur.to === b), onclick: () => onApply(a, b) }, label))),
    el('div', { class: 'period-row' },
      el('span', { class: 'period-lab' }, '期間'),
      el('span', { class: 'period-ym' }, fy, fm), el('span', { class: 'period-sep' }, '〜'), el('span', { class: 'period-ym' }, ty, tm),
      el('button', { type: 'button', class: 'btn primary', onclick: apply }, 'この期間で表示')),
    msg);
}

// ---------- 回せる3Dグラフ（指・マウスで回す） ----------
// mode 'bars'：床＝事業所×月、高さ＝面談件数、色の濃さ＝要フォローの割合
// mode 'points'：横＝面談日、奥＝事業所、高さ＝面談時間、点の大きさ＝人数、色＝全体の感触
function chart3d(data) {
  const wrap = el('div', { class: 'c3d' });
  const canvas = el('canvas', { class: 'c3d-canvas', role: 'img', 'aria-label': '回せる3Dグラフ。同じ数字は上のグラフの「表で見る」でも確認できます。' });
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const st = { mode: 'bars', yaw: -0.65, pitch: 0.5, zoom: 1, auto: !reduce, drag: null, moved: 0, pinch: null, hit: [], raf: 0, last: 0 };
  const modeBtns = [['bars', '3D棒グラフ'], ['points', '3D散布図']].map(([k, label]) =>
    el('button', { type: 'button', 'aria-pressed': String(st.mode === k), onclick: () => { st.mode = k; for (const b of modeBtns) b.setAttribute('aria-pressed', String(b.dataset.k === k)); setNote(); draw(); } }, label));
  modeBtns[0].dataset.k = 'bars'; modeBtns[1].dataset.k = 'points';
  const autoBtn = el('button', { type: 'button', 'aria-pressed': String(st.auto) }, '自動で回す');
  autoBtn.addEventListener('click', () => { st.auto = !st.auto; autoBtn.setAttribute('aria-pressed', String(st.auto)); loop(); });
  const resetBtn = el('button', { type: 'button', onclick: () => { st.yaw = -0.65; st.pitch = 0.5; st.zoom = 1; draw(); } }, '向きを戻す');
  const note = el('p', { class: 'muted viz-note' });
  const legendBox = el('div');
  const setNote = () => {
    if (st.mode === 'bars') {
      note.textContent = '床の横が月、奥が事業所、棒の高さが面談件数です。色が濃いほど「要フォロー」の割合が高い月です。';
      fill(legendBox, el('div', { class: 'viz-legend' },
        el('span', { class: 'viz-key' }, el('span', { class: 'viz-sw', style: 'background:' + VIZ.seq[2] }), '要フォローなし・少ない'),
        el('span', { class: 'viz-key' }, el('span', { class: 'viz-sw', style: 'background:' + VIZ.seq[6] }), '多い')));
    } else {
      note.textContent = '1つの点が1回の面談です。横が面談日、奥が事業所、高さが面談時間、点の大きさが人数、色が全体の感触です。';
      fill(legendBox, legend([['○ 良い', FEEL_COLORS['良い']], ['－ ふつう', FEEL_COLORS['ふつう']], ['! 気になる', FEEL_COLORS['気になる']], ['感触の入力なし', VIZ.empty]]));
    }
  };
  setNote();

  const offices = data.offices, months = data.months;
  const maxCount = Math.max(1, ...data.cells.map((c) => c.count));
  const pts = data.points.filter((p) => offices.includes(p.office));
  const days = pts.map((p) => Date.parse(p.day + 'T00:00:00'));
  let d0 = days.length ? Math.min(...days) : 0, d1 = days.length ? Math.max(...days) : 1;
  if (d0 === d1) { d0 -= 15 * 864e5; d1 += 15 * 864e5; }
  const maxMin = niceMax(Math.max(30, ...pts.map((p) => p.minutes)));

  // 3Dの座標（-1〜1の箱の中）→ 画面の座標。どの向きでも箱全体が枠に収まるよう、毎回大きさを合わせる
  let W = 0, H = 0, dpr = 1, fit = { s: 1, cx: 0, cy: 0 };
  const raw = (x, y, z) => {
    const cy = Math.cos(st.yaw), sy = Math.sin(st.yaw), cp = Math.cos(st.pitch), sp = Math.sin(st.pitch);
    const x1 = x * cy - z * sy, z1 = x * sy + z * cy;
    const y2 = y * cp + z1 * sp, z2 = -y * sp + z1 * cp;   // 上から見下ろす向き
    const dist = 6, f = dist / (dist + z2);
    return { x: x1 * f, y: -y2 * f, z: z2, f };
  };
  const refit = () => {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const X of [-1.2, 1.2]) for (const Y of [-1, 1.15]) for (const Z of [-1.2, 1.2]) {
      const q = raw(X, Y, Z); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y);
    }
    const padX = Math.min(90, W * 0.16), padY = 26;
    const sc = Math.min((W - padX * 2) / (x1 - x0), (H - padY * 2) / (y1 - y0)) * st.zoom;
    fit = { s: sc, cx: W / 2 - (x0 + x1) / 2 * sc, cy: H / 2 - (y0 + y1) / 2 * sc };
  };
  const proj = (x, y, z) => { const q = raw(x, y, z); return { x: fit.cx + q.x * fit.s, y: fit.cy + q.y * fit.s, z: q.z, f: q.f }; };
  const shade = (hex, k) => {
    const n = parseInt(hex.slice(1), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * k))));
    return 'rgb(' + c.join(',') + ')';
  };
  const ox = (j, n) => (n <= 1 ? 0 : -1 + 2 * j / (n - 1)) * 0.92;

  function draw() {
    refit();
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.font = (W < 560 ? '10px' : '11px') + ' system-ui,-apple-system,"Hiragino Sans",sans-serif';
    st.hit = [];
    // 床の格子
    ctx.lineWidth = 1;
    const floor = -1;
    const nx = st.mode === 'bars' ? months.length : 6, nz = offices.length;
    for (let j = 0; j < nz; j++) {
      const z = ox(j, nz);
      const a = proj(-1, floor, z), b = proj(1, floor, z);
      ctx.strokeStyle = VIZ.grid; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    const edge = [[-1, floor, -1], [1, floor, -1], [1, floor, 1], [-1, floor, 1], [-1, floor, -1]].map((p) => proj(...p));
    ctx.strokeStyle = VIZ.axis; ctx.beginPath(); edge.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
    // 高さの目盛り（左奥の柱）
    const maxV = st.mode === 'bars' ? niceMax(maxCount) : maxMin;
    const corner = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => ({ x, z, p: proj(x, 0, z) })).sort((a, b) => b.p.z - a.p.z)[0];
    for (const t of ticks(maxV)) {
      const yy = floor + 2 * t / maxV;
      const a = proj(corner.x, yy, corner.z);
      ctx.strokeStyle = VIZ.grid; ctx.beginPath(); ctx.moveTo(a.x - 4, a.y); ctx.lineTo(a.x + 4, a.y); ctx.stroke();
      ctx.fillStyle = VIZ.ink2; ctx.textAlign = 'right'; ctx.fillText(String(t), a.x - 6, a.y + 4);
    }
    const top = proj(corner.x, 1.12, corner.z);
    ctx.textAlign = 'center'; ctx.fillStyle = VIZ.ink2; ctx.fillText(st.mode === 'bars' ? '件数' : '分', top.x, top.y);
    ctx.beginPath(); const c0 = proj(corner.x, floor, corner.z), c1 = proj(corner.x, 1, corner.z); ctx.strokeStyle = VIZ.axis; ctx.moveTo(c0.x, c0.y); ctx.lineTo(c1.x, c1.y); ctx.stroke();
    // 事業所の名前（手前側の端）・月の目盛り
    const zEdgeX = proj(-1.08, floor, 0).z < proj(1.08, floor, 0).z ? -1.12 : 1.12;
    ctx.fillStyle = VIZ.ink;
    offices.forEach((o, j) => { const p = proj(zEdgeX, floor, ox(j, nz)); ctx.textAlign = zEdgeX < 0 ? 'right' : 'left'; ctx.fillText(clip(o, W < 560 ? 6 : 9), p.x, p.y + 4); });
    const xEdgeZ = proj(0, floor, -1.1).z < proj(0, floor, 1.1).z ? -1.14 : 1.14;
    ctx.fillStyle = VIZ.ink2; ctx.textAlign = 'center';
    if (st.mode === 'bars') {
      const every = Math.ceil(months.length / 8);
      months.forEach((m, i) => { if (i % every) return; const p = proj(ox(i, months.length), floor, xEdgeZ); ctx.fillText(shortMonth(m, i, months), p.x, p.y + 4); });
    } else {
      for (let k = 0; k <= 4; k++) {
        const t = d0 + (d1 - d0) * k / 4, d = new Date(t);
        const p = proj(-0.92 + 1.84 * k / 4, floor, xEdgeZ);
        ctx.fillText(String(d.getFullYear()).slice(2) + '/' + (d.getMonth() + 1), p.x, p.y + 4);
      }
    }
    // 中身：遠いものから順に描く
    const items = [];
    if (st.mode === 'bars') {
      const bw = Math.min(0.09, 0.8 / Math.max(months.length, offices.length));
      for (const c of data.cells) {
        const i = months.indexOf(c.month), j = offices.indexOf(c.office);
        if (i < 0 || j < 0 || !c.count) continue;
        const x = ox(i, months.length), z = ox(j, nz), h = 2 * c.count / niceMax(maxCount);
        items.push({ kind: 'bar', x, z, h, bw, c, depth: proj(x, floor + h / 2, z).z });
      }
    } else {
      for (const p of pts) {
        const x = -0.92 + 1.84 * (Date.parse(p.day + 'T00:00:00') - d0) / (d1 - d0);
        const z = ox(offices.indexOf(p.office), nz), y = floor + 2 * p.minutes / maxMin;
        items.push({ kind: 'pt', x, y, z, p, depth: proj(x, y, z).z });
      }
    }
    items.sort((a, b) => b.depth - a.depth);
    for (const it of items) {
      if (it.kind === 'bar') {
        const ratio = it.c.concern / it.c.count;
        const col = VIZ.seq[Math.min(VIZ.seq.length - 1, 2 + Math.round(ratio * 4))];
        const b = it.bw, y0 = floor, y1 = floor + it.h;
        const P = (dx, y, dz) => proj(it.x + dx, y, it.z + dz);
        const faces = [
          { pts: [P(-b, y0, -b), P(b, y0, -b), P(b, y1, -b), P(-b, y1, -b)], k: 0.82 },
          { pts: [P(-b, y0, b), P(b, y0, b), P(b, y1, b), P(-b, y1, b)], k: 0.82 },
          { pts: [P(-b, y0, -b), P(-b, y0, b), P(-b, y1, b), P(-b, y1, -b)], k: 0.68 },
          { pts: [P(b, y0, -b), P(b, y0, b), P(b, y1, b), P(b, y1, -b)], k: 0.68 },
          { pts: [P(-b, y1, -b), P(b, y1, -b), P(b, y1, b), P(-b, y1, b)], k: 1.08 },
        ].map((f) => Object.assign(f, { z: f.pts.reduce((n, q) => n + q.z, 0) / 4 })).sort((a, c) => c.z - a.z);
        for (const f of faces) {
          ctx.beginPath(); f.pts.forEach((q, n) => (n ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y))); ctx.closePath();
          ctx.fillStyle = shade(col, f.k); ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 0.8; ctx.stroke();
        }
        const tp = P(0, y1, 0);
        st.hit.push({ x: tp.x, y: tp.y, r: 14, text: it.c.office + '　' + monthLabel(it.c.month) + '：面談' + it.c.count + '件、要フォロー' + it.c.concern + '件' });
      } else {
        const q = proj(it.x, it.y, it.z), g = proj(it.x, floor, it.z);
        ctx.strokeStyle = 'rgba(0,0,0,.12)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(g.x, g.y); ctx.lineTo(q.x, q.y); ctx.stroke();
        const r = (3 + Math.sqrt(Math.max(1, it.p.people)) * 2.6) * q.f * Math.sqrt(st.zoom);
        ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, Math.PI * 2);
        ctx.fillStyle = FEEL_COLORS[it.p.overall] || VIZ.empty; ctx.fill();
        ctx.strokeStyle = it.p.overall ? '#fff' : VIZ.neutral; ctx.lineWidth = 1.5; ctx.stroke();
        st.hit.push({ x: q.x, y: q.y, r: Math.max(12, r + 4), text: it.p.day.replace(/-/g, '/') + '　' + it.p.office + '　' + it.p.kind + '：' + (it.p.minutes ? it.p.minutes + '分' : '時間未入力') + '・' + it.p.people + '人・感触 ' + (it.p.overall || '未入力') });
      }
    }
    if (!items.length) { ctx.fillStyle = VIZ.ink2; ctx.textAlign = 'center'; ctx.font = '14px system-ui,sans-serif'; ctx.fillText('この期間のデータがありません', W / 2, H / 2); }
  }
  function size() {
    const w = Math.max(260, Math.floor(wrap.clientWidth));
    const h = Math.round(w < 560 ? Math.min(480, Math.max(360, w * 1.0)) : Math.min(480, Math.max(320, w * 0.55)));
    if (w === W && h === H) return;
    W = w; H = h; dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = W * dpr; canvas.height = H * dpr; canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    draw();
  }
  function loop(t) {
    if (!wrap.isConnected) { st.auto = false; return; }
    if (!st.auto) { st.raf = 0; return; }
    if (st.raf && t) { st.yaw += Math.min(50, t - st.last) * 0.00035; draw(); }
    st.last = t || performance.now();
    st.raf = requestAnimationFrame(loop);
  }
  // 指・マウスで回す（2本指・ホイールで拡大縮小）
  const pointers = new Map();
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    st.moved = 0;
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; st.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: st.zoom }; }
    if (st.auto) { st.auto = false; autoBtn.setAttribute('aria-pressed', 'false'); }
    tipHide();
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    st.moved += Math.abs(dx) + Math.abs(dy);
    if (pointers.size === 2 && st.pinch) {
      const [a, b] = [...pointers.values()];
      st.zoom = Math.max(0.6, Math.min(2.4, st.pinch.zoom * Math.hypot(a.x - b.x, a.y - b.y) / Math.max(1, st.pinch.d)));
    } else if (pointers.size === 1) {
      st.yaw += dx * 0.01;
      st.pitch = Math.max(0.05, Math.min(1.45, st.pitch + dy * 0.008));
    }
    draw();
  });
  const up = (e) => {
    const wasTap = pointers.size === 1 && st.moved < 6;
    pointers.delete(e.pointerId);
    if (pointers.size < 2) st.pinch = null;
    if (wasTap && e.type === 'pointerup') {
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      let best = null, bd = 1e9;
      for (const h of st.hit) { const d = Math.hypot(h.x - x, h.y - y); if (d < h.r && d < bd) { bd = d; best = h; } }
      if (best) setTimeout(() => tipShow({ clientX: r.left + best.x, clientY: r.top + best.y }, best.text), 0);
    }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); st.zoom = Math.max(0.6, Math.min(2.4, st.zoom * (e.deltaY < 0 ? 1.08 : 0.93))); draw(); }, { passive: false });
  canvas.addEventListener('click', (e) => e.stopPropagation());

  fill(wrap,
    el('div', { class: 'chips' }, modeBtns, autoBtn, resetBtn),
    note, legendBox, canvas,
    el('p', { class: 'muted viz-note' }, 'スマホは指でなぞると回ります（2本指で拡大・縮小）。パソコンはマウスでドラッグすると回り、ホイールで拡大・縮小します。点や棒を軽く押すと数が出ます。'));
  const box = chartBox(() => { requestAnimationFrame(() => { size(); if (st.auto && !st.raf) loop(); }); return wrap; });
  return box;
}

function clip(s, n) { s = String(s); return s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s; }


// ---------- ホーム画面（デスクトップ）にアイコンを追加する案内 ----------
// 追加した端末では閉じたままにして、「もう一度見る」を押したときだけ開く（端末ごとに覚える）
const HOME_ICON_KEY = 'mendanHomeIconDone';
function homeIconDone() { try { return localStorage.getItem(HOME_ICON_KEY) === '1'; } catch (e) { return false; } }
function setHomeIconDone(v) { try { if (v) localStorage.setItem(HOME_ICON_KEY, '1'); else localStorage.removeItem(HOME_ICON_KEY); } catch (e) { /* 覚えられなくても続ける */ } }
// 見る用 → 記録する画面へ。6桁コードを入れると、同じログインのまま記録できるようになる
function openUpgrade() {
  if (document.querySelector('.upgrade-overlay')) return;
  const input = el('input', { id: 'upCode', class: 'code-input', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '7', pattern: '[0-9 ]*', 'aria-label': '6桁コード' });
  const msg = el('p', { class: 'msg', role: 'status' });
  const ok = el('button', { type: 'submit', class: 'btn primary' }, '記録する画面へ切り替える');
  const close = () => { overlay.remove(); if (!VIEW_MODE && state.user && state.user.view) location.href = appBaseUrl() + '?mode=view'; };
  const form = el('form', { class: 'card upgrade-card' },
    el('h2', null, '記録する画面へ'),
    el('p', null, '記録や変更をするには、6桁コードを入力してください。Google Authenticator に出ている、いちばん新しい数字です。'),
    input, el('div', { class: 'actions' }, ok, el('button', { type: 'button', class: 'btn', onclick: close }, VIEW_MODE ? 'やめる' : '見る用に戻る')), msg);
  const overlay = el('div', { class: 'upgrade-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': '6桁コードの入力' }, form);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const code = input.value.replace(/\D/g, '');
    if (code.length !== 6) { msg.textContent = '6桁の数字を入力してください。'; msg.classList.add('err'); return; }
    ok.disabled = true; msg.classList.remove('err'); msg.textContent = '確かめています…';
    try {
      const r = await api('upgradeSession', { code });
      state.user = r.user;
      overlay.remove();
      if (VIEW_MODE) location.href = appBaseUrl();
      else startApp();
    } catch (e) { msg.textContent = e.message; msg.classList.add('err'); ok.disabled = false; input.select(); }
  });
  document.body.append(overlay);
  input.focus();
}

const VIEW_ICON_KEY = 'mendanViewIconDone';
function viewIconDone() { try { return localStorage.getItem(VIEW_ICON_KEY) === '1'; } catch (e) { return false; } }
function setViewIconDone(v) { try { if (v) localStorage.setItem(VIEW_ICON_KEY, '1'); else localStorage.removeItem(VIEW_ICON_KEY); } catch (e) { /* 覚えられなくても続ける */ } }
function appBaseUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }
function deviceKind() {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ipad';
  if (/Android/.test(ua)) return 'android';
  if (/Edg\//.test(ua)) return 'edge';
  if (/Chrome\//.test(ua)) return 'chrome';
  if (/Macintosh/.test(ua) && /Safari\//.test(ua)) return 'macsafari';
  return 'other';
}
const HOME_ICON_STEPS = {
  iphone: ['iPhone（Safari）', ['このアプリを Safari で開きます。', '画面の下の「共有」ボタン（四角から上向きの矢印）を押します。', '下にずらして「ホーム画面に追加」を押します。', '名前が「面談共有」になっていることを確かめて、右上の「追加」を押します。']],
  ipad: ['iPad（Safari）', ['このアプリを Safari で開きます。', '画面の右上の「共有」ボタン（四角から上向きの矢印）を押します。', '「ホーム画面に追加」を押します。', '右上の「追加」を押します。']],
  android: ['Android（Chrome）', ['このアプリを Chrome で開きます。', '右上の「︙」（縦に3つの点）を押します。', '「ホーム画面に追加」を押し、「ショートカットを作成」または「追加」を選びます。', 'もう一度「追加」を押すと、ホーム画面にアイコンが出ます。']],
  chrome: ['パソコン（Chrome）', ['このアプリを Chrome で開きます。', '右上の「︙」（縦に3つの点）→「保存して共有」→「ショートカットを作成…」を押します。', '「ウィンドウとして開く」のチェックは入れずに「作成」を押します。', 'デスクトップ（Mac は Dock やアプリケーション）にアイコンができます。']],
  edge: ['パソコン（Edge）', ['このアプリを Edge で開きます。', '右上の「…」→「その他のツール」→「ショートカットを作成」（または「アプリ」→「このサイトをアプリとしてインストール」）を押します。', '名前を確かめて「作成」（「インストール」）を押します。', 'デスクトップにアイコンができます。']],
  macsafari: ['Mac（Safari）', ['このアプリを Safari で開きます。', 'メニューの「ファイル」→「Dock に追加…」を押します。', '「追加」を押すと、Dock にアイコンができます。']],
};
function homeIconCard() {
  const done = homeIconDone();
  if (done && !state.homeIconOpen) {
    return el('div', { class: 'card home-icon slim' },
      el('div', { class: 'head-row' },
        el('span', null, el('img', { src: 'icon-192-v2.png', alt: '', width: 28, height: 28, class: 'hi-mini' }), ' この端末はホーム画面にアイコンを追加済みです'),
        el('button', { type: 'button', class: 'btn small', onclick: () => { state.homeIconOpen = true; renderAdmin(); } }, '追加の方法をもう一度見る')));
  }
  const kind = deviceKind();
  const steps = (list) => el('ol', { class: 'steps' }, list.map((t) => el('li', null, t)));
  const mine = HOME_ICON_STEPS[kind];
  const others = Object.entries(HOME_ICON_STEPS).filter(([k]) => k !== kind);
  return el('div', { class: 'card home-icon' },
    el('div', { class: 'hi-head' },
      el('img', { src: 'icon-192-v2.png', alt: '面談共有のアイコン', width: 72, height: 72, class: 'hi-icon' }),
      el('div', null,
        el('h2', null, 'ホーム画面（デスクトップ）にアイコンを追加'),
        el('p', { class: 'muted' }, 'アイコンを押すだけで、このアプリをすぐ開けるようになります。開くと、いつもどおりログインの画面になります。'))),
    mine ? el('div', null, el('h3', null, 'この端末（' + mine[0] + '）の場合'), steps(mine[1])) : el('p', null, 'お使いの端末に合わせて、下の方法から選んでください。'),
    el('details', null, el('summary', { style: 'cursor:pointer' }, mine ? 'ほかの端末の場合' : '端末ごとの方法'),
      others.map(([, [name, list]]) => el('div', { style: 'margin-top:10px' }, el('strong', null, name), steps(list)))),
    el('p', { class: 'muted' }, 'アプリのアドレス：' + location.origin + location.pathname),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'btn primary', onclick: () => { setHomeIconDone(true); state.homeIconOpen = false; renderAdmin(); } }, done ? '閉じる' : 'アイコンを追加しました'),
      done ? el('button', { type: 'button', class: 'btn', onclick: () => { setHomeIconDone(false); state.homeIconOpen = false; renderAdmin(); } }, '「追加済み」を取り消す') : null));
}

// 「見る用」のアイコン（教育部の方向け）。管理画面と、見る用のホームで案内する
function viewIconCard(where) {
  const done = viewIconDone();
  const viewUrl = appBaseUrl() + '?mode=view';
  const rerender = () => (where === 'home' ? renderHome() : renderAdmin());
  if (done && !state.viewIconOpen) {
    if (where === 'home') return null;
    return el('div', { class: 'card home-icon slim' },
      el('div', { class: 'head-row' },
        el('span', null, el('img', { src: 'icon-view-192.png', alt: '', width: 28, height: 28, class: 'hi-mini' }), ' この端末は「見る用」のアイコンも追加済みです'),
        el('button', { type: 'button', class: 'btn small', onclick: () => { state.viewIconOpen = true; rerender(); } }, '見る用の追加方法をもう一度見る')));
  }
  const kind = deviceKind();
  const mine = HOME_ICON_STEPS[kind];
  const msg = el('p', { class: 'msg', role: 'status' });
  const copy = el('button', { type: 'button', class: 'btn small' }, 'アドレスをコピー');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(viewUrl); msg.textContent = 'コピーしました。'; } catch (e) { msg.textContent = 'コピーできませんでした。アドレスを長押ししてコピーしてください。'; }
  });
  const steps = where === 'home'
    ? (mine ? mine[1].map((t) => t.replace('「面談共有」', '「面談 見る用」')).concat(mine[1].some((t) => t.includes('「面談共有」')) ? [] : ['名前が「面談 見る用」になっていることを確かめます。'])
      : ['ブラウザのメニューから「ホーム画面に追加」を選び、名前が「面談 見る用」になっていることを確かめて追加します。'])
    : ['下の「見る用の画面を開く」を押します（ログインがまだなら、いつもどおりログインします）。',
      '開いた「見る用」の画面で、上の「ホーム画面にアイコンを追加」と同じ手順で追加します。',
      '名前が「面談 見る用」、アイコンに「見る用」の帯があれば完了です。ホーム画面にアイコンが2つ並びます。'];
  return el('div', { class: 'card home-icon view' },
    el('div', { class: 'hi-head' },
      el('img', { src: 'icon-view-192.png', alt: '見る用のアイコン', width: 72, height: 72, class: 'hi-icon' }),
      el('div', null,
        el('h2', null, where === 'home' ? 'この画面をホーム画面に追加すると、「見る用」のアイコンができます' : '「見る用」のアイコン（教育部の方向け）'),
        el('p', { class: 'muted' }, '結果・進み具合・予定をさっと見るための入口です。Gmailだけでログインでき、6桁コードはいりません。記録や変更をするときは、上の「記録する」を押して6桁コードを入れると切り替わります。'))),
    mine && where === 'home' ? el('h3', null, 'この端末（' + mine[0] + '）の場合') : null,
    el('ol', { class: 'steps' }, steps.map((t) => el('li', null, t))),
    el('p', { class: 'muted', style: 'word-break:break-all' }, '見る用のアドレス：' + viewUrl),
    el('div', { class: 'actions' },
      where === 'home' ? null : el('a', { class: 'btn primary', href: viewUrl }, '見る用の画面を開く'),
      copy,
      el('button', { type: 'button', class: 'btn' + (where === 'home' ? ' primary' : ''), onclick: () => { setViewIconDone(true); state.viewIconOpen = false; rerender(); } }, done ? '閉じる' : '見る用のアイコンを追加しました'),
      done ? el('button', { type: 'button', class: 'btn', onclick: () => { setViewIconDone(false); state.viewIconOpen = false; rerender(); } }, '「追加済み」を取り消す') : null),
    msg);
}

// ---------- 同意書の確認（管理者はすべて、教育部は自分が取ったもの） ----------
async function renderConsents() {
  const view = $('view');
  const f = state.consentFilter || (state.consentFilter = { from: '', to: '', status: '', q: '' });
  const list = el('div', { class: 'list' }, el('p', { class: 'muted' }, '読み込み中…'));
  const q = el('input', { value: f.q, autocomplete: 'off', placeholder: '例：大原' });
  const chips = el('div', { class: 'chips' }, [['', 'すべて'], ['pending', '記録がまだ'], ['active', '記録済み'], ['withdrawn', '取り消し']].map(([v, l]) =>
    el('button', { type: 'button', 'aria-pressed': String(f.status === v), onclick: () => { f.status = v; renderConsents(); } }, l)));
  const form = el('form', { class: 'card' },
    periodPicker({ from: f.from, to: f.to }, (a, b) => { f.from = a; f.to = b; renderConsents(); }),
    el('div', { class: 'grid' }, field('対象者の氏名', q)), chips,
    el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'btn primary' }, '検索')));
  form.addEventListener('submit', (ev) => { ev.preventDefault(); f.q = q.value.trim(); renderConsents(); });
  fill(view,
    el('h1', null, '同意書'),
    el('p', { class: 'muted' }, '面談の前にいただいた同意書の確認です。管理者はすべて、教育部の方は自分が取った同意書を見られます。中身を見たことは記録に残ります。'),
    form, el('h2', { class: 'period-now' }, periodText(f.from, f.to)), list);
  let r;
  try { r = await api('listConsents', f); } catch (e) { fill(list, el('p', { class: 'msg err' }, e.message)); return; }
  const badgeCls = (c) => (c.status === 'active' ? '' : c.status === 'withdrawn' || c.expired ? ' off' : ' warn');
  const row = (c) => {
    const panel = el('div', { class: 'consent-panel' });
    const open = el('button', { type: 'button', class: 'btn small' }, '中身を見る');
    open.addEventListener('click', async () => {
      if (panel.childNodes.length) { panel.replaceChildren(); open.textContent = '中身を見る'; return; }
      open.disabled = true;
      try {
        const d = (await api('getConsent', { id: c.id })).consent;
        const sameText = d.text_version === CONSENT_VERSION;
        fill(panel,
          el('dl', { class: 'info' }, [
            ['対象者', d.subject_name + (d.signer_name && d.signer_name !== d.subject_name ? '（署名：' + d.signer_name + '）' : '')],
            ['事業所', d.office_name], ['同意した日時', d.signed_at], ['同意を取った人', d.taken_by_name],
            ['録音', d.recording ? '録音してよい' : '録音しない'], ['AIでの整理', d.ai_ok ? 'してよい' : 'しない'],
            ['共有範囲', d.scope_label + (d.scope_member_names.length ? '（' + d.scope_member_names.join('・') + '）' : '')],
            ['状態', d.status_label + (d.withdrawn_at ? '（' + d.withdrawn_at + '）' : '')],
            ['同意した文の版', d.text_version || '―'],
          ].map(([k, v]) => el('div', null, el('dt', null, k), el('dd', null, v)))),
          d.signature ? el('div', null, el('h3', null, '署名'), el('img', { src: d.signature, alt: d.subject_name + 'さんの署名', class: 'sig-img' })) : el('p', { class: 'muted' }, '署名の画像がありません。'),
          el('details', null, el('summary', { style: 'cursor:pointer' }, '同意いただいた説明文'),
            sameText ? el('ul', { class: 'consent-text' }, CONSENT_TEXT.map((t) => el('li', null, t)))
              : el('p', { class: 'muted' }, 'この同意は、いまとは別の版（' + (d.text_version || '不明') + '）の説明文でいただいたものです。')));
        open.textContent = '閉じる';
      } catch (e) { fill(panel, el('p', { class: 'msg err' }, e.message)); }
      open.disabled = false;
    });
    const acts = [open];
    if (c.record_id) acts.push(el('button', { type: 'button', class: 'btn small', onclick: () => go('recordDetail', { id: c.record_id }) }, '面談記録を見る'));
    if (c.status === 'pending' && !c.expired) acts.push(el('button', { type: 'button', class: 'btn small primary', onclick: () => {
      state.consents = [{ id: c.id, office_id: c.office_id, office_name: c.office_name, subject_name: c.subject_name, scope_label: c.scope_label, recording: c.recording, ai_ok: c.ai_ok, record_id: '' }];
      state.recordId = null; go('recordForm', { id: null });
    } }, 'この同意で記録を書く'));
    return el('div', { class: 'issue' },
      el('div', { class: 'top' }, el('strong', null, c.subject_name + ' さん'), el('span', { class: 'badge' + badgeCls(c) }, c.status_label)),
      el('div', { class: 'muted' }, c.office_name + '　同意：' + c.signed_at + '　（' + c.taken_by_name + '）' + (c.record_held_at ? '　面談：' + c.record_held_at : '')),
      el('div', { class: 'actions' }, acts), panel);
  };
  fill(list, el('p', { class: 'muted', role: 'status' }, r.items.length + '件'),
    ...(r.items.length ? r.items.map(row) : [el('p', { class: 'muted' }, 'この条件の同意書はありません。')]));
}

// ---------- 研修記録（同意書なし。ログインした全員が見られ、教育部・管理者が書く） ----------
const TRAINING_ACCEPT = '.pdf,.ppt,.pptx,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp,.heic,.heif';
const TRAINING_EXTS = TRAINING_ACCEPT.split(',').map((x) => x.slice(1));
const TRAINING_FILE_MAX = 10 * 1024 * 1024;
function fileIcon(name) {
  const e = (String(name).toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
  if (e === 'pdf') return ['PDF', '#dc3c3d'];
  if (e === 'ppt' || e === 'pptx') return ['PPT', '#f47230'];
  if (e === 'doc' || e === 'docx') return ['Word', '#257de0'];
  if (e === 'xls' || e === 'xlsx') return ['Excel', '#008a17'];
  return ['画像', '#6a4ce2'];
}
function fileSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(n / 1024)) + 'KB'; }
function fileBadge(name) { const [t, c] = fileIcon(name); return el('span', { class: 'file-badge', style: 'background:' + c }, t); }
function placeText(t) { return t.office_name || t.place || ''; }
function timeRange(t) { const tm = (t.held_raw || '').slice(11, 16); return tm ? tm + (t.end_time ? '〜' + t.end_time : '') : ''; }

function trCard(t) {
  return el('button', { type: 'button', class: 'rec', onclick: () => go('trainingDetail', { tid: t.id }) },
    el('div', { class: 'top' }, el('span', { class: 'title' }, t.held_at.slice(0, 10) + (timeRange(t) ? ' ' + timeRange(t) : '')),
      el('span', { class: 'badge train' }, '研修'), el('span', { class: 'badge train' }, t.training_kind), t.file_count ? el('span', { class: 'badge' }, '資料 ' + t.file_count) : null),
    el('div', { class: 'meta' }, placeText(t) + '　参加 ' + t.participant_count + '名' + (t.staff_names.length ? '　担当：' + t.staff_names.join('・') : '')),
    t.snippet ? el('div', { class: 'meta muted' }, t.snippet + (t.snippet.length >= 80 ? '…' : '')) : null);
}

async function renderTrainings() {
  const view = $('view');
  const f = state.trainingFilter || (state.trainingFilter = { from: '', to: '', kind: '', office_id: '', q: '' });
  let offices = [];
  try { offices = await loadOffices(); } catch (e) { /* 下で表示 */ }
  const list = el('div', { class: 'list' }, el('p', { class: 'muted' }, '読み込み中…'));
  const kindSel = el('select', { 'aria-label': '研修の種類' }, el('option', { value: '' }, 'すべて'));
  const officeSel = select('tOffice', offices.map((o) => [o.id, o.name]), f.office_id, '全事業所・場所');
  const q = el('input', { value: f.q, autocomplete: 'off', placeholder: '氏名・キーワード（例：大原、リスク管理）', 'aria-label': '氏名・キーワード' });
  const both = el('input', { type: 'checkbox', checked: !!state.searchBoth });
  const detailOn = !!(f.from || f.to || f.kind || f.office_id);
  const run = () => { f.kind = kindSel.value; f.office_id = officeSel.value; f.q = q.value.trim(); state.searchBoth = both.checked; renderTrainings(); };
  const form = el('form', { class: 'card search-card' },
    el('div', { class: 'quick-row' }, q, el('button', { type: 'submit', class: 'btn primary' }, '検索')),
    el('label', { class: 'choice' }, both, '面談記録も探す'),
    el('details', { class: 'more', open: detailOn },
      el('summary', null, '詳しい条件（期間・種類・場所）' + (detailOn ? '　※指定あり' : '')),
      periodPicker({ from: f.from, to: f.to }, (a, b) => { f.from = a; f.to = b; renderTrainings(); }),
      el('div', { class: 'grid' }, field('研修の種類', kindSel), field('場所（事業所）', officeSel)),
      el('div', { class: 'actions' }, el('button', { type: 'submit', class: 'btn primary' }, 'この条件で検索'),
        el('button', { type: 'button', class: 'btn', onclick: () => { state.trainingFilter = null; renderTrainings(); } }, '条件をクリア'))));
  form.addEventListener('submit', (ev) => { ev.preventDefault(); run(); });
  both.addEventListener('change', run);
  fill(view,
    draftNotices('trainingForm'),
    el('div', { class: 'head-row' }, el('h1', null, '研修記録'),
      canWrite() ? el('button', { type: 'button', class: 'btn primary', onclick: () => { state.trainingPrefill = null; go('trainingForm', { tid: '' }); } }, '＋ 研修の記録を書く') : null),
    el('p', { class: 'muted' }, '教育部が行った研修の記録です。ログインした全員が見られます（同意書はいりません）。'),
    form,
    (f.from || f.to) ? el('h2', { class: 'period-now' }, periodText(f.from, f.to)) : null,
    list);
  try {
    const [r, rr] = await Promise.all([
      api('listTrainings', f),
      state.searchBoth ? Promise.all([api('searchRecords', { from: f.from, to: f.to, office_id: f.office_id, name: f.q }), f.q ? api('searchRecords', { from: f.from, to: f.to, office_id: f.office_id, keyword: f.q }) : Promise.resolve({ items: [] })]) : Promise.resolve(null)]);
    fill(kindSel, el('option', { value: '' }, 'すべて'), r.kinds.map((k) => el('option', { value: k, selected: k === f.kind }, k)));
    if (f.kind && !r.kinds.includes(f.kind)) kindSel.append(el('option', { value: f.kind, selected: true }, f.kind));
    let recs = [];
    if (rr) { const seen = new Set(); for (const x of rr[0].items.concat(rr[1].items)) if (!seen.has(x.id)) { seen.add(x.id); recs.push(x); } }
    const mixed = r.items.map((t) => ({ at: t.held_at, card: trCard(t) })).concat(recs.map((x) => ({ at: x.held_at, card: recCard(x) })))
      .sort((p, q2) => (p.at < q2.at ? 1 : p.at > q2.at ? -1 : 0));
    fill(list, el('p', { class: 'muted', role: 'status' }, '研修記録 ' + r.items.length + '件' + (rr ? '・面談記録 ' + recs.length + '件（見られるものだけ）' : '')),
      ...(mixed.length ? mixed.map((m) => m.card) : [el('p', { class: 'muted' }, 'この条件の記録はありません。')]));
  } catch (e) { fill(list, el('p', { class: 'msg err' }, e.message)); }
}

async function renderTrainingDetail() {
  const view = $('view');
  fill(view, el('p', { class: 'muted' }, '読み込み中…'));
  let t;
  try { t = (await api('getTraining', { id: state.trainingId })).training; }
  catch (e) { fill(view, el('p', { class: 'msg err' }, e.message), el('button', { type: 'button', class: 'btn', onclick: () => go('trainings') }, '一覧へ戻る')); return; }
  const msg = el('p', { class: 'msg', role: 'status' });
  const fileRow = (x) => {
    const panel = el('div', { class: 'file-panel' });
    const open = el('button', { type: 'button', class: 'btn small' }, '開く・保存');
    open.addEventListener('click', async () => {
      open.disabled = true; fill(panel, el('span', { class: 'muted' }, '読み込み中…'));
      try {
        const r = await api('getTrainingFile', { id: x.id });
        const bin = atob(r.data); const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const url = URL.createObjectURL(new Blob([bytes], { type: r.mime }));
        fill(panel,
          /^image\/(jpeg|png|gif|webp)$/.test(r.mime) ? el('img', { src: url, alt: r.name, class: 'file-preview' }) : null,
          el('div', { class: 'actions' },
            el('a', { class: 'btn primary small', href: url, download: r.name }, '端末に保存する'),
            el('a', { class: 'btn small', href: url, target: '_blank', rel: 'noopener' }, '別の画面で開く')));
      } catch (e) { fill(panel, el('span', { class: 'msg err' }, e.message)); }
      open.disabled = false;
    });
    const del = t.can_edit ? el('button', { type: 'button', class: 'btn small danger', onclick: async () => {
      if (!window.confirm('「' + x.name + '」を削除しますか？')) return;
      try { await api('deleteTrainingFile', { id: x.id }); renderTrainingDetail(); } catch (e) { msg.textContent = e.message; msg.classList.add('err'); }
    } }, '削除') : null;
    return el('div', { class: 'file-row' },
      el('div', { class: 'file-line' }, fileBadge(x.name), el('span', { class: 'file-name' }, x.name), el('span', { class: 'muted' }, fileSize(x.size)), open, del),
      panel);
  };
  const byOffice = {};
  for (const p of t.participants) { const k = p.office_name || '事業所なし'; (byOffice[k] = byOffice[k] || []).push(p); }
  fill(view,
    el('div', { class: 'head-row' },
      el('button', { type: 'button', class: 'btn', onclick: () => go('trainings') }, '← 一覧へ'),
      t.can_edit ? el('div', { class: 'actions', style: 'margin:0' },
        el('button', { type: 'button', class: 'btn', onclick: () => go('trainingReport', { tid: t.id }) }, '研修報告書（印刷・Word）'),
        el('button', { type: 'button', class: 'btn primary', onclick: () => go('trainingForm', { tid: t.id }) }, '編集する')) : null),
    el('div', { class: 'card' },
      el('div', { class: 'top' }, el('h1', { style: 'margin:0' }, t.training_kind), el('span', { class: 'badge train' }, '研修')),
      el('dl', { class: 'info' },
        [['実施日時', t.held_at.slice(0, 10) + (timeRange(t) ? '　' + timeRange(t) : '')], ['場所', placeText(t)], ['担当', t.staff_names.join('・') || '未定'],
          ['参加者', t.participants.length + '名' + (() => { const z = t.participants.filter((p) => p.mode === 'Zoom').length, l = t.participants.filter((p) => p.attend === '途中参加').length, o = t.participants.filter((p) => p.attend === '途中退出').length; return (z ? '（Zoom ' + z + '名）' : '') + (l ? '（途中参加 ' + l + '名）' : '') + (o ? '（途中退出 ' + o + '名）' : ''); })()],
          ['次回の予定', t.next_date ? t.next_date.replace(/-/g, '/') + (t.next_time ? ' ' + t.next_time : '') + '　' + (t.next_office_name || t.next_place) : 'なし'], ['記録した人', t.created_by_name + '（最終更新 ' + t.updated_at + '）']]
          .map(([k, v]) => el('div', null, el('dt', null, k), el('dd', null, v))))),
    t.next_date ? el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn small', onclick: () => {
      state.calMonth = { y: +t.next_date.slice(0, 4), m: +t.next_date.slice(5, 7) - 1 }; state.calDay = t.next_date; go('schedule');
    } }, '次回の予定をカレンダーで見る')) : null,
    el('div', { class: 'card' }, el('h2', null, '研修の内容'), el('div', { class: 'long-text' }, t.content)),
    t.notes ? el('div', { class: 'card' }, el('h2', null, '所感・次回に向けて'), el('div', { class: 'long-text' }, t.notes)) : null,
    el('div', { class: 'card' }, el('h2', null, '参加者（' + t.participants.length + '名）'),
      t.participants.length ? Object.entries(byOffice).map(([k, ps]) => el('div', { class: 'part-group' },
        el('h3', null, k + '（' + ps.length + '名）'),
        el('ul', { class: 'part-list' }, ps.map((p) => el('li', null, p.name, p.job ? el('span', { class: 'muted' }, '（' + p.job + '）') : null,
          p.mode === 'Zoom' ? el('span', { class: 'badge zoom' }, 'Zoom') : null,
          p.attend ? el('span', { class: 'badge ' + (p.attend === '途中参加' ? 'late' : 'left') }, p.attend + (p.attend_time ? ' ' + p.attend_time : '')) : null)))))
        : el('p', { class: 'muted' }, '参加者の登録はありません。')),
    el('div', { class: 'card' }, el('h2', null, '資料（' + t.files.length + '）'),
      t.files.length ? el('div', { class: 'list' }, t.files.map(fileRow)) : el('p', { class: 'muted' }, '資料の添付はありません。'),
      el('p', { class: 'muted' }, '資料を開いたことは記録に残ります。保存した資料の扱いには気をつけてください。')),
    t.can_delete ? el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn danger', onclick: async () => {
      if (!window.confirm('この研修記録と資料をすべて削除します。よろしいですか？')) return;
      try { await api('adminDeleteTraining', { id: t.id }); go('trainings'); } catch (e) { msg.textContent = e.message; msg.classList.add('err'); }
    } }, 'この研修記録を削除（管理者）')) : null,
    msg);
}

async function renderTrainingForm() {
  const view = $('view');
  fill(view, el('p', { class: 'muted' }, '読み込み中…'));
  let opt, offices, t = null;
  try {
    [opt, offices] = await Promise.all([api('trainingOptions'), loadOffices()]);
    if (state.trainingId) t = (await api('getTraining', { id: state.trainingId })).training;
  } catch (e) { fill(view, el('p', { class: 'msg err' }, e.message)); return; }
  const pre = t || state.trainingPrefill || {};
  const heldRaw = t ? t.held_raw : (pre.date ? pre.date + (pre.time ? 'T' + pre.time : '') : todayYmd());
  const date = el('input', { type: 'date', value: heldRaw.slice(0, 10) });
  const start = el('input', { type: 'time', value: heldRaw.slice(11, 16) });
  const end = el('input', { type: 'time', value: (t && t.end_time) || '' });
  const kinds = opt.kinds.slice();
  if (pre.training_kind && !kinds.includes(pre.training_kind)) kinds.push(pre.training_kind);
  const kind = select('', kinds, pre.training_kind || '', '選んでください');
  const office = el('select', null, el('option', { value: '' }, '事業所以外（下に場所を書く）'), offices.map((o) => el('option', { value: o.id, selected: o.id === pre.office_id }, o.name)));
  const place = el('input', { value: pre.place || '', maxlength: '100', autocomplete: 'off', placeholder: '例：本部 会議室' });
  const placeField = field('そのほかの場所', place);
  const syncPlace = () => { placeField.hidden = !!office.value; };
  office.addEventListener('change', syncPlace);
  const chosenStaff = t ? t.staff : (pre.staff && pre.staff.length ? pre.staff : [state.user.email]);
  const staffBoxes = opt.staff.map((u) => el('input', { type: 'checkbox', value: u.email, checked: chosenStaff.includes(u.email) }));

  // 参加者（何名でも）
  const partBox = el('div', { class: 'part-rows' });
  const partCount = el('span', { class: 'badge' });
  const officeOpts = (sel) => [el('option', { value: '' }, '事業所')].concat(offices.map((o) => el('option', { value: o.id, selected: o.id === sel }, o.name)));
  const jobOpts = (sel) => [el('option', { value: '' }, '職種')].concat(opt.jobs.map((j) => el('option', { value: j, selected: j === sel }, j)));
  const countParts = () => {
    const rows = [...partBox.children].filter((r) => r.querySelector('.p-name').value.trim());
    const late = rows.filter((r) => r.querySelector('.p-attend').value === '途中参加').length;
    const left = rows.filter((r) => r.querySelector('.p-attend').value === '途中退出').length;
    const zoom = rows.filter((r) => r.querySelector('.p-mode').value === 'Zoom').length;
    partCount.textContent = rows.length + '名' + (zoom ? '（Zoom ' + zoom + '名）' : '') + (late ? '（途中参加 ' + late + '名）' : '') + (left ? '（途中退出 ' + left + '名）' : '');
  };
  const ATTEND = ['最初から', '途中参加', '途中退出'];
  const addPart = (p, focus) => {
    const nm = el('input', { class: 'p-name', value: (p && p.name) || '', maxlength: '50', autocomplete: 'off', placeholder: '氏名', 'aria-label': '参加者の氏名' });
    nm.addEventListener('input', countParts);
    const att = el('select', { class: 'p-attend', 'aria-label': '参加の仕方' }, ATTEND.map((a) => el('option', { value: a, selected: a === ((p && p.attend) || '最初から') }, a)));
    const at = el('input', { class: 'p-time', type: 'time', value: (p && p.attend_time) || '', 'aria-label': '途中参加・途中退出の時刻' });
    const md = el('select', { class: 'p-mode', 'aria-label': '参加方法' }, ['会場', 'Zoom'].map((m) => el('option', { value: m, selected: m === ((p && p.mode) || '会場') }, m)));
    md.addEventListener('change', () => { row.classList.toggle('zoom', md.value === 'Zoom'); countParts(); });
    const syncAtt = () => { at.classList.toggle('off', att.value === '最初から'); row.classList.toggle('late', att.value !== '最初から'); countParts(); };
    att.addEventListener('change', syncAtt);
    const row = el('div', { class: 'part-row' }, nm,
      el('select', { class: 'p-office', 'aria-label': '事業所' }, officeOpts((p && p.office_id) || '')),
      el('select', { class: 'p-job', 'aria-label': '職種' }, jobOpts((p && p.job) || '')),
      md, att, at,
      el('button', { type: 'button', class: 'btn small', 'aria-label': 'この行を消す', onclick: () => { row.remove(); countParts(); } }, '×'));
    row.classList.toggle('zoom', md.value === 'Zoom');
    partBox.append(row);
    syncAtt();
    if (focus) nm.focus();
  };
  (t ? t.participants : []).forEach((p) => addPart(p));
  if (!partBox.children.length) addPart();
  const bulk = el('textarea', { rows: '4', placeholder: '例：\n山田 花子\n佐藤 一郎、鈴木 二郎' });
  const bulkOffice = el('select', { 'aria-label': 'まとめて追加する方の事業所' }, officeOpts(''));
  const bulkAttend = el('select', { 'aria-label': 'まとめて追加する方の参加の仕方' }, ['最初から', '途中参加', '途中退出'].map((a) => el('option', { value: a }, a)));
  const bulkMode = el('select', { 'aria-label': 'まとめて追加する方の参加方法' }, ['会場', 'Zoom'].map((m) => el('option', { value: m }, m)));
  const addBulk = el('button', { type: 'button', class: 'btn small' }, 'この名前をまとめて追加');
  addBulk.addEventListener('click', () => {
    const names = bulk.value.split(/[\n、,，\t]+/).map((n) => n.trim().replace(/\s*さん$/, '')).filter(Boolean);
    for (const r of [...partBox.children]) if (!r.querySelector('.p-name').value.trim()) r.remove();
    names.forEach((n) => addPart({ name: n, office_id: bulkOffice.value, attend: bulkAttend.value, mode: bulkMode.value }));
    bulk.value = '';
  });

  // 前回の同じ種類の研修の参加者をコピー（同じ名前は重ねない。参加の仕方は「最初から」に戻す）
  const copyMsg = el('p', { class: 'msg', role: 'status' });
  const copyBtn = el('button', { type: 'button', class: 'btn small' }, '前回の同じ研修の参加者をコピー');
  copyBtn.addEventListener('click', async () => {
    if (!kind.value) { copyMsg.textContent = '先に「研修の種類」を選んでください。'; copyMsg.classList.add('err'); return; }
    copyBtn.disabled = true; copyMsg.classList.remove('err'); copyMsg.textContent = '探しています…';
    try {
      const r = await api('lastTrainingParticipants', { kind: kind.value, before: date.value, exclude_id: t ? t.id : '' });
      if (!r.found) { copyMsg.textContent = 'この日より前の「' + kind.value + '」の記録（参加者あり）が見つかりませんでした。'; }
      else {
        const have = new Set([...partBox.querySelectorAll('.p-name')].map((i) => i.value.trim()).filter(Boolean));
        const add = r.participants.filter((p) => !have.has(p.name));
        if (!window.confirm(r.held_at + '（' + r.place + '）の「' + kind.value + '」の参加者 ' + r.participants.length + '名のうち、まだ入っていない ' + add.length + '名を追加します。よろしいですか？')) { copyMsg.textContent = ''; copyBtn.disabled = false; return; }
        for (const row of [...partBox.children]) if (!row.querySelector('.p-name').value.trim()) row.remove();
        add.forEach((p) => addPart(p));
        copyMsg.textContent = r.held_at + 'の参加者から ' + add.length + '名を追加しました。来なかった方は「×」で消し、途中参加の方は「参加の仕方」を変えてください。';
      }
    } catch (e) { copyMsg.textContent = e.message; copyMsg.classList.add('err'); }
    copyBtn.disabled = false;
  });
  // 次回の予定（保存するとカレンダーに研修の予定として入る）
  const nextDate = el('input', { type: 'date', value: (t && t.next_date) || '' });
  const nextTime = el('input', { type: 'time', value: (t && t.next_time) || '' });
  const nextOffice = el('select', null, el('option', { value: '' }, '事業所以外（下に場所を書く）'),
    offices.map((o) => el('option', { value: o.id, selected: t ? o.id === t.next_office_id : o.id === pre.office_id }, o.name)));
  const nextPlace = el('input', { value: (t && t.next_place) || (!t && pre.place) || '', maxlength: '100', autocomplete: 'off', placeholder: '例：本部 会議室' });
  const nextPlaceField = field('次回のそのほかの場所', nextPlace);
  const nextDetail = el('div', null, el('div', { class: 'grid' }, field('次回の時刻', nextTime), field('次回の場所（事業所）', nextOffice)), nextPlaceField);
  const syncNext = () => { nextDetail.hidden = !nextDate.value; nextPlaceField.hidden = !!nextOffice.value; };
  nextDate.addEventListener('change', syncNext); nextDate.addEventListener('input', syncNext); nextOffice.addEventListener('change', syncNext);
  if (!t) office.addEventListener('change', () => { if (!nextDate.value) nextOffice.value = office.value; });
  const content = el('textarea', { rows: '16', class: 'long-input', maxlength: '30000' }, (t && t.content) || '');
  const notes = el('textarea', { rows: '6', class: 'long-input', maxlength: '10000' }, (t && t.notes) || '');
  const counter = (ta, max) => { const c = el('span', { class: 'muted char-count' }); const u = () => { c.textContent = ta.value.length + ' / ' + max + '文字'; }; ta.addEventListener('input', u); u(); return c; };

  // 資料（保存と同時に送る）
  const queue = [];
  const existing = t ? t.files : [];
  const qList = el('div', { class: 'list' });
  const fileInput = el('input', { type: 'file', multiple: true, accept: TRAINING_ACCEPT, class: 'file-input' });
  const fileMsg = el('p', { class: 'msg', role: 'status' });
  const drawQueue = () => fill(qList, queue.map((f, i) => el('div', { class: 'file-line' }, fileBadge(f.name), el('span', { class: 'file-name' }, f.name), el('span', { class: 'muted' }, fileSize(f.size)),
    el('button', { type: 'button', class: 'btn small', onclick: () => { queue.splice(i, 1); drawQueue(); } }, '外す'))));
  // 選んだ・落とした・貼り付けたファイルを、送る予定の一覧に足す
  const MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic', 'application/pdf': 'pdf' };
  const addFiles = (files, pasted) => {
    const bad = [];
    let n = 0;
    for (let f of files) {
      let ext = (f.name.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
      // 貼り付けたスクリーンショットなどは名前がないので、日時で名前を付ける
      if ((pasted || !ext) && MIME_EXT[f.type]) {
        const d = new Date(); const p2 = (x) => String(x).padStart(2, '0');
        const base = pasted ? 'スクリーンショット' : (f.name || '画像');
        ext = MIME_EXT[f.type];
        f = new File([f], base + '_' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '_' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds()) + (n ? '_' + n : '') + '.' + ext, { type: f.type });
      }
      if (!TRAINING_EXTS.includes(ext)) bad.push((f.name || '名前のないファイル') + '（この種類は添付できません）');
      else if (f.size > TRAINING_FILE_MAX) bad.push(f.name + '（10MBを超えています）');
      else if (queue.length + existing.length >= 30) bad.push(f.name + '（1件に30ファイルまでです）');
      else { queue.push(f); n++; }
    }
    fileMsg.textContent = (n ? n + 'ファイルを追加しました。' : '') + (bad.length ? '添付できないもの：' + bad.join('、') : '');
    fileMsg.classList.toggle('err', bad.length > 0);
    drawQueue();
  };
  fileInput.addEventListener('change', () => { addFiles([...fileInput.files]); fileInput.value = ''; });
  // パソコン：ファイルをこの枠にドラッグ＆ドロップ
  const dropZone = el('div', { class: 'drop-zone', tabindex: '0', 'aria-label': '資料をここにドラッグ＆ドロップ' },
    el('div', { class: 'drop-icon', 'aria-hidden': 'true' }, '⬇'),
    el('div', null, el('strong', null, 'ここに資料をドラッグ＆ドロップ')),
    el('div', { class: 'muted' }, 'Word・PDF・パワーポイント・Excel・写真・画像。画面のスクリーンショットは、この枠を押してから貼り付け（Ctrl＋V／⌘＋V）でも入ります。'));
  let depth = 0;
  dropZone.addEventListener('dragenter', (ev) => { ev.preventDefault(); depth++; dropZone.classList.add('over'); });
  dropZone.addEventListener('dragover', (ev) => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; });
  dropZone.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) dropZone.classList.remove('over'); });
  dropZone.addEventListener('drop', (ev) => {
    ev.preventDefault(); depth = 0; dropZone.classList.remove('over');
    const files = [...(ev.dataTransfer && ev.dataTransfer.files || [])];
    if (files.length) addFiles(files);
    else { fileMsg.textContent = 'ファイルとして読み取れませんでした。いったんパソコンに保存してから入れてください。'; fileMsg.classList.add('err'); }
  });
  dropZone.addEventListener('click', () => dropZone.focus());
  // スクリーンショットの貼り付け（文章の欄に貼るときは、ふつうの貼り付けのまま）
  const onPaste = (ev) => {
    if (!view.contains(dropZone)) { document.removeEventListener('paste', onPaste); return; }
    const tgt = ev.target;
    if (tgt && tgt !== dropZone && (tgt.tagName === 'TEXTAREA' || (tgt.tagName === 'INPUT' && tgt.type !== 'file'))) return;
    const files = [...(ev.clipboardData && ev.clipboardData.files || [])];
    if (!files.length) return;
    ev.preventDefault();
    addFiles(files, true);
  };
  document.addEventListener('paste', onPaste);
  // 枠の外に落としても、ブラウザがファイルを開いてしまわないように
  const guard = (ev) => {
    if (!view.contains(dropZone)) { window.removeEventListener('dragover', guard); window.removeEventListener('drop', guard); return; }
    if (ev.dataTransfer && [...ev.dataTransfer.types].includes('Files') && !dropZone.contains(ev.target)) { ev.preventDefault(); if (ev.type === 'drop') { fileMsg.textContent = '資料は点線の枠の中に落としてください。'; fileMsg.classList.add('err'); } }
  };
  window.addEventListener('dragover', guard);
  window.addEventListener('drop', guard);

  const msg = el('p', { class: 'msg', role: 'status' });
  const save = el('button', { type: 'button', class: 'btn primary' }, t ? '変更を保存' : 'この内容で保存');
  save.addEventListener('click', async () => {
    const participants = [...partBox.children].map((r) => ({ name: r.querySelector('.p-name').value.trim(), office_id: r.querySelector('.p-office').value, job: r.querySelector('.p-job').value,
      attend: r.querySelector('.p-attend').value, attend_time: r.querySelector('.p-time').value, mode: r.querySelector('.p-mode').value })).filter((p) => p.name);
    save.disabled = true; msg.classList.remove('err'); msg.textContent = '保存しています…';
    let id;
    try {
      id = (await api('saveTraining', { training: {
        id: t ? t.id : '', held_at: date.value + (start.value ? 'T' + start.value : ''), end_time: end.value, training_kind: kind.value,
        office_id: office.value, place: office.value ? '' : place.value, staff: staffBoxes.filter((b) => b.checked).map((b) => b.value),
        participants, content: content.value, notes: notes.value, schedule_id: (!t && pre.schedule_id) || '',
        next_date: nextDate.value, next_time: nextDate.value ? nextTime.value : '', next_office_id: nextDate.value ? nextOffice.value : '',
        next_place: nextDate.value && !nextOffice.value ? nextPlace.value : '' } })).id;
    } catch (e) { msg.textContent = e.message; msg.classList.add('err'); save.disabled = false; saveFailed(e); return; }
    // 資料を1つずつ送る
    const failed = [];
    for (let i = 0; i < queue.length; i++) {
      const f = queue[i];
      msg.textContent = '資料を送っています（' + (i + 1) + ' / ' + queue.length + '）：' + f.name;
      try {
        const data = await new Promise((ok, ng) => { const rd = new FileReader(); rd.onload = () => ok(String(rd.result).split(',')[1] || ''); rd.onerror = () => ng(new Error('ファイルを読み取れませんでした。')); rd.readAsDataURL(f); });
        await api('uploadTrainingFile', { training_id: id, name: f.name, data });
      } catch (e) { failed.push(f.name + '：' + e.message); }
    }
    trDraftPut(dkey, null);
    state.trainingPrefill = null;
    if (failed.length) {
      window.alert('記録は保存しましたが、次の資料は送れませんでした。\n' + failed.join('\n') + '\n\n詳細画面の「編集する」から、もう一度添付してください。');
    }
    leaveForm();
    go('trainingDetail', { tid: id });
  });
  syncPlace();
  syncNext();
  // ---- 端末の控え ----
  const dkey = formKey('trainingForm');
  const snapshot = () => ({
    email: state.user.email, at: Date.now(), date: date.value, start: start.value, end: end.value, kind: kind.value, office: office.value, place: place.value,
    staff: staffBoxes.filter((b) => b.checked).map((b) => b.value), content: content.value, notes: notes.value,
    participants: [...partBox.children].map((r) => ({ name: r.querySelector('.p-name').value, office_id: r.querySelector('.p-office').value, job: r.querySelector('.p-job').value,
      attend: r.querySelector('.p-attend').value, attend_time: r.querySelector('.p-time').value, mode: r.querySelector('.p-mode').value })).filter((p) => p.name.trim()),
    next_date: nextDate.value, next_time: nextTime.value, next_office: nextOffice.value, next_place: nextPlace.value,
  });
  let timer = 0;
  const keep = () => { clearTimeout(timer); timer = setTimeout(() => { if (view.contains(content)) trDraftPut(dkey, snapshot()); }, 800); };
  const restore = (d) => {
    date.value = d.date || ''; start.value = d.start || ''; end.value = d.end || '';
    if (d.kind && ![...kind.options].some((o) => o.value === d.kind)) kind.append(el('option', { value: d.kind }, d.kind));
    kind.value = d.kind || ''; office.value = d.office || ''; place.value = d.place || ''; syncPlace();
    staffBoxes.forEach((b) => { b.checked = (d.staff || []).includes(b.value); });
    content.value = d.content || ''; notes.value = d.notes || '';
    nextDate.value = d.next_date || ''; nextTime.value = d.next_time || ''; nextOffice.value = d.next_office || ''; nextPlace.value = d.next_place || ''; syncNext();
    content.dispatchEvent(new Event('input')); notes.dispatchEvent(new Event('input'));
    partBox.replaceChildren();
    (d.participants || []).forEach((p) => addPart(p));
    if (!partBox.children.length) addPart();
  };
  const saved = trDraftGet(dkey);
  const restoreBar = saved ? el('div', { class: 'notice draft-note' },
    el('strong', null, '保存されていない書きかけがこの端末に残っています'),
    el('span', { class: 'muted' }, '（' + new Date(saved.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + '・参加者 ' + (saved.participants || []).length + '名・内容 ' + (saved.content || '').length + '文字）'),
    el('div', { class: 'actions', style: 'margin-top:6px' },
      el('button', { type: 'button', class: 'btn primary small', onclick: () => { restore(saved); restoreBar.remove(); } }, '書きかけを戻す'),
      el('button', { type: 'button', class: 'btn small', onclick: () => { if (window.confirm('この書きかけを消しますか？')) { trDraftPut(dkey, null); restoreBar.remove(); } } }, '消す')),
    el('p', { class: 'muted', style: 'margin:6px 0 0' }, '※添付しようとしていた資料は残らないので、もう一度選んでください。')) : null;
  // 画面全体で入力を見張る（前の入力画面の見張りは外す）
  if (state.trKeep) { view.removeEventListener('input', state.trKeep); view.removeEventListener('change', state.trKeep); view.removeEventListener('click', state.trKeep); }
  state.trKeep = (ev) => { if (ev.type !== 'click' || (ev.target.closest && ev.target.closest('.part-row button, .actions button'))) keep(); };
  view.addEventListener('input', state.trKeep);
  view.addEventListener('change', state.trKeep);
  view.addEventListener('click', state.trKeep);
  fill(view,
    restoreBar,
    el('div', { class: 'head-row' }, el('h1', null, t ? '研修記録の編集' : '研修の記録を書く'),
      el('button', { type: 'button', class: 'btn', onclick: () => {
        if (!window.confirm('入力した内容を消して、やめますか？')) return;
        trDraftPut(formKey('trainingForm'), null); leaveForm(); state.trainingPrefill = null; (t ? go('trainingDetail', { tid: t.id }) : go('trainings'));
      } }, 'やめる')),
    el('div', { class: 'card' }, el('h2', null, 'いつ・どこで'),
      el('div', { class: 'grid' }, field('実施日', date), field('始まり', start), field('終わり', end)),
      el('div', { class: 'grid' }, field('研修の種類', kind), field('場所（事業所）', office)), placeField,
      el('div', { class: 'field' }, el('span', { style: 'font-size:14px;font-weight:600' }, '担当した教育部'),
        el('div', { class: 'member-grid', style: 'padding-left:0' }, opt.staff.map((u, i) => el('label', { class: 'choice' }, staffBoxes[i], u.name))))),
    el('div', { class: 'card' }, el('div', { class: 'top' }, el('h2', { style: 'margin:0' }, '参加者'), partCount),
      el('p', { class: 'muted' }, '何名でも追加できます。事業所と職種は分かる範囲で選んでください（空欄でもかまいません）。途中から来た方・途中で帰った方は「参加の仕方」を変え、分かれば時刻も入れてください。'),
      partBox,
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn small', onclick: () => addPart(null, true) }, '＋ 参加者を1人追加'), copyBtn),
      copyMsg,
      el('details', null, el('summary', { style: 'cursor:pointer' }, '名前をまとめて貼り付けて追加する'),
        el('div', { class: 'field' }, bulk), el('div', { class: 'grid' }, field('この方たちの事業所', bulkOffice), field('参加方法', bulkMode), field('参加の仕方', bulkAttend)), el('div', { class: 'actions' }, addBulk))),
    el('div', { class: 'card' }, el('h2', null, '研修の内容'), content, counter(content, 30000)),
    el('div', { class: 'card' }, el('h2', null, '所感・次回に向けて'), notes, counter(notes, 10000)),
    el('div', { class: 'card' }, el('h2', null, '次回の予定'),
      el('p', { class: 'muted' }, '日付を入れて保存すると、カレンダーに「研修」の予定として入ります（担当は上で選んだ教育部）。日付を消して保存すると、カレンダーの予定も消えます。'),
      el('div', { class: 'grid' }, field('次回の日付', nextDate)), nextDetail),
    el('div', { class: 'card' }, el('h2', null, '資料の添付'),
      el('p', { class: 'muted' }, 'パワーポイント・PDF・Word・Excel・画像（jpg・png など）を添付できます。1ファイル10MBまで、1件に30ファイルまで。「保存」を押すと送られます。'),
      existing.length ? el('div', null, el('h3', null, 'すでに添付している資料'), el('div', { class: 'list' }, existing.map((x) => el('div', { class: 'file-line' }, fileBadge(x.name), el('span', { class: 'file-name' }, x.name), el('span', { class: 'muted' }, fileSize(x.size)))))) : null,
      dropZone,
      el('label', { class: 'btn file-pick' }, '資料を選ぶ', fileInput), fileMsg, qList),
    el('div', { class: 'actions' }, save), msg);
}

// ---- 入力欄の控え（並び順と名前で覚えて戻す） ----
function snapControls(root, skip) {
  return [...root.querySelectorAll('input, select, textarea')].filter((c) => c.type !== 'file' && !(skip && c.matches(skip)))
    .map((c, i) => ({ k: c.id || (c.name ? c.name + '@' + (c.type === 'checkbox' || c.type === 'radio' ? c.value : i) : '#' + i), v: c.type === 'checkbox' || c.type === 'radio' ? c.checked : c.value }));
}
function restoreControls(root, snap, skip) {
  const ctrls = [...root.querySelectorAll('input, select, textarea')].filter((c) => c.type !== 'file' && !(skip && c.matches(skip)));
  const map = new Map((snap || []).map((x) => [x.k, x.v]));
  ctrls.forEach((c, i) => {
    const k = c.id || (c.name ? c.name + '@' + (c.type === 'checkbox' || c.type === 'radio' ? c.value : i) : '#' + i);
    if (!map.has(k)) return;
    if (c.type === 'checkbox' || c.type === 'radio') c.checked = !!map.get(k); else c.value = map.get(k);
    c.dispatchEvent(new Event('input', { bubbles: true })); c.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
// 面談記録の書きかけの控え（この端末。同じGmailのときだけ戻せる）
const REC_DRAFT_KEY = 'mendanRecordDraft';
function recDraftAll() { try { return JSON.parse(localStorage.getItem(REC_DRAFT_KEY) || '{}'); } catch (e) { return {}; } }
function recDraftPut(key, data) { try { const all = recDraftAll(); if (data) all[key] = data; else delete all[key]; localStorage.setItem(REC_DRAFT_KEY, JSON.stringify(all)); } catch (e) { /* 保存できなくても続ける */ } }
function recDraftGet(key) { const d = recDraftAll()[key]; return d && state.user && d.email === state.user.email ? d : null; }

// 同意済みで、記録がまだの方（サーバーに残っている同意から、記録を書き始める）
function openConsentsCard() {
  if (!canWrite()) return null;
  const box = el('div');
  api('openConsents').then((r) => {
    if (!r.items || !r.items.length) return;
    const checks = r.items.map((c) => el('input', { type: 'checkbox', value: c.id }));
    const msg = el('p', { class: 'msg', role: 'status' });
    const go1 = el('button', { type: 'button', class: 'btn primary' }, '選んだ方の記録を書く');
    go1.addEventListener('click', () => {
      const got = r.items.filter((c, i) => checks[i].checked);
      if (!got.length) { msg.textContent = '記録を書く方を選んでください（同時面談なら、同じ事業所の方を複数選べます）。'; msg.classList.add('err'); return; }
      if (got.some((c) => c.office_id !== got[0].office_id)) { msg.textContent = '同時面談は、同じ事業所の方だけにしてください。'; msg.classList.add('err'); return; }
      if (got.length > 6) { msg.textContent = '同時面談は6名までです。'; msg.classList.add('err'); return; }
      state.consents = got; state.recordId = null;
      go('recordForm', { id: null });
    });
    fill(box, el('div', { class: 'card open-consents' },
      el('h2', null, '同意済みで、記録がまだの方（' + r.items.length + '）'),
      el('p', { class: 'muted' }, 'アプリを閉じても、同意はここに残っています。選んで記録を書いてください（同意から' + r.valid_days + '日以内）。'),
      el('div', { class: 'list' }, r.items.map((c, i) => {
        if (r.items.length === 1) checks[i].checked = true;
        return el('label', { class: 'choice' }, checks[i],
          el('span', null, el('strong', null, c.subject_name + ' さん'), '　' + c.office_name,
            el('span', { class: 'muted' }, '　同意：' + c.signed_at + '（あと' + c.days_left + '日）')));
      })),
      el('div', { class: 'actions' }, go1), msg));
  }).catch(() => { /* サーバーが古いときは出さない */ });
  return box;
}

// 研修記録の書きかけの控え（この端末に保存。ページの読み込み直しや、アプリを閉じても戻せる。保存・やめる・ログアウトで消す）
const TR_DRAFT_KEY = 'mendanTrainingDraft';
function trDraftAll() { try { return JSON.parse(localStorage.getItem(TR_DRAFT_KEY) || '{}'); } catch (e) { return {}; } }
function trDraftPut(key, data) { try { const all = trDraftAll(); if (data) all[key] = data; else delete all[key]; localStorage.setItem(TR_DRAFT_KEY, JSON.stringify(all)); } catch (e) { /* 保存できなくても続ける */ } }
function trDraftGet(key) { const d = trDraftAll()[key]; return d && state.user && d.email === state.user.email ? d : null; }
function trDraftClearAll() { try { localStorage.removeItem(TR_DRAFT_KEY); } catch (e) { /* 無視 */ } }

function todayYmd() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

// ---------- 管理（利用者：教育部と管理者／事業所・記録：管理者だけ） ----------
function renderAdmin() {
  state.offices = null;   // 事業所の追加・非表示をすぐ反映する
  const view = $('view');
  const body = el('div', { class: 'list' });
  const isAdmin = state.user.role === 'admin';
  const tabs = isAdmin
    ? [['users', '利用者'], ['guide', '新しい方への案内'], ['offices', '事業所'], ['training', '研修の種類'], ['links', 'ほかのアプリ'], ['dict', '用語辞書'], ['retention', '保存期間'], ['logs', 'ログイン・操作の記録']]
    : [['users', '見るだけの方の登録'], ['guide', '新しい方への案内'], ['training', '研修の種類'], ['dict', '用語辞書']];
  if (!tabs.some(([k]) => k === state.adminTab)) state.adminTab = 'users';
  fill(view,
    el('h1', null, '管理'),
    homeIconCard(),
    viewIconCard('admin'),
    el('p', { class: 'muted' }, isAdmin ? 'この画面は管理者だけに表示されます（教育部には「見るだけの方の登録」だけが表示されます）。'
      : '理事・統括など、見るだけの方のGmailと、見られる事業所を登録します。登録・変更・停止はすべて管理者に記録されます。'),
    el('div', { class: 'tabs', role: 'tablist' }, tabs.map(([key, label]) =>
      el('button', { type: 'button', role: 'tab', 'aria-selected': String(state.adminTab === key), onclick: () => { state.adminTab = key; renderAdmin(); } }, label))),
    body
  );
  body.append(el('p', { class: 'muted' }, '読み込み中…'));
  const loaders = { users: adminUsers, guide: adminGuide, offices: adminOffices, training: adminTraining, links: adminLinks, dict: adminDict, retention: adminRetention, logs: adminLogs };
  loaders[state.adminTab](body).catch((e) => fill(body, el('p', { class: 'msg err' }, e.message)));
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
      fill(editor, el('strong', null, u.name + 'さんが見られる事業所'), checks, el('div', { class: 'actions' }, save,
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

  fill(box, form, el('h2', null, '登録されている' + (r.isAdmin ? '利用者' : '見るだけの方') + '（' + r.users.length + '名）'), ...rows);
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
  fill(box, form, el('p', { class: 'muted' }, '非表示にしても、過去の記録は残ります。'), ...rows);
}

async function adminDict(box) {
  const r = await api('dictList');
  const form = el('form', { class: 'card' },
    el('h2', null, '用語を登録'),
    el('p', { class: 'muted' }, '文字起こしやAIの結果でよく間違う言葉を登録すると、貼り付けたときに自動で直ります。難しい漢字は、手書き入力で入れられます。'),
    el('div', { class: 'grid' },
      field('間違った文字（例：さびかん）', el('input', { id: 'dWrong', maxlength: '50', required: true, autocomplete: 'off' })),
      field('正しい文字（例：サビ管）', el('input', { id: 'dRight', maxlength: '50', required: true, autocomplete: 'off' }))),
    el('button', { type: 'submit', class: 'btn primary' }, '登録する'),
    el('p', { id: 'dMsg', class: 'msg', role: 'status' }));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try { await api('dictAdd', { wrong: $('dWrong').value, right: $('dRight').value }); renderAdmin(); }
    catch (e) { setMsg('dMsg', e.message, true); }
  });
  const rows = r.items.map((x) => {
    const del = el('button', { type: 'button', class: 'btn small danger' }, '削除');
    del.addEventListener('click', async () => {
      if (!window.confirm('「' + x.wrong + '」→「' + x.right + '」を削除しますか？')) return;
      try { await api('dictDelete', { id: x.id }); renderAdmin(); } catch (e) { window.alert(e.message); }
    });
    return el('div', { class: 'row' },
      el('div', { class: 'main' }, el('span', { class: 'muted' }, x.wrong), '　→　', el('span', { class: 'name' }, x.right), el('div', { class: 'sub' }, '登録：' + x.by)),
      del);
  });
  fill(box, form, el('h2', null, '登録されている用語（' + r.items.length + '件）'), ...(rows.length ? rows : [el('p', { class: 'muted' }, 'まだありません。')]));
}

// 保存期間（面談を行った日から3年）を過ぎた記録：管理者が確認してから、関係するデータごと削除する
async function adminRetention(box) {
  const r = await api('adminExpired');
  const cut = r.cutoff.replace(/-/g, '/');
  const intro = el('div', { class: 'card' },
    el('h2', null, '保存期間を過ぎた記録'),
    el('p', null, '面談記録の保存期間は、面談を行った日から' + r.years + '年間です。面談日が ' + cut + ' 以前の記録が対象です。'),
    el('p', { class: 'muted' }, '削除すると、記録といっしょに、確認・コメント・課題・同意書・署名・つながった予定もシートから消え、元に戻せません。ログには件数と面談日だけを残し、氏名は残しません。'));
  const extraTotal = r.orphanConsents + r.oldSchedules;
  if (!r.items.length && !extraTotal) {
    fill(box, intro, el('p', { class: 'msg' }, '保存期間を過ぎた記録はありません。'));
    return;
  }
  const checks = r.items.map((x) => el('input', { type: 'checkbox', value: x.id, checked: true }));
  const rows = r.items.map((x, i) => el('label', { class: 'choice', style: 'align-items:flex-start' }, checks[i],
    el('div', null,
      el('div', null, el('strong', null, x.held_at), '　', x.office_name, '　', x.kind, x.deleted ? el('span', { class: 'muted' }, '（画面からは削除済み）') : null),
      el('div', null, x.names || '（氏名なし）'),
      el('div', { class: 'muted', style: 'font-size:13px' }, '課題 ' + x.issues + '件・コメント ' + x.comments + '件'))));
  const all = el('input', { type: 'checkbox', checked: true });
  all.addEventListener('change', () => { for (const c of checks) c.checked = all.checked; });
  const orphan = el('input', { type: 'checkbox', checked: true });
  const confirmInput = el('input', { type: 'text', placeholder: '削除', autocomplete: 'off', style: 'max-width:200px' });
  const btn = el('button', { type: 'button', class: 'btn danger' }, '選んだものを削除する');
  const msg = el('p', { class: 'msg', role: 'status' });
  btn.addEventListener('click', async () => {
    const ids = checks.filter((c) => c.checked).map((c) => c.value);
    const withOrphans = extraTotal > 0 && orphan.checked;
    if (!ids.length && !withOrphans) { msg.classList.add('err'); msg.textContent = '削除するものを選んでください。'; return; }
    if (confirmInput.value.trim() !== '削除') { msg.classList.add('err'); msg.textContent = '確認のため、欄に「削除」と入力してください。'; return; }
    if (!window.confirm('記録' + ids.length + '件' + (withOrphans ? 'と、記録につながっていない古い同意書・予定' : '') + 'を削除します。元に戻せません。よろしいですか？')) return;
    btn.disabled = true; msg.classList.remove('err'); msg.textContent = '削除しています…';
    try {
      const d = (await api('adminPurgeExpired', { ids, includeOrphans: withOrphans, confirm: '削除' })).deleted;
      fill(box, intro, el('p', { class: 'msg' }, '削除しました：記録' + d.records + '件、同意書' + d.consents + '件、課題' + d.issues + '件、コメント' + d.comments + '件、予定' + d.schedules + '件。'),
        el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn', onclick: () => renderAdmin() }, 'もう一度確認する')));
    } catch (e) {
      btn.disabled = false; msg.classList.add('err'); msg.textContent = e.message;
    }
  });
  fill(box, intro,
    r.items.length ? el('div', { class: 'card' },
      el('h2', null, '対象の記録（' + r.items.length + '件）'),
      el('label', { class: 'choice' }, all, el('strong', null, 'すべて選ぶ')),
      el('div', { class: 'choices' }, rows)) : null,
    extraTotal ? el('div', { class: 'card' },
      el('h2', null, 'そのほか'),
      el('label', { class: 'choice' }, orphan, el('span', null, '記録につながっていない古い同意書 ' + r.orphanConsents + '件・古い予定 ' + r.oldSchedules + '件（面談をやめた場合などに残ったもの）も削除する'))) : null,
    el('div', { class: 'card' },
      el('h2', null, '削除の確認'),
      el('div', { class: 'field' }, el('label', null, '確認のため「削除」と入力してください'), confirmInput),
      el('div', { class: 'actions' }, btn), msg));
}

// ---- 研修の種類（教育部・管理者） ----
async function adminTraining(box) {
  const r = await api('trainingKinds');
  const name = el('input', { maxlength: '40', autocomplete: 'off', placeholder: '例：新人研修' });
  const msg = el('p', { class: 'msg', role: 'status' });
  const add = el('button', { type: 'button', class: 'btn primary' }, '追加する');
  add.addEventListener('click', async () => {
    add.disabled = true;
    try { await api('manageAddTrainingKind', { name: name.value }); renderAdmin(); }
    catch (e) { msg.textContent = e.message; msg.classList.add('err'); add.disabled = false; }
  });
  const rows = r.items.map((k) => {
    const nm = el('input', { value: k.name, maxlength: '40', autocomplete: 'off' });
    const m = el('p', { class: 'msg', role: 'status' });
    const upd = async (ch) => { try { await api('manageUpdateTrainingKind', Object.assign({ id: k.id }, ch)); renderAdmin(); } catch (e) { m.textContent = e.message; m.classList.add('err'); } };
    return el('div', { class: 'row' },
      el('div', { style: 'flex:1 1 220px' }, nm),
      el('button', { type: 'button', class: 'btn small', onclick: () => upd({ name: nm.value }) }, '名前を変える'),
      el('button', { type: 'button', class: 'btn small', onclick: () => upd({ active: !k.active }) }, k.active ? '使わない（非表示）' : 'また使う'),
      k.active ? null : el('span', { class: 'badge off' }, '非表示'), m);
  });
  fill(box,
    el('div', { class: 'card' }, el('h2', null, '研修の種類'),
      el('p', { class: 'muted' }, '予定に研修を入れるときに選ぶ種類です。名前を変えると、これまでの予定の表示も変わります。使わなくなった種類は「非表示」にすると選べなくなります（これまでの予定には残ります）。'),
      el('div', { class: 'list' }, rows)),
    el('div', { class: 'card' }, el('h2', null, '研修の種類を追加'), field('研修の名前', name), el('div', { class: 'actions' }, add), msg));
}

// ---- ほかのアプリを開くボタン（管理者） ----
async function adminLinks(box) {
  const r = await api('adminLinks');
  const nm = el('input', { maxlength: '30', autocomplete: 'off', placeholder: '例：監査アプリ' });
  const url = el('input', { type: 'url', maxlength: '500', autocomplete: 'off', placeholder: 'https://…' });
  const msg = el('p', { class: 'msg', role: 'status' });
  const add = el('button', { type: 'button', class: 'btn primary' }, '追加する');
  add.addEventListener('click', async () => {
    add.disabled = true;
    try { await api('adminSaveLink', { name: nm.value, url: url.value }); renderAdmin(); }
    catch (e) { msg.textContent = e.message; msg.classList.add('err'); add.disabled = false; }
  });
  const rows = r.items.map((x) => {
    const n2 = el('input', { value: x.name, maxlength: '30', autocomplete: 'off' });
    const u2 = el('input', { type: 'url', value: x.url, maxlength: '500', autocomplete: 'off' });
    const m = el('p', { class: 'msg', role: 'status' });
    const save = async (active) => { try { await api('adminSaveLink', { id: x.id, name: n2.value, url: u2.value, active }); renderAdmin(); } catch (e) { m.textContent = e.message; m.classList.add('err'); } };
    return el('div', { class: 'issue' },
      el('div', { class: 'grid' }, field('ボタンの名前', n2), field('アドレス', u2)),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'btn small', onclick: () => save(x.active) }, '変更を保存'),
        el('button', { type: 'button', class: 'btn small', onclick: () => save(!x.active) }, x.active ? 'ホームに出さない' : 'ホームに出す'),
        el('a', { class: 'btn small', href: x.url, target: '_blank', rel: 'noopener noreferrer' }, '開いて確かめる'),
        el('button', { type: 'button', class: 'btn small danger', onclick: async () => {
          if (!window.confirm('「' + x.name + '」のボタンを削除しますか？')) return;
          try { await api('adminDeleteLink', { id: x.id }); renderAdmin(); } catch (e) { m.textContent = e.message; m.classList.add('err'); }
        } }, '削除'),
        x.active ? null : el('span', { class: 'badge off' }, '非表示')), m);
  });
  fill(box,
    el('div', { class: 'card' }, el('h2', null, 'ホームに出す、ほかのアプリのボタン'),
      el('p', { class: 'muted' }, '監査アプリなど、法人のほかのアプリを開くボタンです。登録すると、ログインした全員のホームに表示されます。アドレスは https:// で始まるものだけ登録できます。'),
      r.items.length ? el('div', { class: 'list' }, rows) : el('p', { class: 'muted' }, 'まだ登録はありません。')),
    el('div', { class: 'card' }, el('h2', null, 'ボタンを追加'), el('div', { class: 'grid' }, field('ボタンの名前', nm), field('アドレス', url)), el('div', { class: 'actions' }, add), msg));
}

// ---- 新しい方への案内（QRコード・スマホ別の手順・コピーして送れる文章） ----
async function adminGuide(box) {
  const appUrl = location.origin + location.pathname.replace(/index\.html$/, '');
  const g = state.guide || (state.guide = { who: 'kyoiku', phone: 'iphone' });
  const AUTH = { iphone: 'https://apps.apple.com/jp/app/google-authenticator/id388497605', android: 'https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2' };
  const writer = g.who === 'kyoiku';
  const phones = g.phone === 'both' ? ['iphone', 'android'] : [g.phone];
  const P = { iphone: 'iPhone', android: 'Android' };
  // 手順（画面にも、コピーする文章にも同じものを使う）
  const steps = [];
  steps.push(['はじめに', ['お使いのGmailのアドレスを、教育部の松田に伝えてください（登録が済むまでログインできません）。']]);
  if (writer) {
    for (const ph of phones) {
      steps.push(['6桁コードのアプリを入れる（' + P[ph] + '）', ph === 'iphone'
        ? ['「App Store」を開き、「Google Authenticator」で検索します。', 'Google LLC の「Google Authenticator」を「入手」します。', AUTH.iphone]
        : ['「Play ストア」を開き、「Google Authenticator」で検索します。', 'Google LLC の「Google Authenticator」を「インストール」します。', AUTH.android]]);
    }
  }
  steps.push(['アプリを開く', ['スマホのカメラで、この画面のQRコードを読み取ります（または下のアドレスを開きます）。', appUrl]]);
  steps.push(['ログインする', ['「Googleでログイン」を押し、登録したGmailを選びます。']]);
  if (writer) {
    steps.push(['6桁コードを登録する（最初の1回だけ）', [
      'アプリに「セットアップ キー」が表示されます。「キーをコピー」を押します。',
      'Google Authenticator を開き、「コードを追加」（または右下の「＋」）→「セットアップ キーを入力」を押します。',
      'アカウントに「友の会 面談共有」と入れ、キーの欄に先ほどコピーしたものを貼り付けて「追加」を押します。',
      'Google Authenticator に出た6桁の数字を、アプリに入力します。']]);
    steps.push(['2回目からのログイン', ['「Googleでログイン」のあと、Google Authenticator を開いて、その時に出ている6桁の数字を入力します（数字は30秒ごとに変わります）。']]);
  }
  for (const ph of phones) {
    steps.push(['ホーム画面にアイコンを置く（' + P[ph] + '）', ph === 'iphone'
      ? ['Safari でアプリを開き、下の「共有」ボタン →「ホーム画面に追加」→「追加」を押します。']
      : ['Chrome でアプリを開き、右上の「︙」→「ホーム画面に追加」→「追加」を押します。']]);
  }
  steps.push(['気をつけること', [
    'ログインは24時間有効です。スマホを人に貸すときや、共用のパソコンで使ったあとは「ログアウト」を押してください。',
    '画面の内容は、ほかの人に見せたり、スクリーンショットを送ったりしないでください。',
    writer ? 'スマホを買い替えるときは、6桁コードの再設定が必要です。先に松田に知らせてください。' : 'わからないことがあれば、教育部にお問い合わせください。']]);
  const text = '【友の会 面談共有アプリの使い始め方】\n' + (writer ? '（教育部の方用）' : '（理事・統括の方用）') + '\n\n' +
    steps.map(([t, list], i) => (i + 1) + '. ' + t + '\n' + list.map((l) => (/^https:/.test(l) ? '　' : '　・') + l).join('\n')).join('\n\n') + '\n';

  const pick = (key, opts) => el('div', { class: 'chips' }, opts.map(([v, label]) =>
    el('button', { type: 'button', 'aria-pressed': String(g[key] === v), onclick: () => { g[key] = v; renderAdmin(); } }, label)));
  const qr = el('div', { class: 'guide-qr', 'aria-label': 'アプリのアドレスのQRコード' });
  if (window.QRCode) new QRCode(qr, { text: appUrl, width: 180, height: 180, correctLevel: QRCode.CorrectLevel.M });
  else qr.append(el('p', { class: 'muted', style: 'width:180px' }, 'QRコードを表示できませんでした。下のアドレスを送ってください。'));
  const msg = el('p', { class: 'msg', role: 'status' });
  const copy = el('button', { type: 'button', class: 'btn primary' }, '説明の文章をコピー');
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); msg.textContent = 'コピーしました。LINEやメールに貼り付けて送ってください。'; msg.classList.remove('err'); }
    catch (e) { msg.textContent = 'コピーできませんでした。下の文章を長押しして選んでコピーしてください。'; msg.classList.add('err'); }
  });
  fill(box,
    el('div', { class: 'card' },
      el('h2', null, '新しい方への案内'),
      el('p', { class: 'muted' }, '新しく使い始める方に見せたり、文章をコピーしてLINEやメールで送ったりできます。'),
      el('div', { class: 'field' }, el('span', { style: 'font-weight:600;font-size:14px' }, 'どなた向け？'), pick('who', [['kyoiku', '教育部の方（入力する人・6桁コードあり）'], ['viewer', '理事・統括の方（見るだけ）']])),
      el('div', { class: 'field' }, el('span', { style: 'font-weight:600;font-size:14px' }, 'その方のスマホ'), pick('phone', [['iphone', 'iPhone'], ['android', 'Android'], ['both', 'わからない（両方を書く）']]))),
    state.user.role === 'admin' ? el('div', { class: 'notice' },
      el('strong', null, '管理者の方へ：'), '先に「利用者」タブでこの方のGmailを登録してください。登録したGmailだけがアプリに入れます。') : null,
    el('div', { class: 'card guide' },
      el('div', { class: 'guide-top' }, qr, el('div', null, el('h3', null, 'アプリのQRコード'), el('p', { class: 'muted' }, 'スマホのカメラで読み取ると、アプリが開きます。'), el('p', { style: 'word-break:break-all' }, appUrl))),
      el('ol', { class: 'guide-steps' }, steps.map(([t, list]) => el('li', null, el('strong', null, t),
        el('ul', null, list.map((l) => el('li', null, /^https:/.test(l) ? el('a', { href: l, target: '_blank', rel: 'noopener noreferrer' }, l) : l))))))),
    el('div', { class: 'card' },
      el('h2', null, '送る文章'),
      el('textarea', { rows: '12', readonly: true, class: 'guide-text' }, text),
      el('div', { class: 'actions' }, copy,
        el('a', { class: 'btn', href: 'https://line.me/R/share?text=' + encodeURIComponent(text), target: '_blank', rel: 'noopener noreferrer' }, 'LINEで送る'),
        el('a', { class: 'btn', href: 'mailto:?subject=' + encodeURIComponent('面談共有アプリの使い始め方') + '&body=' + encodeURIComponent(text) }, 'メールで送る')),
      msg));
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
  fill(box, el('p', { class: 'muted' }, '新しい順に最大300件を表示しています。'), table);
}

// ---------- 起動 ----------
document.addEventListener('DOMContentLoaded', async () => {
  try {
    const q = new URLSearchParams(location.search);
    const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    if (q.get('from') === 'viewhome' || (VIEW_MODE && standalone)) setViewIconDone(true);
    else if (q.get('from') === 'home' || standalone) setHomeIconDone(true);
    if (q.get('from')) history.replaceState(null, '', location.pathname + (VIEW_MODE ? '?mode=view' : ''));
  } catch (e) { /* 判定できなくても続ける */ }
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
  $('logoutBtn').addEventListener('click', () => { trDraftClearAll(); try { localStorage.removeItem(REC_DRAFT_KEY); } catch (e) { /* 無視 */ } signOut('ログアウトしました。', false); });
  $('recBtn').addEventListener('click', openUpgrade);

  // 右クリック禁止（記録の持ち出し防止のため）
  document.addEventListener('contextmenu', (ev) => { if (state.token) ev.preventDefault(); });

  // 透かしの時刻を更新（ログインは24時間有効なので、操作がなくてもログアウトしない）
  setInterval(() => { if (state.token) drawWatermark(); }, 30 * 1000);

  initGoogle();

  // ログインから24時間以内なら、アプリを閉じて開き直してもそのまま入れる
  const saved = loadToken();
  if (saved && configured()) {
    state.token = saved;
    try {
      const r = await api('me');
      state.user = r.user;
      startApp();
    } catch (e) { /* ログイン画面のまま */ }
  }
});
