#!/usr/bin/env node
/**
 * 消费仓 PR：生成副本 workflow 只许 pin/注释，或整文件对齐已发布模板。
 * 改 branches/jobs 等逻辑必须失败，并指向 worker-actions 模板。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const COPY_SPECS = [
  {
    consumerPath: '.github/workflows/ci.yml',
    templatePath: 'templates/ci-release-pr.yml',
    canonical: 'workers-world/worker-actions/templates/ci-release-pr.yml',
    allowCiWithOverrides: true,
  },
  {
    consumerPath: '.github/workflows/ci-transient-rematch.yml',
    templatePath: 'templates/ci-transient-rematch.yml',
    canonical: 'workers-world/worker-actions/templates/ci-transient-rematch.yml',
    allowCiWithOverrides: false,
  },
  {
    consumerPath: '.github/workflows/sync-default-branch.yml',
    templatePath: 'templates/sync-default-branch.yml',
    canonical: 'workers-world/worker-actions/templates/sync-default-branch.yml',
    allowCiWithOverrides: false,
  },
];

const PIN_RE = /@(actions\/v[0-9]+\.[0-9]+\.[0-9]+)/;
const ACTIONS_TAG_RE = /^actions\/v[0-9]+\.[0-9]+\.[0-9]+$/;
const BUNDLE_COMMENT_RE = /# workers-world actions bundle: actions\/v[0-9.]+/;

export function extractActionsPin(text) {
  const match = String(text ?? '').match(PIN_RE);
  return match ? match[1] : null;
}

export function rewriteTemplate(template, tag) {
  if (!ACTIONS_TAG_RE.test(tag)) {
    throw new Error(`invalid actions tag: ${tag}`);
  }
  let text = String(template ?? '').replace(/@actions\/v[0-9]+\.[0-9]+\.[0-9]+/g, `@${tag}`);
  text = text.replace(BUNDLE_COMMENT_RE, `# workers-world actions bundle: ${tag}`);
  return text.replace(/\s+$/, '') + '\n';
}

export function stripComments(text) {
  return String(text ?? '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('#'))
    .map((line) => line.replace(/\s+$/, ''))
    .join('\n')
    .trim();
}

export function normalizePins(text) {
  return String(text ?? '')
    .replace(/@actions\/v[0-9]+\.[0-9]+\.[0-9]+/g, '@actions/v0.0.0')
    .replace(/actions\/v[0-9]+\.[0-9]+\.[0-9]+/g, 'actions/v0.0.0');
}

export function stripCiWithBlock(text) {
  return String(text ?? '').replace(/^    with:\n(?:      .*\n)*/m, '    with:\n      __OVERRIDES__\n');
}

export function logicFingerprint(text, { allowCiWithOverrides = false } = {}) {
  let body = stripComments(text);
  body = normalizePins(body);
  if (allowCiWithOverrides) {
    body = stripCiWithBlock(body);
  }
  return body;
}

export function isPinOrCommentOnlyChange(oldText, newText, spec) {
  if (oldText == null) {
    return false;
  }
  return logicFingerprint(oldText, spec) === logicFingerprint(newText, spec);
}

export function matchesPublishedTemplate(newText, templateText, tag, spec) {
  const expected = rewriteTemplate(templateText, tag);
  return logicFingerprint(newText, spec) === logicFingerprint(expected, spec);
}

export function evaluateCopyChange({ spec, oldText, newText, templateText, tag }) {
  if (newText == null) {
    return {
      ok: false,
      reason: 'deleted',
      message: failMessage(spec, '删除生成副本不会修好 Fleet，且下次 sync 会写回。'),
    };
  }
  if (!tag || !ACTIONS_TAG_RE.test(tag)) {
    return {
      ok: false,
      reason: 'bad-pin',
      message: failMessage(
        spec,
        '消费仓必须 pin 已发布的 @actions/vX.Y.Z，禁止 SHA / 开发分支。',
      ),
    };
  }
  if (templateText && matchesPublishedTemplate(newText, templateText, tag, spec)) {
    return { ok: true, reason: 'matches-template' };
  }
  if (isPinOrCommentOnlyChange(oldText, newText, spec)) {
    return { ok: true, reason: 'pin-or-comment-only' };
  }
  return {
    ok: false,
    reason: 'logic-edit',
    message: failMessage(
      spec,
      '检测到副本逻辑改动（例如 branches / jobs）。改副本对 Fleet 无效，且会被 sync 覆盖。',
    ),
  };
}

