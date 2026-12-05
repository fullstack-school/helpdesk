// Organizations, their members, and invitations.
import { and, apiGroup, auth, c, col, expr, fl, guard, inp, input, obj, query, ref, s, withFilters } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";
import { ADMINS, ANYONE, member, OWNERS, recordAudit } from "../lib.js";
import { invitation, membership, organization, ROLES, slaPolicy } from "../tables.js";

export const orgsGroup = apiGroup({ name: "orgs", canonical: "orgs" });

const org = { org_id: input.int({ required: true }) };
const audit = (action: string, detail: Record<string, unknown> = {}) =>
  s.function.run({
    fn: recordAudit,
    input: { organization: inp("org_id"), actor: auth("id"), action: c.text(action), detail: obj(detail as never) },
    as: "_audit",
  });

// The default service levels a new organization starts with, per priority.
const DEFAULT_SLAS = [
  { priority: "urgent", first_response_minutes: 30, resolve_minutes: 240 },
  { priority: "high", first_response_minutes: 120, resolve_minutes: 1440 },
  { priority: "normal", first_response_minutes: 480, resolve_minutes: 4320 },
  { priority: "low", first_response_minutes: 1440, resolve_minutes: 10080 },
];

export const createOrg = query({
  name: "orgs",
  verb: "POST",
  apiGroup: orgsGroup,
  auth: userTable,
  input: {
    name: input.text({ required: true }),
    slug: input.text({ required: true, methods: ["trim", "lower"] }),
  },
  stack: [
    s.db.has({ table: organization, fieldName: "slug", fieldValue: inp("slug"), as: "taken" }),
    guard.require(expr(ref("taken"), "=", c.bool(false)), { errorType: "badrequest", message: "That address is taken." }),
    s.db.transaction({
      body: [
        s.db.add({ table: organization, row: { name: inp("name"), slug: inp("slug"), next_ticket_number: 1 }, as: "org" }),
        s.db.add({ table: membership, row: { organization: ref("org.id"), user: auth("id"), role: "owner" }, as: "owner" }),
        ...DEFAULT_SLAS.map((p) =>
          s.db.add({
            table: slaPolicy,
            row: { organization: ref("org.id"), priority: p.priority as never, first_response_minutes: p.first_response_minutes, resolve_minutes: p.resolve_minutes },
            as: `sla_${p.priority}`,
          }),
        ),
      ],
    }),
    s.function.run({
      fn: recordAudit,
      input: { organization: ref("org.id"), actor: auth("id"), action: c.text("org.created"), detail: obj({}) },
      as: "_audit",
    }),
  ],
  response: ref("org"),
});

export const listOrgs = query({
  name: "orgs",
  verb: "GET",
  apiGroup: orgsGroup,
  auth: userTable,
  stack: [
    s.db.query({
      table: membership,
      where: expr(col("user"), "=", auth("id")),
      bind: [{ table: organization, as: "o", where: expr(col("organization"), "=", col("o.id")) }],
      eval: [
        { name: "o.name", as: "name" },
        { name: "o.slug", as: "slug" },
      ],
      sort: [{ sortBy: "created_at", dir: "asc" }],
      as: "rows",
    }),
  ],
  response: ref("rows"),
});

export const getOrg = query({
  name: "orgs/{org_id}",
  verb: "GET",
  apiGroup: orgsGroup,
  auth: userTable,
  input: org,
  stack: [
    ...member(inp("org_id"), ANYONE),
    s.db.get({ table: organization, fieldValue: inp("org_id"), as: "org" }),
  ],
  response: { org: ref("org"), role: ref("me.role") },
});

export const updateOrg = query({
  name: "orgs/{org_id}",
  verb: "PATCH",
  apiGroup: orgsGroup,
  auth: userTable,
  input: { ...org, name: input.text({ required: true }) },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.edit({ table: organization, fieldValue: inp("org_id"), row: { name: inp("name") }, as: "org" }),
    audit("org.renamed", { name: inp("name") }),
  ],
  response: ref("org"),
});

export const listMembers = query({
  name: "orgs/{org_id}/members",
  verb: "GET",
  apiGroup: orgsGroup,
  auth: userTable,
  input: org,
  stack: [
    ...member(inp("org_id"), ANYONE),
    s.db.query({
      table: membership,
      where: expr(col("organization"), "=", inp("org_id")),
      bind: [{ table: userTable, as: "u", where: expr(col("user"), "=", col("u.id")) }],
      eval: [
        { name: "u.name", as: "name" },
        { name: "u.email", as: "email" },
      ],
      sort: [{ sortBy: "created_at", dir: "asc" }],
      as: "rows",
    }),
  ],
  response: ref("rows"),
});

