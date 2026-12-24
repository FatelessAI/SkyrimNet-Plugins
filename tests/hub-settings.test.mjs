// A hub's own rules: hub.json (lib/hub-settings.mjs), the rule functions that take them, and both CI scripts run for a
// hub other than this one. The other hub is made up: tests/fixtures/second-hub/ is a small hub with one folder of its
// own, gadgets/. This repo has no hub.json, so its own rules are pinned here as they were before hub.json existed.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

import {
  BUILD_INDEX_SCRIPT,
  DASHBOARD_MARKER,
  GOOD_FILES,
  REPO_ROOT,
  errorMessages,
  goodManifest,
  makeBaseDir,
  makeTempDir,
  rmDir,
  runValidate,
  writeFile,
  writePlugin,
} from "./helpers/harness.mjs";
import {
  CODES,
  ROOT_TABLE,
  SKYRIMNET_RULES,
  checkContentPath,
  checkManifestIdentity,
  isReservedAuthorSegment,
} from "../.github/scripts/lib/content-rules.mjs";
import { HUB_SETTINGS_FILE, loadHubRules } from "../.github/scripts/lib/hub-settings.mjs";

const SECOND_HUB = path.join(REPO_ROOT, "tests", "fixtures", "second-hub");
const SECOND_RULES = loadHubRules(SECOND_HUB);

// ----- SkyrimNet's rules ---------------------------------------------------

test("a hub without hub.json has SkyrimNet's rules", () => {
  assert.equal(fs.existsSync(path.join(REPO_ROOT, HUB_SETTINGS_FILE)), false);
  assert.equal(loadHubRules(REPO_ROOT), SKYRIMNET_RULES);
  assert.equal(SKYRIMNET_RULES.id, "skyrimnet");
  assert.equal(SKYRIMNET_RULES.name, "SkyrimNet");
  assert.equal(SKYRIMNET_RULES.versionKey, "min_skyrimnet_version");
  assert.equal(SKYRIMNET_RULES.reservedAuthor, "skyrimnet");
  assert.equal(SKYRIMNET_RULES.statsUrl, "https://fateless.ai/v1/hub/stats");
  assert.equal(SKYRIMNET_RULES.roots, ROOT_TABLE);
  assert.equal(SKYRIMNET_RULES.countBios, true);
  for (const row of ROOT_TABLE) {
    assert.equal(row.schema, undefined, `${row.segment} has no schema of its own`);
    assert.equal(row.pathPattern, undefined, `${row.segment} has no path pattern`);
  }
});

test("SkyrimNet's messages keep their words", () => {
  assert.equal(
    checkContentPath("config/triggers/x.yaml").message,
    "'config/triggers/' is not a content root: config/ holds files only. A folder under it is the pre-library layout " +
      "(config/triggers/, config/actions/); convert the pack with the legacy import assistant.",
  );
  const { issues } = checkManifestIdentity({
    manifest: { id: "skyrimnet.pack", type: "bundle", author: "skyrimnet", version: "1.0.0" },
    pathAuthor: "skyrimnet",
    pathSlug: "pack",
  });
  assert.deepEqual(issues, [
    {
      code: CODES.RESERVED_AUTHOR,
      message:
        "Author 'skyrimnet' is reserved: the author segment 'skyrimnet' and the 'skyrimnet-' prefix are for official " +
        'SkyrimNet content only. Plugin slugs and titles may freely contain "skyrimnet".',
    },
    {
      code: CODES.MIN_VERSION_MISSING,
      message:
        "manifest.min_skyrimnet_version is required for bundles. The dashboard stamps it automatically with the running " +
        "SkyrimNet version at publish time.",
    },
  ]);
});

// ----- hub.json ------------------------------------------------------------

