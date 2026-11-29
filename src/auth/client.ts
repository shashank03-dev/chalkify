// The browser's side of sign-in (Better Auth's React client). It talks to /api/auth on the same origin.
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient();
