// A rename that fails after the temporary file is written, which only a mocked `renameSync` can
// make happen once the soul has been read.

import { readdirSync } from "node:fs";
import type * as Fs from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { createConnector } from "../src/index.ts";
import { soulOf, starterSoul } from "./fake-orca.ts";
import { botsFolder, planned } from "./helpers.ts";

const renameSync = vi.hoisted(() => vi.fn());

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof Fs>();
  renameSync.mockImplementation(fs.renameSync);
  return { ...fs, renameSync };
});

describe("apply", () => {
  it("removes the temporary file when the rename fails", async () => {
    const root = botsFolder([{ name: "Lead" }]);
    const changes = await planned(root, "Lead", "Lead the work.");
    renameSync.mockImplementationOnce(() => {
      throw new Error("EXDEV: cross-device link not permitted, rename");
    });

    const result = await createConnector().apply(changes);

    expect(renameSync).toHaveBeenCalledOnce();
    expect(result?.failed.map((failure) => failure.message)).toEqual([
      "EXDEV: cross-device link not permitted, rename",
    ]);
    expect(soulOf(root, "lead")).toBe(starterSoul("Lead"));
    expect(readdirSync(join(root, "lead")).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });
});
