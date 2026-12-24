/**
 * Strict numeric semver triple compare for package.json `version` fields (X.Y.Z).
 */

const SEMVER_TRIPLE_RE = /^(\d+)\.(\d+)\.(\d+)/;

/**
 * @param {string} version
 * @returns {[number, number, number] | null}
 */
export function parseSemverTriple(version) {
  const m = SEMVER_TRIPLE_RE.exec(String(version ?? "").trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number} -1 | 0 | 1
 */
export function compareSemver(a, b) {
  const pa = parseSemverTriple(a);
  const pb = parseSemverTriple(b);
  if (!pa || !pb) {
    throw new Error(`compareSemver: invalid version(s) ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
  }
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] < pb[i]) return -1;
    if (pa[i] > pb[i]) return 1;
  }
  return 0;
}

/**
 * @param {string} devVersion
 * @param {string} masterVersion
 * @returns {boolean}
 */
export function isStrictSemverGreater(devVersion, masterVersion) {
  return compareSemver(devVersion, masterVersion) > 0;
}