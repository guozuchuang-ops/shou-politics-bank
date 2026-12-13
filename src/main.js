import './styles.css';
import { icons } from './icons.js';
import {
  loadManifest,
  loadSubject,
  loadSubjects,
  getSubjectMeta,
  shuffleArray,
  buildWeightedExam,
  checkAnswer,
  TYPE_LABELS,
  OPTION_LETTERS,
} from './data.js';
import {
  getState,
  qKey,
  recordAnswer,
  toggleFavorite,
  isFavorite,
  removeWrong,
  clearWrong,
  clearFavorites,
  clearSubjectProgress,
  setLastPos,
  setLastSession,
  setPref,
  getTheme,
  toggleTheme,
  getFontSize,
  cycleFontSize,
  getGlobalStats,
  getSubjectStats,
  exportSyncCode,
  exportJsonString,
  importSyncData,
} from './storage.js';

const root = document.getElementById('app');

let manifest = null;
let toastTimer = null;

// App view state
const ui = {
  view: 'home', // 'home' | 'practice' | 'exam' | 'wrong' | 'favorites'
  defaultStudyMode: 'quiz', // 'quiz' | 'memorize'
  // Practice state
  practice: {
    sourceType: 'subject', // 'subject' | 'exam' | 'wrong' | 'favorites'
    subjectCode: 'Marx',
    title: '',
    rawQuestions: [],
    questions: [],
    index: 0,
    typeFilter: 'all',
    orderMode: 'seq', // 'seq' | 'random'
    studyMode: 'quiz', // 'quiz' | 'memorize'
    highFreqOnly: false,
    searchQuery: '',
    // Per-session answers: key -> { selected: string, submitted: boolean, ok: boolean, revealed?: boolean }
    sessionAns: {},
    sheetOpen: false,
    examFinished: false,
  },
  // Weighted exam builder state
  examConfig: {
    weights: {},
    types: ['singleChoice', 'multipleChoice', 'rightWrong', 'fillingBlank'],
    totalCount: 50,
    prioritizeWeak: true,
    highFreqOnly: false,
  },
  // Collection filter state (for wrong & favorites)
  colFilter: {
    subject: 'all',
    query: '',
  },
  // Modal state
  modal: null, // null | 'sync'
  syncCodeCache: '',
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const old = document.querySelector('.toast');
  if (old) old.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 2200);
}

// ---------- Navigation & Data Prep ----------

async function openSubjectPractice(code, resume = true, forceMode = null) {
  const meta = getSubjectMeta(code);
  const raw = await loadSubject(code);
  const st = getState();
  ui.view = 'practice';
  ui.practice = {
    sourceType: 'subject',
    subjectCode: code,
    title: meta.shortName,
    rawQuestions: raw,
    questions: raw.slice(),
    index: resume ? Math.min(st.lastPos[code] || 0, Math.max(0, raw.length - 1)) : 0,
    typeFilter: 'all',
    orderMode: 'seq',
    studyMode: forceMode || ui.defaultStudyMode || 'quiz',
    highFreqOnly: false,
    searchQuery: '',
    sessionAns: {},
    sheetOpen: false,
    examFinished: false,
  };
  setLastSession({ type: 'subject', subjectCode: code, title: meta.shortName });
  render();
}

function applyPracticeFilters(resetIndex = true) {
  const p = ui.practice;
  let list = p.rawQuestions.slice();
  if (p.typeFilter !== 'all') {
    list = list.filter((q) => q.type === p.typeFilter);
  }
  if (p.highFreqOnly) {
    list = list.filter((q) => q.highFreq);
  }
  if (p.searchQuery.trim()) {
    const kw = p.searchQuery.trim().toLowerCase();
    list = list.filter(
      (q) =>
        q.stem.toLowerCase().includes(kw) ||
        (q.options || []).some((o) => o.toLowerCase().includes(kw)) ||
        String(q.answer).toLowerCase().includes(kw)
    );
  }
  if (p.orderMode === 'random') {
    list = shuffleArray(list);
  }
  p.questions = list;
  if (resetIndex) {
    p.index = 0;
  } else {
    p.index = Math.min(p.index, Math.max(0, list.length - 1));
  }
}

async function openCollectionPractice(mode) {
  const st = getState();
  const map = mode === 'wrong' ? st.wrong : st.favorites;
  const keys = Object.keys(map);
  if (!keys.length) {
    showToast(mode === 'wrong' ? '错题本暂无题目' : '收藏夹暂无题目');
    return;
  }
  const codes = [...new Set(keys.map((k) => k.split(':')[0]))];
  const all = await loadSubjects(codes);
  const keySet = new Set(keys);
  let filtered = all.filter((q) => keySet.has(qKey(q.subject, q.id)));
  if (ui.colFilter.subject !== 'all') {
    filtered = filtered.filter((q) => q.subject === ui.colFilter.subject);
  }
  if (!filtered.length) {
    showToast('当前筛选条件下没有题目');
    return;
  }
  ui.view = 'practice';
  ui.practice = {
    sourceType: mode,
    subjectCode: 'MIX',
    title: mode === 'wrong' ? '错题专项练习' : '收藏专项练习',
    rawQuestions: filtered,
    questions: filtered.slice(),
    index: 0,
    typeFilter: 'all',
    orderMode: 'seq',
    studyMode: 'quiz',
    highFreqOnly: false,
    searchQuery: '',
    sessionAns: {},
    sheetOpen: false,
    examFinished: false,
  };
  render();
}

async function startWeightedExam() {
  const cfg = ui.examConfig;
  if (!cfg.types.length) {
    showToast('请至少选择一种题型');
    return;
  }
  const st = getState();
  const qs = await buildWeightedExam({
    weights: cfg.weights,
    types: cfg.types,
    totalCount: cfg.totalCount,
    prioritizeWeak: cfg.prioritizeWeak,
    highFreqOnly: cfg.highFreqOnly,
    wrongMap: st.wrong,
    answeredMap: st.answered,
  });
  if (!qs.length) {
    showToast('没有符合条件的题目，请调整科目或题型');
    return;
  }
  ui.view = 'practice';
  ui.practice = {
    sourceType: 'exam',
    subjectCode: 'EXAM',
    title: `自由组卷 (${qs.length}题)`,
    rawQuestions: qs,
    questions: qs,
    index: 0,
    typeFilter: 'all',
    orderMode: 'seq',
    studyMode: 'quiz',
    highFreqOnly: false,
    searchQuery: '',
    sessionAns: {},
    sheetOpen: false,
    examFinished: false,
  };
  render();
}

