// A tiny typed client for the tests: paths and request types come from xano/routes.gen.ts, so a renamed endpoint
// or input breaks the tests at compile time. The backend is the one `npm run xano:deploy` started (.env.local).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ROUTES, routePath, routeUrl } from "../xano/routes.gen.ts";

export const base =
  process.env.XANO_URL ?? /^VITE_XANO_HOST=(.+)$/m.exec(readFileSync(".env.local", "utf8"))?.[1];
if (!base) throw new Error("No backend URL: run `npm run xano:deploy` first, or set XANO_URL.");

export type Route = keyof typeof ROUTES;
export type Res = { status: number; json: any };

export async function call(
  route: Route,
  opts: { token?: string; body?: Record<string, unknown>; params?: Record<string, string | number>; query?: Record<string, string> } = {},
): Promise<Res> {
  const path = routePath(route as never, opts.params as never);
  const url = new URL(routeUrl(path, base));
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method: ROUTES[route].verb,
    headers: {
      ...(opts.body ? { "content-type": "application/json" } : {}),
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

export async function ok(res: Promise<Res> | Res, status = 200) {
  const r = await res;
  assert.equal(r.status, status, `expected ${status}, got ${r.status}: ${JSON.stringify(r.json)}`);
  return r.json;
}

// A new user per call, so a run never depends on what an earlier one left behind.
export async function user(name: string) {
  const email = `${name}-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const { authToken } = await ok(call("POST auth/signup", { body: { name, email, password: "test-pass-1" } }));
  const me = await ok(call("GET auth/me", { token: authToken }));
  return { token: authToken as string, id: me.id as number, email };
}

export const slug = (s: string) => `${s}-${crypto.randomUUID().slice(0, 8)}`;
