import './style.css';
import { auth, db, isConfigured } from './firebase.js';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut
} from 'firebase/auth';
import { collection, doc, getDocs, setDoc, deleteDoc, writeBatch } from 'firebase/firestore';

/* ==========================================================================
   StudyLog - 연수 기록 & 커리어 관리
   Firestore: users/{uid}/{trainings|careers|goals}/{id}
   ========================================================================== */

const TRAINING_CATEGORIES = ['직무연수', '자율연수', '원격연수', '세미나·학회', '자격과정', '기타'];
const TRAINING_STATUS = { planned: '예정', ongoing: '수강중', done: '이수' };
const CAREER_KINDS = { work: '근무', education: '학력', certificate: '자격·면허', award: '수상', project: '프로젝트', other: '기타' };
const COLLECTIONS = ['trainings', 'careers', 'goals'];

const state = {
  user: null,
  view: 'dashboard',
  authMode: 'login',
  data: { trainings: [], careers: [], goals: [] },
  filter: { q: '', year: '', status: '', category: '' }
};

const $ = (sel) => document.querySelector(sel);

/* ---------- utils ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const today = () => new Date().toISOString().slice(0, 10);
const yearOf = (d) => (d ? d.slice(0, 4) : '');
const fmtHours = (n) => `${Math.round(n * 10) / 10}시간`;
const fmtPeriod = (s, e) => (s && e && s !== e ? `${s} ~ ${e}` : s || e || '날짜 미정');

function toast(msg, type = 'info') {
  const el = $('#toast');
  el.textContent = msg;
  el.className = `toast show ${type}`;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.className = 'toast'), 2600);
}

/* ---------- firestore ---------- */
const colRef = (name) => collection(db, 'users', state.user.uid, name);

async function loadAll() {
  const results = await Promise.all(COLLECTIONS.map((c) => getDocs(colRef(c))));
  COLLECTIONS.forEach((c, i) => {
    state.data[c] = results[i].docs.map((d) => ({ id: d.id, ...d.data() }));
  });
}

async function saveItem(name, item) {
  const { id, ...rest } = item;
  await setDoc(doc(colRef(name), id), rest);
  const list = state.data[name];
  const i = list.findIndex((x) => x.id === id);
  if (i >= 0) list[i] = item;
  else list.push(item);
}

async function removeItem(name, id) {
  await deleteDoc(doc(colRef(name), id));
  state.data[name] = state.data[name].filter((x) => x.id !== id);
}

/* ---------- auth ---------- */
function showOnly(id) {
  ['#loading', '#setup-warning', '#auth-page', '#app'].forEach((s) => $(s).classList.toggle('hidden', s !== id));
}

function authErrorMessage(code) {
  const map = {
    'auth/email-already-in-use': '이미 가입된 이메일입니다.',
    'auth/weak-password': '비밀번호는 6자 이상이어야 합니다.',
    'auth/invalid-email': '이메일 형식이 올바르지 않습니다.',
    'auth/invalid-credential': '이메일 또는 비밀번호가 올바르지 않습니다.',
    'auth/user-not-found': '이메일 또는 비밀번호가 올바르지 않습니다.',
    'auth/wrong-password': '이메일 또는 비밀번호가 올바르지 않습니다.'
  };
  return map[code] || '인증에 실패했습니다. 잠시 후 다시 시도해주세요.';
}

function setAuthMode(mode) {
  state.authMode = mode;
  const reg = mode === 'register';
  $('#auth-submit').textContent = reg ? '회원가입' : '로그인';
  $('#auth-toggle').textContent = reg ? '이미 계정이 있어요. 로그인' : '처음이신가요? 회원가입';
  $('#auth-password').autocomplete = reg ? 'new-password' : 'current-password';
}

async function handleAuthSubmit(e) {
  e.preventDefault();
  const email = $('#auth-email').value.trim();
  const password = $('#auth-password').value;
  try {
    if (state.authMode === 'register') await createUserWithEmailAndPassword(auth, email, password);
    else await signInWithEmailAndPassword(auth, email, password);
  } catch (err) {
    toast(authErrorMessage(err.code), 'danger');
  }
}

