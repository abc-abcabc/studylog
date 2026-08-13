import './style.css';
import { auth, db, isConfigured } from './firebase.js';
import { 
  onAuthStateChanged, 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword, 
  signOut 
} from 'firebase/auth';
import { 
  collection, 
  doc, 
  setDoc, 
  getDoc,
  getDocs, 
  deleteDoc, 
  query, 
  where,
  writeBatch
} from 'firebase/firestore';

/* ==========================================================================
   DayFlow - Firebase Serverless Application Logic
   ========================================================================== */

let CATEGORIES = {
  work: { label: '업무', icon: 'briefcase', color: '#6366f1' },
  exercise: { label: '운동', icon: 'dumbbell', color: '#10b981' },
  study: { label: '공부', icon: 'book-open', color: '#f59e0b' },
  rest: { label: '휴식', icon: 'coffee', color: '#ec4899' },
  chore: { label: '집안일', icon: 'home', color: '#06b6d4' },
  other: { label: '기타', icon: 'target', color: '#a855f7' }
};

// --- State Management ---
const state = {
  user: null, // Firebase Auth user object + custom metadata
  currentDate: getTodayDateString(), // YYYY-MM-DD
  activeCategory: 'all',
  searchQuery: '',
  theme: localStorage.getItem('dayflow_theme') || 'dark',
  tasks: [], // Current day's tasks
  customCategories: [],
  authMode: 'login' // 'login' | 'register'
};

// --- Initialization ---
document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  setupEventListeners();

  if (!isConfigured) {
    document.getElementById('auth-page').classList.add('hidden');
    document.getElementById('app').classList.remove('hidden');
    showFirebaseConfigWarning();
    updateAuthUI();
    return;
  }

  // Monitor Authentication State
  onAuthStateChanged(auth, async (firebaseUser) => {
    try {
      if (firebaseUser) {
        try {
          // Fetch or create user metadata in Firestore
          const userDocRef = doc(db, 'registered_users', firebaseUser.uid);
          const docSnap = await getDoc(userDocRef);
          let userMeta;

          if (!docSnap.exists()) {
            userMeta = {
              uid: firebaseUser.uid,
              email: firebaseUser.email,
              joinedAt: Date.now(),
              role: firebaseUser.email === 'admin@dayflow.com' ? 'admin' : 'user',
              status: 'active'
            };
            await setDoc(userDocRef, userMeta);
          } else {
            userMeta = docSnap.data();
          }

          // Check if blocked by admin
          if (userMeta.status === 'blocked') {
            showToast('이 계정은 관리자에 의해 사용이 차단되었습니다.', 'danger');
            await signOut(auth);
            return;
          }

          // Set authenticated user state
          state.user = { ...firebaseUser, ...userMeta };
          await loadUserData();
        } catch (err) {
          console.warn('Firestore 유저 메타 로딩 실패 (기본 권한으로 자동 진입):', err);
          state.user = {
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            joinedAt: Date.now(),
            role: firebaseUser.email === 'admin@dayflow.com' ? 'admin' : 'user',
            status: 'active'
          };
          await loadUserData();
        }
      } else {
        state.user = null;
        state.tasks = [];
        state.customCategories = [];
        CATEGORIES = {
          work: { label: '업무', icon: 'briefcase', color: '#6366f1' },
          exercise: { label: '운동', icon: 'dumbbell', color: '#10b981' },
          study: { label: '공부', icon: 'book-open', color: '#f59e0b' },
          rest: { label: '휴식', icon: 'coffee', color: '#ec4899' },
          chore: { label: '집안일', icon: 'home', color: '#06b6d4' },
          other: { label: '기타', icon: 'target', color: '#a855f7' }
        };
        updateAuthUI();
      }
    } finally {
      const loader = document.getElementById('loading-screen');
      if (loader) loader.classList.add('hidden');
    }
  });
});

// Helper to show Firebase Setup configuration guide
function showFirebaseConfigWarning() {
  const container = document.getElementById('task-list-container');
  container.innerHTML = `
    <div class="empty-state" style="border: 1px dashed var(--color-warning); background: rgba(245, 158, 11, 0.05); padding: 2.5rem 1.5rem; border-radius: var(--radius-lg);">
      <div class="empty-icon" style="color: var(--color-warning);"><i data-lucide="alert-triangle"></i></div>
      <h4 style="color: var(--color-warning);">Firebase 설정이 필요합니다</h4>
      <p style="max-width: 500px; margin-bottom: 1.5rem;">
        프로젝트 루트 디렉토리의 <code>.env</code> 파일에 본인의 Firebase API 키와 프로젝트 설정을 기입해 주셔야 로그인 및 데이터 저장이 작동합니다.
      </p>
      <div style="font-size: 0.8rem; text-align: left; background: rgba(0,0,0,0.2); padding: 1rem; border-radius: 8px; font-family: monospace; color: var(--text-secondary);">
        1. Firebase 콘솔 접속<br>
        2. 프로젝트 생성 및 웹 앱 추가<br>
        3. 발급된 설정을 .env 파일에 입력<br>
        4. 터미널에서 npm run dev 실행
      </div>
    </div>
  `;
  if (window.lucide) window.lucide.createIcons();
}

