// A fake Orca: a bots folder laid out the way Orca writes a bot's home, with `bot.json`, `SOUL.md`,
// `MEMORY.md` and the files Orca generates beside them.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A bot to put in the fake bots folder. */
export interface FakeBot {
  name: string;
  /** The default is `bot-<folder>`. */
  id?: string;
  /** The home's folder name. The default is the name in lower case, with `-` for spaces. */
  folder?: string;
  /** The default is Orca's starter soul. `null` leaves `SOUL.md` out. */
  soul?: string | null;
}

/** The soul Orca seeds a new bot with. */
export const starterSoul = (name: string): string =>
  `# ${name}\n\nDescribe ${name} here: what it is for, how it talks, and what it must never do.\n`;

/** The memory Orca seeds a new bot with. */
export const MEMORY = "# Memory\n\nOne line per fact.\n";

const folderOf = (bot: FakeBot): string =>
  bot.folder ?? bot.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

/** Writes `bots` into `root`, each in its own home, and returns `root`. */
export const writeBots = (root: string, bots: readonly FakeBot[]): string => {
  for (const bot of bots) {
    const home = join(root, folderOf(bot));
    mkdirSync(join(home, "memory"), { recursive: true });
    const id = bot.id ?? `bot-${folderOf(bot)}`;
    writeFileSync(
      join(home, "bot.json"),
      `${JSON.stringify({ id, name: bot.name, agent: "claude", members: [] }, null, 2)}\n`,
    );
    writeFileSync(join(home, "AGENTS.md"), `# ${bot.name}\n\nYou are ${bot.name}.\n`);
    writeFileSync(join(home, "CLAUDE.md"), "@AGENTS.md\n");
    writeFileSync(join(home, "MEMORY.md"), MEMORY);
    if (bot.soul !== null) writeFileSync(join(home, "SOUL.md"), bot.soul ?? starterSoul(bot.name));
  }
  return root;
};

/** The `SOUL.md` of the bot in `folder`, or `null` when there's none. */
export const soulOf = (root: string, folder: string): string | null => {
  const file = join(root, folder, "SOUL.md");
  return existsSync(file) ? readFileSync(file, "utf8") : null;
};