// ---------- Rendering ----------

function renderTopbar() {
  const stats = getGlobalStats();
  const isDark = getTheme() === 'dark';
  const fontLabel = { sm: '小', md: '中', lg: '大' }[getFontSize()] || '中';

  return `
    <header class="topbar">
      <div class="topbar-inner">
        <button class="brand" data-nav="home" aria-label="返回首页">
          <span class="brand-mark">${icons.book}</span>
          <span>海大思政题库</span>
          <span class="brand-sub">极速本地版</span>
        </button>

        <nav class="nav-links" aria-label="主导航">
          <button class="nav-btn ${ui.view === 'home' ? 'active' : ''}" data-nav="home">
            ${icons.book}
            <span class="nav-text">题库</span>
          </button>
          <button class="nav-btn ${ui.view === 'exam' ? 'active' : ''}" data-nav="exam">
            ${icons.shuffle}
            <span class="nav-text">自由组卷</span>
          </button>
          <button class="nav-btn ${ui.view === 'wrong' ? 'active' : ''}" data-nav="wrong">
            ${icons.alert}
            <span class="nav-text">错题本</span>
            ${stats.wrongCount ? `<span class="badge badge-err">${stats.wrongCount}</span>` : ''}
          </button>
          <button class="nav-btn ${ui.view === 'favorites' ? 'active' : ''}" data-nav="favorites">
            ${icons.star}
            <span class="nav-text">收藏夹</span>
            ${stats.favCount ? `<span class="badge badge-warn">${stats.favCount}</span>` : ''}
          </button>
        </nav>

        <div class="topbar-actions">
          <button class="icon-btn" data-action="font" title="切换字号（当前：${fontLabel}）" aria-label="切换字号">
            ${icons.type}
          </button>
          <button class="icon-btn" data-action="open-sync" title="同步码备份 / 恢复" aria-label="同步码备份与恢复">
            ${icons.sync}
          </button>
          <button class="icon-btn" data-action="theme" title="${isDark ? '切换日间模式' : '切换夜间模式'}" aria-label="切换明暗主题">
            ${isDark ? icons.sun : icons.moon}
          </button>
        </div>
      </div>
    </header>
  `;
}

function renderHome() {
  const stats = getGlobalStats();
  const st = getState();
  const last = st.lastSession;

  const cards = manifest.subjects
    .map((s) => {
      const ss = getSubjectStats(s.code);
      const pct = s.total ? Math.min(100, Math.round((ss.answered / s.total) * 100)) : 0;
      return `
        <button class="subject-card" data-open-subject="${s.code}">
          <div class="subject-card-top">
            <span class="subject-short">${esc(s.shortName)}</span>
            <span class="subject-count num">${s.total} 题</span>
          </div>
          <div class="subject-full">${esc(s.fullName)}</div>
          <div class="progress-track">
            <div class="progress-fill" style="width:${pct}%"></div>
          </div>
          <div class="subject-foot num">
            <span>已刷 ${ss.answered} · ${pct}%</span>
            ${ss.wrong ? `<span class="subject-wrong-tag">${ss.wrong} 错题</span>` : `<span>高频 ${s.highFreqCount}</span>`}
          </div>
        </button>
      `;
    })
    .join('');

  return `
    <main class="container">
      <section class="hero-strip">
        <div>
          <h1 class="hero-title">上海海洋大学思政复习题库</h1>
          <p class="hero-desc">全量 9 科 ${manifest.totalQuestions.toLocaleString()} 题静态本地化，零服务器延迟，专注刷题与考前冲刺。</p>
        </div>
        <div class="hero-cta-group">
          ${
            last && last.type === 'subject'
              ? `<button class="btn btn-secondary" data-open-subject="${esc(last.subjectCode)}">${icons.play} 继续「${esc(last.title)}」</button>`
              : ''
          }
          <button class="btn btn-primary" data-nav="exam">${icons.shuffle} 自由选科组卷</button>
        </div>
      </section>

      <section class="kpi-strip num">
        <div class="kpi-card">
          <div class="kpi-label">题库总量</div>
          <div class="kpi-value">${manifest.totalQuestions.toLocaleString()}</div>
          <div class="kpi-sub">9 个思政科目 · 4 种题型</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">累计已做</div>
          <div class="kpi-value">${stats.answeredCount.toLocaleString()}</div>
          <div class="kpi-sub">覆盖 ${Math.round((stats.answeredCount / Math.max(1, manifest.totalQuestions)) * 100)}%</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">总体正确率</div>
          <div class="kpi-value">${stats.answeredCount ? stats.accuracy + '%' : '—'}</div>
          <div class="kpi-sub">答对 ${stats.correctCount} 题</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">待攻克错题</div>
          <div class="kpi-value">${stats.wrongCount}</div>
          <div class="kpi-sub">收藏 ${stats.favCount} 题</div>
        </div>
      </section>

      <div class="section-head" style="flex-wrap:wrap;gap:10px">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
          <h2 class="section-title">选择科目开始练习</h2>
          <div class="mode-switch" role="group" aria-label="默认学习模式">
            <button class="mode-switch-btn ${ui.defaultStudyMode === 'quiz' ? 'active' : ''}" data-default-mode="quiz">
              ${icons.check} 答题模式
            </button>
            <button class="mode-switch-btn ${ui.defaultStudyMode === 'memorize' ? 'active' : ''}" data-default-mode="memorize">
              ${icons.eye} 背题模式（直接看答案）
            </button>
          </div>
        </div>
        <span style="font-size:0.8rem;color:var(--text-muted)">数据更新于 ${esc((manifest.updated || '').slice(0, 10))}</span>
      </div>

      <section class="subject-grid">${cards}</section>
    </main>
  `;
}

