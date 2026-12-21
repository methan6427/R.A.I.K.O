// The sprint plan (docs/sprints/sprints.json) and the registry that ties it to git and tests.
//
//   npm run sprints          check the plan, then write docs/sprints/SPRINTS.md and tests.json
//   npm run sprints:check    check the plan and the registry rules, and that both generated
//                            files are up to date (CI runs this). Exit 1 lists every problem.
//
// Rules:
//   - Sprint N is SPnn and its version is 0.N.x. Versions go up from sprint to sprint.
//   - Commit IDs are SPnn-Cnn, numbered from C01 in order, inside their own sprint.
//   - A sprint is done when all its commits are done, planned when none has started.
//   - A commit subject that starts with an ID ("SP03-C02 add ...") must use a planned ID.
//   - A test whose name starts with "[SPnn-Cnn]" must use a planned ID.
//   - From SP03 on, a done commit needs at least one such test, or a "noTest" reason.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PLAN_PATH = 'docs/sprints/sprints.json';
export const MARKDOWN_PATH = 'docs/sprints/SPRINTS.md';
export const TESTS_PATH = 'docs/sprints/tests.json';

/** Sprints before this one predate commit IDs: their work is linked by SHA instead. */
export const FIRST_TRACKED_SPRINT = 3;

export const STATUSES = ['planned', 'in-progress', 'done'];
export const AREAS = [
  'backend', 'agent', 'mobile', 'desktop', 'shared', 'portal',
  'tooling', 'ci', 'ops', 'release', 'docs',
];

const SPRINT_ID = /^SP(\d{2})$/;
const COMMIT_ID = /^SP(\d{2})-C(\d{2})$/;
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const SHA = /^[0-9a-f]{7,40}$/;

/** Commit subjects that start with an ID. */
export const SUBJECT_ID = /^(SP\d{2}-C\d{2})\b/;

/** Test files the registry reads. */
export const TEST_FILE = /(?:_test\.dart|\.test\.(?:ts|tsx|mjs|js))$/;

/**
 * A tag is an ID in brackets at the very start of a quoted string: '[SP03-C02] the plan ...'.
 * The rest of that string, up to the same quote, is the test's name.
 */
