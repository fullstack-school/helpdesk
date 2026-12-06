// Organization settings: service levels, webhooks and their deliveries, and the audit log. Plus a webhook inbox:
// a public endpoint that records what it receives, so you can watch deliveries arrive without another service.
import { apiGroup, auth, c, col, expr, guard, inp, input, obj, query, ref, s, sys } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";
import { ADMINS, ANYONE, deliverWebhook, member, recordAudit } from "../lib.js";
import { auditEvent, EVENTS, PRIORITIES, slaPolicy, webhook, webhookDelivery, webhookInbox } from "../tables.js";

export const settingsGroup = apiGroup({ name: "settings", canonical: "settings" });

const org = { org_id: input.int({ required: true }) };

// ---------------------------------------------------------------------------------------------- service levels

export const listSla = query({
  name: "orgs/{org_id}/sla",
  verb: "GET",
  apiGroup: settingsGroup,
  auth: userTable,
  input: org,
  stack: [
    ...member(inp("org_id"), ANYONE),
    s.db.query({ table: slaPolicy, where: expr(col("organization"), "=", inp("org_id")), sort: [{ sortBy: "first_response_minutes", dir: "asc" }], as: "rows" }),
  ],
  response: ref("rows"),
});

export const setSla = query({
  name: "orgs/{org_id}/sla/{priority}",
  verb: "PUT",
  apiGroup: settingsGroup,
  auth: userTable,
  input: {
    ...org,
    priority: input.enum([...PRIORITIES], { required: true }),
    first_response_minutes: input.int({ required: true, min: 1 }),
    resolve_minutes: input.int({ required: true, min: 1 }),
  },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.query({
      table: slaPolicy,
      where: [expr(col("organization"), "=", inp("org_id")), expr(col("priority"), "=", inp("priority"))],
      returnType: "single",
      as: "policy",
    }),
    guard.found("policy"),
    s.db.edit({
      table: slaPolicy,
      fieldValue: ref("policy.id"),
      row: { first_response_minutes: inp("first_response_minutes"), resolve_minutes: inp("resolve_minutes") },
      as: "updated",
    }),
    s.function.run({
      fn: recordAudit,
      input: { organization: inp("org_id"), actor: auth("id"), action: c.text("sla.changed"), detail: obj({ priority: inp("priority") }) },
      as: "_audit",
    }),
  ],
  response: ref("updated"),
});

// ---------------------------------------------------------------------------------------------------- webhooks

export const listWebhooks = query({
  name: "orgs/{org_id}/webhooks",
  verb: "GET",
  apiGroup: settingsGroup,
  auth: userTable,
  input: org,
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.query({ table: webhook, where: expr(col("organization"), "=", inp("org_id")), sort: [{ sortBy: "created_at", dir: "asc" }], as: "rows" }),
  ],
  response: ref("rows"),
});

// The signing secret is returned once, here, and never again.
export const createWebhook = query({
  name: "orgs/{org_id}/webhooks",
  verb: "POST",
  apiGroup: settingsGroup,
  auth: userTable,
  input: { ...org, url: input.text({ required: true }), events: input.list(input.enum([...EVENTS])) },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.security.create_uuid({ as: "secret" }),
    s.db.add({ table: webhook, row: { organization: inp("org_id"), url: inp("url"), secret: ref("secret"), events: inp("events"), active: true }, as: "hook" }),
    s.function.run({
      fn: recordAudit,
      input: { organization: inp("org_id"), actor: auth("id"), action: c.text("webhook.created"), detail: obj({ url: inp("url") }) },
      as: "_audit",
    }),
  ],
  response: { webhook: ref("hook"), secret: ref("secret") },
});

export const deleteWebhook = query({
  name: "orgs/{org_id}/webhooks/{webhook_id}",
  verb: "DELETE",
  apiGroup: settingsGroup,
  auth: userTable,
  input: { ...org, webhook_id: input.int({ required: true }) },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.get({ table: webhook, fieldValue: inp("webhook_id"), as: "hook" }),
    guard.found("hook"),
    guard.require(expr(ref("hook.organization"), "=", inp("org_id")), { errorType: "notfound", message: "Not found." }),
    s.db.del({ table: webhook, fieldValue: inp("webhook_id"), as: "_deleted" }),
  ],
  response: { deleted: c.bool(true) },
});

