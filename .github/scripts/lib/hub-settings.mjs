// A hub's own rules, read from the hub.json at its root. SkyrimNet's hub has none: its rules are SKYRIMNET_RULES.
// Node built-ins only, because the index job installs no packages.

import fs from "node:fs";
import path from "node:path";

import { SKYRIMNET_RULES, makeHubRules } from "./content-rules.mjs";

export const HUB_SETTINGS_FILE = "hub.json";

const isText = (value) => typeof value === "string" && value.trim().length > 0;
const matches = (pattern) => (value) => typeof value === "string" && pattern.test(value);
const isHttpsUrl = (value) => typeof value === "string" && /^https:\/\//.test(value) && URL.canParse(value);

// key: [what it must be, the check, optional]
const HUB_KEYS = {
  id: ["1 to 32 lowercase letters or digits", matches(/^[a-z0-9]{1,32}$/)],
  name: ["a text", isText],
  version_key: ["a text", isText],
  reserved_author: ["lowercase letters, digits, '_' and '-'", matches(/^[a-z0-9_-]+$/)],
  stats_url: ["an https address", isHttpsUrl],
  roots: ["a list with at least one folder", (value) => Array.isArray(value) && value.length > 0],
};

const ROOT_KEYS = {
  segment: ["a folder name of lowercase letters, digits, '_' and '-'", matches(/^[a-z0-9_-]+$/)],
  category: ["a text", isText],
  extension: ["a file extension with its dot, as .yaml", matches(/^\.[A-Za-z0-9.]*[A-Za-z0-9]$/)],
  flat: ["true or false", (value) => typeof value === "boolean", "optional"],
  path_pattern: ["a text", isText, "optional"],
  path_help: ["a text", isText, "optional"],
  schema: ["a .json file name", matches(/^[A-Za-z0-9._-]+\.json$/), "optional"],
};

// The folders the validator checks without a schema of the hub's: prompts are text, a trigger's name is compared with
// its file name, and knowledge packs always go through knowledge-pack.schema.json.
const BUILT_IN_ROOTS = ["prompts", "triggers", "knowledge"];

function fail(message) {
  throw new Error(`${HUB_SETTINGS_FILE}: ${message}`);
}

function checkKeys(object, keys, at) {
  if (object === null || typeof object !== "object" || Array.isArray(object)) {
    fail(`${at === "" ? "the file" : at} must be a mapping.`);
  }
  const prefix = at === "" ? "" : `${at}.`;
  for (const key of Object.keys(object)) {
    if (!Object.hasOwn(keys, key)) fail(`'${prefix}${key}' is not a known key.`);
  }
  for (const [key, [expected, check, optional]] of Object.entries(keys)) {
    if (object[key] === undefined) {
      if (!optional) fail(`'${prefix}${key}' is missing.`);
    } else if (!check(object[key])) {
      fail(`'${prefix}${key}' must be ${expected}.`);
    }
  }
}

function readRoot(raw, at, hubDir) {
  checkKeys(raw, ROOT_KEYS, at);
  const { segment, category, extension, flat = false, path_pattern: pattern, path_help: pathHelp, schema } = raw;

  const row = { segment, category, extension, flat, minEngine: null };
  if (pattern !== undefined) {
    try {
      // Without case, as the engine's store and Windows compare paths.
      row.pathPattern = new RegExp(pattern, "i");
    } catch (e) {
      fail(`'${at}.path_pattern' is not a valid pattern: ${e.message}`);
    }
    if (pathHelp === undefined) fail(`'${at}.path_help' is missing: a path_pattern needs the sentence authors read.`);
  }
  if (pathHelp !== undefined) row.pathHelp = pathHelp;

  if (schema === undefined) {
    if (!BUILT_IN_ROOTS.includes(segment)) {
      fail(`'${at}.schema' is missing: nothing else checks the files of ${segment}/.`);
    }
  } else {
    if (segment === "prompts" || segment === "knowledge") {
      fail(`'${at}.schema' cannot be set for ${segment}/: its files have their own check.`);
    }
    if (!fs.existsSync(path.join(hubDir, "schemas", schema))) {
      fail(`'${at}.schema' names schemas/${schema}, which does not exist.`);
    }
    row.schema = schema;
  }
  return Object.freeze(row);
}

// The rules of the hub checked out at `hubDir`: SkyrimNet's without a hub.json, an Error naming the key for a bad one.
export function loadHubRules(hubDir) {
  const file = path.join(hubDir, HUB_SETTINGS_FILE);
  if (!fs.existsSync(file)) return SKYRIMNET_RULES;

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    fail(`not valid JSON: ${e.message}`);
  }
  checkKeys(raw, HUB_KEYS, "");

  const roots = raw.roots.map((root, i) => readRoot(root, `roots[${i}]`, hubDir));
  const seen = new Set();
  for (const { segment } of roots) {
    if (seen.has(segment)) fail(`the folder '${segment}' is listed twice in 'roots'.`);
    seen.add(segment);
  }

  return makeHubRules({
    id: raw.id,
    name: raw.name,
    versionKey: raw.version_key,
    reservedAuthor: raw.reserved_author,
    statsUrl: raw.stats_url,
    roots: Object.freeze(roots),
  });
}