/** Runs `fn` with a copy of the second hub whose hub.json is `settings` (an object, or the raw text). */
function withHub(settings, fn) {
  const dir = makeTempDir("snhub-hub-");
  try {
    fs.cpSync(path.join(SECOND_HUB, "schemas"), path.join(dir, "schemas"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, HUB_SETTINGS_FILE),
      typeof settings === "string" ? settings : JSON.stringify(settings, null, 2),
    );
    return fn(dir);
  } finally {
    rmDir(dir);
  }
}

function secondSettings(change = () => {}) {
  const settings = JSON.parse(fs.readFileSync(path.join(SECOND_HUB, HUB_SETTINGS_FILE), "utf8"));
  change(settings);
  return settings;
}

test("hub.json gives the hub's rules", () => {
  assert.equal(SECOND_RULES.id, "harbornet");
  assert.equal(SECOND_RULES.name, "HarborNet");
  assert.equal(SECOND_RULES.versionKey, "min_harbornet_version");
  assert.equal(SECOND_RULES.reservedAuthor, "harbor");
  assert.equal(SECOND_RULES.statsUrl, "https://hub.example.invalid/harbornet/stats");
  assert.equal(SECOND_RULES.countBios, false);
  assert.deepEqual(SECOND_RULES.roots.map((row) => row.segment), ["prompts", "triggers", "knowledge", "gadgets"]);
  assert.deepEqual(SECOND_RULES.rowBySegment.get("gadgets"), {
    segment: "gadgets",
    category: "gadgets",
    extension: ".json",
    flat: true,
    minEngine: null,
    schema: "gadgets.schema.json",
  });
  assert.equal(SECOND_RULES.rowBySegment.get("prompts").flat, false);
});

const root = (segment, change) => (settings) => change(settings.roots.find((row) => row.segment === segment));

const BAD_SETTINGS = [
  ["text that is not JSON", "{ nope", /not valid JSON/],
  ["a list", "[]", /the file must be a mapping/],
  ...["id", "name", "version_key", "reserved_author", "stats_url", "roots"].map((key) => [
    `no ${key}`,
    secondSettings((s) => delete s[key]),
    new RegExp(`'${key}' is missing`),
  ]),
  ["an unknown key", secondSettings((s) => { s.min_version = "1.0.0"; }), /'min_version' is not a known key/],
  ["an id with a dash", secondSettings((s) => { s.id = "harbor-net"; }), /'id' must be/],
  ["an id over 32 letters", secondSettings((s) => { s.id = "a".repeat(33); }), /'id' must be/],
  ["a name that is no text", secondSettings((s) => { s.name = 3; }), /'name' must be/],
  ["an empty version key", secondSettings((s) => { s.version_key = " "; }), /'version_key' must be/],
  ["a reserved author in capitals", secondSettings((s) => { s.reserved_author = "Harbor"; }), /'reserved_author' must be/],
  ["an http stats address", secondSettings((s) => { s.stats_url = "http://hub.example.invalid/"; }), /'stats_url' must be/],
  ["roots that are no list", secondSettings((s) => { s.roots = {}; }), /'roots' must be/],
  ["no folder at all", secondSettings((s) => { s.roots = []; }), /'roots' must be/],
  ["a folder that is a text", secondSettings((s) => { s.roots = ["prompts"]; }), /roots\[0\] must be a mapping/],
  ...["segment", "category", "extension"].map((key) => [
    `a folder without ${key}`,
    secondSettings((s) => delete s.roots[0][key]),
    new RegExp(`'roots\\[0\\]\\.${key}' is missing`),
  ]),
  ["an unknown key in a folder", secondSettings(root("prompts", (row) => { row.min_engine = "1"; })), /'roots\[0\]\.min_engine' is not a known key/],
  ["a folder inside a folder", secondSettings(root("gadgets", (row) => { row.segment = "a/b"; })), /'roots\[3\]\.segment' must be/],
  ["an extension without its dot", secondSettings(root("gadgets", (row) => { row.extension = "json"; })), /'roots\[3\]\.extension' must be/],
  ["flat as a text", secondSettings(root("triggers", (row) => { row.flat = "yes"; })), /'roots\[1\]\.flat' must be true or false/],
  ["the same folder twice", secondSettings((s) => { s.roots.push({ ...s.roots[1] }); }), /'triggers' is listed twice/],
  ["a pattern that does not compile", secondSettings(root("prompts", (row) => { row.path_pattern = "(["; })), /'roots\[0\]\.path_pattern' is not a valid pattern/],
  ["a pattern without its sentence", secondSettings(root("prompts", (row) => { delete row.path_help; })), /'roots\[0\]\.path_help' is missing/],
  ["a schema that is not there", secondSettings(root("gadgets", (row) => { row.schema = "other.schema.json"; })), /'roots\[3\]\.schema' names schemas\/other\.schema\.json/],
  ["a schema outside schemas/", secondSettings(root("gadgets", (row) => { row.schema = "../hub.json"; })), /'roots\[3\]\.schema' must be/],
  ["a folder of its own without a schema", secondSettings(root("gadgets", (row) => { delete row.schema; })), /'roots\[3\]\.schema' is missing/],
  ["a schema for prompts", secondSettings(root("prompts", (row) => { row.schema = "trigger.schema.json"; })), /'roots\[0\]\.schema' cannot be set/],
];