async function loadUserData() {
  await fetchCategories();
  await fetchTasks();
  updateAuthUI();
  renderApp();
}

function updateAuthUI() {
  const authPage = document.getElementById('auth-page');
  const appLayout = document.getElementById('app');
  const welcomeText = document.getElementById('welcome-text');
  const adminPanelBtn = document.getElementById('admin-panel-btn');
  
  if (!isConfigured) {
    authPage.classList.add('hidden');
    appLayout.classList.remove('hidden');
    return;
  }

  if (state.user) {
    authPage.classList.add('hidden');
    appLayout.classList.remove('hidden');
    
    const emailPrefix = state.user.email.split('@')[0];
    welcomeText.textContent = `${emailPrefix}님`;

    // Show admin button if role is admin
    if (state.user.role === 'admin') {
      adminPanelBtn.classList.remove('hidden');
    } else {
      adminPanelBtn.classList.add('hidden');
    }

    // Check welcome banner flag
    const welcomeBanner = document.getElementById('signup-welcome-banner');
    if (welcomeBanner) {
      if (sessionStorage.getItem('just_signed_up') === 'true') {
        welcomeBanner.classList.remove('hidden');
        sessionStorage.removeItem('just_signed_up');
      } else {
        welcomeBanner.classList.add('hidden');
      }
    }
  } else {
    authPage.classList.remove('hidden');
    appLayout.classList.add('hidden');
    adminPanelBtn.classList.add('hidden');
    
    const welcomeBanner = document.getElementById('signup-welcome-banner');
    if (welcomeBanner) welcomeBanner.classList.add('hidden');
  }
}

// --- Data Fetching (Firestore) ---
async function fetchTasks() {
  if (!state.user || !db) return;
  try {
    const q = query(
      collection(db, 'users', state.user.uid, 'tasks'),
      where('date', '==', state.currentDate)
    );
    const querySnapshot = await getDocs(q);
    state.tasks = [];
    querySnapshot.forEach((doc) => {
      state.tasks.push(doc.data());
    });
  } catch (err) {
    showToast('일과 로드 오류: ' + err.message, 'danger');
  }
}

async function fetchCategories() {
  if (!state.user || !db) return;
  try {
    const querySnapshot = await getDocs(collection(db, 'users', state.user.uid, 'categories'));
    state.customCategories = [];
    querySnapshot.forEach((doc) => {
      const cat = doc.data();
      state.customCategories.push(cat);
      CATEGORIES[cat.name] = { label: cat.label, icon: cat.icon, color: cat.color };
    });
    renderCategoryPills();
    updateCategorySelectGrid();
  } catch (err) {
    console.error('카테고리 로드 오류:', err);
  }
}

// --- Theme Controller ---
function initTheme() {
  if (state.theme === 'light') {
    document.body.classList.remove('dark-theme');
    document.body.classList.add('light-theme');
    updateThemeIcon(false);
  } else {
    document.body.classList.remove('light-theme');
    document.body.classList.add('dark-theme');
    updateThemeIcon(true);
  }
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('dayflow_theme', state.theme);
  initTheme();
}

function updateThemeIcon(isDark) {
  const themeIcon = document.getElementById('theme-icon');
  if (themeIcon) {
    themeIcon.setAttribute('data-lucide', isDark ? 'sun' : 'moon');
    if (window.lucide) window.lucide.createIcons();
  }
}

// --- Date Utilities ---
function getTodayDateString() {
  const d = new Date();
  return formatDateToYYYYMMDD(d);
}

