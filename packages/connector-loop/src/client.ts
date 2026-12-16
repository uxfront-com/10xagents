// The one place that talks to n8n Loop: a host call over `POST /api/call` on the account server.

import type { Session } from "./session.ts";

/** The host API version this connector is built against, which Loop checks on every call. */
export const LOOP_API_VERSION = 2;

/** The header Loop reads the client's API version from. */
const API_VERSION_HEADER = "x-n8n-loop-api";

/** Loop's answer to an expired or revoked token. */
const UNAUTHORIZED = 401;
/** Loop's answer to a client whose API version it no longer serves. */
const UPGRADE_REQUIRED = 426;

/** The server and token a call goes out with. */
export type Account = Pick<Session, "dataDir" | "serverUrl" | "token">;

/**
 * Calls the host call `name` with `args` and returns its value. Throws one message for each way
 * Loop can refuse: a bad session, an outdated connector, an HTTP error or a refused call.
 */
export const callLoop = async (
  account: Account,
  name: string,
  args: unknown[],
): Promise<unknown> => {
  const url = `${account.serverUrl.replace(/\/+$/, "")}/api/call`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${account.token}`,
        "content-type": "application/json",
        [API_VERSION_HEADER]: String(LOOP_API_VERSION),
      },
      body: JSON.stringify({ name, args }),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`n8n Loop ${name}: can't reach the account server: ${reason}`, {
      cause: error,
    });
  }
  if (response.status === UNAUTHORIZED) {
    throw new Error(
      `n8n Loop ${name}: the session in ${account.dataDir} is no longer signed in: run loop login`,
    );
  }
  if (response.status === UPGRADE_REQUIRED) {
    throw new Error(
      `n8n Loop ${name}: Loop no longer serves API version ${LOOP_API_VERSION}: update @10xagents/connector-loop`,
    );
  }
  if (!response.ok) throw new Error(`n8n Loop ${name}: HTTP ${response.status}`);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(`n8n Loop ${name}: the answer isn't JSON`);
  }
  if (body && typeof body === "object" && "ok" in body) {
    if (body.ok === true && "value" in body) return body.value;
    if (body.ok === false && "error" in body) {
      throw new Error(`n8n Loop refused ${name}: ${String(body.error)}`);
    }
  }
  throw new Error(`n8n Loop ${name}: expected { ok, value } or { ok, error }`);
};