test("a bad hub.json is refused and the message names the key", async (t) => {
  for (const [name, settings, message] of BAD_SETTINGS) {
    await t.test(name, () => {
      withHub(settings, (dir) => {
        assert.throws(
          () => loadHubRules(dir),
          (e) => {
            assert.match(e.message, /^hub\.json: /);
            assert.match(e.message, message);
            return true;
          },
        );
      });
    });
  }
});

// ----- The rule functions with another hub's rules --------------------------

test("content paths follow the hub's folders", () => {
  const code = (p) => checkContentPath(p, SECOND_RULES).code;
  for (const good of [
    "prompts/pieces/0500_harbor.prompt",
    "prompts/harbor/any/depth.prompt",
    "triggers/storm.yaml",
    "knowledge/harbor.sknpack",
    "gadgets/tools.json",
  ]) {
    assert.equal(code(good), null, good);
  }
  // A folder of the other hub, in both directions.
  assert.equal(code("actions/wave.yaml"), CODES.UNKNOWN_ROOT);
  assert.equal(checkContentPath("gadgets/tools.json").code, CODES.UNKNOWN_ROOT);
  assert.match(
    checkContentPath("actions/wave.yaml", SECOND_RULES).message,
    /Files must live under prompts\/, triggers\/, knowledge\/, gadgets\/\.$/,
  );
  assert.equal(code("gadgets/tools.yaml"), CODES.BAD_EXTENSION);
  // The shared rules run first, for every hub.
  assert.equal(code("gadgets/../tools.json"), CODES.DOT_DOT);
  assert.equal(code("prompts/characters/dynamic/x.prompt"), CODES.RESERVED_DYNAMIC);
});

test("a flat folder refuses a subfolder and says where the file goes", () => {
  const res = checkContentPath("triggers/sea/storm.yaml", SECOND_RULES);
  assert.equal(res.code, CODES.UNKNOWN_ROOT);
  assert.equal(res.message, "'triggers/sea/' is not a content root: files go directly under triggers/.");
  assert.equal(checkContentPath("triggers/sea/storm.yaml").ok, true, "SkyrimNet's triggers/ is not flat");
});

test("a folder's path pattern refuses a wrong place with the hub's own sentence", () => {
  const wrong = ["prompts/pieces/harbor.prompt", "prompts/pieces/sea/0500_harbor.prompt", "prompts/Pieces/harbor.prompt"];
  for (const bad of wrong) {
    const res = checkContentPath(bad, SECOND_RULES);
    assert.equal(res.code, CODES.BAD_LOCATION, bad);
    assert.ok(res.message.includes(bad), res.message);
    assert.match(res.message, /its name starts with a number, as 0500_name\.prompt\.$/);
  }
  // In capitals a right place stays right: the store reads it as the same path.
  assert.equal(checkContentPath("prompts/PIECES/0500_Harbor.prompt", SECOND_RULES).ok, true);
});

