/**
 * CI 自愈签名 catalog：数据在 ci-selfheal-catalog.json，本模块只做校验与匹配。
 * ID 公式：ci.{class}.{subsystem}.{symptom}（全小写、段内 snake_case、恰好 4 段）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_PATH = path.join(__dirname, 'ci-selfheal-catalog.json');

export const SIGNATURE_ID_RE =
  /^ci\.(infra|code|config|hung|check|unknown)\.[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

export const CLASS_ENUM = Object.freeze([
  'infra',
  'code',
  'config',
  'hung',
  'check',
  'unknown',
]);

export const TIER_ENUM = Object.freeze(['A', 'B', 'C']);

export const ACTION_ENUM = Object.freeze([
  'rerun_failed',
  'cancel_rerun',
  'force_cancel_rerun',
  'update_branch',
  'rev1_requeue',
  'escalate_human',
  'none',
]);

export const OWNER_ENUM = Object.freeze(['runner', 'user', 'platform']);

export const MATCH_SOURCE_ENUM = Object.freeze([
  'annotation',
  'job_step',
  'log',
  'check_name',
  'heartbeat',
  'pr_conflict_files',
]);

export const MATCH_OP_ENUM = Object.freeze([
  'includes',
  'regex',
  'equals',
  'absent',
  'subseteq',
]);

/** class → 处置档（计划约定） */
export const CLASS_TO_TIER = Object.freeze({
  infra: 'A',
  hung: 'A',
  code: 'B',
  config: 'C',
  check: 'C',
  unknown: 'C',
});

/** 命中后禁止自动 rematch 的 class（确定性 / 配置） */
export const VETO_CLASSES = Object.freeze(new Set(['code', 'config', 'unknown']));

/** owner=user 同样一票否决 A 档自动 rerun */
export const VETO_OWNERS = Object.freeze(new Set(['user']));

let _cached = null;

/**
 * @returns {{ version: number, signatures: object[] }}
 */
export function loadCatalog(forceReload = false) {
  if (_cached && !forceReload) return _cached;
  const raw = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
  const errors = validateCatalog(raw);
  if (errors.length) {
    throw new Error(`ci-selfheal-catalog invalid:\n${errors.join('\n')}`);
  }
  _cached = raw;
  return raw;
}

/**
 * @param {unknown} catalog
 * @returns {string[]}
 */
export function validateCatalog(catalog) {
  const errors = [];
  if (!catalog || typeof catalog !== 'object') {
    return ['catalog must be an object'];
  }
  const { version, signatures } = /** @type {{ version?: unknown, signatures?: unknown }} */ (
    catalog
  );
  if (!Number.isInteger(version) || version < 1) {
    errors.push('version must be integer >= 1');
  }
  if (!Array.isArray(signatures)) {
    errors.push('signatures must be an array');
    return errors;
  }
  const seen = new Set();
  for (let i = 0; i < signatures.length; i++) {
    const s = signatures[i];
    const p = `signatures[${i}]`;
    if (!s || typeof s !== 'object') {
      errors.push(`${p}: must be object`);
      continue;
    }
    const id = String(s.id ?? '');
    if (!SIGNATURE_ID_RE.test(id)) {
      errors.push(`${p}.id: must match ${SIGNATURE_ID_RE}`);
    }
    if (seen.has(id)) errors.push(`${p}.id: duplicate ${id}`);
    seen.add(id);
    if (!CLASS_ENUM.includes(s.class)) errors.push(`${p}.class: invalid`);
    if (!TIER_ENUM.includes(s.tier)) errors.push(`${p}.tier: invalid`);
    if (!ACTION_ENUM.includes(s.action)) errors.push(`${p}.action: invalid`);
    if (!OWNER_ENUM.includes(s.owner)) errors.push(`${p}.owner: invalid`);
    if (typeof s.enabled !== 'boolean') errors.push(`${p}.enabled: must be boolean`);
    if (!Number.isInteger(s.cap) || s.cap < 0) errors.push(`${p}.cap: must be int >= 0`);
    if (typeof s.label !== 'string' || !s.label.trim()) errors.push(`${p}.label: required`);
    const expectedTier = CLASS_TO_TIER[s.class];
    if (expectedTier && s.tier !== expectedTier) {
      errors.push(`${p}.tier: class ${s.class} expects tier ${expectedTier}, got ${s.tier}`);
    }
    const parts = id.split('.');
    if (parts.length === 4 && parts[1] !== s.class) {
      errors.push(`${p}.id class segment (${parts[1]}) != class field (${s.class})`);
    }
    const m = s.match;
    if (!m || typeof m !== 'object') {
      errors.push(`${p}.match: required`);
      continue;
    }
    if (!MATCH_SOURCE_ENUM.includes(m.source)) errors.push(`${p}.match.source: invalid`);
    if (!MATCH_OP_ENUM.includes(m.op)) errors.push(`${p}.match.op: invalid`);
    if (typeof m.value !== 'string' || !m.value.length) {
      errors.push(`${p}.match.value: non-empty string required`);
    }
    if (m.op === 'regex') {
      try {
        // eslint-disable-next-line no-new
        new RegExp(m.value, 'i');
      } catch (e) {
        errors.push(`${p}.match.value: invalid regex (${e.message})`);
      }
    }
  }
  return errors;
}

