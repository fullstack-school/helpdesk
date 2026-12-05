import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { call, ok, slug, user } from "./client.ts";

type U = Awaited<ReturnType<typeof user>>;

async function orgWith(owner: U, members: [U, string][]) {
  const org = (await ok(call("POST orgs", { token: owner.token, body: { name: "Larkspur", slug: slug("larkspur") } }))).id as number;
  for (const [who, role] of members) {
    const invite = await ok(call("POST orgs/{org_id}/invitations", { token: owner.token, params: { org_id: org }, body: { email: who.email, role } }));
    await ok(call("POST invitations/accept", { token: who.token, body: { token: invite.token } }));
  }
  return org;
}

describe("tickets", () => {
  let owner: U, agent: U, viewer: U, rival: U;
  let org: number, rivalOrg: number;
  let first: any;

  before(async () => {
    [owner, agent, viewer, rival] = await Promise.all([user("owner"), user("agent"), user("viewer"), user("rival")]);
    org = await orgWith(owner, [[agent, "agent"], [viewer, "viewer"]]);
    rivalOrg = await orgWith(rival, []);
    first = await ok(call("POST orgs/{org_id}/tickets", {
      token: agent.token,
      params: { org_id: org },
      body: { subject: "Tent pole snapped", body: "On the first night out.", customer_email: "maya@example.test", customer_name: "Maya", priority: "high", tags: ["warranty"] },
    }));
  });

  test("a new ticket gets the next number, an open status and both SLA deadlines", async () => {
    assert.equal(first.number, 1);
    assert.equal(first.status, "open");
    assert.ok(first.first_response_due_at > first.created_at);
    assert.ok(first.resolve_due_at > first.first_response_due_at);
  });

  test("tickets created at the same time never share a number", async () => {
    const made = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        ok(call("POST orgs/{org_id}/tickets", { token: agent.token, params: { org_id: org }, body: { subject: `Order ${i}`, body: "Where is it?", customer_email: `c${i}@example.test` } })),
      ),
    );
    const numbers = made.map((t) => t.number);
    assert.equal(new Set(numbers).size, numbers.length);
  });

  test("a viewer can read tickets but can't create, reply or change one", async () => {
    await ok(call("GET orgs/{org_id}/tickets/{ticket_id}", { token: viewer.token, params: { org_id: org, ticket_id: first.id } }));
    assert.equal((await call("POST orgs/{org_id}/tickets", { token: viewer.token, params: { org_id: org }, body: { subject: "x", body: "x", customer_email: "x@example.test" } })).status, 403);
    assert.equal((await call("POST orgs/{org_id}/tickets/{ticket_id}/messages", { token: viewer.token, params: { org_id: org, ticket_id: first.id }, body: { body: "hi" } })).status, 403);
    assert.equal((await call("PATCH orgs/{org_id}/tickets/{ticket_id}", { token: viewer.token, params: { org_id: org, ticket_id: first.id }, body: { status: "closed" } })).status, 403);
  });

  // #region crossTenant
  test("another organization's ticket is a 404, even through your own organization's URL", async () => {
    const theirs = { org_id: org, ticket_id: first.id };
    assert.equal((await call("GET orgs/{org_id}/tickets/{ticket_id}", { token: rival.token, params: theirs })).status, 404);
    const mine = { org_id: rivalOrg, ticket_id: first.id };
    assert.equal((await call("GET orgs/{org_id}/tickets/{ticket_id}", { token: rival.token, params: mine })).status, 404);
    assert.equal((await call("PATCH orgs/{org_id}/tickets/{ticket_id}", { token: rival.token, params: mine, body: { status: "closed" } })).status, 404);
    const list = await ok(call("GET orgs/{org_id}/tickets", { token: rival.token, params: { org_id: rivalOrg } }));
    assert.equal(list.items.length, 0);
  });
  // #endregion

  test("the first public reply stops the first-response clock and moves the ticket to pending", async () => {
    await ok(call("POST orgs/{org_id}/tickets/{ticket_id}/messages", { token: agent.token, params: { org_id: org, ticket_id: first.id }, body: { body: "Checking stock.", internal: true } }));
    let t = (await ok(call("GET orgs/{org_id}/tickets/{ticket_id}", { token: agent.token, params: { org_id: org, ticket_id: first.id } }))).ticket;
    assert.equal(t.first_responded_at, null, "an internal note is not a response");
    assert.equal(t.status, "open");
    await ok(call("POST orgs/{org_id}/tickets/{ticket_id}/messages", { token: agent.token, params: { org_id: org, ticket_id: first.id }, body: { body: "A new pole is on its way." } }));
    t = (await ok(call("GET orgs/{org_id}/tickets/{ticket_id}", { token: agent.token, params: { org_id: org, ticket_id: first.id } }))).ticket;
    assert.ok(t.first_responded_at > 0);
    assert.equal(t.status, "pending");
  });

  test("only the fields you send change, and resolving stamps resolved_at", async () => {
    const t = await ok(call("PATCH orgs/{org_id}/tickets/{ticket_id}", { token: agent.token, params: { org_id: org, ticket_id: first.id }, body: { status: "resolved" } }));
    assert.equal(t.status, "resolved");
    assert.equal(t.priority, "high");
    assert.equal(t.subject, "Tent pole snapped");
    assert.ok(t.resolved_at > 0);
  });

  test("a ticket can only be assigned to an agent of the same organization", async () => {
    const params = { org_id: org, ticket_id: first.id };
    assert.equal((await call("PATCH orgs/{org_id}/tickets/{ticket_id}", { token: owner.token, params, body: { assignee: viewer.id } })).status, 403);
    assert.equal((await call("PATCH orgs/{org_id}/tickets/{ticket_id}", { token: owner.token, params, body: { assignee: rival.id } })).status, 404);
    const t = await ok(call("PATCH orgs/{org_id}/tickets/{ticket_id}", { token: owner.token, params, body: { assignee: agent.id } }));
    assert.equal(t.assignee, agent.id);
    const mine = await ok(call("GET orgs/{org_id}/tickets", { token: agent.token, params: { org_id: org }, query: { view: "mine" } }));
    assert.deepEqual(mine.items.map((x: { id: number }) => x.id), [first.id]);
  });

  test("the list filters by status and searches the subject", async () => {
    const res = await ok(call("GET orgs/{org_id}/tickets", { token: agent.token, params: { org_id: org }, query: { status: "open", q: "order 3" } }));
    assert.equal(res.items.length, 1);
    assert.equal(res.items[0].subject, "Order 3");
    assert.equal(res.items[0].customer_email, "c3@example.test");
  });

  test("the dashboard counts tickets by status", async () => {
    const s = await ok(call("GET orgs/{org_id}/stats", { token: viewer.token, params: { org_id: org } }));
    assert.equal(s.open, 8);
    assert.equal(s.resolved, 1);
  });
});