/* ---------- derived stats ---------- */
function trainingHours(list) {
  return list.reduce((sum, t) => sum + (Number(t.hours) || 0), 0);
}
const doneTrainings = () => state.data.trainings.filter((t) => t.status === 'done');
const trainingDate = (t) => t.endDate || t.startDate || '';
const sortByDateDesc = (list, key) => [...list].sort((a, b) => (key(b) || '').localeCompare(key(a) || ''));

/* ---------- views ---------- */
function render() {
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
  const views = { dashboard: renderDashboard, trainings: renderTrainings, career: renderCareer, settings: renderSettings };
  $('#view').innerHTML = views[state.view]();
}

function renderDashboard() {
  const year = String(new Date().getFullYear());
  const done = doneTrainings();
  const thisYear = done.filter((t) => yearOf(trainingDate(t)) === year);
  const active = state.data.trainings.filter((t) => t.status === 'ongoing' || t.status === 'planned');

  const byYear = {};
  done.forEach((t) => {
    const y = yearOf(trainingDate(t)) || '미정';
    byYear[y] = (byYear[y] || 0) + (Number(t.hours) || 0);
  });
  const years = Object.keys(byYear).sort();
  const maxH = Math.max(1, ...Object.values(byYear));
  const chart = years.length
    ? years.map((y) => `<div class="bar-row"><span class="bar-label">${esc(y)}</span><div class="bar-bg"><div class="bar" style="width:${(byYear[y] / maxH) * 100}%"></div></div><span class="bar-val">${fmtHours(byYear[y])}</span></div>`).join('')
    : '<p class="empty">이수한 연수가 생기면 연도별 시간이 표시됩니다.</p>';

  const recent = sortByDateDesc(done, trainingDate).slice(0, 5);
  const currentJob = state.data.careers.find((c) => c.kind === 'work' && c.current);
  const careerRecent = sortByDateDesc(state.data.careers, (c) => c.startDate).slice(0, 4);
  const goals = state.data.goals;

  return `
    <section class="stats">
      <div class="card stat"><span class="muted">${year}년 이수 시간</span><strong>${fmtHours(trainingHours(thisYear))}</strong></div>
      <div class="card stat"><span class="muted">${year}년 이수 연수</span><strong>${thisYear.length}건</strong></div>
      <div class="card stat"><span class="muted">누적 이수 시간</span><strong>${fmtHours(trainingHours(done))}</strong></div>
      <div class="card stat"><span class="muted">진행·예정</span><strong>${active.length}건</strong></div>
    </section>
    <section class="grid2">
      <div class="card">
        <h2>연도별 이수 시간</h2>${chart}
      </div>
      <div class="card">
        <h2>현재 커리어</h2>
        ${currentJob ? `<p class="big">${esc(currentJob.org)}</p><p class="muted">${esc(currentJob.role)} · ${esc(currentJob.startDate)} ~ 현재</p>` : '<p class="empty">현재 근무 중인 곳을 커리어 탭에서 등록해보세요.</p>'}
        <h3>최근 이력</h3>
        ${careerRecent.length ? `<ul class="list">${careerRecent.map((c) => `<li><span class="chip">${CAREER_KINDS[c.kind] || '기타'}</span> ${esc(c.org)} <span class="muted">${esc(c.role || '')}</span></li>`).join('')}</ul>` : '<p class="empty">아직 등록된 이력이 없어요.</p>'}
      </div>
      <div class="card">
        <h2>진행 · 예정 연수</h2>
        ${active.length ? `<ul class="list">${active.map((t) => `<li><span class="chip ${t.status}">${TRAINING_STATUS[t.status]}</span> ${esc(t.title)} <span class="muted">${esc(fmtPeriod(t.startDate, t.endDate))}</span></li>`).join('')}</ul>` : '<p class="empty">진행 중이거나 예정된 연수가 없어요.</p>'}
        <h3>최근 이수</h3>
        ${recent.length ? `<ul class="list">${recent.map((t) => `<li>${esc(t.title)} <span class="muted">${fmtHours(Number(t.hours) || 0)} · ${esc(trainingDate(t))}</span></li>`).join('')}</ul>` : '<p class="empty">이수한 연수가 아직 없어요.</p>'}
      </div>
      <div class="card">
        <div class="row-between"><h2>커리어 목표</h2><button class="btn small" data-action="add-goal">+ 추가</button></div>
        ${goals.length ? `<ul class="list goals">${sortByDateDesc(goals, (g) => g.due).reverse().map((g) => `<li class="${g.done ? 'done' : ''}"><label><input type="checkbox" data-action="toggle-goal" data-id="${g.id}" ${g.done ? 'checked' : ''}/> ${esc(g.text)}</label><span class="muted">${esc(g.due || '')}</span><button class="btn ghost small" data-action="edit-goal" data-id="${g.id}">수정</button></li>`).join('')}</ul>` : '<p class="empty">이루고 싶은 목표를 적어보세요.</p>'}
      </div>
    </section>`;
}