// #region changeRole
// Change a member's role. Admins manage agents and viewers; only an owner can make or unmake an admin or owner,
// and the last owner can't step down, so an organization is never left without one.
export const changeRole = query({
  name: "orgs/{org_id}/members/{member_id}",
  verb: "PATCH",
  apiGroup: orgsGroup,
  auth: userTable,
  input: { ...org, member_id: input.int({ required: true }), role: input.enum([...ROLES], { required: true }) },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.get({ table: membership, fieldValue: inp("member_id"), as: "target" }),
    guard.found("target"),
    guard.require(expr(ref("target.organization"), "=", inp("org_id")), { errorType: "notfound", message: "Not found." }),
    // An admin can't touch an admin or owner, or make one.
    s.conditional({
      when: expr(ref("me.role"), "!=", c.text("owner")),
      then: [
        guard.require(
          and(
            expr(ref("target.role"), "!=", c.text("owner")),
            expr(ref("target.role"), "!=", c.text("admin")),
            expr(inp("role"), "!=", c.text("owner")),
            expr(inp("role"), "!=", c.text("admin")),
          ),
          { message: "Only an owner can make or change an admin or owner." },
        ),
      ],
    }),
    // Demoting an owner needs another owner to remain.
    s.conditional({
      when: and(expr(ref("target.role"), "=", c.text("owner")), expr(inp("role"), "!=", c.text("owner"))),
      then: [
        s.db.query({
          table: membership,
          where: [expr(col("organization"), "=", inp("org_id")), expr(col("role"), "=", c.text("owner"))],
          returnType: "count",
          as: "owners",
        }),
        guard.require(expr(ref("owners"), ">", c.int(1)), { message: "An organization needs an owner. Make someone else owner first." }),
      ],
    }),
    s.db.edit({ table: membership, fieldValue: inp("member_id"), row: { role: inp("role") }, as: "updated" }),
    audit("member.role_changed", { member: inp("member_id"), role: inp("role") }),
  ],
  response: ref("updated"),
});
// #endregion

export const removeMember = query({
  name: "orgs/{org_id}/members/{member_id}",
  verb: "DELETE",
  apiGroup: orgsGroup,
  auth: userTable,
  input: { ...org, member_id: input.int({ required: true }) },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.get({ table: membership, fieldValue: inp("member_id"), as: "target" }),
    guard.found("target"),
    guard.require(expr(ref("target.organization"), "=", inp("org_id")), { errorType: "notfound", message: "Not found." }),
    guard.require(expr(ref("target.role"), "!=", c.text("owner")), { message: "An owner can't be removed. Change their role first." }),
    s.db.del({ table: membership, fieldValue: inp("member_id"), as: "_deleted" }),
    audit("member.removed", { member: inp("member_id") }),
  ],
  response: { removed: c.bool(true) },
});

export const createInvitation = query({
  name: "orgs/{org_id}/invitations",
  verb: "POST",
  apiGroup: orgsGroup,
  auth: userTable,
  input: { ...org, email: input.email({ required: true }), role: input.enum(["viewer", "agent", "admin"], { required: true }) },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.security.create_uuid({ as: "token" }),
    // Invitations last 7 days.
    s.set_var("expires_at", withFilters(c.now(), fl.add(c.int(604_800_000)))),
    s.db.add({
      table: invitation,
      row: {
        organization: inp("org_id"),
        email: inp("email"),
        role: inp("role"),
        token: ref("token"),
        invited_by: auth("id"),
        expires_at: ref("expires_at"),
      },
      as: "invite",
    }),
    audit("invitation.created", { email: inp("email"), role: inp("role") }),
  ],
  response: ref("invite"),
});

export const listInvitations = query({
  name: "orgs/{org_id}/invitations",
  verb: "GET",
  apiGroup: orgsGroup,
  auth: userTable,
  input: org,
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.query({
      table: invitation,
      where: [expr(col("organization"), "=", inp("org_id")), expr(col("accepted_at"), "=", c.null())],
      sort: [{ sortBy: "created_at", dir: "desc" }],
      as: "rows",
    }),
  ],
  response: ref("rows"),
});

export const acceptInvitation = query({
  name: "invitations/accept",
  verb: "POST",
  apiGroup: orgsGroup,
  auth: userTable,
  input: { token: input.text({ required: true }) },
  stack: [
    s.db.get({ table: invitation, fieldName: "token", fieldValue: inp("token"), as: "invite" }),
    guard.found("invite"),
    guard.require(expr(ref("invite.accepted_at"), "=", c.null()), { errorType: "badrequest", message: "This invitation was already used." }),
    guard.require(expr(ref("invite.expires_at"), ">", c.now()), { errorType: "badrequest", message: "This invitation has expired." }),
    s.db.get({ table: userTable, fieldValue: auth("id"), as: "user" }),
    guard.found("user"),
    // An invitation is for one address: someone else holding the link can't use it.
    guard.require(expr(ref("user.email"), "=", ref("invite.email")), { errorType: "accessdenied", message: "This invitation is for a different email address." }),
    s.db.query({
      table: membership,
      where: [expr(col("organization"), "=", ref("invite.organization")), expr(col("user"), "=", auth("id"))],
      returnType: "exists",
      as: "already",
    }),
    guard.require(expr(ref("already"), "=", c.bool(false)), { errorType: "badrequest", message: "You're already a member." }),
    s.db.add({ table: membership, row: { organization: ref("invite.organization"), user: auth("id"), role: ref("invite.role") }, as: "joined" }),
    s.db.edit({ table: invitation, fieldValue: ref("invite.id"), row: { accepted_at: c.now() }, as: "_used" }),
    s.function.run({
      fn: recordAudit,
      input: { organization: ref("invite.organization"), actor: auth("id"), action: c.text("invitation.accepted"), detail: obj({ role: ref("invite.role") }) },
      as: "_audit",
    }),
  ],
  response: ref("joined"),
});

export const orgQueries = [
  createOrg,
  listOrgs,
  getOrg,
  updateOrg,
  listMembers,
  changeRole,
  removeMember,
  createInvitation,
  listInvitations,
  acceptInvitation,
];