function formatDateToYYYYMMDD(dateObj) {
  const yyyy = dateObj.getFullYear();
  const mm = String(dateObj.getMonth() + 1).padStart(2, '0');
  const dd = String(dateObj.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatKoreanDate(dateStr) {
  const [yyyy, mm, dd] = dateStr.split('-');
  const dateObj = new Date(parseInt(yyyy), parseInt(mm) - 1, parseInt(dd));
  const days = ['일', '월', '화', '수', '목', '금', '토'];
  return `${yyyy}년 ${parseInt(mm)}월 ${parseInt(dd)}일 (${days[dateObj.getDay()]})`;
}

async function shiftDateByDays(days) {
  const [yyyy, mm, dd] = state.currentDate.split('-');
  const dateObj = new Date(parseInt(yyyy), parseInt(mm) - 1, parseInt(dd));
  dateObj.setDate(dateObj.getDate() + days);
  state.currentDate = formatDateToYYYYMMDD(dateObj);
  
  if (state.user) {
    await fetchTasks();
    renderApp();
  } else {
    renderDateHeader();
  }
}

// --- Time Duration Helpers ---
function calculateDurationMinutes(start, end) {
  if (!start || !end) return 0;
  const [sH, sM] = start.split(':').map(Number);
  const [eH, eM] = end.split(':').map(Number);
  let startMinutes = sH * 60 + sM;
  let endMinutes = eH * 60 + eM;
  if (endMinutes < startMinutes) endMinutes += 24 * 60;
  return Math.max(0, endMinutes - startMinutes);
}

function formatMinutesToText(minutes) {
  if (minutes <= 0) return '0분';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}분`;
  if (m === 0) return `${h}시간`;
  return `${h}시간 ${m}분`;
}

// --- Core Application Render ---
function renderApp() {
  if (!state.user) return;
  renderDateHeader();
  renderDashboard();
  renderCategoryPills();
  renderTaskList();
  
  if (window.lucide) window.lucide.createIcons();
}

// 1. Render Date Header
function renderDateHeader() {
  document.getElementById('date-picker-input').value = state.currentDate;
  document.getElementById('current-date-text').textContent = formatKoreanDate(state.currentDate);
  document.getElementById('today-badge').classList.toggle('hidden', state.currentDate !== getTodayDateString());
}

// 2. Render Dashboard Stats
function renderDashboard() {
  const totalCount = state.tasks.length;
  const doneCount = state.tasks.filter(t => t.completed).length;
  const pendingCount = totalCount - doneCount;
  const percent = totalCount === 0 ? 0 : Math.round((doneCount / totalCount) * 100);

  document.getElementById('stat-total-count').textContent = totalCount;
  document.getElementById('stat-done-count').textContent = doneCount;
  document.getElementById('stat-pending-count').textContent = pendingCount;

  let totalMinutes = 0;
  state.tasks.forEach(t => totalMinutes += calculateDurationMinutes(t.startTime, t.endTime));
  document.getElementById('stat-total-time').textContent = formatMinutesToText(totalMinutes);

  document.getElementById('progress-percent').textContent = `${percent}%`;
  document.getElementById('main-progress-bar-fill').style.width = `${percent}%`;
  document.getElementById('progress-ring-circle').style.strokeDashoffset = 289 - (percent / 100) * 289;

  const greetingTitle = document.getElementById('greeting-title');
  const progressDesc = document.getElementById('progress-status-desc');

  if (totalCount === 0) {
    greetingTitle.textContent = '오늘의 일과를 계획해보세요! 🚀';
    progressDesc.textContent = '아직 등록된 일과가 없습니다.';
  } else if (percent === 100) {
    greetingTitle.textContent = '🎉 모든 일과를 완벽하게 끝마쳤어요!';
    progressDesc.textContent = `${totalCount}개 일과 완벽 달성! 보람찬 하루입니다.`;
  } else {
    greetingTitle.textContent = '오늘의 목표를 향해 달리는 중! 🔥';
    progressDesc.textContent = `${totalCount}개 일과 중 ${doneCount}개 완료됨 (${percent}%)`;
  }

  renderCategoryDistribution(totalMinutes);
}

function renderCategoryDistribution(totalMinutes) {
  const distBar = document.getElementById('category-dist-bar');
  document.getElementById('dist-total-hours').textContent = formatMinutesToText(totalMinutes);
  distBar.innerHTML = '';

  if (totalMinutes === 0 || state.tasks.length === 0) {
    distBar.innerHTML = `<div class="dist-segment" style="width: 100%; background: rgba(255,255,255,0.08);" data-tooltip="일과 없음"></div>`;
    return;
  }

  const catMinutesMap = {};
  state.tasks.forEach(t => {
    catMinutesMap[t.category] = (catMinutesMap[t.category] || 0) + calculateDurationMinutes(t.startTime, t.endTime);
  });

  Object.entries(catMinutesMap).forEach(([catKey, mins]) => {
    if (mins <= 0) return;
    const catObj = CATEGORIES[catKey] || CATEGORIES.other;
    const pct = ((mins / totalMinutes) * 100).toFixed(1);
    const segment = document.createElement('div');
    segment.className = 'dist-segment';
    segment.style.width = `${pct}%`;
    segment.style.backgroundColor = catObj.color;
    segment.setAttribute('data-tooltip', `${catObj.label}: ${formatMinutesToText(mins)} (${pct}%)`);
    distBar.appendChild(segment);
  });
}

// 3. Render Category Filter Pills
function renderCategoryPills() {
  const catCounts = { all: state.tasks.length };
  Object.keys(CATEGORIES).forEach(k => catCounts[k] = 0);
  
  state.tasks.forEach(t => {
    if (catCounts[t.category] !== undefined) catCounts[t.category]++;
    else catCounts.other++;
  });

  const wrapper = document.getElementById('category-pills');
  wrapper.innerHTML = `
    <button class="cat-pill ${state.activeCategory === 'all' ? 'active' : ''}" data-category="all">
      <i data-lucide="layout-grid"></i> 전체 <span class="badge">${catCounts.all}</span>
    </button>
  `;

  Object.entries(CATEGORIES).forEach(([key, obj]) => {
    wrapper.innerHTML += `
      <button class="cat-pill ${state.activeCategory === key ? 'active' : ''}" data-category="${key}">
        <i data-lucide="${obj.icon}"></i> ${obj.label} <span class="badge">${catCounts[key] || 0}</span>
      </button>
    `;
  });

  wrapper.innerHTML += `
    <button id="add-category-btn" class="cat-pill add-cat-btn">
      <i data-lucide="plus"></i> 카테고리 추가
    </button>
  `;

  wrapper.querySelectorAll('.cat-pill').forEach(pill => {
    if (pill.id === 'add-category-btn') {
      pill.addEventListener('click', () => {
        document.getElementById('category-form').reset();
        document.getElementById('category-modal').classList.remove('hidden');
      });
      return;
    }
    pill.addEventListener('click', () => {
      state.activeCategory = pill.dataset.category;
      renderCategoryPills();
      renderTaskList();
      if (window.lucide) window.lucide.createIcons();
    });
  });
  
  if (window.lucide) window.lucide.createIcons();
}

function updateCategorySelectGrid() {
  const grid = document.getElementById('category-select-grid');
  grid.innerHTML = '';
  
  Object.entries(CATEGORIES).forEach(([key, obj]) => {
    grid.innerHTML += `
      <label class="cat-option" data-cat="${key}">
        <input type="radio" name="category" value="${key}" ${key === 'work' ? 'checked' : ''} />
        <div class="cat-chip" style="border-color: ${obj.color}; color: ${obj.color}; background: ${obj.color}15;">
          <i data-lucide="${obj.icon}"></i> ${obj.label}
        </div>
      </label>
    `;
  });

  grid.querySelectorAll('.cat-option input').forEach(radio => {
    radio.addEventListener('change', updateCategoryChipSelection);
  });
  updateCategoryChipSelection();
}

// 4. Render Task List
function renderTaskList() {
  const container = document.getElementById('task-list-container');
  const countBadge = document.getElementById('filtered-count-badge');

  let filtered = state.tasks.filter(task => {
    const matchCategory = state.activeCategory === 'all' || task.category === state.activeCategory;
    const matchQuery = state.searchQuery === '' || 
      task.title.toLowerCase().includes(state.searchQuery.toLowerCase()) ||
      (task.memo && task.memo.toLowerCase().includes(state.searchQuery.toLowerCase()));
    return matchCategory && matchQuery;
  });

  filtered.sort((a, b) => (a.startTime || '00:00').localeCompare(b.startTime || '00:00'));
  countBadge.textContent = `${filtered.length}개`;
  container.innerHTML = '';

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon"><i data-lucide="inbox"></i></div>
        <h4>등록된 일과가 없습니다</h4>
        <p>${state.searchQuery ? `'${state.searchQuery}' 검색 결과가 없습니다.` : '새로운 일과를 추가해보세요!'}</p>
        <button class="primary-btn" id="empty-add-btn">
          <i data-lucide="plus"></i> 새 일과 추가
        </button>
      </div>
    `;
    const emptyAddBtn = document.getElementById('empty-add-btn');
    if (emptyAddBtn) {
      emptyAddBtn.addEventListener('click', openAddTaskModal);
    }
    return;
  }

  filtered.forEach(task => container.appendChild(createTaskCardElement(task)));
}

