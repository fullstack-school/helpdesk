// Shared functions: who may do what in an organization, the audit log, webhook events and their delivery.
// Endpoints call these with s.function.run, which raises the callee's error (404, 403) as the endpoint's own.
import {
  and,
  auth,
  c,
  col,
  defineFunction,
  expr,
  fl,
  guard,
  inp,
  input,
  obj,
  ref,
  s,
  statements,
  withFilters,
} from "@xano/sdk";
import { auditEvent, customer, membership, organization, PRIORITIES, slaPolicy, ticket, ticketMessage, webhook, webhookDelivery } from "./tables.js";

export const ANYONE = ["viewer", "agent", "admin", "owner"];
export const AGENTS = ["agent", "admin", "owner"];
export const ADMINS = ["admin", "owner"];
export const OWNERS = ["owner"];

// #region member
// The caller's membership of an organization, if their role is
// one of `roles`. Not a member at all is a 404, the same as an
// organization that doesn't exist; a member without the role is
// a 403.
export const requireMember = defineFunction({
  name: "org/require_member",
  input: {
    organization: input.int({ required: true }),
    user: input.int({ required: true }),
    roles: input.list(input.text()),
  },
  stack: [
    s.db.query({
      table: membership,
      where: [
        expr(col("organization"), "=", inp("organization")),
        expr(col("user"), "=", inp("user")),
      ],
      returnType: "single",
      as: "member",
    }),
    guard.found("member"),
    s.array.has({
      expr: inp("roles"),
      if: expr(ref("$this"), "=", ref("member.role")),
      as: "allowed",
    }),
    guard.require(expr(ref("allowed"), "=", c.bool(true)), {
      message: "Your role can't do that.",
    }),
  ],
  response: ref("member"),
});
// #endregion

// The statements an endpoint starts with: the caller must belong to `org` with one of `roles`.
export function member(org: ReturnType<typeof inp>, roles: string[]) {
  return statements(
    s.function.run({ fn: requireMember, input: { organization: org, user: auth("id"), roles }, as: "me" }),
  );
}

export const recordAudit = defineFunction({
  name: "audit/record",
  input: {
    organization: input.int({ required: true }),
    actor: input.int(),
    action: input.text({ required: true }),
    ticket: input.int(),
    detail: input.json(),
  },
  stack: [
    s.db.add({
      table: auditEvent,
      row: {
        organization: inp("organization"),
        actor: inp("actor"),
        action: inp("action"),
        ticket: inp("ticket"),
        detail: inp("detail"),
      },
      as: "row",
    }),
  ],
  response: ref("row"),
});

// Queue one delivery per active webhook in the organization that subscribes to `event`.
export const emitEvent = defineFunction({
  name: "events/emit",
  input: {
    organization: input.int({ required: true }),
    event: input.text({ required: true }),
    data: input.json(),
  },
  stack: [
    s.db.query({
      table: webhook,
      where: [
        expr(col("organization"), "=", inp("organization")),
        expr(col("active"), "=", c.bool(true)),
      ],
      as: "hooks",
    }),
    s.foreach({
      list: ref("hooks"),
      as: "hook",
      body: [
        s.array.has({ expr: ref("hook.events"), if: expr(ref("$this"), "=", inp("event")), as: "wanted" }),
        s.conditional({
          when: expr(ref("wanted"), "=", c.bool(true)),
          then: [
            s.db.add({
              table: webhookDelivery,
              row: {
                organization: inp("organization"),
                webhook: ref("hook.id"),
                event: inp("event"),
                payload: obj({ event: inp("event"), organization: inp("organization"), data: inp("data") }),
                status: "pending",
                next_attempt_at: c.now(),
              },
              as: "queued",
            }),
          ],
        }),
      ],
    }),
  ],
  response: { queued: c.bool(true) },
});

export const MAX_ATTEMPTS = 5;