function renderPractice() {
  const p = ui.practice;
  const st = getState();
  const q = p.questions[p.index];

  const isSubject = p.sourceType === 'subject';
  const isExam = p.sourceType === 'exam';

  const typePills = isSubject
    ? ['all', 'singleChoice', 'multipleChoice', 'rightWrong', 'fillingBlank']
        .map(
          (t) => `
          <button class="pill ${p.typeFilter === t ? 'active' : ''}" data-p-type="${t}">
            ${TYPE_LABELS[t]}
          </button>`
        )
        .join('')
    : '';

  const controls = `
    <div class="practice-bar">
      <div class="practice-bar-left">
        <button class="btn btn-ghost btn-sm" data-nav="${p.sourceType === 'wrong' ? 'wrong' : p.sourceType === 'favorites' ? 'favorites' : 'home'}">
          ${icons.arrowLeft} 返回
        </button>
        <span class="practice-title">${esc(p.title)}</span>
        <span class="badge num">${p.questions.length ? p.index + 1 : 0} / ${p.questions.length}</span>
      </div>

      <div class="practice-bar-left">
        <div class="mode-switch" role="group" aria-label="学习模式切换">
          <button class="mode-switch-btn ${p.studyMode === 'quiz' ? 'active' : ''}" data-p-mode="quiz">
            ${icons.check} 答题模式
          </button>
          <button class="mode-switch-btn ${p.studyMode === 'memorize' ? 'active' : ''}" data-p-mode="memorize">
            ${icons.eye} 背题模式
          </button>
        </div>
        ${
          !isExam
            ? `<button class="pill ${p.orderMode === 'random' ? 'active' : ''}" data-p-action="toggle-order">
                ${icons.shuffle} ${p.orderMode === 'random' ? '随机顺序' : '顺序练习'}
              </button>`
            : ''
        }
        ${
          isSubject
            ? `<button class="pill ${p.highFreqOnly ? 'active-warn' : ''}" data-p-action="toggle-hot">
                ${icons.flame} 仅高频
              </button>`
            : ''
        }
        <button class="btn btn-secondary btn-sm" data-p-action="toggle-sheet">
          ${icons.grid} 答题卡
        </button>
      </div>
    </div>
  `;

  const subToolbar = isSubject
    ? `
      <div class="pill-bar">
        ${typePills}
        <div class="search-wrap" style="margin-left:auto;max-width:220px;min-width:150px">
          ${icons.search}
          <input class="search-input" id="practice-search" type="search" placeholder="搜索题干关键词..." value="${esc(p.searchQuery)}" />
        </div>
      </div>
    `
    : '';

  if (!q) {
    return `
      <main class="container-narrow">
        ${controls}
        ${subToolbar}
        <div class="empty-box">
          <p style="margin:0 0 12px">当前筛选条件下没有匹配题目。</p>
          <button class="btn btn-secondary btn-sm" data-p-action="reset-filter">重置筛选</button>
        </div>
      </main>
    `;
  }

  const key = qKey(q.subject, q.id);
  const sAns = p.sessionAns[key] || { selected: '', submitted: false, ok: false, revealed: false };
  const fav = isFavorite(q.subject, q.id);
  const showAnswer = p.studyMode === 'memorize' || sAns.submitted || sAns.revealed;
  const subMeta = getSubjectMeta(q.subject);

  // Build answer interaction area
  let interactionHtml = '';
  if (q.type === 'singleChoice' || q.type === 'multipleChoice') {
    const selectedSet = new Set(sAns.selected.split('').filter(Boolean));
    const answerSet = new Set(String(q.answer).toUpperCase().split(''));
    const opts = (q.options || [])
      .map((opt, idx) => {
        const letter = OPTION_LETTERS[idx] || String(idx + 1);
        let cls = 'opt-item';
        if (showAnswer) {
          if (answerSet.has(letter)) cls += ' correct';
          else if (sAns.submitted && selectedSet.has(letter)) cls += ' wrong';
        } else if (selectedSet.has(letter)) {
          cls += ' selected';
        }
        return `
          <button class="${cls}" data-opt="${letter}" ${showAnswer && p.studyMode === 'quiz' ? 'disabled' : ''}>
            <span class="opt-key">${letter}</span>
            <span class="opt-text">${esc(opt)}</span>
          </button>
        `;
      })
      .join('');

    interactionHtml = `
      <div class="opt-list">${opts}</div>
      ${
        q.type === 'multipleChoice' && !showAnswer
          ? `<div style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn btn-primary" data-p-action="submit-mc" ${!sAns.selected ? 'disabled style="opacity:0.5;cursor:not-allowed"' : ''}>
                ${icons.check} 提交多选答案
              </button>
              <button class="btn btn-secondary" data-p-action="reveal-answer">
                ${icons.eye} 查看答案
              </button>
            </div>`
          : ''
      }
    `;
  } else if (q.type === 'rightWrong') {
    const choices = ['正确', '错误'];
    const opts = choices
      .map((label, idx) => {
        let cls = 'opt-item';
        if (showAnswer) {
          if (q.answer === label) cls += ' correct';
          else if (sAns.submitted && sAns.selected === label) cls += ' wrong';
        } else if (sAns.selected === label) {
          cls += ' selected';
        }
        return `
          <button class="${cls}" data-opt="${label}" ${showAnswer && p.studyMode === 'quiz' ? 'disabled' : ''}>
            <span class="opt-key">${idx === 0 ? 'A' : 'B'}</span>
            <span class="opt-text">${label}</span>
          </button>
        `;
      })
      .join('');
    interactionHtml = `<div class="opt-list">${opts}</div>`;
  } else if (q.type === 'fillingBlank') {
    interactionHtml = `
      <div class="blank-box">
        <input class="text-input" id="blank-input" type="text" placeholder="输入填空答案，按 Enter 提交" value="${esc(sAns.selected)}" ${showAnswer ? 'disabled' : ''} />
        ${
          !showAnswer
            ? `<button class="btn btn-primary" data-p-action="submit-blank">提交</button>
               <button class="btn btn-secondary" data-p-action="reveal-answer">${icons.eye} 查看答案</button>`
            : ''
        }
      </div>
    `;
  }

  let feedbackHtml = '';
  if (showAnswer) {
    if (p.studyMode === 'memorize') {
      feedbackHtml = `
        <div class="feedback feedback-info">
          <div><strong>参考答案：</strong>${esc(q.answer)}</div>
          <span style="font-size:0.78rem;opacity:0.8">背题模式 · 不判错</span>
        </div>
      `;
    } else if (sAns.revealed && !sAns.submitted) {
      feedbackHtml = `
        <div class="feedback feedback-info">
          <div><strong>参考答案：</strong>${esc(q.answer)}</div>
          <span style="font-size:0.78rem;opacity:0.8">仅查看答案 · 未计入错题</span>
        </div>
      `;
    } else if (sAns.ok) {
      feedbackHtml = `
        <div class="feedback feedback-ok">
          <div><strong>回答正确</strong> · 标准答案：${esc(q.answer)}</div>
        </div>
      `;
    } else {
      feedbackHtml = `
        <div class="feedback feedback-err">
          <div><strong>回答有误</strong> · 你的作答：${esc(sAns.selected || '未作答')} · 正确答案：<strong>${esc(q.answer)}</strong></div>
        </div>
      `;
    }
  }

  // Exam summary card if finished
  let examSummaryHtml = '';
  if (isExam && p.examFinished) {
    const total = p.questions.length;
    let done = 0;
    let ok = 0;
    for (const item of p.questions) {
      const a = p.sessionAns[qKey(item.subject, item.id)];
      if (a?.submitted) {
        done++;
        if (a.ok) ok++;
      }
    }
    const score = total ? Math.round((ok / total) * 100) : 0;
    examSummaryHtml = `
      <div class="panel" style="margin-bottom:16px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px">
        <div>
          <div style="font-size:0.84rem;color:var(--text-muted)">本次模拟组卷成绩</div>
          <div style="font-size:1.6rem;font-weight:700" class="num">${score} 分 <span style="font-size:0.95rem;font-weight:500;color:var(--text-secondary)">（答对 ${ok} / ${total}，已作答 ${done}）</span></div>
        </div>
        <div style="display:flex;gap:8px">
          <button class="btn btn-secondary btn-sm" data-nav="wrong">查看错题本</button>
          <button class="btn btn-primary btn-sm" data-nav="exam">再来一套</button>
        </div>
      </div>
    `;
  }

  return `
    <main class="container-narrow">
      ${controls}
      ${subToolbar}
      ${examSummaryHtml}

      <article class="q-card">
        <div class="q-meta">
          <div class="q-tags">
            <span class="tag">${TYPE_LABELS[q.type] || q.type}</span>
            <span class="tag tag-muted">${esc(subMeta.shortName)}</span>
            ${q.highFreq ? `<span class="tag tag-hot">${icons.flame} 高频考点</span>` : ''}
          </div>
          <button class="fav-btn ${fav ? 'is-fav' : ''}" data-p-action="toggle-fav">
            ${fav ? icons.starFilled : icons.star}
            <span>${fav ? '已收藏' : '收藏'}</span>
          </button>
        </div>

        <h2 class="q-stem">${esc(q.stem)}</h2>

        ${interactionHtml}
        ${feedbackHtml}

        <div class="q-footer">
          <button class="btn btn-secondary" data-p-action="prev" ${p.index === 0 ? 'disabled style="opacity:0.45"' : ''}>
            ${icons.arrowLeft} 上一题
          </button>

          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
            ${
              p.studyMode === 'quiz' && !showAnswer && (q.type === 'singleChoice' || q.type === 'rightWrong')
                ? `<button class="btn btn-secondary btn-sm" data-p-action="reveal-answer">${icons.eye} 查看答案</button>`
                : ''
            }
            ${
              p.studyMode === 'quiz'
                ? `<label style="display:inline-flex;align-items:center;gap:6px;font-size:0.82rem;color:var(--text-secondary);cursor:pointer">
                    <input type="checkbox" id="pref-auto-next" ${st.prefs.autoNext ? 'checked' : ''} style="accent-color:var(--accent)" />
                    答对自动下一题
                  </label>`
                : ''
            }
          </div>

          ${
            p.index < p.questions.length - 1
              ? `<button class="btn btn-primary" data-p-action="next">下一题 ${icons.arrowRight}</button>`
              : isExam
                ? `<button class="btn btn-primary" data-p-action="finish-exam">${icons.check} 交卷评分</button>`
                : `<button class="btn btn-secondary" data-nav="home">完成本组</button>`
          }
        </div>
      </article>

      <div class="shortcut-hint">
        <div>
          快捷键：<span class="kbd">A-D</span> / <span class="kbd">1-4</span> 选答案 ·
          <span class="kbd">V</span> 查看答案 ·
          <span class="kbd">Enter</span> 提交/下一题 ·
          <span class="kbd">←</span> <span class="kbd">→</span> 切题 ·
          <span class="kbd">F</span> 收藏 ·
          <span class="kbd">M</span> 答题卡
        </div>
        ${
          isSubject
            ? `<button class="btn btn-ghost btn-sm" style="font-size:0.78rem;padding:4px 8px" data-p-action="reset-subject-progress">${icons.rotateCcw} 重置本科目进度</button>`
            : ''
        }
      </div>

      ${p.sheetOpen ? renderAnswerSheet() : ''}
    </main>
  `;
}