function createTaskCardElement(task) {
  const catObj = CATEGORIES[task.category] || CATEGORIES.other;
  const durationText = formatMinutesToText(calculateDurationMinutes(task.startTime, task.endTime));

  const prioText = { high: '중요 🔴', normal: '보통 🟡', low: '여유 🟢' }[task.priority] || '보통 🟡';
  const prioClass = `priority-${task.priority}`;

  const card = document.createElement('div');
  card.className = `task-card ${task.completed ? 'completed' : ''}`;
  card.style.borderLeft = `4px solid ${catObj.color}`;
  
  card.innerHTML = `
    <div class="task-left">
      <label class="custom-checkbox">
        <input type="checkbox" class="task-checkbox" ${task.completed ? 'checked' : ''} />
        <span class="checkmark"><i data-lucide="check"></i></span>
      </label>
      <div class="task-info">
        <div class="task-meta-top">
          <span class="cat-badge" style="background:${catObj.color}15; color:${catObj.color}; border:1px solid ${catObj.color}30">
            <i data-lucide="${catObj.icon}"></i> ${catObj.label}
          </span>
          <span class="time-badge">
            <i data-lucide="clock"></i> ${task.startTime} ~ ${task.endTime} (${durationText})
          </span>
          <span class="priority-indicator ${prioClass}">${prioText}</span>
        </div>
        <h4 class="task-title">${escapeHtml(task.title)}</h4>
        ${task.memo ? `<div class="task-memo"><i data-lucide="align-left"></i> ${escapeHtml(task.memo)}</div>` : ''}
      </div>
    </div>
    <div class="task-right">
      <button class="action-btn edit-btn"><i data-lucide="pencil"></i></button>
      <button class="action-btn delete-btn"><i data-lucide="trash-2"></i></button>
    </div>
  `;

  card.querySelector('.task-checkbox').addEventListener('change', () => toggleTaskComplete(task.id));
  card.querySelector('.edit-btn').addEventListener('click', () => openEditTaskModal(task));
  card.querySelector('.delete-btn').addEventListener('click', () => deleteTask(task.id));

  return card;
}

// --- Task State Mutations (Firestore Integration) ---
async function toggleTaskComplete(taskId) {
  if (!db || !state.user) return;
  const target = state.tasks.find(t => t.id === taskId);
  if (!target) return;
  
  const originalState = target.completed;
  target.completed = !target.completed;
  renderApp(); // Optimistic UI update

  try {
    const taskDocRef = doc(db, 'users', state.user.uid, 'tasks', taskId);
    await setDoc(taskDocRef, { completed: target.completed }, { merge: true });
    showToast(target.completed ? '🎉 일과 완료!' : '미완료 상태로 변경되었습니다.', target.completed ? 'success' : 'info');
  } catch (err) {
    target.completed = originalState; // Revert
    renderApp();
    showToast('상태 변경 실패: ' + err.message, 'danger');
  }
}

