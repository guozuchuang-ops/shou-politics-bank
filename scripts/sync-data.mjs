// Sync 9 politics subjects from upstream bankapi.635262140.xyz into public/data/
// Usage: node scripts/sync-data.mjs [--force] [--check]

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../public/data');
const UPSTREAM = 'https://bankapi.635262140.xyz';

const SUBJECTS = [
  ['Marx', '马原', '马克思主义基本原理'],
  ['CMH', '近代史', '中国近现代史纲要'],
  ['Political', '思政', '思想道德与法治'],
  ['MaoIntro', '毛概', '毛泽东思想和中国特色社会主义理论体系概论'],
  ['XiIntro', '习概', '习近平新时代中国特色社会主义思想概论'],
  ['SDH', '社主史', '社会主义发展史'],
  ['NCH', '新中国史', '中华人民共和国史'],
  ['CCPH', '党史', '中国共产党简史'],
  ['ORH', '改开史', '改革开放史'],
];

const args = new Set(process.argv.slice(2));
const force = args.has('--force');
const checkOnly = args.has('--check');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'shou-politics-bank-sync/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function readLocalVersion() {
  try {
    const raw = await fs.readFile(path.join(DATA_DIR, 'version.json'), 'utf-8');
    return JSON.parse(raw).version || '';
  } catch {
    return '';
  }
}

async function main() {
  const remoteVer = await fetchJson(`${UPSTREAM}/version.json`);
  const localVer = await readLocalVersion();

  console.log(`Local version : ${localVer || '(none)'}`);
  console.log(`Remote version: ${remoteVer.version}`);

  if (checkOnly) {
    console.log(localVer === remoteVer.version ? 'STATUS: UP_TO_DATE' : 'STATUS: UPDATE_AVAILABLE');
    return;
  }

  if (!force && localVer && localVer === remoteVer.version) {
    console.log('Already up to date. Use --force to re-download.');
    return;
  }

  await fs.mkdir(DATA_DIR, { recursive: true });
  const manifest = {
    version: remoteVer.version || '',
    updated: remoteVer.updated || new Date().toISOString(),
    totalQuestions: 0,
    subjects: [],
  };

  for (const [code, shortName, fullName] of SUBJECTS) {
    const rawList = await fetchJson(`${UPSTREAM}/rewrite/${code}_subject.json`);
    const counts = { singleChoice: 0, multipleChoice: 0, rightWrong: 0, fillingBlank: 0 };

    const appearVals = rawList
      .map((q) => Number(q.appearCount) || 0)
      .filter((n) => n > 0)
      .sort((a, b) => a - b);
    const p85 = appearVals.length >= 20 ? appearVals[Math.floor(appearVals.length * 0.85)] : 999999;
    const threshold = Math.max(10, p85);

    let highFreqCount = 0;
    const cleaned = rawList.map((item) => {
      const t = item.type || 'singleChoice';
      counts[t] = (counts[t] || 0) + 1;
      const appearCount = Number(item.appearCount) || 0;
      const q = {
        id: String(item.id || ''),
        stem: item.questionStem || '',
        options: Array.isArray(item.option) ? item.option : [],
        answer: item.answer || '',
        type: t,
        subject: code,
        appearCount,
      };
      if (appearCount >= threshold) {
        q.highFreq = true;
        highFreqCount++;
      }
      return q;
    });

    await fs.writeFile(path.join(DATA_DIR, `${code}.json`), JSON.stringify(cleaned), 'utf-8');
    manifest.subjects.push({
      code,
      shortName,
      fullName,
      total: cleaned.length,
      highFreqCount,
      types: counts,
    });
    manifest.totalQuestions += cleaned.length;
    console.log(`Synced ${code} (${shortName}): ${cleaned.length} questions`);
    await sleep(300);
  }

  await fs.writeFile(path.join(DATA_DIR, 'version.json'), JSON.stringify(remoteVer), 'utf-8');
  await fs.writeFile(path.join(DATA_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf-8');
  console.log(`Done! Total questions: ${manifest.totalQuestions}`);
}

main().catch((err) => {
  console.error('Sync failed:', err.message);
  process.exit(1);
});