function renderAnswerSheet() {
  const p = ui.practice;
  const cells = p.questions
    .map((item, idx) => {
      const a = p.sessionAns[qKey(item.subject, item.id)];
      let cls = 'sheet-cell num';
      if (idx === p.index) cls += ' current';
      if (a?.submitted) cls += a.ok ? ' ok' : ' err';
      return `<button class="${cls}" data-jump="${idx}">${idx + 1}</button>`;
    })
    .join('');

  return `
    <div class="overlay" data-overlay="sheet">
      <div class="drawer">
        <div class="drawer-head">
          <strong>答题卡（共 ${p.questions.length} 题）</strong>
          <button class="icon-btn" data-p-action="toggle-sheet" aria-label="关闭答题卡">${icons.x}</button>
        </div>
        <div class="drawer-body">
          <div class="sheet-grid">${cells}</div>
        </div>
      </div>
    </div>
  `;
}

function renderExamBuilder() {
  const cfg = ui.examConfig;
  const totalWeight = Object.values(cfg.weights).reduce((s, v) => s + v, 0);

  const rows = manifest.subjects
    .map((s) => {
      const w = cfg.weights[s.code] ?? 0;
      const pct = totalWeight > 0 ? Math.round((w / totalWeight) * 100) : 0;
      return `
        <div class="weight-row">
          <label class="weight-label">
            <input type="checkbox" data-w-toggle="${s.code}" ${w > 0 ? 'checked' : ''} style="accent-color:var(--accent)" />
            <span>${esc(s.shortName)}</span>
          </label>
          <input class="range-input" type="range" min="0" max="10" step="1" value="${w}" data-w-range="${s.code}" />
          <span class="weight-pct num">${pct}%</span>
        </div>
      `;
    })
    .join('');

  const typeChecks = ['singleChoice', 'multipleChoice', 'rightWrong', 'fillingBlank']
    .map(
      (t) => `
      <label class="check-chip">
        <input type="checkbox" data-exam-type="${t}" ${cfg.types.includes(t) ? 'checked' : ''} />
        <span>${TYPE_LABELS[t]}</span>
      </label>
    `
    )
    .join('');

  return `
    <main class="container-narrow">
      <div class="section-head" style="margin-bottom:18px">
        <div>
          <h1 class="hero-title" style="font-size:1.4rem">自由选科权重组卷</h1>
          <p class="hero-desc">按复习重点调整各科占比，支持优先抽取错题与未做题进行薄弱强化。</p>
        </div>
        <button class="btn btn-secondary btn-sm" data-exam-action="equalize">一键均分权重</button>
      </div>

      <section class="panel">
        <div>${rows}</div>

        <div class="form-grid">
          <div>
            <span class="field-label">包含题型</span>
            <div class="check-row">${typeChecks}</div>
          </div>

          <div>
            <span class="field-label">题量设置</span>
            <div class="check-row">
              ${[20, 50, 100]
                .map(
                  (n) =>
                    `<button class="pill ${cfg.totalCount === n ? 'active' : ''}" data-exam-count="${n}">${n} 题</button>`
                )
                .join('')}
              <input class="text-input" id="exam-custom-count" type="number" min="5" max="500" value="${cfg.totalCount}" style="width:86px;padding:5px 9px;font-size:0.86rem" />
            </div>
          </div>
        </div>

        <div style="margin-top:18px;display:flex;flex-wrap:wrap;gap:16px;padding-top:16px;border-top:1px solid var(--border)">
          <label class="check-chip">
            <input type="checkbox" id="exam-weak" ${cfg.prioritizeWeak ? 'checked' : ''} />
            <span>薄弱题优先（错题 & 未做题加权抽取）</span>
          </label>
          <label class="check-chip">
            <input type="checkbox" id="exam-hot" ${cfg.highFreqOnly ? 'checked' : ''} />
            <span>仅抽高频考点</span>
          </label>
        </div>

        <div style="margin-top:22px;display:flex;justify-content:flex-end">
          <button class="btn btn-primary" data-exam-action="start">${icons.play} 生成模拟卷并开始</button>
        </div>
      </section>
    </main>
  `;
}