async function deleteTask(taskId) {
  if (!confirm('정말로 이 일과를 삭제하시겠습니까?')) return;
  if (!db || !state.user) return;
  
  try {
    const taskDocRef = doc(db, 'users', state.user.uid, 'tasks', taskId);
    await deleteDoc(taskDocRef);
    state.tasks = state.tasks.filter(t => t.id !== taskId);
    renderApp();
    showToast('일과가 삭제되었습니다.', 'danger');
  } catch (err) {
    showToast('삭제 실패: ' + err.message, 'danger');
  }
}

async function clearAllTasksForDate() {
  if (state.tasks.length === 0) return;
  if (!confirm(`${formatKoreanDate(state.currentDate)}의 모든 일과를 삭제하시겠습니까?`)) return;
  if (!db || !state.user) return;

  try {
    const batch = writeBatch(db);
    state.tasks.forEach(t => {
      const taskDocRef = doc(db, 'users', state.user.uid, 'tasks', t.id);
      batch.delete(taskDocRef);
    });
    await batch.commit();
    state.tasks = [];
    renderApp();
    showToast('모든 일과가 비워졌습니다.', 'danger');
  } catch (err) {
    showToast('비우기 실패: ' + err.message, 'danger');
  }
}

// --- Modals ---
function openAddTaskModal() {
  document.getElementById('task-form').reset();
  document.getElementById('task-id-input').value = '';
  document.getElementById('modal-heading').textContent = '새 일과 추가하기';
  
  const now = new Date();
  document.getElementById('task-start-time').value = `${String(now.getHours()).padStart(2,'0')}:00`;
  document.getElementById('task-end-time').value = `${String((now.getHours()+1)%24).padStart(2,'0')}:00`;
  updateCalculatedDurationHint();
  updateCategoryChipSelection();
  
  document.getElementById('task-modal').classList.remove('hidden');
}

function openEditTaskModal(task) {
  document.getElementById('task-id-input').value = task.id;
  document.getElementById('task-title-input').value = task.title;
  document.getElementById('task-start-time').value = task.startTime;
  document.getElementById('task-end-time').value = task.endTime;
  document.getElementById('task-priority-select').value = task.priority || 'normal';
  document.getElementById('task-memo-input').value = task.memo || '';

  const catRadio = document.querySelector(`input[name="category"][value="${task.category}"]`);
  if (catRadio) catRadio.checked = true;
  
  updateCategoryChipSelection();
  updateCalculatedDurationHint();
  document.getElementById('modal-heading').textContent = '일과 수정하기';
  document.getElementById('task-modal').classList.remove('hidden');
}

async function handleTaskFormSubmit(e) {
  e.preventDefault();
  if (!state.user) return;

  const taskId = document.getElementById('task-id-input').value;
  const isNew = !taskId;
  const id = taskId || 'task_' + Date.now();
  
  const taskData = {
    id,
    date: state.currentDate,
    title: document.getElementById('task-title-input').value.trim(),
    category: document.querySelector('input[name="category"]:checked')?.value || 'other',
    startTime: document.getElementById('task-start-time').value,
    endTime: document.getElementById('task-end-time').value,
    priority: document.getElementById('task-priority-select').value,
    memo: document.getElementById('task-memo-input').value.trim(),
    completed: isNew ? false : state.tasks.find(t=>t.id === taskId)?.completed || false,
    createdAt: Date.now()
  };

  if (db) {
    try {
      const taskDocRef = doc(db, 'users', state.user.uid, 'tasks', id);
      await setDoc(taskDocRef, taskData);
      
      if (isNew) {
        showToast('새 일과가 추가되었습니다.', 'success');
      } else {
        showToast('일과가 수정되었습니다.', 'success');
      }
    } catch (err) {
      console.warn('Firestore 일과 저장 실패 (로컬로 임시 저장):', err);
      showToast('서버 저장 실패: 로컬 세션에 임시로 저장되었습니다.', 'info');
    }
  } else {
    showToast('로컬 세션에 임시로 저장되었습니다.', 'info');
  }

  // Always update local memory fallback so it updates the UI immediately
  if (isNew) {
    state.tasks.push(taskData);
  } else {
    const idx = state.tasks.findIndex(t => t.id === id);
    if (idx !== -1) {
      state.tasks[idx] = taskData;
    }
  }
  
  document.getElementById('task-modal').classList.add('hidden');
  renderApp();
}

