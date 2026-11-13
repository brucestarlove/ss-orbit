/**
 * Who is asking. Orbit has no accounts: a person in the app is the owner, and
 * an agent says its name (ORBIT_AGENT_NAME, or x-orbit-agent-name over HTTP).
 * A host with accounts passes its own actors instead.
 */

import type { Actor } from "./model.ts";
import { asText } from "./text.ts";

const ALL = ["owner", "read", "write", "claim"];

/** The person using the app on their own Orbit. */
export function localOwnerActor(): Actor {
  return { id: "local", name: "local", type: "human", role: "owner", permissions: [...ALL], boards: ["*"] };
}

/** An agent that didn't say its name. */
export function localAgentActor(): Actor {
  return { id: "local-agent", name: "agent", type: "agent", role: "owner", permissions: [...ALL], boards: ["*"] };
}

function cleanField(value: unknown, fallback: string): string {
  const clean = asText(value).trim().replace(/\s+/g, " ").slice(0, 80);
  return clean || fallback;
}

function idFromName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "agent"
  );
}

/** An agent that says its name. */
export function namedAgentActor(name: unknown): Actor {
  const clean = cleanField(name, "agent");
  return { ...localAgentActor(), id: idFromName(clean), name: clean };
}

/**
 * The actor a request's headers say: an agent when it says it is one
 * (`x-orbit-actor-type: agent`) or names itself (`x-orbit-agent-name`), else
 * the owner.
 */
export function actorFromHeaders(header: (name: string) => string | undefined): Actor {
  const type = (header("x-orbit-actor-type") ?? "").trim().toLowerCase();
  const agentName = header("x-orbit-agent-name") ?? "";
  if (type !== "agent" && !agentName.trim()) return localOwnerActor();
  const name = cleanField(header("x-orbit-actor-name") || agentName, "agent");
  const id = cleanField(header("x-orbit-actor-id"), idFromName(name));
  return { ...localAgentActor(), id, name };
}
