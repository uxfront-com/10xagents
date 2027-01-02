import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

// Each test starts several processes, which takes longer on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const root = fileURLToPath(new URL("..", import.meta.url));
const script = join(root, "scripts/bump-main-package.mjs");
const changesetCli = join(root, "node_modules/@changesets/cli/bin.js");

const MAIN = "10xagents";
const ORCA = "@10xagents/connector-orca";
const LOOP = "@10xagents/connector-loop";
const PRIVATE = "private-package";

const peerDependencies = { [MAIN]: "workspace:^" };
const manifests = {
  cli: { name: MAIN, version: "1.1.0" },
  orca: { name: ORCA, version: "0.1.0", peerDependencies },
  loop: { name: LOOP, version: "1.1.0", peerDependencies },
  private: { name: PRIVATE, version: "1.0.0", private: true },
};

let workspace;

// A workspace with this repository's Changesets configuration, where the real CLI can run. Formatting
// is off, since it goes through pnpm, which would install into the linked `node_modules`.
beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "bump-main-package-"));
  mkdirSync(join(workspace, ".changeset"));
  const config = JSON.parse(readFileSync(join(root, ".changeset/config.json"), "utf8"));
  writeFileSync(
    join(workspace, ".changeset/config.json"),
    JSON.stringify({ ...config, format: false }),
  );
  cpSync(join(root, "pnpm-workspace.yaml"), join(workspace, "pnpm-workspace.yaml"));
  mkdirSync(join(workspace, "node_modules"));
  symlinkSync(join(root, "node_modules/@changesets"), join(workspace, "node_modules/@changesets"));
  writeFileSync(join(workspace, "package.json"), JSON.stringify({ name: "root", private: true }));
  for (const [folder, manifest] of Object.entries(manifests)) {
    mkdirSync(join(workspace, "packages", folder), { recursive: true });
    writeFileSync(join(workspace, "packages", folder, "package.json"), JSON.stringify(manifest));
  }
  execFileSync("git", ["init", "--quiet"], { cwd: workspace });
});

afterEach(() => rmSync(workspace, { recursive: true, force: true }));

const run = (...args) => execFileSync(process.execPath, args, { cwd: workspace, stdio: "pipe" });
const bumpMainPackage = () => run(script);
const applyVersions = () => run(changesetCli, "version");

function addChangeset(id, releases) {
  const lines = Object.entries(releases).map(([name, type]) => `"${name}": ${type}`);
  const text = `---\n${lines.join("\n")}\n---\n\nSummary of ${id}.\n`;
  writeFileSync(join(workspace, `.changeset/${id}.md`), text);
}

const changesetFiles = () =>
  readdirSync(join(workspace, ".changeset")).filter((file) => file.endsWith(".md"));

const versions = () =>
  Object.fromEntries(
    Object.keys(manifests).map((folder) => {
      const path = join(workspace, "packages", folder, "package.json");
      return [folder, JSON.parse(readFileSync(path, "utf8")).version];
    }),
  );

const addedChangeset = () =>
  readFileSync(join(workspace, ".changeset/bump-main-package.md"), "utf8");

const mainChangelog = () => {
  const path = join(workspace, "packages/cli/CHANGELOG.md");
  return existsSync(path) ? readFileSync(path, "utf8") : "";
};

const unchanged = { cli: "1.1.0", orca: "0.1.0", loop: "1.1.0", private: "1.0.0" };

test.each(["patch", "minor"])("a %s to a connector gives the main package a minor", (type) => {
  addChangeset("orca", { [ORCA]: type });
  bumpMainPackage();
  applyVersions();

  const orca = type === "patch" ? "0.1.1" : "0.2.0";
  expect(versions()).toEqual({ ...unchanged, cli: "1.2.0", orca });
});

test("a patch to the main package becomes a minor, and its own entry stays", () => {
  addChangeset("main", { [MAIN]: "patch" });
  bumpMainPackage();
  applyVersions();

  expect(versions()).toEqual({ ...unchanged, cli: "1.2.0" });
  expect(mainChangelog()).toContain("Summary of main.");
});

test("a major to a connector gives the main package a major, over its own minor", () => {
  addChangeset("main", { [MAIN]: "minor" });
  addChangeset("loop", { [LOOP]: "major" });
  bumpMainPackage();
  applyVersions();

  expect(versions()).toMatchObject({ cli: "2.0.0", loop: "2.0.0" });
});

test.each(["minor", "major"])("a %s to the main package gets no second changeset", (type) => {
  addChangeset("main", { [MAIN]: type, [ORCA]: "patch" });
  bumpMainPackage();

  expect(changesetFiles()).toEqual(["main.md"]);
});

test("no changeset, or one that bumps no public package, adds nothing", () => {
  bumpMainPackage();
  expect(changesetFiles()).toEqual([]);

  addChangeset("none", { [ORCA]: "none" });
  addChangeset("private", { [PRIVATE]: "major" });
  bumpMainPackage();
  expect(changesetFiles()).toEqual(["none.md", "private.md"]);
});

test("a second run gives the same versions and the same entry", () => {
  addChangeset("orca", { [ORCA]: "patch" });
  bumpMainPackage();
  const first = addedChangeset();
  bumpMainPackage();
  expect(addedChangeset()).toBe(first);

  applyVersions();
  expect(versions()).toEqual({ ...unchanged, cli: "1.2.0", orca: "0.1.1" });
});

test("the changelog entry names every package that changed, once", () => {
  addChangeset("orca", { [ORCA]: "patch" });
  addChangeset("both", { [ORCA]: "minor", [LOOP]: "patch" });
  bumpMainPackage();
  applyVersions();

  expect(mainChangelog()).toContain(
    `Move to a new minor version for this release, which changes \`${LOOP}\` and \`${ORCA}\`.`,
  );
});