// Category Creation (Firestore)
async function handleCategoryFormSubmit(e) {
  e.preventDefault();
  if (!state.user) return;

  const name = 'cat_' + Date.now();
  const label = document.getElementById('cat-name-input').value.trim();
  
  const colorInput = document.querySelector('input[name="cat_color"]:checked');
  const iconInput = document.querySelector('input[name="cat_icon"]:checked');
  const color = colorInput ? colorInput.value : '#ef4444';
  const icon = iconInput ? iconInput.value : 'star';

  const catData = { id: name, name, label, icon, color };

  if (db) {
    try {
      const catDocRef = doc(db, 'users', state.user.uid, 'categories', name);
      await setDoc(catDocRef, catData);
      showToast('새 카테고리가 추가되었습니다.', 'success');
    } catch (err) {
      console.warn('Firestore 카테고리 저장 실패 (로컬로 임시 저장):', err);
      showToast('서버 저장 실패: 로컬 세션에 임시로 추가되었습니다.', 'info');
    }
  } else {
    showToast('로컬 세션에 임시로 추가되었습니다.', 'info');
  }

  // Always update local memory fallback so it works immediately
  CATEGORIES[name] = { label, icon, color };
  if (!state.customCategories.some(c => c.name === name)) {
    state.customCategories.push(catData);
  }
  
  document.getElementById('category-modal').classList.add('hidden');
  renderCategoryPills();
  updateCategorySelectGrid();
}

// Auth Actions (Firebase Auth Integration)
async function handleAuthSubmit(e) {
  e.preventDefault();
  if (!isConfigured) return;

  const email = document.getElementById('auth-email').value.trim();
  const password = document.getElementById('auth-password').value.trim();
  const isRegister = state.authMode === 'register';

  const loader = document.getElementById('loading-screen');
  if (loader) {
    loader.classList.remove('hidden');
    loader.querySelector('.loading-text').textContent = isRegister ? '회원가입 처리 중...' : '로그인 확인 중...';
  }

  try {
    if (isRegister) {
      const confirmPassword = document.getElementById('auth-confirm-password').value.trim();
      if (password !== confirmPassword) {
        if (loader) loader.classList.add('hidden');
        showToast('비밀번호가 일치하지 않습니다.', 'danger');
        return;
      }
      if (password.length < 6) {
        if (loader) loader.classList.add('hidden');
        showToast('비밀번호는 최소 6자 이상이어야 합니다.', 'danger');
        return;
      }
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      
      // Save initial metadata for custom registration tracking
      const userDocRef = doc(db, 'registered_users', credential.user.uid);
      await setDoc(userDocRef, {
        uid: credential.user.uid,
        email: email,
        joinedAt: Date.now(),
        role: email === 'admin@dayflow.com' ? 'admin' : 'user',
        status: 'active'
      });

      // Set welcome flag
      sessionStorage.setItem('just_signed_up', 'true');
      showToast('회원가입 완료! 자동 로그인 되었습니다.', 'success');
    } else {
      await signInWithEmailAndPassword(auth, email, password);
      showToast('성공적으로 로그인 되었습니다.', 'success');
    }
  } catch (err) {
    if (loader) loader.classList.add('hidden');
    let readableError = '인증 실패: ' + err.message;
    if (err.code === 'auth/email-already-in-use') {
      readableError = '이미 가입된 이메일 주소입니다.';
    } else if (err.code === 'auth/weak-password') {
      readableError = '비밀번호는 최소 6자 이상이어야 합니다.';
    } else if (err.code === 'auth/invalid-email') {
      readableError = '유효하지 않은 이메일 형식입니다.';
    } else if (err.code === 'auth/wrong-password' || err.code === 'auth/user-not-found' || err.code === 'auth/invalid-credential') {
      readableError = '이메일 또는 비밀번호가 올바르지 않습니다.';
    }
    showToast(readableError, 'danger');
  }
}

async function handleLogout() {
  if (!isConfigured) return;
  const loader = document.getElementById('loading-screen');
  if (loader) {
    loader.classList.remove('hidden');
    loader.querySelector('.loading-text').textContent = '로그아웃 중...';
  }
  try {
    await signOut(auth);
    showToast('성공적으로 로그아웃 되었습니다.');
  } catch (err) {
    if (loader) loader.classList.add('hidden');
    showToast('로그아웃 실패: ' + err.message, 'danger');
  }
}