function filteredTrainings() {
  const { q, year, status, category } = state.filter;
  const needle = q.trim().toLowerCase();
  return sortByDateDesc(state.data.trainings, trainingDate).filter((t) => {
    if (year && yearOf(trainingDate(t)) !== year) return false;
    if (status && t.status !== status) return false;
    if (category && t.category !== category) return false;
    if (!needle) return true;
    return [t.title, t.org, t.summary, t.learned, (t.tags || []).join(' ')].some((v) => String(v || '').toLowerCase().includes(needle));
  });
}

function renderTrainings() {
  const years = [...new Set(state.data.trainings.map((t) => yearOf(trainingDate(t))).filter(Boolean))].sort().reverse();
  const f = state.filter;
  const list = filteredTrainings();
  const opts = (arr, cur) => arr.map(([v, l]) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
  return `
    <div class="row-between">
      <h2>연수 기록 <span class="muted">${list.length}건 · ${fmtHours(trainingHours(list))}</span></h2>
      <button class="btn primary" data-action="add-training">+ 연수 추가</button>
    </div>
    <div class="filters">
      <input type="search" id="f-q" placeholder="제목·기관·내용·태그 검색" value="${esc(f.q)}" />
      <select id="f-year"><option value="">전체 연도</option>${opts(years.map((y) => [y, y + '년']), f.year)}</select>
      <select id="f-status"><option value="">전체 상태</option>${opts(Object.entries(TRAINING_STATUS), f.status)}</select>
      <select id="f-category"><option value="">전체 분류</option>${opts(TRAINING_CATEGORIES.map((c) => [c, c]), f.category)}</select>
    </div>
    <div class="cards">
      ${list.length ? list.map(trainingCard).join('') : '<p class="empty">조건에 맞는 연수가 없어요.</p>'}
    </div>`;
}

function trainingCard(t) {
  const stars = t.rating ? '★'.repeat(t.rating) + '☆'.repeat(5 - t.rating) : '';
  return `
    <article class="card training">
      <div class="row-between">
        <div><span class="chip ${t.status}">${TRAINING_STATUS[t.status] || ''}</span> <span class="chip">${esc(t.category || '')}</span></div>
        <div><button class="btn ghost small" data-action="edit-training" data-id="${t.id}">수정</button><button class="btn ghost small danger" data-action="del-training" data-id="${t.id}">삭제</button></div>
      </div>
      <h3>${esc(t.title)}</h3>
      <p class="muted">${esc(t.org || '')} · ${esc(fmtPeriod(t.startDate, t.endDate))} · ${fmtHours(Number(t.hours) || 0)} ${stars ? `· <span class="stars">${stars}</span>` : ''}</p>
      ${t.cert ? `<p class="muted">이수번호: ${esc(t.cert)}</p>` : ''}
      ${t.summary ? `<h4>연수 내용</h4><p class="pre">${esc(t.summary)}</p>` : ''}
      ${t.learned ? `<h4>배운 점 · 적용할 점</h4><p class="pre">${esc(t.learned)}</p>` : ''}
      <div class="tags">${(t.tags || []).map((g) => `<span class="tag">#${esc(g)}</span>`).join('')}${t.url ? ` <a href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">링크 ↗</a>` : ''}</div>
    </article>`;
}

function renderCareer() {
  const list = sortByDateDesc(state.data.careers, (c) => (c.current ? '9999' : c.startDate));
  return `
    <div class="row-between">
      <h2>커리어 타임라인</h2>
      <button class="btn primary" data-action="add-career">+ 이력 추가</button>
    </div>
    <div class="timeline">
      ${list.length ? list.map((c) => `
        <article class="card tl-item">
          <div class="row-between">
            <div><span class="chip">${CAREER_KINDS[c.kind] || '기타'}</span> <span class="muted">${esc(c.startDate || '')}${c.current ? ' ~ 현재' : c.endDate ? ' ~ ' + esc(c.endDate) : ''}</span></div>
            <div><button class="btn ghost small" data-action="edit-career" data-id="${c.id}">수정</button><button class="btn ghost small danger" data-action="del-career" data-id="${c.id}">삭제</button></div>
          </div>
          <h3>${esc(c.org)}</h3>
          ${c.role ? `<p class="muted">${esc(c.role)}</p>` : ''}
          ${c.description ? `<p class="pre">${esc(c.description)}</p>` : ''}
        </article>`).join('') : '<p class="empty">근무·학력·자격·수상 이력을 추가해 나만의 커리어 타임라인을 만들어보세요.</p>'}
    </div>`;
}

function renderSettings() {
  const t = state.data.trainings.length, c = state.data.careers.length, g = state.data.goals.length;
  return `
    <div class="card">
      <h2>데이터 백업</h2>
      <p class="muted">연수 ${t}건 · 커리어 ${c}건 · 목표 ${g}건이 저장되어 있습니다.</p>
      <div class="actions">
        <button class="btn" data-action="export-json">JSON 내보내기</button>
        <button class="btn" data-action="export-csv">연수 CSV 내보내기</button>
        <label class="btn">JSON 가져오기<input type="file" id="import-file" accept="application/json" hidden /></label>
      </div>
      <p class="muted small-text">가져오기는 같은 ID의 항목을 덮어쓰고, 없는 항목은 추가합니다(삭제는 하지 않습니다).</p>
    </div>`;
}

/* ---------- modal forms ---------- */
const field = (label, input, cls = '') => `<label class="${cls}">${label}${input}</label>`;
const val = (v) => esc(v ?? '');
const select = (name, options, cur) => `<select name="${name}">${options.map(([v, l]) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;

const forms = {
  trainings: {
    title: (it) => (it ? '연수 수정' : '연수 추가'),
    body: (it = {}) => `
      ${field('연수명', `<input name="title" required value="${val(it.title)}" />`)}
      <div class="two">
        ${field('기관', `<input name="org" value="${val(it.org)}" />`)}
        ${field('분류', select('category', TRAINING_CATEGORIES.map((c) => [c, c]), it.category))}
      </div>
      <div class="two">
        ${field('시작일', `<input type="date" name="startDate" value="${val(it.startDate)}" />`)}
        ${field('종료일', `<input type="date" name="endDate" value="${val(it.endDate)}" />`)}
      </div>
      <div class="two">
        ${field('이수 시간', `<input type="number" name="hours" min="0" step="0.5" value="${val(it.hours)}" />`)}
        ${field('상태', select('status', Object.entries(TRAINING_STATUS), it.status || 'done'))}
      </div>
      <div class="two">
        ${field('이수번호', `<input name="cert" value="${val(it.cert)}" />`)}
        ${field('만족도', select('rating', [['0', '선택 안 함'], ...[1, 2, 3, 4, 5].map((n) => [String(n), '★'.repeat(n)])], String(it.rating || 0)))}
      </div>
      ${field('연수 내용', `<textarea name="summary" rows="4">${val(it.summary)}</textarea>`)}
      ${field('배운 점 · 적용할 점', `<textarea name="learned" rows="4">${val(it.learned)}</textarea>`)}
      ${field('태그 (쉼표로 구분)', `<input name="tags" value="${val((it.tags || []).join(', '))}" />`)}
      ${field('링크', `<input type="url" name="url" placeholder="https://" value="${val(it.url)}" />`)}`,
    parse: (fd, it) => ({
      ...it,
      title: fd.title.trim(),
      org: fd.org.trim(),
      category: fd.category,
      startDate: fd.startDate,
      endDate: fd.endDate,
      hours: Number(fd.hours) || 0,
      status: fd.status,
      cert: fd.cert.trim(),
      rating: Number(fd.rating) || 0,
      summary: fd.summary.trim(),
      learned: fd.learned.trim(),
      tags: fd.tags.split(',').map((s) => s.trim().replace(/^#/, '')).filter(Boolean),
      url: fd.url.trim()
    })
  },
  careers: {
    title: (it) => (it ? '이력 수정' : '이력 추가'),
    body: (it = {}) => `
      ${field('유형', select('kind', Object.entries(CAREER_KINDS), it.kind || 'work'))}
      ${field('기관 · 이름', `<input name="org" required value="${val(it.org)}" />`)}
      ${field('직위 · 역할 · 전공', `<input name="role" value="${val(it.role)}" />`)}
      <div class="two">
        ${field('시작일', `<input type="date" name="startDate" value="${val(it.startDate)}" />`)}
        ${field('종료일', `<input type="date" name="endDate" value="${val(it.endDate)}" />`)}
      </div>
      <label class="check"><input type="checkbox" name="current" ${it.current ? 'checked' : ''} /> 현재 진행 중</label>
      ${field('설명 · 성과', `<textarea name="description" rows="4">${val(it.description)}</textarea>`)}`,
    parse: (fd, it) => ({
      ...it,
      kind: fd.kind,
      org: fd.org.trim(),
      role: fd.role.trim(),
      startDate: fd.startDate,
      endDate: fd.current ? '' : fd.endDate,
      current: !!fd.current,
      description: fd.description.trim()
    })
  },
  goals: {
    title: (it) => (it ? '목표 수정' : '목표 추가'),
    body: (it = {}) => `
      ${field('목표', `<input name="text" required value="${val(it.text)}" />`)}
      ${field('목표일', `<input type="date" name="due" value="${val(it.due)}" />`)}`,
    parse: (fd, it) => ({ ...it, text: fd.text.trim(), due: fd.due, done: !!it.done })
  }
};

let modalCtx = null;

function openModal(name, id) {
  const form = forms[name];
  const item = id ? state.data[name].find((x) => x.id === id) : null;
  modalCtx = { name, item };
  $('#modal-title').textContent = form.title(item);
  $('#modal-form').innerHTML = `${form.body(item || undefined)}
    <div class="actions end"><button type="button" class="btn" id="modal-cancel">취소</button><button type="submit" class="btn primary">저장</button></div>`;
  $('#modal').classList.remove('hidden');
  $('#modal-form').querySelector('input,textarea')?.focus();
}

function closeModal() {
  $('#modal').classList.add('hidden');
  modalCtx = null;
}

async function handleModalSubmit(e) {
  e.preventDefault();
  if (!modalCtx) return;
  const { name, item } = modalCtx;
  const raw = new FormData(e.target);
  const fd = {};
  for (const [k, v] of raw.entries()) fd[k] = v;
  if (name === 'careers') fd.current = raw.has('current');
  if (name === 'trainings' && fd.startDate && fd.endDate && fd.endDate < fd.startDate) {
    toast('종료일이 시작일보다 빠릅니다.', 'danger');
    return;
  }
  const next = forms[name].parse(fd, item || { id: uid(), createdAt: Date.now() });
  try {
    await saveItem(name, next);
    closeModal();
    render();
    toast('저장했습니다.', 'success');
  } catch (err) {
    console.error(err);
    toast('저장에 실패했습니다. 네트워크와 Firestore 규칙을 확인하세요.', 'danger');
  }
}

async function confirmDelete(name, id, label) {
  if (!confirm(`'${label}' 항목을 삭제할까요?`)) return;
  try {
    await removeItem(name, id);
    render();
    toast('삭제했습니다.');
  } catch (err) {
    console.error(err);
    toast('삭제에 실패했습니다.', 'danger');
  }
}

/* ---------- backup ---------- */
function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

function exportJson() {
  const payload = { app: 'studylog', version: 1, exportedAt: new Date().toISOString(), ...state.data };
  download(`studylog-${today()}.json`, JSON.stringify(payload, null, 2), 'application/json');
}

function exportCsv() {
  const head = ['연수명', '기관', '분류', '시작일', '종료일', '시간', '상태', '이수번호', '태그', '연수 내용', '배운 점'];
  const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = sortByDateDesc(state.data.trainings, trainingDate).map((t) =>
    [t.title, t.org, t.category, t.startDate, t.endDate, t.hours, TRAINING_STATUS[t.status], t.cert, (t.tags || []).join(' '), t.summary, t.learned].map(cell).join(',')
  );
  download(`studylog-trainings-${today()}.csv`, '﻿' + [head.map(cell).join(','), ...rows].join('\r\n'), 'text/csv');
}

async function importJson(file) {
  try {
    const parsed = JSON.parse(await file.text());
    if (parsed.app !== 'studylog') throw new Error('not studylog');
    const ops = [];
    COLLECTIONS.forEach((c) => (Array.isArray(parsed[c]) ? parsed[c] : []).forEach((item) => item && item.id && ops.push([c, item])));
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      ops.slice(i, i + 400).forEach(([c, item]) => {
        const { id, ...rest } = item;
        batch.set(doc(colRef(c), String(id)), rest);
      });
      await batch.commit();
    }
    await loadAll();
    render();
    toast(`${ops.length}건을 가져왔습니다.`, 'success');
  } catch (err) {
    console.error(err);
    toast('가져오기에 실패했습니다. StudyLog에서 내보낸 JSON인지 확인하세요.', 'danger');
  }
}

/* ---------- events ---------- */
function handleClick(e) {
  const tab = e.target.closest('.tab');
  if (tab) {
    state.view = tab.dataset.view;
    return render();
  }
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const { action, id } = el.dataset;
  const find = (name) => state.data[name].find((x) => x.id === id);
  switch (action) {
    case 'add-training': return openModal('trainings');
    case 'edit-training': return openModal('trainings', id);
    case 'del-training': return confirmDelete('trainings', id, find('trainings')?.title);
    case 'add-career': return openModal('careers');
    case 'edit-career': return openModal('careers', id);
    case 'del-career': return confirmDelete('careers', id, find('careers')?.org);
    case 'add-goal': return openModal('goals');
    case 'edit-goal': return openModal('goals', id);
    case 'export-json': return exportJson();
    case 'export-csv': return exportCsv();
  }
}

async function handleChange(e) {
  const t = e.target;
  if (t.dataset.action === 'toggle-goal') {
    const goal = state.data.goals.find((g) => g.id === t.dataset.id);
    try {
      await saveItem('goals', { ...goal, done: t.checked });
    } catch (err) {
      console.error(err);
      toast('저장에 실패했습니다.', 'danger');
    }
    return render();
  }
  if (t.id === 'import-file' && t.files[0]) {
    await importJson(t.files[0]);
    t.value = '';
    return;
  }
  const map = { 'f-year': 'year', 'f-status': 'status', 'f-category': 'category' };
  if (map[t.id]) {
    state.filter[map[t.id]] = t.value;
    render();
  }
}

function handleInput(e) {
  if (e.target.id !== 'f-q') return;
  state.filter.q = e.target.value;
  const pos = e.target.selectionStart;
  render();
  const input = $('#f-q');
  input.focus();
  input.setSelectionRange(pos, pos);
}

function init() {
  if (!isConfigured) return showOnly('#setup-warning');

  $('#auth-form').addEventListener('submit', handleAuthSubmit);
  $('#auth-toggle').addEventListener('click', () => setAuthMode(state.authMode === 'login' ? 'register' : 'login'));
  $('#logout-btn').addEventListener('click', () => signOut(auth));
  $('#modal-form').addEventListener('submit', handleModalSubmit);
  $('#modal-close').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => {
    if (e.target.id === 'modal' || e.target.id === 'modal-cancel') closeModal();
  });
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeModal());
  document.addEventListener('click', handleClick);
  document.addEventListener('change', handleChange);
  document.addEventListener('input', handleInput);

  onAuthStateChanged(auth, async (user) => {
    state.user = user;
    if (!user) return showOnly('#auth-page');
    showOnly('#loading');
    try {
      await loadAll();
    } catch (err) {
      console.error(err);
      toast('데이터를 불러오지 못했습니다. Firestore 규칙을 확인하세요.', 'danger');
    }
    $('#user-email').textContent = user.email;
    showOnly('#app');
    render();
  });
}

init();