async function renderCollection(mode) {
  const st = getState();
  const map = mode === 'wrong' ? st.wrong : st.favorites;
  const keys = Object.keys(map);
  const title = mode === 'wrong' ? '错题本' : '收藏夹';

  let items = [];
  if (keys.length) {
    const codes = [...new Set(keys.map((k) => k.split(':')[0]))];
    const all = await loadSubjects(codes);
    const keySet = new Set(keys);
    items = all.filter((q) => keySet.has(qKey(q.subject, q.id)));
  }

  if (ui.colFilter.subject !== 'all') {
    items = items.filter((q) => q.subject === ui.colFilter.subject);
  }
  if (ui.colFilter.query.trim()) {
    const kw = ui.colFilter.query.trim().toLowerCase();
    items = items.filter(
      (q) =>
        q.stem.toLowerCase().includes(kw) ||
        String(q.answer).toLowerCase().includes(kw)
    );
  }

  const subjectPills = [
    `<button class="pill ${ui.colFilter.subject === 'all' ? 'active' : ''}" data-col-sub="all">全部科目</button>`,
    ...manifest.subjects.map(
      (s) =>
        `<button class="pill ${ui.colFilter.subject === s.code ? 'active' : ''}" data-col-sub="${s.code}">${esc(s.shortName)}</button>`
    ),
  ].join('');

  const listHtml = items.length
    ? items
        .slice(0, 120)
        .map((q) => {
          const meta = getSubjectMeta(q.subject);
          const wrongInfo = mode === 'wrong' ? st.wrong[qKey(q.subject, q.id)] : null;
          return `
            <article class="list-card">
              <div class="list-card-head">
                <div class="q-tags">
                  <span class="tag">${esc(meta.shortName)}</span>
                  <span class="tag tag-muted">${TYPE_LABELS[q.type]}</span>
                  ${wrongInfo ? `<span class="badge badge-err">错 ${wrongInfo.count} 次</span>` : ''}
                </div>
                <button class="btn btn-ghost btn-sm" data-col-remove="${esc(qKey(q.subject, q.id))}" data-col-mode="${mode}">
                  ${icons.trash} 移出
                </button>
              </div>
              <div class="list-card-stem">${esc(q.stem)}</div>
              ${
                q.options?.length
                  ? `<div style="font-size:0.85rem;color:var(--text-secondary);margin-bottom:6px">${q.options
                      .map((o, i) => `${OPTION_LETTERS[i]}. ${esc(o)}`)
                      .join(' &nbsp;·&nbsp; ')}</div>`
                  : ''
              }
              <div class="list-card-ans">正确答案：${esc(q.answer)}</div>
            </article>
          `;
        })
        .join('')
    : `<div class="empty-box">${keys.length ? '当前筛选条件下暂无题目。' : `${title}还是空的，刷题时会自动记录或收藏。`}</div>`;

  return `
    <main class="container-narrow">
      <div class="section-head" style="margin-bottom:14px">
        <div>
          <h1 class="hero-title" style="font-size:1.4rem">${title}</h1>
          <p class="hero-desc">共 ${items.length} 道题目${items.length > 120 ? '（列表展示前 120 题，专项练习包含全部）' : ''}。</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${
            items.length
              ? `<button class="btn btn-primary btn-sm" data-col-practice="${mode}">${icons.play} 专项刷题</button>`
              : ''
          }
          ${
            items.length
              ? `<button class="btn btn-danger btn-sm" data-col-clear="${mode}">${icons.trash} 清空当前</button>`
              : ''
          }
        </div>
      </div>

      ${
        mode === 'wrong'
          ? `<div style="margin-bottom:14px">
              <label class="check-chip" style="display:inline-flex">
                <input type="checkbox" id="pref-remove-wrong" ${st.prefs.removeWrongOnCorrect ? 'checked' : ''} />
                <span>重做答对后自动移出错题本</span>
              </label>
            </div>`
          : ''
      }

      <div class="pill-bar">${subjectPills}</div>

      <div class="list-toolbar">
        <div class="search-wrap" style="max-width:100%">
          ${icons.search}
          <input class="search-input" id="col-search" type="search" placeholder="搜索题干或答案..." value="${esc(ui.colFilter.query)}" />
        </div>
      </div>

      <div class="item-list">${listHtml}</div>
    </main>
  `;
}

