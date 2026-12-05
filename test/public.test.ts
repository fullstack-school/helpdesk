import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { call, ok, slug, user } from "./client.ts";

describe("public support form and demo", () => {
  test("a customer opens a ticket from the support form without signing in", async () => {
    const owner = await user("owner");
    const s = slug("larkspur");
    const org = (await ok(call("POST orgs", { token: owner.token, body: { name: "Larkspur", slug: s } }))).id;
    const res = await ok(call("POST support/{slug}/tickets", { params: { slug: s }, body: { name: "Maya", email: "maya@example.test", subject: "Broken zip", body: "It sticks." } }));
    assert.deepEqual(Object.keys(res).sort(), ["number", "organization"]);
    const list = await ok(call("GET orgs/{org_id}/tickets", { token: owner.token, params: { org_id: org } }));
    assert.equal(list.items[0].subject, "Broken zip");
    assert.equal(list.items[0].customer_email, "maya@example.test");
  });

  test("an unknown support page is a 404", async () => {
    const res = await call("POST support/{slug}/tickets", { params: { slug: "no-such-team" }, body: { name: "A", email: "a@example.test", subject: "x", body: "x" } });
    assert.equal(res.status, 404);
  });

  test("the demo gives each of four roles a working sign-in to the same helpdesk", async () => {
    const demo = await ok(call("POST demo/start"));
    const roles: Record<string, string> = {};
    for (const p of Object.values(demo.personas) as { role: string; token: string }[]) {
      roles[p.role] = (await ok(call("GET orgs/{org_id}", { token: p.token, params: { org_id: demo.org } }))).role;
    }
    assert.deepEqual(roles, { owner: "owner", admin: "admin", agent: "agent", viewer: "viewer" });
    const stats = await ok(call("GET orgs/{org_id}/stats", { token: demo.personas.lee.token, params: { org_id: demo.org } }));
    assert.equal(stats.open + stats.pending + stats.resolved, 8);
    assert.equal(stats.breached, 1);
  });
});
