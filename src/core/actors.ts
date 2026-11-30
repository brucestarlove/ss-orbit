/**
 * Who is asking. Orbit has no accounts: a person in the app is the owner, and
 * an agent says its name (ORBIT_AGENT_NAME, or x-orbit-agent-name over HTTP).
 * A host with accounts passes its own actors instead.
 */

import type { Actor } from "./model.ts";
import { cleanActorName } from "./text.ts";

const ALL = ["owner", "read", "write", "claim"];

/** The person using the app on their own Orbit. */
export function localOwnerActor(): Actor {
  return { id: "local", name: "local", type: "human", role: "owner", permissions: [...ALL], boards: ["*"] };
}

/** An agent that didn't say its name. */
export function localAgentActor(): Actor {
  return { id: "local-agent", name: "agent", type: "agent", role: "owner", permissions: [...ALL], boards: ["*"] };
}

/** An agent's name or id from a header, `?agent=` or ORBIT_AGENT_NAME: one clean line with no control or bidi characters, at most 80 characters. */
function cleanField(value: unknown, fallback: string): string {
  const clean = cleanActorName(value).slice(0, 80).trim();
  return clean || fallback;
}

/**
 * Names Orbit's readers take for the person: the command language's answers
 * say "a person" for them, and an older event by one reads as human.
 */
export const PERSON_NAMES: ReadonlySet<string> = new Set(["local", "local-owner", "owner", "human"]);

/** What an agent may not be called or known by, compared in lower case: the person's names, and the words answers use for them. */
const NOT_AN_AGENT = new Set([...PERSON_NAMES, "person", "a person"]);

/**
 * An agent's name or id that would pass for the person's gets `agent` in
 * front, so the agent never takes the person's identity: not its id (which
 * decides "someone else" in notifications and the app's unread dot) and not
 * its name (which cards, comments and every answer record). Every other name
 * and id is kept as it is, so agents' sessions and stored events still match.
 */
function notThePerson(value: string, joiner: string): string {
  return NOT_AN_AGENT.has(value.toLowerCase()) ? `agent${joiner}${value}` : value;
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
  const clean = notThePerson(cleanField(name, "agent"), " ");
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
  const name = notThePerson(cleanField(header("x-orbit-actor-name") || agentName, "agent"), " ");
  const id = notThePerson(cleanField(header("x-orbit-actor-id"), idFromName(name)), "-");
  return { ...localAgentActor(), id, name };
}
