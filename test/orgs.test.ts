import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { call, ok, slug, user } from "./client.ts";

describe("organizations and roles", () => {
  let owner: Awaited<ReturnType<typeof user>>;
  let admin: Awaited<ReturnType<typeof user>>;
  let agent: Awaited<ReturnType<typeof user>>;
  let stranger: Awaited<ReturnType<typeof user>>;
  let org: number;
  const members: Record<string, number> = {};

  before(async () => {
    [owner, admin, agent, stranger] = await Promise.all([user("owner"), user("admin"), user("agent"), user("stranger")]);
    org = (await ok(call("POST orgs", { token: owner.token, body: { name: "Larkspur", slug: slug("larkspur") } }))).id;
    for (const [who, role] of [[admin, "admin"], [agent, "agent"]] as const) {
      const invite = await ok(call("POST orgs/{org_id}/invitations", { token: owner.token, params: { org_id: org }, body: { email: who.email, role } }));
      const joined = await ok(call("POST invitations/accept", { token: who.token, body: { token: invite.token } }));
      members[role] = joined.id;
    }
    const list = await ok(call("GET orgs/{org_id}/members", { token: owner.token, params: { org_id: org } }));
    members.owner = list.find((m: { user: number }) => m.user === owner.id).id;
  });

  test("the creator is the owner", async () => {
    const res = await ok(call("GET orgs/{org_id}", { token: owner.token, params: { org_id: org } }));
    assert.equal(res.role, "owner");
  });

  test("a stranger gets 404 for an organization, the same as one that doesn't exist", async () => {
    assert.equal((await call("GET orgs/{org_id}", { token: stranger.token, params: { org_id: org } })).status, 404);
    assert.equal((await call("GET orgs/{org_id}", { token: stranger.token, params: { org_id: 999_999 } })).status, 404);
  });

  test("an invitation only works for the address it was sent to", async () => {
    const invite = await ok(call("POST orgs/{org_id}/invitations", { token: owner.token, params: { org_id: org }, body: { email: "someone@example.test", role: "agent" } }));
    assert.equal((await call("POST invitations/accept", { token: stranger.token, body: { token: invite.token } })).status, 403);
  });

  test("an agent can't invite or change roles", async () => {
    assert.equal((await call("POST orgs/{org_id}/invitations", { token: agent.token, params: { org_id: org }, body: { email: "x@example.test", role: "agent" } })).status, 403);
    assert.equal((await call("PATCH orgs/{org_id}/members/{member_id}", { token: agent.token, params: { org_id: org, member_id: members.agent }, body: { role: "admin" } })).status, 403);
  });

  test("an admin can't make an admin, or touch the owner", async () => {
    assert.equal((await call("PATCH orgs/{org_id}/members/{member_id}", { token: admin.token, params: { org_id: org, member_id: members.agent }, body: { role: "admin" } })).status, 403);
    assert.equal((await call("PATCH orgs/{org_id}/members/{member_id}", { token: admin.token, params: { org_id: org, member_id: members.owner }, body: { role: "viewer" } })).status, 403);
    await ok(call("PATCH orgs/{org_id}/members/{member_id}", { token: admin.token, params: { org_id: org, member_id: members.agent }, body: { role: "viewer" } }));
    await ok(call("PATCH orgs/{org_id}/members/{member_id}", { token: admin.token, params: { org_id: org, member_id: members.agent }, body: { role: "agent" } }));
  });

  test("the last owner can't step down", async () => {
    const res = await call("PATCH orgs/{org_id}/members/{member_id}", { token: owner.token, params: { org_id: org, member_id: members.owner }, body: { role: "admin" } });
    assert.equal(res.status, 403);
  });

  test("a member id from another organization is a 404", async () => {
    const other = (await ok(call("POST orgs", { token: stranger.token, body: { name: "Other", slug: slug("other") } }))).id;
    const res = await call("PATCH orgs/{org_id}/members/{member_id}", { token: stranger.token, params: { org_id: other, member_id: members.agent }, body: { role: "viewer" } });
    assert.equal(res.status, 404);
  });
});
