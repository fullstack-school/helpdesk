import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { before, describe, test } from "node:test";
import { base, call, ok, slug, user } from "./client.ts";
import { routePath, routeUrl } from "../xano/routes.gen.ts";

describe("webhooks", () => {
  let owner: Awaited<ReturnType<typeof user>>;
  let agent: Awaited<ReturnType<typeof user>>;
  let org: number;
  let hook: { id: number };
  let secret: string;
  const key = `inbox-${crypto.randomUUID()}`;
  const inbox = () => ok(call("GET inbox/{key}", { params: { key } }));

  before(async () => {
    [owner, agent] = await Promise.all([user("owner"), user("agent")]);
    org = (await ok(call("POST orgs", { token: owner.token, body: { name: "Larkspur", slug: slug("larkspur") } }))).id;
    const invite = await ok(call("POST orgs/{org_id}/invitations", { token: owner.token, params: { org_id: org }, body: { email: agent.email, role: "agent" } }));
    await ok(call("POST invitations/accept", { token: agent.token, body: { token: invite.token } }));
    const url = routeUrl(routePath("POST inbox/{key}", { key }), base);
    const created = await ok(call("POST orgs/{org_id}/webhooks", { token: owner.token, params: { org_id: org }, body: { url, events: ["ticket.created"] } }));
    hook = created.webhook;
    secret = created.secret;
  });

  test("the signing secret is shown once, and never in the webhook list", async () => {
    assert.match(secret, /^[0-9a-f-]{36}$/);
    const list = await ok(call("GET orgs/{org_id}/webhooks", { token: owner.token, params: { org_id: org } }));
    assert.equal(JSON.stringify(list).includes(secret), false);
  });

  test("only admins and owners manage webhooks", async () => {
    assert.equal((await call("GET orgs/{org_id}/webhooks", { token: agent.token, params: { org_id: org } })).status, 403);
  });

  // #region signature
  test("a delivery is signed with HMAC-SHA256 of the exact body", async () => {
    const delivery = await ok(call("POST orgs/{org_id}/webhooks/{webhook_id}/ping", { token: owner.token, params: { org_id: org, webhook_id: hook.id } }));
    assert.equal(delivery.status, "succeeded");
    const [got] = await inbox();
    const expected = `sha256=${createHmac("sha256", secret).update(got.body).digest("hex")}`;
    assert.equal(got.headers["X-Helpdesk-Signature"], expected);
    assert.equal(got.headers["X-Helpdesk-Event"], "ping");
    assert.equal(JSON.parse(got.body).event, "ping");
  });
  // #endregion

  test("a new ticket queues a ticket.created delivery", async () => {
    const t = await ok(call("POST orgs/{org_id}/tickets", { token: agent.token, params: { org_id: org }, body: { subject: "Hello", body: "x", customer_email: "c@example.test" } }));
    const deliveries = await ok(call("GET orgs/{org_id}/webhooks/{webhook_id}/deliveries", { token: owner.token, params: { org_id: org, webhook_id: hook.id } }));
    const queued = deliveries.find((d: { event: string }) => d.event === "ticket.created");
    assert.ok(queued, "no ticket.created delivery");
    assert.equal(queued.payload.data.ticket.id, t.id);
    // Sent by the dispatcher task within a minute; retry sends it now.
    const sent = await ok(call("POST orgs/{org_id}/deliveries/{delivery_id}/retry", { token: owner.token, params: { org_id: org, delivery_id: queued.id } }));
    assert.equal(sent.status, "succeeded");
    assert.equal((await inbox()).length, 2);
  });

  test("an internal note sends nothing", async () => {
    const before = (await ok(call("GET orgs/{org_id}/webhooks/{webhook_id}/deliveries", { token: owner.token, params: { org_id: org, webhook_id: hook.id } }))).length;
    const t = await ok(call("POST orgs/{org_id}/tickets", { token: agent.token, params: { org_id: org }, body: { subject: "Note", body: "x", customer_email: "d@example.test" } }));
    await ok(call("POST orgs/{org_id}/tickets/{ticket_id}/messages", { token: agent.token, params: { org_id: org, ticket_id: t.id }, body: { body: "internal only", internal: true } }));
    const after = await ok(call("GET orgs/{org_id}/webhooks/{webhook_id}/deliveries", { token: owner.token, params: { org_id: org, webhook_id: hook.id } }));
    // The new ticket queued one delivery (ticket.created); the note queued none.
    assert.equal(after.length, before + 1);
    assert.equal(JSON.stringify(after).includes("internal only"), false);
  });
});