// #region deliver
// Send one queued delivery. A 2xx marks it succeeded. Anything else, including a timeout (status 0), is
// retried later with exponential backoff (1, 2, 4, 8 minutes), and after 5 attempts the delivery is dead.
export const deliverWebhook = defineFunction({
  name: "webhooks/deliver",
  input: { delivery: input.int({ required: true }) },
  stack: [
    s.db.get({ table: webhookDelivery, fieldValue: inp("delivery"), as: "d" }),
    guard.found("d"),
    s.db.get({ table: webhook, fieldValue: ref("d.webhook"), output: ["id", "url", "secret"], as: "hook" }),
    guard.found("hook"),
    s.set_var("body", withFilters(ref("d.payload"), fl.json_encode())),
    s.set_var("signature", withFilters(ref("body"), fl.hmac_sha256(ref("hook.secret")))),
    s.api.request({
      url: ref("hook.url"),
      method: "POST",
      // The exact bytes that were signed, so the receiver can check the signature against the raw body.
      params: ref("body"),
      headers: {
        "Content-Type": c.text("application/json"),
        "User-Agent": c.text("helpdesk-webhooks"),
        "X-Helpdesk-Event": ref("d.event"),
        "X-Helpdesk-Delivery": ref("d.id"),
        "X-Helpdesk-Signature": withFilters(c.text("sha256="), fl.concat(ref("signature"))),
      },
      timeout: 10,
      as: "res",
    }),
    s.set_var("code", ref("res.response.status")),
    s.set_var("attempts", withFilters(ref("d.attempts"), fl.add(c.int(1)))),
    s.conditional({
      when: and(expr(ref("code"), ">=", c.int(200)), expr(ref("code"), "<", c.int(300))),
      then: [
        s.db.edit({
          table: webhookDelivery,
          fieldValue: ref("d.id"),
          row: { status: "succeeded", attempts: ref("attempts"), last_status_code: ref("code"), delivered_at: c.now() },
          as: "saved",
        }),
      ],
      else: [
        // Backoff: 60 s × 2^(attempts − 1), and dead once the attempts run out.
        s.set_var("exponent", withFilters(ref("attempts"), fl.sub(c.int(1)))),
        s.set_var("wait_ms", withFilters(c.int(2), fl.pow(ref("exponent")), fl.mul(c.int(60000)))),
        s.set_var("next_status", c.text("pending")),
        s.conditional({
          when: expr(ref("attempts"), ">=", c.int(MAX_ATTEMPTS)),
          then: [s.update_var("next_status", c.text("dead"))],
        }),
        s.db.edit({
          table: webhookDelivery,
          fieldValue: ref("d.id"),
          row: {
            status: ref("next_status"),
            attempts: ref("attempts"),
            last_status_code: ref("code"),
            // The transport error (timeout, refused connection) when there is one, as JSON text.
            last_error: withFilters(ref("res.response.error", { safe: true }), fl.json_encode()),
            next_attempt_at: withFilters(c.now(), fl.add(ref("wait_ms"))),
          },
          as: "saved",
        }),
      ],
    }),
  ],
  response: ref("saved"),
});
// #endregion

// #region openTicket
// Open a ticket for a customer (found by email, or created). The number is per organization and comes from an
// atomic increment, so two tickets opened at once never share one. The SLA policy for the priority sets both
// deadlines. `actor` is the agent who opened it, or 0 for the public support form.
export const openTicket = defineFunction({
  name: "tickets/open",
  input: {
    organization: input.int({ required: true }),
    actor: input.int(),
    subject: input.text({ required: true }),
    body: input.text({ required: true }),
    customer_email: input.email({ required: true }),
    customer_name: input.text(),
    priority: input.enum([...PRIORITIES], { nullable: true }),
    tags: input.list(input.text()),
  },
  stack: [
    s.set_var("priority", withFilters(inp("priority"), fl.first_notnull(c.text("normal")))),
    s.db.query({
      table: customer,
      where: [expr(col("organization"), "=", inp("organization")), expr(col("email"), "=", inp("customer_email"))],
      returnType: "single",
      as: "existing",
    }),
    s.conditional({
      when: expr(ref("existing"), "=", c.null()),
      then: [
        s.db.add({
          table: customer,
          row: {
            organization: inp("organization"),
            email: inp("customer_email"),
            name: withFilters(inp("customer_name"), fl.first_notempty(inp("customer_email"))),
          },
          as: "created_customer",
        }),
        s.set_var("customer_id", ref("created_customer.id")),
      ],
      else: [s.set_var("customer_id", ref("existing.id"))],
    }),
    s.db.increment({
      table: organization,
      where: expr(col("id"), "=", inp("organization")),
      fieldName: "next_ticket_number",
      value: 1,
      as: "bumped",
    }),
    s.set_var("number", withFilters(ref("bumped.0.next_ticket_number"), fl.sub(c.int(1)))),
    s.db.query({
      table: slaPolicy,
      where: [expr(col("organization"), "=", inp("organization")), expr(col("priority"), "=", ref("priority"))],
      returnType: "single",
      as: "sla",
    }),
    s.set_var("respond_ms", withFilters(ref("sla.first_response_minutes", { safe: true }), fl.first_notnull(c.int(480)), fl.mul(c.int(60_000)))),
    s.set_var("resolve_ms", withFilters(ref("sla.resolve_minutes", { safe: true }), fl.first_notnull(c.int(4320)), fl.mul(c.int(60_000)))),
    s.db.add({
      table: ticket,
      row: {
        organization: inp("organization"),
        number: ref("number"),
        subject: inp("subject"),
        status: "open",
        priority: ref("priority"),
        customer: ref("customer_id"),
        assignee: 0,
        tags: inp("tags"),
        first_response_due_at: withFilters(c.now(), fl.add(ref("respond_ms"))),
        resolve_due_at: withFilters(c.now(), fl.add(ref("resolve_ms"))),
        sla_breached: false,
        updated_at: c.now(),
      },
      as: "ticket",
    }),
    s.db.add({
      table: ticketMessage,
      row: { organization: inp("organization"), ticket: ref("ticket.id"), author_customer: ref("customer_id"), body: inp("body"), internal: false },
      as: "first_message",
    }),
    s.function.run({
      fn: recordAudit,
      input: { organization: inp("organization"), actor: inp("actor"), action: c.text("ticket.created"), ticket: ref("ticket.id"), detail: obj({}) },
      as: "_audit",
    }),
    s.function.run({
      fn: emitEvent,
      input: { organization: inp("organization"), event: c.text("ticket.created"), data: obj({ ticket: ref("ticket") }) },
      as: "_event",
    }),
  ],
  response: ref("ticket"),
});
// #endregion

export const functions = [requireMember, recordAudit, emitEvent, deliverWebhook, openTicket];