export const TAG = /(['"`])\[(SP\d{2}-C\d{2})\][ \t]*((?:(?!\1)[^\n\\])*)/g;

const num = (s) => Number.parseInt(s, 10);

export function parseVersion(v) {
  const m = SEMVER.exec(String(v ?? ''));
  return m ? { major: num(m[1]), minor: num(m[2]), patch: num(m[3]) } : null;
}

export function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch;
}

export function sprintNumber(id) {
  const m = SPRINT_ID.exec(String(id ?? ''));
  return m ? num(m[1]) : null;
}

/** Every problem with the plan file itself; empty when it is valid. */
export function validatePlan(plan) {
  const problems = [];
  const say = (msg) => problems.push(msg);

  if (plan?.schemaVersion !== 1) say('schemaVersion must be 1');
  if (typeof plan?.project !== 'string' || !plan.project) say('project must be a name');
  const repos = plan?.repos && typeof plan.repos === 'object' ? Object.keys(plan.repos) : [];
  if (repos.length === 0) say('repos must name at least one repo');
  if (!Array.isArray(plan?.sprints) || plan.sprints.length === 0) {
    say('sprints must be a non-empty list');
    return problems;
  }

  let previous = null;
  plan.sprints.forEach((s, i) => {
    const where = s?.id || `sprint #${i + 1}`;
    const n = sprintNumber(s?.id);
    if (n !== i + 1) say(`${where}: expected id SP${String(i + 1).padStart(2, '0')} (no gaps, in order)`);

    const v = parseVersion(s?.version);
    if (!v) say(`${where}: version "${s?.version}" is not x.y.z`);
    else {
      if (n !== null && (v.major !== 0 || v.minor !== n)) say(`${where}: version ${s.version} must be 0.${n}.x`);
      if (previous && compareVersions(s.version, previous) <= 0)
        say(`${where}: version ${s.version} must be above ${previous}`);
      previous = s.version;
    }

    for (const key of ['title', 'goal']) if (typeof s?.[key] !== 'string' || !s[key].trim()) say(`${where}: ${key} is required`);
    if (!STATUSES.includes(s?.status)) say(`${where}: status must be one of ${STATUSES.join(', ')}`);

    const commits = Array.isArray(s?.commits) ? s.commits : [];
    if (commits.length === 0) say(`${where}: needs at least one commit`);
    commits.forEach((c, j) => {
      const cwhere = c?.id || `${where} commit #${j + 1}`;
      const m = COMMIT_ID.exec(String(c?.id ?? ''));
      if (!m || num(m[1]) !== n || num(m[2]) !== j + 1)
        say(`${cwhere}: expected id ${s?.id}-C${String(j + 1).padStart(2, '0')} (no gaps, in order)`);
      if (!repos.includes(c?.repo)) say(`${cwhere}: repo "${c?.repo}" is not in repos`);
      if (c?.area !== undefined && !AREAS.includes(c.area)) say(`${cwhere}: area must be one of ${AREAS.join(', ')}`);
      if (!STATUSES.includes(c?.status)) say(`${cwhere}: status must be one of ${STATUSES.join(', ')}`);
      for (const key of ['title', 'tests']) if (typeof c?.[key] !== 'string' || !c[key].trim()) say(`${cwhere}: ${key} is required`);
      if (c?.sha !== undefined) {
        if (!SHA.test(String(c.sha))) say(`${cwhere}: sha must be 7 to 40 hex characters`);
        if (n !== null && n >= FIRST_TRACKED_SPRINT) say(`${cwhere}: from SP0${FIRST_TRACKED_SPRINT} on, commits carry their ID instead of a sha`);
      }
      if (c?.noTest !== undefined && (typeof c.noTest !== 'string' || !c.noTest.trim()))
        say(`${cwhere}: noTest must give the reason`);
    });

    const done = commits.filter((c) => c?.status === 'done').length;
    const started = commits.filter((c) => c?.status !== 'planned').length;
    if (s?.status === 'done' && done !== commits.length) say(`${where}: marked done, but not every commit is done`);
    if (s?.status !== 'done' && commits.length > 0 && done === commits.length) say(`${where}: every commit is done, so the sprint is done`);
    if (s?.status === 'planned' && started > 0) say(`${where}: marked planned, but some commits have started`);
  });

  return problems;
}

/** ID -> { sprint number, commit } for every planned commit. */
export function planIndex(plan) {
  const index = new Map();
  for (const s of plan.sprints) for (const c of s.commits) index.set(c.id, { sprint: sprintNumber(s.id), commit: c });
  return index;
}

/** Tags in one test file's source: [{ id, name }]. */
export function tagsIn(source) {
  const found = [];
  for (const m of source.matchAll(TAG)) found.push({ id: m[2], name: m[3].trim() });
  return found;
}

/** ID -> [{ file, name }], sorted, from { path: source }. */
export function collectTests(sources) {
  const byId = {};
  for (const file of Object.keys(sources).sort()) {
    for (const { id, name } of tagsIn(sources[file])) (byId[id] ??= []).push({ file, name });
  }
  return Object.fromEntries(Object.keys(byId).sort().map((id) => [id, byId[id]]));
}

/** Problems with how git and the tests use the plan; empty when they follow it. */
export function registryProblems({ plan, tests, subjects }) {
  const problems = [];
  const index = planIndex(plan);

  for (const [id, entries] of Object.entries(tests)) {
    if (!index.has(id)) problems.push(`${id} (in ${[...new Set(entries.map((e) => e.file))].join(', ')}) is not in ${PLAN_PATH}`);
  }
  for (const subject of subjects) {
    const id = SUBJECT_ID.exec(subject)?.[1];
    if (id && !index.has(id)) problems.push(`commit "${subject}" uses an ID that is not in ${PLAN_PATH}`);
  }
  for (const [id, { sprint, commit }] of index) {
    if (sprint < FIRST_TRACKED_SPRINT || commit.status !== 'done' || commit.noTest) continue;
    if (!tests[id]) problems.push(`${id} is marked done but no test name starts with [${id}]`);
  }
  return problems;
}

const STATUS_LABEL = { done: 'done', 'in-progress': 'in progress', planned: 'planned' };
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** SPRINTS.md: the plan as tables. Same input, same output, so CI can check it is current. */
export function renderMarkdown(plan, tests) {
  const repo = Object.values(plan.repos)[0]?.replace(/\.git$/, '');
  const out = [
    `# ${plan.project} sprints`,
    '',
    `Generated from \`${PLAN_PATH}\` by \`npm run sprints\`. Do not edit by hand.`,
    '',
    'Sprint N ships as version 0.N.x. A commit subject starts with its ID (`SP03-C02 add ...`),',
    'and its tests start their name with the ID in brackets (`[SP03-C02] ...`).',
    '',
    '| Sprint | Version | Title | Status | Done |',
    '|---|---|---|---|---|',
  ];
  for (const s of plan.sprints) {
    const done = s.commits.filter((c) => c.status === 'done').length;
    out.push(`| [${s.id}](#${s.id.toLowerCase()}) | ${s.version} | ${cell(s.title)} | ${STATUS_LABEL[s.status]} | ${done}/${s.commits.length} |`);
  }
  for (const s of plan.sprints) {
    out.push('', `## ${s.id}`, '', `**${cell(s.title)}**, v${s.version}, ${STATUS_LABEL[s.status]}.`, '', s.goal, '');
    out.push('| ID | Area | Status | Work | Tests | Tagged tests |', '|---|---|---|---|---|---|');
    for (const c of s.commits) {
      const ref = c.sha ? (repo ? `[${c.sha}](${repo}/commit/${c.sha})` : c.sha) : '';
      const tagged = c.noTest ? `none: ${cell(c.noTest)}` : String(tests[c.id]?.length ?? 0);
      const work = ref ? `${cell(c.title)} (${ref})` : cell(c.title);
      out.push(`| ${c.id} | ${c.area ?? ''} | ${STATUS_LABEL[c.status]} | ${work} | ${cell(c.tests)} | ${tagged} |`);
    }
  }
  return out.join('\n') + '\n';
}

export function renderTests(tests) {
  return JSON.stringify({ schemaVersion: 1, plan: PLAN_PATH, tests }, null, 2) + '\n';
}

// ---------- reading the repo ----------

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

export function readTestSources(cwd = ROOT) {
  const files = git(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd)
    .split('\0')
    .filter((f) => f && TEST_FILE.test(f) && fs.existsSync(path.join(cwd, f)));
  return Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(cwd, f), 'utf8')]));
}

