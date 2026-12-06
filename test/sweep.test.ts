// The tenant isolation sweep: every route under orgs/{org_id}, called by someone outside the organization, answers
// 404, the same as an organization that doesn't exist. The routes come from the manifest the backend generates, so a
// new endpoint is in the sweep the day it's added, and the test fails until it has a request body below.
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { ROUTES } from "../xano/routes.gen.ts";
import { call, ok, slug, user } from "./client.ts";

type Route = keyof typeof ROUTES;

// A valid body for each write, so a refusal can only come from the membership check, never from validation.
const BODIES: Partial<Record<Route, Record<string, unknown>>> = {
  "PATCH orgs/{org_id}": { name: "Taken over" },
  "PATCH orgs/{org_id}/members/{member_id}": { role: "owner" },
  "PATCH orgs/{org_id}/tickets/{ticket_id}": { status: "closed" },
  "POST orgs/{org_id}/customers": { name: "Mallory", email: "mallory@example.test" },
  "POST orgs/{org_id}/invitations": { email: "mallory@example.test", role: "admin" },
  "POST orgs/{org_id}/macros": { name: "x", body: "x" },
  "POST orgs/{org_id}/tickets": { subject: "x", body: "x", customer_email: "mallory@example.test" },
  "POST orgs/{org_id}/tickets/{ticket_id}/messages": { body: "x" },
  "POST orgs/{org_id}/webhooks": { url: "https://example.test/hook", events: ["ticket.created"] },
  "PUT orgs/{org_id}/sla/{priority}": { first_response_minutes: 1, resolve_minutes: 1 },
};

const ORG_ROUTES = (Object.keys(ROUTES) as Route[]).filter((r) => r.includes(" orgs/{org_id}"));
// Routes that name an object besides the organization: a ticket, a member, a webhook...
const OBJECT_ROUTES = ORG_ROUTES.filter((r) => /\{(?!org_id\b|priority\b)\w+\}/.test(r));

describe("tenant isolation sweep", () => {
  let ids: Record<string, string | number>;
  let stranger: string;
  let strangerOrg: number;

  before(async () => {
    const owner = await user("owner");
    const agent = await user("agent");
    ids = await victimOrg(owner.token, agent);
    // Signed in, with an organization of their own: the realistic attacker.
    stranger = (await user("stranger")).token;
    const rival = { name: "Rival", slug: slug("rival") };
    strangerOrg = (await ok(call("POST orgs", { token: stranger, body: rival }))).id;
  });

  test("the sweep covers every organization route", () => {
    assert.ok(ORG_ROUTES.length >= 28, `only ${ORG_ROUTES.length} routes`);
    const writes = ORG_ROUTES.filter((r) => !/^(GET|DELETE) /.test(r));
    const missing = writes.filter((r) => !(r in BODIES) && !/\/(retry|ping)$/.test(r));
    assert.deepEqual(missing, [], "add a request body for each new write route");
  });

  // The victim's ids for each {param} a route names; org_id can be swapped.
  const params = (route: Route, orgId = ids.org_id) =>
    Object.fromEntries(
      [...route.matchAll(/\{(\w+)\}/g)].map(([, k]) => [k, k === "org_id" ? orgId : ids[k]]),
    );
  const asStranger = (route: Route, orgId?: string | number) =>
    call(route, { token: stranger, params: params(route, orgId), body: BODIES[route] as never });

  // #region sweep
  // 1. Their URL: a stranger asks for the victim's organization.
  for (const route of ORG_ROUTES) {
    test(`a stranger gets 404 from ${route}`, async () => {
      const res = await asStranger(route);
      assert.equal(res.status, 404, JSON.stringify(res.json));
    });
  }

  // 2. Your URL: the stranger's own organization, with the victim's ids.
  for (const route of OBJECT_ROUTES) {
    const name = `another org's id is a 404 from ${route}, via your URL`;
    test(name, async () => {
      const res = await asStranger(route, strangerOrg);
      assert.equal(res.status, 404, JSON.stringify(res.json));
    });
  }
  // #endregion
});

// An organization with one of everything a route can name: a member, a customer, a ticket, a saved reply, a
// webhook and a delivery.
async function victimOrg(owner: string, agent: { token: string; email: string }) {
  const org = (await ok(call("POST orgs", { token: owner, body: { name: "Larkspur", slug: slug("larkspur") } }))).id;
  const p = { org_id: org };
  const invite = await ok(call("POST orgs/{org_id}/invitations", { token: owner, params: p, body: { email: agent.email, role: "agent" } }));
  const member = await ok(call("POST invitations/accept", { token: agent.token, body: { token: invite.token } }));
  const ticket = await ok(call("POST orgs/{org_id}/tickets", { token: owner, params: p, body: { subject: "Stove leaks", body: "x", customer_email: "ruth@example.test" } }));
  const macro = await ok(call("POST orgs/{org_id}/macros", { token: owner, params: p, body: { name: "Thanks", body: "Thanks!" } }));
  const { webhook } = await ok(call("POST orgs/{org_id}/webhooks", { token: owner, params: p, body: { url: "https://example.test/hook", events: ["ticket.created"] } }));
  const delivery = await ok(call("POST orgs/{org_id}/webhooks/{webhook_id}/ping", { token: owner, params: { ...p, webhook_id: webhook.id } }));
  return {
    org_id: org,
    member_id: member.id,
    ticket_id: ticket.id,
    customer_id: ticket.customer,
    macro_id: macro.id,
    webhook_id: webhook.id,
    delivery_id: delivery.id,
    priority: "normal",
  };
}