// Send a `ping` event now, to check the URL and the signature before real events flow.
export const pingWebhook = query({
  name: "orgs/{org_id}/webhooks/{webhook_id}/ping",
  verb: "POST",
  apiGroup: settingsGroup,
  auth: userTable,
  input: { ...org, webhook_id: input.int({ required: true }) },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.get({ table: webhook, fieldValue: inp("webhook_id"), as: "hook" }),
    guard.found("hook"),
    guard.require(expr(ref("hook.organization"), "=", inp("org_id")), { errorType: "notfound", message: "Not found." }),
    s.db.add({
      table: webhookDelivery,
      row: {
        organization: inp("org_id"),
        webhook: inp("webhook_id"),
        event: "ping",
        payload: obj({ event: c.text("ping"), organization: inp("org_id"), data: obj({ webhook: inp("webhook_id") }) }),
        status: "pending",
        next_attempt_at: c.now(),
      },
      as: "queued",
    }),
    s.function.run({ fn: deliverWebhook, input: { delivery: ref("queued.id") }, as: "delivery" }),
  ],
  response: ref("delivery"),
});

export const listDeliveries = query({
  name: "orgs/{org_id}/webhooks/{webhook_id}/deliveries",
  verb: "GET",
  apiGroup: settingsGroup,
  auth: userTable,
  input: { ...org, webhook_id: input.int({ required: true }) },
  stack: [
    ...member(inp("org_id"), ADMINS),
    // Another organization's webhook is a 404, like every other id in a path, not an empty list.
    s.db.get({ table: webhook, fieldValue: inp("webhook_id"), as: "hook" }),
    guard.found("hook"),
    guard.require(expr(ref("hook.organization"), "=", inp("org_id")), { errorType: "notfound", message: "Not found." }),
    s.db.query({
      table: webhookDelivery,
      where: [expr(col("organization"), "=", inp("org_id")), expr(col("webhook"), "=", inp("webhook_id"))],
      sort: [{ sortBy: "created_at", dir: "desc" }],
      paging: { page: 1, per_page: 50, metadata: false },
      as: "rows",
    }),
  ],
  response: ref("rows"),
});

// Retry a failed or dead delivery now, outside the backoff schedule.
export const retryDelivery = query({
  name: "orgs/{org_id}/deliveries/{delivery_id}/retry",
  verb: "POST",
  apiGroup: settingsGroup,
  auth: userTable,
  input: { ...org, delivery_id: input.int({ required: true }) },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.get({ table: webhookDelivery, fieldValue: inp("delivery_id"), as: "d" }),
    guard.found("d"),
    guard.require(expr(ref("d.organization"), "=", inp("org_id")), { errorType: "notfound", message: "Not found." }),
    guard.require(expr(ref("d.status"), "!=", c.text("succeeded")), { errorType: "badrequest", message: "That delivery already succeeded." }),
    s.function.run({ fn: deliverWebhook, input: { delivery: inp("delivery_id") }, as: "delivery" }),
  ],
  response: ref("delivery"),
});

// --------------------------------------------------------------------------------------------------- audit log

export const listAudit = query({
  name: "orgs/{org_id}/audit",
  verb: "GET",
  apiGroup: settingsGroup,
  auth: userTable,
  input: { ...org, page: input.int() },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.query({
      table: auditEvent,
      where: expr(col("organization"), "=", inp("org_id")),
      bind: [{ table: userTable, as: "au", join: "left", where: expr(col("actor"), "=", col("au.id")) }],
      eval: [{ name: "au.name", as: "actor_name" }],
      sort: [{ sortBy: "created_at", dir: "desc" }],
      paging: { page: inp("page"), per_page: 50, totals: true },
      as: "result",
    }),
  ],
  response: ref("result"),
});

// ----------------------------------------------------------------------------------------------- webhook inbox

// Anyone holding the key can post to and read an inbox: use a long random key, and only for testing.
export const inboxReceive = query({
  name: "inbox/{key}",
  verb: "POST",
  apiGroup: settingsGroup,
  input: { key: input.text({ required: true }) },
  stack: [
    s.util.get_raw_input({ encoding: "none", as: "raw" }),
    s.db.add({ table: webhookInbox, row: { key: inp("key"), headers: sys.httpHeaders(), body: ref("raw") }, as: "row" }),
  ],
  response: { received: c.bool(true) },
});

export const inboxRead = query({
  name: "inbox/{key}",
  verb: "GET",
  apiGroup: settingsGroup,
  input: { key: input.text({ required: true }) },
  stack: [
    s.db.query({ table: webhookInbox, where: expr(col("key"), "=", inp("key")), sort: [{ sortBy: "created_at", dir: "asc" }], as: "rows" }),
  ],
  response: ref("rows"),
});

export const settingsQueries = [
  listSla,
  setSla,
  listWebhooks,
  createWebhook,
  deleteWebhook,
  pingWebhook,
  listDeliveries,
  retryDelivery,
  listAudit,
  inboxReceive,
  inboxRead,
];
