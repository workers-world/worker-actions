/**
 * Fleet catalog 读取与 bot PR auto-merge。
 * SSOT 在 workers-world/worker-support-action fleet/auto-merge-catalog.json；
 * 本文件内嵌副本作离线/拉取失败回退，字段须与 SSOT 对齐。
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const FALLBACK_CATALOG_PATH = join(HERE, "fleet-auto-merge-catalog.json");
export const CATALOG_REPO = "workers-world/worker-support-action";
export const CATALOG_PATH = "fleet/auto-merge-catalog.json";

/** @typedef {{ id: string, autoMerge: boolean, title?: string, titlePrefix?: string, headPrefix?: string }} FleetType */
/** @typedef {{ readyLabel?: string, types: FleetType[] }} FleetCatalog */

/** @returns {FleetCatalog} */
export function loadFallbackCatalog() {
  return JSON.parse(readFileSync(FALLBACK_CATALOG_PATH, "utf8"));
}

/**
 * @param {(args: string[]) => string} gh
 * @returns {FleetCatalog}
 */
export function loadFleetCatalog(gh) {
  try {
    const b64 = gh([
      "api",
      `repos/${CATALOG_REPO}/contents/${CATALOG_PATH}`,
      "--jq",
      ".content",
    ]);
    const json = Buffer.from(String(b64).replace(/\n/g, ""), "base64").toString("utf8");
    const parsed = JSON.parse(json);
    if (parsed && Array.isArray(parsed.types)) return parsed;
  } catch {
    // fallback below
  }
  return loadFallbackCatalog();
}

/** @param {FleetType} type @param {string} title @param {string} [head] */
export function typeMatches(type, title, head = "") {
  const t = String(title || "");
  const h = String(head || "");
  let titleOk = false;
  if (type.title) titleOk = t === type.title;
  else if (type.titlePrefix) titleOk = t.startsWith(type.titlePrefix);
  else titleOk = true;
  if (!titleOk) return false;
  if (type.headPrefix && h && !h.startsWith(type.headPrefix) && h !== type.headPrefix) {
    return false;
  }
  return true;
}

/**
 * @param {FleetCatalog} catalog
 * @param {{ title?: string, head?: string, labels?: string[] }} pr
 * @returns {FleetType | null}
 */
export function matchFleetType(catalog, pr) {
  const labels = pr.labels || [];
  for (const type of catalog.types) {
    if (labels.includes(`fleet:${type.id}`)) return type;
  }
  for (const type of catalog.types) {
    if (typeMatches(type, pr.title || "", pr.head || "")) return type;
  }
  return null;
}

/**
 * @param {{
 *   repo: string,
 *   prNumber: number,
 *   typeId: string,
 *   body?: string,
 *   gh: (args: string[]) => string,
 *   catalog?: FleetCatalog,
 * }} opts
 */
export function applyFleetAutoMerge(opts) {
  const catalog = opts.catalog || loadFallbackCatalog();
  const type = catalog.types.find((t) => t.id === opts.typeId);
  if (!type) {
    throw new Error(`unknown fleet type ${opts.typeId}`);
  }
  const ready = catalog.readyLabel || "fleet:ready";
  const typeLabel = `fleet:${type.id}`;
  const gh = opts.gh;

  const ensure = (name, color, desc) => {
    spawnSync("gh", ["label", "create", name, "--repo", opts.repo, "--color", color, "--description", desc], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  };
  ensure(ready, "0e8a16", "Fleet bot PR ready for destin auto-merge when checks pass");
  ensure(typeLabel, "1d76db", `Fleet bot PR type ${type.id}`);

  const editArgs = ["pr", "edit", String(opts.prNumber), "--repo", opts.repo, "--add-label", typeLabel];
  if (opts.body) {
    editArgs.push("--body", opts.body);
  }
  gh(editArgs);

  if (type.autoMerge !== true) {
    spawnSync("gh", ["pr", "edit", String(opts.prNumber), "--repo", opts.repo, "--remove-label", ready], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { autoMerge: false, typeId: type.id };
  }

  gh(["pr", "edit", String(opts.prNumber), "--repo", opts.repo, "--add-label", ready]);
  gh(["pr", "merge", String(opts.prNumber), "--repo", opts.repo, "--auto", "--squash"]);
  return { autoMerge: true, typeId: type.id };
}