export function readSubjects(cwd = ROOT) {
  try {
    return git(['log', '--format=%s'], cwd).split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

const normalize = (s) => s.replace(/\r\n/g, '\n');

export function main(argv = process.argv.slice(2), cwd = ROOT, log = console) {
  const check = argv.includes('--check');
  const plan = JSON.parse(fs.readFileSync(path.join(cwd, PLAN_PATH), 'utf8'));
  const problems = validatePlan(plan);
  if (problems.length > 0) {
    log.error(`${PLAN_PATH} has problems:\n- ${problems.join('\n- ')}`);
    return 1;
  }

  const tests = collectTests(readTestSources(cwd));
  const markdown = renderMarkdown(plan, tests);
  const testsJson = renderTests(tests);

  if (!check) {
    fs.writeFileSync(path.join(cwd, MARKDOWN_PATH), markdown);
    fs.writeFileSync(path.join(cwd, TESTS_PATH), testsJson);
    log.log(`Wrote ${MARKDOWN_PATH} and ${TESTS_PATH}.`);
  }

  const found = registryProblems({ plan, tests, subjects: readSubjects(cwd) });
  if (check) {
    for (const [file, want] of [[MARKDOWN_PATH, markdown], [TESTS_PATH, testsJson]]) {
      const full = path.join(cwd, file);
      const have = fs.existsSync(full) ? normalize(fs.readFileSync(full, 'utf8')) : null;
      if (have !== want) found.push(`${file} is out of date: run npm run sprints and commit it`);
    }
  }
  if (found.length > 0) {
    log.error(`The repo does not follow the sprint plan:\n- ${found.join('\n- ')}`);
    return 1;
  }
  const ids = Object.keys(tests).length;
  log.log(`Sprint plan OK: ${plan.sprints.length} sprints, ${planIndex(plan).size} commits, tests tagged for ${ids} of them.`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  process.exitCode = main();
}