test("the reserved author and the version key are the hub's", () => {
  assert.equal(isReservedAuthorSegment("Harbor", SECOND_RULES), true);
  assert.equal(isReservedAuthorSegment("harbor-master", SECOND_RULES), true);
  assert.equal(isReservedAuthorSegment("harbormaster", SECOND_RULES), false);
  assert.equal(isReservedAuthorSegment("skyrimnet", SECOND_RULES), false);
  assert.equal(isReservedAuthorSegment("harbor"), false);

  const identity = (manifest, author = "bob") =>
    checkManifestIdentity({
      manifest: { id: `${author}.pack`, type: "bundle", author, version: "1.0.0", ...manifest },
      pathAuthor: author,
      pathSlug: "pack",
      rules: SECOND_RULES,
    }).issues;
  assert.deepEqual(identity({ min_harbornet_version: "0.2.0" }), []);

  const [missing] = identity({ min_skyrimnet_version: "0.25.0" });
  assert.equal(missing.code, CODES.MIN_VERSION_MISSING);
  assert.match(missing.message, /^manifest\.min_harbornet_version is required[^\n]*running HarborNet version/);

  const [notSemver] = identity({ min_harbornet_version: "0.2" });
  assert.equal(notSemver.code, CODES.MIN_VERSION_NOT_SEMVER);
  assert.match(notSemver.message, /^manifest\.min_harbornet_version '0\.2'/);

  const [reserved] = identity({ min_harbornet_version: "0.2.0" }, "harbor-crew");
  assert.equal(reserved.code, CODES.RESERVED_AUTHOR);
  assert.match(reserved.message, /'harbor-' prefix are for official HarborNet content only/);
});

// ----- validate.mjs for another hub -----------------------------------------

function secondManifest(overrides = {}) {
  return {
    id: "bob.harbor-pack",
    type: "bundle",
    title: "Bob's Harbor Pack",
    tagline: "A fixture plugin.",
    description: "A fixture plugin for the second hub.",
    author: "bob",
    tags: ["test"],
    nsfw: false,
    icon: "package",
    mods: [],
    version: "1.0.0",
    min_harbornet_version: "0.2.0",
    ...overrides,
  };
}

const SECOND_FILES = {
  "prompts/pieces/0500_harbor.prompt": "You know every ship in the harbor.\n",
  "triggers/storm.yaml": "name: storm\nevent: weather.storm\ntext: A storm comes in from the sea.\n",
  "knowledge/harbor.sknpack": JSON.stringify({
    skyrimnet_knowledge_pack: {
      format_version: 3,
      name: "Harbor facts",
      entries: [{ key: "lighthouse", content: "The lighthouse has been dark for a year." }],
    },
  }),
  "gadgets/tools.json": JSON.stringify({ gadgets: [{ name: "lantern", weight: 2 }] }),
};

/** Submits one plugin to a hub; `prepare` can change the base checkout first. */
function submit({
  hubDir = SECOND_HUB,
  manifest = secondManifest(),
  files = SECOND_FILES,
  pluginDir = `plugins/${manifest.id.replace(".", "/")}`,
  plugins = {},
  prepare = () => {},
  prBody = DASHBOARD_MARKER,
} = {}) {
  const baseDir = makeBaseDir({ hubDir, plugins });
  const prDir = makeTempDir("snhub-pr-");
  try {
    prepare(baseDir);
    const changed = writePlugin(prDir, pluginDir, { manifest, files });
    return runValidate({ baseDir, prDir, changed, prBody });
  } finally {
    rmDir(baseDir);
    rmDir(prDir);
  }
}

