// The one client the app uses. Paths, verbs and request types come from the generated route manifest, and row
// types from the backend's table defs, so a renamed endpoint, input or column is a compile error here.
import type { InferRow } from "@xano/sdk";
import type * as T from "../../../xano/tables.js";
import { ROUTES, routePath, routeUrl } from "../../../xano/routes.gen.js";
import { session } from "./session";

declare global {
  interface Window {
    XANO_HOST?: string;
  }
}

/** The backend: injected as window.XANO_HOST by `deploy --static`, or VITE_XANO_HOST in dev. */
export const XANO_HOST: string =
  (typeof window !== "undefined" && window.XANO_HOST) || import.meta.env.VITE_XANO_HOST || "";

export type Route = keyof typeof ROUTES;
export type Org = InferRow<typeof T.organization>;
export type Membership = InferRow<typeof T.membership> & { name?: string; email?: string; slug?: string };
export type Ticket = InferRow<typeof T.ticket> & { customer_name?: string; customer_email?: string };
export type Message = InferRow<typeof T.ticketMessage> & { author_user_name?: string | null };
export type Customer = InferRow<typeof T.customer>;
export type Macro = InferRow<typeof T.macro>;
export type Sla = InferRow<typeof T.slaPolicy>;
export type Webhook = InferRow<typeof T.webhook>;
export type Delivery = InferRow<typeof T.webhookDelivery>;
export type AuditEvent = InferRow<typeof T.auditEvent> & { actor_name?: string | null };
export type Invitation = InferRow<typeof T.invitation>;
export type Page<R> = { items: R[]; curPage: number; nextPage: number | null; prevPage: number | null; itemsTotal: number; pageTotal: number };
export type Role = "viewer" | "agent" | "admin" | "owner";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Opts = { params?: Record<string, string | number>; query?: Record<string, string | number | undefined>; body?: unknown; token?: string };

export async function api<R = any>(route: Route, opts: Opts = {}): Promise<R> {
  const url = new URL(routeUrl(routePath(route as never, opts.params as never), XANO_HOST), window.location.href);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
  const token = opts.token ?? session.get()?.token;
  const res = await fetch(url, {
    method: ROUTES[route].verb,
    headers: {
      ...(opts.body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const json = await res.json().catch(() => null);
  if (res.status === 401) session.clear();
  if (!res.ok) throw new ApiError(res.status, json?.message ?? `${res.status} ${res.statusText}`);
  return json as R;
}

export const ROLE_RANK: Record<Role, number> = { viewer: 0, agent: 1, admin: 2, owner: 3 };
export const can = (role: Role | undefined, min: Role) => role !== undefined && ROLE_RANK[role] >= ROLE_RANK[min];
