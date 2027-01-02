// Gives `10xagents` at least a minor in every release, and a major when any package gets one, so its
// version names the release. It runs before `changeset version`, which reads the changeset it writes.
import { globSync, readFileSync, writeFileSync } from "node:fs";

import { readChangesets } from "@changesets/read";

const MAIN_PACKAGE = "10xagents";
const BUMPS = ["none", "patch", "minor", "major"];

/** Returns the largest of these bumps, or `none` without any. */
const largest = (bumps) =>
  bumps.reduce((a, b) => (BUMPS.indexOf(b) > BUMPS.indexOf(a) ? b : a), "none");

const publicPackages = new Set(
  globSync("packages/*/package.json")
    .map((path) => JSON.parse(readFileSync(path, "utf8")))
    .filter((manifest) => !manifest.private)
    .map((manifest) => manifest.name),
);

const releases = (await readChangesets(process.cwd()))
  .flatMap((changeset) => changeset.releases)
  .filter(({ name, type }) => publicPackages.has(name) && type !== "none");

if (releases.length > 0) {
  const needed = largest(["minor", ...releases.map(({ type }) => type)]);
  const pending = largest(
    releases.filter(({ name }) => name === MAIN_PACKAGE).map(({ type }) => type),
  );

  if (pending !== needed) {
    const names = [...new Set(releases.map(({ name }) => `\`${name}\``))].toSorted();
    const list = new Intl.ListFormat("en").format(names);
    writeFileSync(
      ".changeset/bump-main-package.md",
      `---\n"${MAIN_PACKAGE}": ${needed}\n---\n\nMove to a new ${needed} version for this release, which changes ${list}.\n`,
    );
  }
}
