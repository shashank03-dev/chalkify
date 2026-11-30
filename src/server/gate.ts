// Every app route goes through here: a signed-in person, then (for paid calls) today's limit, then the handler.
// Kept apart from the handlers so each handler stays testable on its own, and a route without a gate stands out.
import type { SignedIn } from "./auth";
import type { Metered } from "./quota";

export interface Gate {
  user(req: Request): Promise<SignedIn | null>;
  take(userId: string, what: Metered): Promise<boolean>;
  giveBack(userId: string, what: Metered): Promise<void>;
}

/** Set by a handler on an answer that must not count against today's limit (the board's warm-up); never sent on. */
export const UNCOUNTED = "x-chalkify-uncounted";

/** Sent by the browser with every save: the id of the person whose data it is. */
export const OWNER_HEADER = "x-chalkify-owner";

const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** The route's handler, run only for a signed-in person within today's limit (`what` null: not metered). */
export function gated(gate: () => Gate, what: Metered | null, run: (req: Request, who: SignedIn) => Promise<Response> | Response) {
  return async (req: Request): Promise<Response> => {
    const g = gate();
    const who = await g.user(req);
    if (!who) return json(401, { error: "signed_out" });
    // A save says whose data it carries. A page left open as one person, sending after someone else signed in here,
    // must never write into the new person's account.
    const owner = req.headers.get(OWNER_HEADER);
    if (owner !== null && owner !== who.id) return json(409, { error: "wrong_account" });
    if (!what) return run(req, who);
    // Taken first, so calls at once can never pass the limit together; given back when nothing useful came of it.
    if (!(await g.take(who.id, what))) return json(429, { error: "daily_limit", what });
    let res: Response;
    try {
      res = await run(req, who);
    } catch (e) {
      await g.giveBack(who.id, what);
      throw e;
    }
    if (!res.ok || res.headers.has(UNCOUNTED)) {
      await g.giveBack(who.id, what);
      res.headers.delete(UNCOUNTED);
    }
    return res;
  };
}