/**
 * @param {{ source: string, op: string, value: string }} match
 * @param {{ text?: string, heartbeat?: string | null, checkNames?: string[] }} ctx
 */
export function matchRule(match, ctx) {
  const text = String(ctx.text ?? '');
  const { source, op, value } = match;

  if (source === 'heartbeat') {
    if (op === 'absent') return ctx.heartbeat === null || ctx.heartbeat === undefined;
    if (op === 'equals') return ctx.heartbeat === value;
    return false;
  }
  if (source === 'check_name') {
    const names = ctx.checkNames ?? [];
    if (op === 'absent') return !names.some((n) => String(n).includes(value));
    if (op === 'includes') return names.some((n) => String(n).includes(value));
    return false;
  }
  if (source === 'annotation' || source === 'log' || source === 'job_step') {
    if (op === 'includes') return text.includes(value);
    if (op === 'equals') return text === value;
    if (op === 'regex') return new RegExp(value, 'i').test(text);
    return false;
  }
  return false;
}

/**
 * 按文件顺序匹配；veto（code/config/user）优先收集。
 * @param {string} text annotation/log 拼接
 * @param {{ heartbeat?: string | null, checkNames?: string[], sources?: string[] }} [opts]
 * @returns {{
 *   hits: object[],
 *   veto: object | null,
 *   rematchCandidate: object | null,
 *   primary: object | null,
 * }}
 */
export function classifyFailureText(text, opts = {}) {
  const catalog = loadCatalog();
  const allowedSources = new Set(opts.sources ?? ['annotation', 'log', 'job_step']);
  /** @type {Set<string> | null} */
  const rematchOwners =
    opts.rematchOwners == null ? null : new Set(opts.rematchOwners);
  const ctx = {
    text: String(text ?? ''),
    heartbeat: opts.heartbeat,
    checkNames: opts.checkNames,
  };

  /** @type {object[]} */
  const hits = [];
  for (const sig of catalog.signatures) {
    if (!sig.enabled) continue;
    if (sig.id === 'ci.unknown.unclassified.none') continue;
    const src = sig.match.source;
    if (src === 'heartbeat' && opts.heartbeat === undefined) continue;
    if (src === 'check_name' && !opts.checkNames) continue;
    if (['annotation', 'log', 'job_step'].includes(src) && !allowedSources.has(src)) continue;
    if (!matchRule(sig.match, ctx)) continue;
    hits.push(sig);
  }

  const veto =
    hits.find((h) => VETO_CLASSES.has(h.class) || VETO_OWNERS.has(h.owner)) ?? null;
  const rematchCandidate =
    hits.find(
      (h) =>
        h.class === 'infra' &&
        h.action === 'rerun_failed' &&
        !VETO_OWNERS.has(h.owner) &&
        (rematchOwners == null || rematchOwners.has(h.owner)),
    ) ?? null;

  let primary = veto ?? rematchCandidate ?? hits[0] ?? null;
  if (!primary && String(text ?? '').trim()) {
    primary =
      catalog.signatures.find((s) => s.id === 'ci.unknown.unclassified.none') ?? null;
  }

  return { hits, veto, rematchCandidate, primary };
}

/** @deprecated 兼容旧调用：是否命中任一 A 档 infra rematch 签名 */
export function hasTransientAnnotation(annotations) {
  const { rematchCandidate, veto } = classifyFailureText(annotations);
  return Boolean(rematchCandidate) && !veto;
}

/** @deprecated 兼容旧调用：是否命中 veto class */
export function hasDeterministicFailureSignal(annotations) {
  const { veto } = classifyFailureText(annotations);
  return Boolean(veto);
}
