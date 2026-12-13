// Static local question bank loader with in-memory cache

let manifestCache = null;
const subjectCache = new Map();

export const TYPE_LABELS = {
  all: '全部题型',
  singleChoice: '单选题',
  multipleChoice: '多选题',
  rightWrong: '判断题',
  fillingBlank: '填空题',
};

export const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

export async function loadManifest() {
  if (manifestCache) return manifestCache;
  const res = await fetch('./data/manifest.json');
  if (!res.ok) throw new Error('无法加载题库清单');
  manifestCache = await res.json();
  return manifestCache;
}

export async function loadSubject(code) {
  if (subjectCache.has(code)) return subjectCache.get(code);
  const res = await fetch(`./data/${code}.json`);
  if (!res.ok) throw new Error(`无法加载科目 ${code}`);
  const data = await res.json();
  subjectCache.set(code, data);
  return data;
}

export async function loadSubjects(codes) {
  const results = await Promise.all(codes.map((c) => loadSubject(c)));
  return results.flat();
}

export function getSubjectMeta(code) {
  if (!manifestCache) return { code, shortName: code, fullName: code };
  return (
    manifestCache.subjects.find((s) => s.code === code) || {
      code,
      shortName: code,
      fullName: code,
    }
  );
}

export function shuffleArray(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Weighted random exam builder with optional weak-question boost
export async function buildWeightedExam({
  weights, // { [subjectCode]: number }
  types, // string[] e.g. ['singleChoice', 'multipleChoice', 'rightWrong', 'fillingBlank']
  totalCount,
  prioritizeWeak,
  highFreqOnly,
  wrongMap,
  answeredMap,
}) {
  const activeSubjects = Object.entries(weights).filter(([, w]) => w > 0);
  if (!activeSubjects.length) return [];

  const totalWeight = activeSubjects.reduce((s, [, w]) => s + w, 0);
  const targetCount = Math.max(1, Number(totalCount) || 50);

  // Allocate quotas per subject proportionally
  const quotas = activeSubjects.map(([code, w]) => ({
    code,
    exact: (targetCount * w) / totalWeight,
    count: Math.floor((targetCount * w) / totalWeight),
  }));
  let allocated = quotas.reduce((s, q) => s + q.count, 0);
  quotas
    .slice()
    .sort((a, b) => b.exact - b.count - (a.exact - a.count))
    .forEach((q) => {
      if (allocated < targetCount) {
        q.count++;
        allocated++;
      }
    });

  const typeSet = new Set(types);
  const picked = [];
  const overflowPool = [];

  for (const { code, count } of quotas) {
    const raw = await loadSubject(code);
    let pool = raw.filter((q) => typeSet.has(q.type));
    if (highFreqOnly) {
      pool = pool.filter((q) => q.highFreq);
    }

    if (prioritizeWeak) {
      // Bucket priority: wrong (3x) > unanswered (2x) > answered-correct (1x)
      const wrongBucket = [];
      const unseenBucket = [];
      const seenBucket = [];
      for (const q of pool) {
        const key = `${q.subject}:${q.id}`;
        if (wrongMap[key]) wrongBucket.push(q);
        else if (!answeredMap[key]) unseenBucket.push(q);
        else seenBucket.push(q);
      }
      const ordered = [
        ...shuffleArray(wrongBucket),
        ...shuffleArray(unseenBucket),
        ...shuffleArray(seenBucket),
      ];
      picked.push(...ordered.slice(0, count));
      overflowPool.push(...ordered.slice(count));
    } else {
      const shuffled = shuffleArray(pool);
      picked.push(...shuffled.slice(0, count));
      overflowPool.push(...shuffled.slice(count));
    }
  }

  // Fill shortfall if any subject had fewer questions than quota
  if (picked.length < targetCount && overflowPool.length > 0) {
    picked.push(...shuffleArray(overflowPool).slice(0, targetCount - picked.length));
  }

  return shuffleArray(picked);
}

// Answer checking across all 4 question types
export function normalizeBlank(str) {
  return String(str || '')
    .trim()
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，、；;。.！!？?《》“”"'（）()]/g, '');
}

export function checkAnswer(question, userAns) {
  if (question.type === 'singleChoice') {
    return String(userAns || '').trim().toUpperCase() === String(question.answer).trim().toUpperCase();
  }
  if (question.type === 'multipleChoice') {
    const a = String(userAns || '')
      .toUpperCase()
      .replace(/[^A-Z]/g, '')
      .split('')
      .sort()
      .join('');
    const b = String(question.answer || '')
      .toUpperCase()
      .replace(/[^A-Z]/g, '')
      .split('')
      .sort()
      .join('');
    return a.length > 0 && a === b;
  }
  if (question.type === 'rightWrong') {
    return String(userAns || '').trim() === String(question.answer).trim();
  }
  if (question.type === 'fillingBlank') {
    const u = normalizeBlank(userAns);
    const ans = normalizeBlank(question.answer);
    return u.length > 0 && u === ans;
  }
  return false;
}
