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
 *   softAuto?: boolean,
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
  try {
    gh(["pr", "merge", String(opts.prNumber), "--repo", opts.repo, "--auto", "--squash"]);
  } catch (err) {
    if (opts.softAuto !== true) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`::warning::fleet --auto 未启用（仓可能未开 Allow auto-merge）: ${msg}`);
    return { autoMerge: true, typeId: type.id, autoEnabled: false };
  }
  return { autoMerge: true, typeId: type.id, autoEnabled: true };
}

/** @param {string[]} argv */
function argOf(argv, name) {
  const i = argv.indexOf(name);
  if (i < 0) return "";
  return argv[i + 1] || "";
}

function ghCli(args) {
  const r = spawnSync("gh", args, { encoding: "utf8" });
  if (r.status !== 0) {
    const err = String(r.stderr || r.stdout || "").trim();
    throw new Error(err || `gh ${args.join(" ")} failed`);
  }
  return r.stdout;
}

function runCli(argv) {
  const cmd = argv[0];
  if (cmd === "apply") {
    const repo = argOf(argv, "--repo");
    const prNumber = Number(argOf(argv, "--pr"));
    const typeId = argOf(argv, "--type");
    if (!repo || !prNumber || !typeId) {
      console.error("usage: fleet-auto-merge.mjs apply --repo owner/name --pr N --type ID [--soft-auto]");
      process.exit(1);
    }
    let catalog = loadFleetCatalog((args) => ghCli(args));
    if (!catalog.types.find((t) => t.id === typeId)) {
      catalog = loadFallbackCatalog();
    }
    const result = applyFleetAutoMerge({
      repo,
      prNumber,
      typeId,
      gh: (args) => ghCli(args),
      catalog,
      softAuto: argv.includes("--soft-auto"),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (cmd === "match") {
    const catalog = loadFallbackCatalog();
    const hit = matchFleetType(catalog, {
      title: argOf(argv, "--title"),
      head: argOf(argv, "--head"),
      labels: argOf(argv, "--labels")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    });
    if (hit?.autoMerge === true) process.stdout.write(`${hit.id}\n`);
    return;
  }
  console.error("usage: fleet-auto-merge.mjs apply|match");
  process.exit(1);
}

const isDirect = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirect) runCli(process.argv.slice(2));