test("a good plugin of the second hub passes and goes to the agent review", () => {
  const { status, result, stderr } = submit();
  assert.equal(errorMessages(result), "", stderr);
  assert.equal(status, 0);
  assert.deepEqual(result.labels, ["ready-for-agent-review"]);
  assert.equal(result.plugin_root, "plugins/bob/harbor-pack");
});

/** The errors of the good plugin with `files` added or replaced. */
function errorsWith(files) {
  const { status, result } = submit({ files: { ...SECOND_FILES, ...files } });
  assert.equal(status, 1);
  assert.deepEqual(result.labels, ["validation-failed"]);
  return result.errors;
}

test("a trigger is checked with the schema hub.json names", () => {
  const [error, ...rest] = errorsWith({ "triggers/storm.yaml": "name: storm\nevent: weather.storm\n" });
  assert.deepEqual(rest, []);
  assert.equal(error.file, "plugins/bob/harbor-pack/triggers/storm.yaml");
  assert.match(error.message, /^Schema: \/ must have required property 'text'$/);

  // The name rule stays, beside the schema.
  const messages = errorsWith({ "triggers/storm.yaml": "name: gale\nevent: 3\ntext: x\n" }).map((e) => e.message);
  assert.equal(messages.length, 2, messages.join("\n"));
  assert.match(messages[0], /'gale' does not match the filename stem 'storm'/);
  assert.match(messages[1], /^Schema: \/event must be string$/);

  assert.match(errorsWith({ "triggers/storm.yaml": "" })[0].message, /must contain a YAML mapping/);
});

test("a folder of the hub's own is checked with its schema", () => {
  const messages = (content) => errorsWith({ "gadgets/tools.json": content }).map((e) => e.message).join("\n");
  assert.match(messages(JSON.stringify({ gadgets: [{ name: "lantern", weight: -1 }] })), /^Schema: \/gadgets\/0\/weight must be >= 0$/);
  assert.match(messages("{ nope"), /^Not valid JSON: /);
  const tooLarge = { gadgets: Array.from({ length: 2000 }, (_, i) => ({ name: `lantern ${i}`, weight: 1 })) };
  assert.match(messages(JSON.stringify(tooLarge)), /exceeds the 32\.0 KB per-file limit for gadgets\/ files/);
});

test("a folder of the hub's own can hold YAML", () => {
  const yamlGadgets = (baseDir) => {
    const file = path.join(baseDir, HUB_SETTINGS_FILE);
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    settings.roots.find((row) => row.segment === "gadgets").extension = ".yaml";
    fs.writeFileSync(file, JSON.stringify(settings));
  };
  const run = (content) => {
    const { "gadgets/tools.json": _, ...others } = SECOND_FILES;
    return submit({ files: { ...others, "gadgets/tools.yaml": content }, prepare: yamlGadgets }).result;
  };
  assert.equal(errorMessages(run("gadgets:\n  - name: lantern\n    weight: 2\n")), "");
  assert.equal(errorMessages(run("gadgets:\n  - name: lantern\n")), "Schema: /gadgets/0 must have required property 'weight'");
  assert.equal(errorMessages(run("")), "Schema: / must be object");
});

