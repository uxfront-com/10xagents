// The Orca connector: syncs each agent of a target to the Orca bot of the same name, with the
// agent's prompt as the bot's SOUL.md, through the bots folder Orca keeps on this computer.

import { homedir } from "node:os";

import type {
  Change,
  Connector,
  ConnectorIssue,
  LiveState,
  Place,
  PullOptions,
  RenderedSetup,
  RenderedTarget,
} from "10xagents";

import { applyChanges } from "./apply.ts";
import { nameKey, planChanges } from "./plan.ts";
import type { OrcaLive } from "./pull.ts";
import { pull } from "./pull.ts";

export type { LiveBot, OrcaLive } from "./pull.ts";

/** The platform this connector syncs to. */
export const platform = "orca";

/** The longest bot name Orca takes. */
const MAX_NAME = 64;

export interface OrcaConnectorOptions {
  /** The home folder Orca's bots folder is in. The default is the user's. */
  home?: string;
}

const isLive = (live: LiveState): live is OrcaLive => live.connector === platform;

/**
 * What Orca would refuse in `rendered`, a bot name that's empty or too long, and two agents whose
 * names differ only in case, which the connector would match to one bot.
 */
export const validate = (rendered: RenderedSetup): ConnectorIssue[] => {
  const issues: ConnectorIssue[] = [];
  // The first agent with each name, since Orca bots are matched by name, in any case.
  const named = new Map<string, string>();
  for (const agent of rendered.agents) {
    const name = agent.name.trim();
    const first = named.get(nameKey(name));
    if (first === undefined) named.set(nameKey(name), agent.id);
    else if (name) {
      issues.push({
        field: `agents.${agent.id}.name`,
        message: `is also agents.${first}'s name, and Orca matches bots by name in any case: give each agent its own`,
      });
    }
    if (!name) {
      issues.push({
        field: `agents.${agent.id}.name`,
        message: "is empty, and Orca needs a bot name",
      });
    }
    if (name.length > MAX_NAME) {
      issues.push({
        field: `agents.${agent.id}.name`,
        message: `is ${name.length} characters, over Orca's ${MAX_NAME}`,
      });
    }
  }
  return issues;
};

/** An Orca connector that finds the bots folder from `options`. */
export const createConnector = (options: OrcaConnectorOptions = {}): Connector => ({
  id: platform,
  capabilities: {
    // Orca has no context every bot reads, so each bot's soul carries the global traits.
    sharedContext: false,
    workflowPerIssue: false,
    squads: false,
    skills: false,
    metrics: [],
  },
  validate,
  place: (live: LiveState): Place => {
    if (!isLive(live)) throw new Error("not an Orca connector's live state");
    return {
      name: live.name,
      // The bots folder this pull read, so a re-check reads the same one.
      pull: {
        profile: live.botsFolder,
        ...(live.workspace === undefined ? {} : { workspace: live.workspace }),
      },
    };
  },
  // Read when `pull` runs, not when the module loads, so the caller's home is the one seen.
  pull: (_target: RenderedTarget, pullOptions: PullOptions = {}): Promise<LiveState> =>
    pull(pullOptions, options.home ?? homedir()),
  plan: (rendered: RenderedSetup, live: LiveState): Promise<Change[]> => {
    if (!isLive(live)) return Promise.reject(new Error("not an Orca connector's live state"));
    return Promise.resolve(planChanges(rendered, live));
  },
  apply: applyChanges,
});

export const connector: Connector = createConnector();

export default connector;