// --- Admin Dashboard Logic ---
async function renderAdminUsers() {
  if (!db || !state.user || state.user.role !== 'admin') return;

  const userListBody = document.getElementById('admin-user-list-body');
  userListBody.innerHTML = '<tr><td colspan="5" style="text-align: center;">가입자 정보 불러오는 중...</td></tr>';

  try {
    const querySnapshot = await getDocs(collection(db, 'registered_users'));
    userListBody.innerHTML = '';
    
    let count = 0;
    querySnapshot.forEach((docSnap) => {
      const u = docSnap.data();
      count++;

      const dateStr = new Date(u.joinedAt).toLocaleString('ko-KR', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });

      const roleBadge = u.role === 'admin' 
        ? '<span class="admin-badge role-admin">관리자</span>' 
        : '<span class="admin-badge role-user">일반</span>';

      const statusBadge = u.status === 'blocked'
        ? '<span class="admin-badge status-blocked">차단됨</span>'
        : '<span class="admin-badge status-active">활성</span>';

      const isSelf = u.uid === state.user.uid;

      // Action buttons
      let actionButtons = '';
      if (!isSelf) {
        const toggleBlockLabel = u.status === 'blocked' ? '차단 해제' : '정지';
        const toggleBlockClass = u.status === 'blocked' ? 'btn-unblock' : 'btn-block';
        actionButtons = `
          <button class="admin-btn ${toggleBlockClass}" data-uid="${u.uid}" data-action="toggle-block">${toggleBlockLabel}</button>
          <button class="admin-btn btn-danger" data-uid="${u.uid}" data-action="clear-data">데이터 초기화</button>
        `;
      } else {
        actionButtons = `<span style="font-size: 0.8rem; color: var(--text-muted);">본인 계정</span>`;
      }

      const row = document.createElement('tr');
      row.innerHTML = `
        <td style="font-weight: 600;">${escapeHtml(u.email)}</td>
        <td>${dateStr}</td>
        <td>${roleBadge}</td>
        <td>${statusBadge}</td>
        <td>
          <div class="admin-action-group">
            ${actionButtons}
          </div>
        </td>
      `;
      userListBody.appendChild(row);
    });

    document.getElementById('admin-total-users').textContent = count;

    // Attach listeners dynamically
    userListBody.querySelectorAll('.admin-btn').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const uid = e.target.dataset.uid;
        const action = e.target.dataset.action;
        if (action === 'toggle-block') {
          await toggleUserBlock(uid);
        } else if (action === 'clear-data') {
          await clearUserData(uid);
        }
      });
    });

  } catch (err) {
    showToast('회원 목록 불러오기 실패: ' + err.message, 'danger');
  }
}

async function toggleUserBlock(uid) {
  if (!db || !state.user || state.user.role !== 'admin') return;
  try {
    const userDocRef = doc(db, 'registered_users', uid);
    const snap = await getDoc(userDocRef);
    if (!snap.exists()) return;

    const currentStatus = snap.data().status || 'active';
    const newStatus = currentStatus === 'blocked' ? 'active' : 'blocked';
    
    await setDoc(userDocRef, { status: newStatus }, { merge: true });
    showToast(newStatus === 'blocked' ? '사용자를 정지(차단)했습니다.' : '사용자 차단을 해제했습니다.', 'success');
    await renderAdminUsers();
  } catch (err) {
    showToast('상태 정지 실패: ' + err.message, 'danger');
  }
}

async function clearUserData(uid) {
  if (!confirm('이 사용자가 작성한 모든 일과와 카테고리 데이터를 완전히 삭제하시겠습니까? (회원 계정 자체는 정지되지 않습니다)')) return;
  if (!db || !state.user || state.user.role !== 'admin') return;

  try {
    // 1. Delete tasks
    const tasksSnapshot = await getDocs(collection(db, 'users', uid, 'tasks'));
    const batch = writeBatch(db);
    tasksSnapshot.forEach((docSnap) => {
      batch.delete(docSnap.ref);
    });

    // 2. Delete custom categories
    const catsSnapshot = await getDocs(collection(db, 'users', uid, 'categories'));
    catsSnapshot.forEach((docSnap) => {
      batch.delete(docSnap.ref);
    });

    await batch.commit();
    showToast('사용자 데이터 초기화가 완료되었습니다.', 'success');
  } catch (err) {
    showToast('데이터 초기화 실패: ' + err.message, 'danger');
  }
}

function updateCalculatedDurationHint() {
  const mins = calculateDurationMinutes(document.getElementById('task-start-time').value, document.getElementById('task-end-time').value);
  document.getElementById('duration-calculated-text').textContent = `예상 소요 시간: ${formatMinutesToText(mins)}`;
}

function updateCategoryChipSelection() {
  document.querySelectorAll('.cat-option').forEach(opt => {
    const radio = opt.querySelector('input[type="radio"]');
    if (radio && radio.checked) {
      opt.style.transform = 'translateY(-2px)';
      opt.style.opacity = '1';
    } else {
      opt.style.transform = 'none';
      opt.style.opacity = '0.6';
    }
  });
}

