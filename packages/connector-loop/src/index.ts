// The n8n Loop connector: syncs each agent of a target to a Loop bot, with its name and prompt,
// through the account server `loop login` signed in to.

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
import { planChanges } from "./plan.ts";
import type { LoopLive } from "./pull.ts";
import { pull } from "./pull.ts";

export type { LiveBot, LoopLive } from "./pull.ts";

/** The platform this connector syncs to. */
export const platform = "loop";

/** The longest bot name Loop takes, after trimming. */
const MAX_NAME = 60;
/** The longest job Loop takes, after trimming. */
const MAX_JOB = 20_000;

export interface LoopConnectorOptions {
  /** The environment to read `LOOP_DATA_DIR`, `APPDATA` and `XDG_DATA_HOME` from. The default is `process.env`. */
  env?: Record<string, string | undefined>;
  /** The home folder the desktop app's data folder is in. The default is the user's. */
  home?: string;
  /** The platform whose data folder to look in. The default is this one. */
  platform?: NodeJS.Platform;
}

const isLive = (live: LiveState): live is LoopLive => live.connector === platform;

/**
 * What Loop would refuse in `rendered`, a bot name or job that's empty or too long, and two agents
 * with one name, which would make two bots the connector can't tell apart.
 */
export const validate = (rendered: RenderedSetup): ConnectorIssue[] => {
  const issues: ConnectorIssue[] = [];
  // The first agent with each name, since Loop bots are matched by name.
  const named = new Map<string, string>();
  for (const agent of rendered.agents) {
    const name = agent.name.trim();
    const first = named.get(name);
    if (first === undefined) named.set(name, agent.id);
    else if (name) {
      issues.push({
        field: `agents.${agent.id}.name`,
        message: `is also agents.${first}'s name, and Loop matches bots by name: give each agent its own`,
      });
    }
    if (!name)
      issues.push({
        field: `agents.${agent.id}.name`,
        message: "is empty, and Loop needs a bot name",
      });
    if (name.length > MAX_NAME) {
      issues.push({
        field: `agents.${agent.id}.name`,
        message: `is ${name.length} characters, over Loop's ${MAX_NAME}`,
      });
    }
    const job = agent.instructions.trim();
    if (job.length > MAX_JOB) {
      issues.push({
        field: `agents.${agent.id}`,
        message: `renders a prompt of ${job.length} characters, over Loop's ${MAX_JOB} for a bot's job`,
      });
    }
  }
  return issues;
};

/** An n8n Loop connector that finds Loop's data folder from `options`. */
export const createConnector = (options: LoopConnectorOptions = {}): Connector => ({
  id: platform,
  capabilities: {
    // Loop has no context every bot reads, so each bot's job carries the global traits.
    sharedContext: false,
    workflowPerIssue: false,
    squads: false,
    skills: false,
    metrics: [],
  },
  validate,
  place: (live: LiveState): Place => {
    if (!isLive(live)) throw new Error("not an n8n Loop connector's live state");
    return {
      name: live.name,
      // The data folder this pull read, so a re-check reads the same account.
      pull: {
        profile: live.account.dataDir,
        ...(live.workspace === undefined ? {} : { workspace: live.workspace }),
      },
    };
  },
  // Read when `pull` runs, not when the module loads, so the caller's environment is the one seen.
  pull: (_target: RenderedTarget, pullOptions: PullOptions = {}): Promise<LiveState> =>
    pull(pullOptions, {
      env: options.env ?? process.env,
      home: options.home ?? homedir(),
      platform: options.platform ?? process.platform,
    }),
  plan: (rendered: RenderedSetup, live: LiveState): Promise<Change[]> => {
    if (!isLive(live)) return Promise.reject(new Error("not an n8n Loop connector's live state"));
    return Promise.resolve(planChanges(rendered, live));
  },
  apply: applyChanges,
});

export const connector: Connector = createConnector();

export default connector;