function renderSyncModal() {
  if (ui.modal !== 'sync') return '';
  return `
    <div class="overlay overlay-center" data-overlay="modal">
      <div class="modal" role="dialog" aria-modal="true" aria-label="同步码备份与恢复">
        <div class="modal-head">
          <h2 class="modal-title">本地同步码备份 / 恢复</h2>
          <button class="icon-btn" data-action="close-modal" aria-label="关闭">${icons.x}</button>
        </div>
        <p style="margin:0 0 14px;font-size:0.86rem;color:var(--text-secondary)">
          所有刷题进度、错题与收藏仅保存在本地浏览器。换设备或清缓存前，可复制同步码或导出 JSON 备份；导入采用<strong>合并策略</strong>，不会覆盖现有记录。
        </p>

        <div style="margin-bottom:16px">
          <span class="field-label">1. 导出当前数据</span>
          <div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap">
            <button class="btn btn-primary btn-sm" data-sync="gen-copy">${icons.copy} 生成并复制同步码</button>
            <button class="btn btn-secondary btn-sm" data-sync="download-json">${icons.download} 导出 JSON 文件</button>
          </div>
          ${
            ui.syncCodeCache
              ? `<textarea class="textarea" readonly id="sync-export-box">${esc(ui.syncCodeCache)}</textarea>`
              : ''
          }
        </div>

        <div style="padding-top:14px;border-top:1px solid var(--border)">
          <span class="field-label">2. 粘贴同步码或 JSON 合并导入</span>
          <textarea class="textarea" id="sync-import-box" placeholder="粘贴 SPB1:... 同步码或 JSON 文本"></textarea>
          <div style="margin-top:10px;display:flex;justify-content:flex-end;gap:8px">
            <label class="btn btn-secondary btn-sm" style="cursor:pointer">
              ${icons.upload} 选择 JSON 文件
              <input type="file" accept=".json,application/json" id="sync-file-input" style="display:none" />
            </label>
            <button class="btn btn-primary btn-sm" data-sync="import">合并导入</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderMobileTabbar() {
  const stats = getGlobalStats();
  return `
    <nav class="mobile-tabbar" aria-label="底部导航">
      <button class="mobile-tab ${ui.view === 'home' || ui.view === 'practice' ? 'active' : ''}" data-nav="home">
        ${icons.book}
        <span>题库</span>
      </button>
      <button class="mobile-tab ${ui.view === 'exam' ? 'active' : ''}" data-nav="exam">
        ${icons.shuffle}
        <span>组卷</span>
      </button>
      <button class="mobile-tab ${ui.view === 'wrong' ? 'active' : ''}" data-nav="wrong">
        ${icons.alert}
        <span>错题</span>
        ${stats.wrongCount ? `<span class="mobile-tab-badge">${stats.wrongCount > 99 ? '99+' : stats.wrongCount}</span>` : ''}
      </button>
      <button class="mobile-tab ${ui.view === 'favorites' ? 'active' : ''}" data-nav="favorites">
        ${icons.star}
        <span>收藏</span>
        ${stats.favCount ? `<span class="mobile-tab-badge warn">${stats.favCount > 99 ? '99+' : stats.favCount}</span>` : ''}
      </button>
    </nav>
  `;
}

async function render() {
  let body = '';
  if (ui.view === 'home') body = renderHome();
  else if (ui.view === 'practice') body = renderPractice();
  else if (ui.view === 'exam') body = renderExamBuilder();
  else if (ui.view === 'wrong') body = await renderCollection('wrong');
  else if (ui.view === 'favorites') body = await renderCollection('favorites');

  root.innerHTML = renderTopbar() + body + renderMobileTabbar() + renderSyncModal();
  bindDynamicInputs();
}

// ---------- Practice Logic ----------

function submitCurrentAnswer(userAns) {
  const p = ui.practice;
  const q = p.questions[p.index];
  if (!q) return;
  const key = qKey(q.subject, q.id);
  const ok = checkAnswer(q, userAns);
  p.sessionAns[key] = { selected: userAns, submitted: true, ok };
  recordAnswer(q.subject, q.id, userAns, ok);
  if (p.sourceType === 'subject' && p.typeFilter === 'all' && p.orderMode === 'seq' && !p.highFreqOnly && !p.searchQuery) {
    setLastPos(p.subjectCode, p.index);
  }
  render();

  if (ok && getState().prefs.autoNext && p.index < p.questions.length - 1) {
    const curIdx = p.index;
    setTimeout(() => {
      if (ui.view === 'practice' && ui.practice.index === curIdx) {
        goNext();
      }
    }, 420);
  }
}

function goPrev() {
  if (ui.practice.index > 0) {
    ui.practice.index--;
    if (ui.practice.sourceType === 'subject' && ui.practice.typeFilter === 'all' && ui.practice.orderMode === 'seq') {
      setLastPos(ui.practice.subjectCode, ui.practice.index);
    }
    render();
  }
}

function goNext() {
  if (ui.practice.index < ui.practice.questions.length - 1) {
    ui.practice.index++;
    if (ui.practice.sourceType === 'subject' && ui.practice.typeFilter === 'all' && ui.practice.orderMode === 'seq') {
      setLastPos(ui.practice.subjectCode, ui.practice.index);
    }
    render();
  }
}

// ---------- Event Delegation ----------

function bindDynamicInputs() {
  const pSearch = document.getElementById('practice-search');
  if (pSearch) {
    pSearch.addEventListener('input', (e) => {
      ui.practice.searchQuery = e.target.value;
      applyPracticeFilters(true);
      render();
      const el = document.getElementById('practice-search');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }

  const colSearch = document.getElementById('col-search');
  if (colSearch) {
    colSearch.addEventListener('input', (e) => {
      ui.colFilter.query = e.target.value;
      render().then(() => {
        const el = document.getElementById('col-search');
        if (el) {
          el.focus();
          el.setSelectionRange(el.value.length, el.value.length);
        }
      });
    });
  }

  const blankInput = document.getElementById('blank-input');
  if (blankInput) {
    blankInput.addEventListener('input', (e) => {
      const q = ui.practice.questions[ui.practice.index];
      if (!q) return;
      const key = qKey(q.subject, q.id);
      ui.practice.sessionAns[key] = {
        ...(ui.practice.sessionAns[key] || { submitted: false, ok: false }),
        selected: e.target.value,
      };
    });
    blankInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitCurrentAnswer(blankInput.value);
      }
    });
  }

  const autoNextEl = document.getElementById('pref-auto-next');
  if (autoNextEl) {
    autoNextEl.addEventListener('change', (e) => setPref('autoNext', e.target.checked));
  }

  const rmWrongEl = document.getElementById('pref-remove-wrong');
  if (rmWrongEl) {
    rmWrongEl.addEventListener('change', (e) => setPref('removeWrongOnCorrect', e.target.checked));
  }

  // Exam builder inputs
  document.querySelectorAll('[data-w-range]').forEach((el) => {
    el.addEventListener('input', (e) => {
      ui.examConfig.weights[el.dataset.wRange] = Number(e.target.value);
      render();
    });
  });

  document.querySelectorAll('[data-w-toggle]').forEach((el) => {
    el.addEventListener('change', (e) => {
      ui.examConfig.weights[el.dataset.wToggle] = e.target.checked ? 5 : 0;
      render();
    });
  });

  document.querySelectorAll('[data-exam-type]').forEach((el) => {
    el.addEventListener('change', (e) => {
      const t = el.dataset.examType;
      if (e.target.checked) {
        if (!ui.examConfig.types.includes(t)) ui.examConfig.types.push(t);
      } else {
        ui.examConfig.types = ui.examConfig.types.filter((x) => x !== t);
      }
      render();
    });
  });

  const customCount = document.getElementById('exam-custom-count');
  if (customCount) {
    customCount.addEventListener('change', (e) => {
      ui.examConfig.totalCount = Math.max(5, Math.min(500, Number(e.target.value) || 50));
      render();
    });
  }

  const examWeak = document.getElementById('exam-weak');
  if (examWeak) {
    examWeak.addEventListener('change', (e) => {
      ui.examConfig.prioritizeWeak = e.target.checked;
    });
  }

  const examHot = document.getElementById('exam-hot');
  if (examHot) {
    examHot.addEventListener('change', (e) => {
      ui.examConfig.highFreqOnly = e.target.checked;
    });
  }

  const syncFile = document.getElementById('sync-file-input');
  if (syncFile) {
    syncFile.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const res = await importSyncData(text);
        showToast(`导入成功：新增记录 ${res.addedAnswered} / 错题 ${res.addedWrong} / 收藏 ${res.addedFav}`);
        ui.modal = null;
        render();
      } catch (err) {
        showToast(err.message || '导入失败');
      }
    });
  }
}

root.addEventListener('click', async (e) => {
  const target = e.target.closest('button, [data-overlay]');
  if (!target) return;

  // Overlay close
  if (target.dataset.overlay === 'sheet' && e.target === target) {
    ui.practice.sheetOpen = false;
    render();
    return;
  }
  if (target.dataset.overlay === 'modal' && e.target === target) {
    ui.modal = null;
    render();
    return;
  }

  // Navigation
  if (target.dataset.nav) {
    ui.view = target.dataset.nav;
    if (ui.view === 'wrong' || ui.view === 'favorites') {
      ui.colFilter.subject = 'all';
      ui.colFilter.query = '';
    }
    render();
    return;
  }

  // Open subject
  if (target.dataset.openSubject) {
    await openSubjectPractice(target.dataset.openSubject, true);
    return;
  }

  // Topbar actions
  if (target.dataset.action === 'theme') {
    toggleTheme();
    render();
    return;
  }
  if (target.dataset.action === 'font') {
    const f = cycleFontSize();
    showToast(`字号已切换为「${{ sm: '小', md: '中', lg: '大' }[f]}」`);
    render();
    return;
  }
  if (target.dataset.action === 'open-sync') {
    ui.modal = 'sync';
    ui.syncCodeCache = '';
    render();
    return;
  }
  if (target.dataset.action === 'close-modal') {
    ui.modal = null;
    render();
    return;
  }

  // Sync modal actions
  if (target.dataset.sync === 'gen-copy') {
    try {
      const code = await exportSyncCode();
      ui.syncCodeCache = code;
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(code).catch(() => {});
      }
      showToast('已生成同步码并复制到剪贴板');
      render();
    } catch (err) {
      showToast('生成同步码失败');
    }
    return;
  }
  if (target.dataset.sync === 'download-json') {
    const blob = new Blob([exportJsonString()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shou-politics-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出 JSON 备份文件');
    return;
  }
  if (target.dataset.sync === 'import') {
    const box = document.getElementById('sync-import-box');
    const val = box?.value?.trim();
    if (!val) {
      showToast('请先粘贴同步码或 JSON 文本');
      return;
    }
    try {
      const res = await importSyncData(val);
      showToast(`合并完成：新增记录 ${res.addedAnswered} / 错题 ${res.addedWrong} / 收藏 ${res.addedFav}`);
      ui.modal = null;
      render();
    } catch (err) {
      showToast(err.message || '导入失败，请检查同步码');
    }
    return;
  }

  // Default study mode switch on home
  if (target.dataset.defaultMode) {
    ui.defaultStudyMode = target.dataset.defaultMode;
    render();
    return;
  }

  // Practice study mode switch
  if (target.dataset.pMode) {
    ui.practice.studyMode = target.dataset.pMode;
    ui.defaultStudyMode = target.dataset.pMode;
    render();
    return;
  }

  // Practice filters & actions
  if (target.dataset.pType) {
    ui.practice.typeFilter = target.dataset.pType;
    applyPracticeFilters(true);
    render();
    return;
  }
  if (target.dataset.pAction) {
    const act = target.dataset.pAction;
    if (act === 'toggle-study') {
      ui.practice.studyMode = ui.practice.studyMode === 'quiz' ? 'memorize' : 'quiz';
      render();
    } else if (act === 'toggle-order') {
      ui.practice.orderMode = ui.practice.orderMode === 'seq' ? 'random' : 'seq';
      applyPracticeFilters(true);
      render();
    } else if (act === 'toggle-hot') {
      ui.practice.highFreqOnly = !ui.practice.highFreqOnly;
      applyPracticeFilters(true);
      render();
    } else if (act === 'toggle-sheet') {
      ui.practice.sheetOpen = !ui.practice.sheetOpen;
      render();
    } else if (act === 'reset-filter') {
      ui.practice.typeFilter = 'all';
      ui.practice.highFreqOnly = false;
      ui.practice.searchQuery = '';
      applyPracticeFilters(true);
      render();
    } else if (act === 'toggle-fav') {
      const q = ui.practice.questions[ui.practice.index];
      if (q) {
        const nowFav = toggleFavorite(q.subject, q.id);
        showToast(nowFav ? '已加入收藏夹' : '已取消收藏');
        render();
      }
    } else if (act === 'prev') {
      goPrev();
    } else if (act === 'next') {
      goNext();
    } else if (act === 'submit-mc') {
      const q = ui.practice.questions[ui.practice.index];
      if (!q) return;
      const cur = ui.practice.sessionAns[qKey(q.subject, q.id)]?.selected || '';
      if (cur) submitCurrentAnswer(cur);
    } else if (act === 'submit-blank') {
      const input = document.getElementById('blank-input');
      submitCurrentAnswer(input?.value || '');
    } else if (act === 'reveal-answer') {
      const q = ui.practice.questions[ui.practice.index];
      if (q) {
        const key = qKey(q.subject, q.id);
        const cur = ui.practice.sessionAns[key] || { selected: '', submitted: false, ok: false };
        ui.practice.sessionAns[key] = { ...cur, revealed: true };
        render();
      }
    } else if (act === 'finish-exam') {
      ui.practice.examFinished = true;
      render();
    } else if (act === 'reset-subject-progress') {
      clearSubjectProgress(ui.practice.subjectCode);
      ui.practice.sessionAns = {};
      ui.practice.index = 0;
      showToast('已重置本科目刷题记录');
      render();
    }
    return;
  }

  // Answer option click
  if (target.dataset.opt) {
    const q = ui.practice.questions[ui.practice.index];
    if (!q || ui.practice.studyMode === 'memorize') return;
    const key = qKey(q.subject, q.id);
    const cur = ui.practice.sessionAns[key];
    if (cur?.submitted) return;

    const val = target.dataset.opt;
    if (q.type === 'singleChoice' || q.type === 'rightWrong') {
      submitCurrentAnswer(val);
    } else if (q.type === 'multipleChoice') {
      const set = new Set((cur?.selected || '').split('').filter(Boolean));
      if (set.has(val)) set.delete(val);
      else set.add(val);
      ui.practice.sessionAns[key] = {
        selected: [...set].sort().join(''),
        submitted: false,
        ok: false,
      };
      render();
    }
    return;
  }

  // Answer sheet jump
  if (target.dataset.jump !== undefined) {
    ui.practice.index = Number(target.dataset.jump);
    ui.practice.sheetOpen = false;
    render();
    return;
  }

  // Exam builder actions
  if (target.dataset.examCount) {
    ui.examConfig.totalCount = Number(target.dataset.examCount);
    render();
    return;
  }
  if (target.dataset.examAction === 'equalize') {
    manifest.subjects.forEach((s) => {
      ui.examConfig.weights[s.code] = 5;
    });
    render();
    return;
  }
  if (target.dataset.examAction === 'start') {
    await startWeightedExam();
    return;
  }

  // Collection actions
  if (target.dataset.colSub) {
    ui.colFilter.subject = target.dataset.colSub;
    render();
    return;
  }
  if (target.dataset.colPractice) {
    await openCollectionPractice(target.dataset.colPractice);
    return;
  }
  if (target.dataset.colRemove) {
    const [sub, id] = target.dataset.colRemove.split(':');
    if (target.dataset.colMode === 'wrong') removeWrong(sub, id);
    else toggleFavorite(sub, id);
    render();
    return;
  }
  if (target.dataset.colClear) {
    const sub = ui.colFilter.subject === 'all' ? null : ui.colFilter.subject;
    if (target.dataset.colClear === 'wrong') clearWrong(sub);
    else clearFavorites(sub);
    showToast('已清空');
    render();
  }
});

// Keyboard shortcuts during practice
window.addEventListener('keydown', (e) => {
  if (ui.view !== 'practice' || ui.modal) return;
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;

  const q = ui.practice.questions[ui.practice.index];
  if (!q) return;
  const key = e.key.toLowerCase();

  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    goPrev();
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    goNext();
  } else if (key === 'f') {
    e.preventDefault();
    const nowFav = toggleFavorite(q.subject, q.id);
    showToast(nowFav ? '已加入收藏夹' : '已取消收藏');
    render();
  } else if (key === 'm') {
    e.preventDefault();
    ui.practice.sheetOpen = !ui.practice.sheetOpen;
    render();
  } else if (key === 'v' && ui.practice.studyMode === 'quiz') {
    e.preventDefault();
    const qKeyStr = qKey(q.subject, q.id);
    const cur = ui.practice.sessionAns[qKeyStr] || { selected: '', submitted: false, ok: false };
    ui.practice.sessionAns[qKeyStr] = { ...cur, revealed: true };
    render();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const sAns = ui.practice.sessionAns[qKey(q.subject, q.id)];
    if (q.type === 'multipleChoice' && sAns?.selected && !sAns.submitted) {
      submitCurrentAnswer(sAns.selected);
    } else {
      goNext();
    }
  } else if (ui.practice.studyMode === 'quiz') {
    const idxMap = { a: 0, b: 1, c: 2, d: 3, '1': 0, '2': 1, '3': 2, '4': 3 };
    if (key in idxMap) {
      const idx = idxMap[key];
      const sAns = ui.practice.sessionAns[qKey(q.subject, q.id)];
      if (sAns?.submitted) return;
      if (q.type === 'singleChoice' && q.options?.[idx] !== undefined) {
        submitCurrentAnswer(OPTION_LETTERS[idx]);
      } else if (q.type === 'rightWrong' && idx < 2) {
        submitCurrentAnswer(idx === 0 ? '正确' : '错误');
      } else if (q.type === 'multipleChoice' && q.options?.[idx] !== undefined) {
        const letter = OPTION_LETTERS[idx];
        const set = new Set((sAns?.selected || '').split('').filter(Boolean));
        if (set.has(letter)) set.delete(letter);
        else set.add(letter);
        ui.practice.sessionAns[qKey(q.subject, q.id)] = {
          selected: [...set].sort().join(''),
          submitted: false,
          ok: false,
        };
        render();
      }
    }
  }
});

// ---------- Init ----------

async function init() {
  try {
    manifest = await loadManifest();
    manifest.subjects.forEach((s) => {
      ui.examConfig.weights[s.code] = 5;
    });
    render();
  } catch (err) {
    root.innerHTML = `<main class="container-narrow"><div class="empty-box">题库加载失败：${esc(err.message)}<br/><small>请通过 HTTP 静态服务打开本页面（而非直接 file:// 双击）</small></div></main>`;
  }
}

init();