export function failMessage(spec, detail) {
  return [
    `GENERATED COPY blocked: ${spec.consumerPath}`,
    detail,
    `Canonical: ${spec.canonical}`,
    'Fix worker-actions templates, publish actions/v*, then sync consumers.',
    'Allowed on this copy: uses: …@actions/vX.Y.Z and the header bundle version only.',
  ].join('\n');
}

function gitShow(repoRoot, rev, relPath) {
  try {
    return execFileSync('git', ['-C', repoRoot, 'show', `${rev}:${relPath}`], {
      encoding: 'utf8',
    });
  } catch {
    return null;
  }
}

function changedCopyPaths(repoRoot, baseSha) {
  const out = execFileSync(
    'git',
    ['-C', repoRoot, 'diff', '--name-only', `${baseSha}...HEAD`],
    { encoding: 'utf8' },
  );
  const changed = new Set(
    out
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  );
  return COPY_SPECS.filter((spec) => changed.has(spec.consumerPath));
}

async function fetchPublishedTemplate(tag, templatePath, token) {
  const url = `https://api.github.com/repos/workers-world/worker-actions/contents/${templatePath}?ref=${encodeURIComponent(tag)}`;
  const headers = {
    Accept: 'application/vnd.github.raw',
    'User-Agent': 'worker-actions-generated-copy-guard',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`fetch ${tag}:${templatePath} failed: HTTP ${res.status}`);
  }
  return await res.text();
}

export async function runGuard({
  repoRoot,
  baseSha,
  token = '',
  fetchTemplate = fetchPublishedTemplate,
} = {}) {
  const specs = changedCopyPaths(repoRoot, baseSha);
  if (specs.length === 0) {
    return { ok: true, checked: [] };
  }
  const failures = [];
  const checked = [];
  for (const spec of specs) {
    const abs = path.join(repoRoot, spec.consumerPath);
    const newText = fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    const oldText = gitShow(repoRoot, baseSha, spec.consumerPath);
    const tag = newText ? extractActionsPin(newText) : extractActionsPin(oldText ?? '');
    let templateText = null;
    if (tag && ACTIONS_TAG_RE.test(tag)) {
      templateText = await fetchTemplate(tag, spec.templatePath, token);
    }
    const result = evaluateCopyChange({ spec, oldText, newText, templateText, tag });
    checked.push({ path: spec.consumerPath, ...result });
    if (!result.ok) {
      failures.push(result.message);
    }
  }
  return { ok: failures.length === 0, checked, failures };
}

function parseArgs(argv) {
  const out = { repoRoot: process.cwd(), baseSha: '', token: process.env.GITHUB_TOKEN || '' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--repo-root') {
      out.repoRoot = argv[++i];
    } else if (argv[i] === '--base') {
      out.baseSha = argv[++i];
    }
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.baseSha) {
    console.error('usage: check-generated-workflow-copies.mjs --base <sha> [--repo-root <dir>]');
    process.exit(2);
  }
  const result = await runGuard(args);
  for (const item of result.checked) {
    console.log(`${item.ok ? 'OK' : 'FAIL'} ${item.path} (${item.reason})`);
  }
  if (!result.ok) {
    for (const msg of result.failures) {
      console.error(msg);
      console.error(`::error title=generated-copy::${msg.split('\n')[0]}`);
    }
    process.exit(1);
  }
}