// --- Event Listeners Setup ---
function setupEventListeners() {
  // Navigation
  document.getElementById('prev-date-btn').addEventListener('click', () => shiftDateByDays(-1));
  document.getElementById('next-date-btn').addEventListener('click', () => shiftDateByDays(1));
  document.getElementById('today-jump-btn').addEventListener('click', () => {
    state.currentDate = getTodayDateString();
    if (state.user) { fetchTasks().then(renderApp); } else { renderDateHeader(); }
  });
  document.getElementById('date-picker-input').addEventListener('change', (e) => {
    if (e.target.value) {
      state.currentDate = e.target.value;
      if (state.user) { fetchTasks().then(renderApp); } else { renderDateHeader(); }
    }
  });

  // Theme Toggle
  document.getElementById('theme-toggle-btn').addEventListener('click', toggleTheme);

  // Logout Actions
  document.getElementById('logout-btn').addEventListener('click', handleLogout);

  // Landing Page Mode Toggle via Tab Buttons (Login vs Register)
  const tabLogin = document.getElementById('auth-tab-login');
  const tabRegister = document.getElementById('auth-tab-register');
  const authCardTitle = document.getElementById('auth-card-title');
  const authCardSubtitle = document.getElementById('auth-card-subtitle');
  const authSubmitBtn = document.getElementById('auth-submit-btn');

  if (tabLogin && tabRegister) {
    const authConfirmGroup = document.getElementById('auth-confirm-group');
    const authConfirmInput = document.getElementById('auth-confirm-password');

    tabLogin.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('auth-form').reset();
      state.authMode = 'login';
      
      tabLogin.classList.add('active');
      tabRegister.classList.remove('active');
      
      authCardTitle.textContent = '로그인';
      authCardSubtitle.textContent = '나만의 스마트한 하루 일과 플래너';
      authSubmitBtn.textContent = '로그인';
      
      authConfirmGroup.classList.add('hidden');
      authConfirmInput.removeAttribute('required');
    });

    tabRegister.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('auth-form').reset();
      state.authMode = 'register';
      
      tabRegister.classList.add('active');
      tabLogin.classList.remove('active');
      
      authCardTitle.textContent = '회원가입';
      authCardSubtitle.textContent = '간단한 정보 입력으로 플래너를 시작하세요';
      authSubmitBtn.textContent = '회원가입';
      
      authConfirmGroup.classList.remove('hidden');
      authConfirmInput.setAttribute('required', 'true');
    });
  }

  document.getElementById('auth-form').addEventListener('submit', handleAuthSubmit);

  // Category Modal
  document.getElementById('category-form').addEventListener('submit', handleCategoryFormSubmit);

  // Task Modal
  document.getElementById('open-add-modal-btn').addEventListener('click', openAddTaskModal);
  document.getElementById('task-form').addEventListener('submit', handleTaskFormSubmit);
  document.getElementById('task-start-time').addEventListener('change', updateCalculatedDurationHint);
  document.getElementById('task-end-time').addEventListener('change', updateCalculatedDurationHint);

  // Admin View Switching Listener
  const adminPanelBtn = document.getElementById('admin-panel-btn');
  const adminBackBtn = document.getElementById('admin-back-btn');
  const adminPanel = document.getElementById('admin-panel');
  const appLayout = document.getElementById('app');

  if (adminPanelBtn) {
    adminPanelBtn.addEventListener('click', () => {
      appLayout.classList.add('hidden');
      adminPanel.classList.remove('hidden');
      renderAdminUsers();
    });
  }

  if (adminBackBtn) {
    adminBackBtn.addEventListener('click', () => {
      adminPanel.classList.add('hidden');
      appLayout.classList.remove('hidden');
      renderApp();
    });
  }

  // Close modals
  document.querySelectorAll('.modal-close, .secondary-btn').forEach(btn => {
    if (btn.id === 'modal-cancel-btn' || btn.id === 'category-cancel-btn' || btn.classList.contains('modal-close')) {
       btn.addEventListener('click', (e) => {
         e.target.closest('.modal-overlay').classList.add('hidden');
       });
    }
  });

  // Modal Backdrop dismiss
  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) overlay.classList.add('hidden');
    });
  });

  // Search Input
  const searchInput = document.getElementById('task-search-input');
  const searchClear = document.getElementById('search-clear-btn');
  searchInput.addEventListener('input', (e) => {
    state.searchQuery = e.target.value.trim();
    searchClear.classList.toggle('hidden', !state.searchQuery);
    renderTaskList();
    if (window.lucide) window.lucide.createIcons();
  });
  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    state.searchQuery = '';
    searchClear.classList.add('hidden');
    renderTaskList();
    if (window.lucide) window.lucide.createIcons();
  });

  document.getElementById('clear-all-tasks-btn').addEventListener('click', clearAllTasksForDate);
  
  document.getElementById('load-sample-btn').addEventListener('click', () => {
    showToast('샘플 채우기는 이메일 로그인 모드에서 지원하지 않습니다.', 'info');
  });

  // Email Domain Select Pills Listener
  const emailInput = document.getElementById('auth-email');
  const domainWrapper = document.getElementById('email-domains-wrapper');
  if (domainWrapper && emailInput) {
    domainWrapper.addEventListener('click', (e) => {
      const btn = e.target.closest('.domain-pill');
      if (!btn) return;
      e.preventDefault();
      
      const domain = btn.dataset.domain;
      const currentVal = emailInput.value.trim();
      const atIndex = currentVal.indexOf('@');
      
      if (atIndex === -1) {
        emailInput.value = currentVal + '@' + domain;
      } else {
        emailInput.value = currentVal.substring(0, atIndex) + '@' + domain;
      }
      emailInput.focus();
    });
  }

  // Welcome Banner Close Listener
  const closeBannerBtn = document.getElementById('close-welcome-banner-btn');
  if (closeBannerBtn) {
    closeBannerBtn.addEventListener('click', () => {
      const welcomeBanner = document.getElementById('signup-welcome-banner');
      if (welcomeBanner) welcomeBanner.classList.add('hidden');
    });
  }
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  const icons = { success: 'check-circle-2', danger: 'alert-circle', info: 'info' };
  toast.innerHTML = `<i data-lucide="${icons[type] || 'info'}"></i><span>${escapeHtml(message)}</span>`;
  container.appendChild(toast);
  if (window.lucide) window.lucide.createIcons();
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    setTimeout(() => toast.remove(), 300);
  }, 2800);
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