test("a file in the wrong place gets the hub's sentence in the PR", () => {
  const [error] = errorsWith({ "prompts/pieces/harbor.prompt": "text\n" });
  assert.match(error.message, /^Invalid content path \[BAD_LOCATION\]: [^\n]*A prompt piece goes in prompts\/pieces\//);
});

test("a plugin made for one hub fails in the other", () => {
  const skyrimPlugin = submit({ manifest: goodManifest(), files: GOOD_FILES });
  assert.equal(skyrimPlugin.status, 1);
  assert.match(errorMessages(skyrimPlugin.result), /manifest\.min_harbornet_version is required/);

  const secondPlugin = submit({ hubDir: REPO_ROOT });
  assert.equal(secondPlugin.status, 1);
  const messages = errorMessages(secondPlugin.result);
  assert.match(messages, /manifest\.min_skyrimnet_version is required/);
  assert.match(messages, /'gadgets' is not a content root/);
});

test("the human routes name the hub", () => {
  const byHand = submit({ prBody: "" }).result;
  assert.deepEqual(byHand.labels, ["manual-review"]);
  assert.match(byHand.manualReason, /not through the HarborNet dashboard/);

  const manifest = secondManifest({ id: "harbor.pack", author: "harbor" });
  const refused = submit({ manifest }).result;
  assert.match(errorMessages(refused), /Author 'harbor' is reserved/);

  const plugins = { "plugins/harbor/pack": { manifest, files: SECOND_FILES } };
  const official = submit({ manifest: { ...manifest, version: "1.1.0" }, plugins }).result;
  assert.deepEqual(official.labels, ["manual-review"]);
  assert.match(official.manualReason, /official HarborNet content \(the reserved `harbor` author namespace\)/);
});

test("a bad hub.json stops the validator with exit code 1 and no result", () => {
  const { status, result, stderr } = submit({
    prepare: (baseDir) => fs.writeFileSync(path.join(baseDir, HUB_SETTINGS_FILE), "{}"),
  });
  assert.equal(status, 1);
  assert.equal(result, null);
  assert.match(stderr, /^hub\.json: 'id' is missing/);
});

// ----- build-index.mjs for another hub ---------------------------------------

function git(repo, args) {
  const identity = ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid"];
  const plain = ["-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"];
  return execFileSync("git", [...identity, ...plain, ...args], { cwd: repo, encoding: "utf8" });
}

/** Runs build-index.mjs in a throwaway repo: the second hub's settings and schemas, and one plugin. */
function withIndexRepo(prepare, fn) {
  const repo = makeTempDir("snhub-git-");
  try {
    fs.cpSync(SECOND_HUB, repo, { recursive: true });
    writePlugin(repo, "plugins/bob/harbor-pack", {
      manifest: secondManifest(),
      files: { ...SECOND_FILES, "prompts/characters/anna.prompt": "Anna keeps the lighthouse.\n" },
    });
    prepare(repo);
    git(repo, ["init", "--quiet"]);
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "--quiet", "-m", "add the pack"]);
    const proc = spawnSync(process.execPath, [BUILD_INDEX_SCRIPT], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, SKYRIMNET_HUB_STATS_URL: "none" },
    });
    fn(proc, repo);
  } finally {
    rmDir(repo);
  }
}

test("the index of the second hub has its version key and only its own categories", () => {
  withIndexRepo(() => {}, (proc, repo) => {
    assert.equal(proc.status, 0, proc.stderr);
    const index = JSON.parse(fs.readFileSync(path.join(repo, "index.json"), "utf8"));
    assert.equal(index.schema_version, 2);
    const [entry] = index.plugins;
    assert.equal(entry.plugin_id, "bob.harbor-pack");
    assert.equal(entry.min_harbornet_version, "0.2.0");
    assert.equal("min_skyrimnet_version" in entry, false);
    // No `bios` here: a file under prompts/characters/ is a prompt like any other.
    assert.deepEqual(entry.contents, { triggers: 1, prompts: 2, knowledge: 1, gadgets: 1 });
    assert.deepEqual(Object.keys(entry.contents), ["triggers", "prompts", "knowledge", "gadgets"]);
  });
});

test("a bad hub.json stops the index build and leaves the old index", () => {
  const old = '{ "schema_version": 2, "plugins": [] }\n';
  withIndexRepo(
    (repo) => {
      writeFile(repo, "index.json", old);
      writeFile(repo, HUB_SETTINGS_FILE, "{ nope");
    },
    (proc, repo) => {
      assert.equal(proc.status, 1);
      assert.match(proc.stderr, /^hub\.json: not valid JSON/);
      assert.equal(fs.readFileSync(path.join(repo, "index.json"), "utf8"), old);
    },
  );
});
