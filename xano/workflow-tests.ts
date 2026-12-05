// Tests that run inside Xano with `npm run xano:test`, against an empty database each time. They cover the logic
// that never needs a signed-in caller: numbering, the SLA monitor, and webhook retries. Everything that depends on
// who is calling is tested over HTTP in test/.
import { c, fl, guard, obj, ref, s, withFilters, workflowTest } from "@xano/sdk";
import { deliverWebhook, MAX_ATTEMPTS, openTicket } from "./lib.js";
import { organization, ticket, webhook, webhookDelivery } from "./tables.js";
import { slaMonitor } from "./tasks.js";

export const numbering = workflowTest({
  name: "tickets are numbered per organization, and a returning customer is reused",
  stack: [
    s.db.add({ table: organization, row: { name: "A", slug: "a", next_ticket_number: 1 }, as: "a" }),
    s.db.add({ table: organization, row: { name: "B", slug: "b", next_ticket_number: 1 }, as: "b" }),
    s.function.run({ fn: openTicket, input: { organization: ref("a.id"), subject: c.text("one"), body: c.text("x"), customer_email: c.text("p@example.com") }, as: "a1" }),
    s.function.run({ fn: openTicket, input: { organization: ref("a.id"), subject: c.text("two"), body: c.text("x"), customer_email: c.text("p@example.com") }, as: "a2" }),
    s.function.run({ fn: openTicket, input: { organization: ref("b.id"), subject: c.text("one"), body: c.text("x"), customer_email: c.text("p@example.com") }, as: "b1" }),
    s.expect.to_equal({ expr: ref("a1.number"), value: c.int(1) }),
    s.expect.to_equal({ expr: ref("a2.number"), value: c.int(2) }),
    s.expect.to_equal({ expr: ref("b1.number"), value: c.int(1) }),
    s.expect.to_equal({ expr: ref("a2.customer"), value: ref("a1.customer") }),
    s.expect.to_not_equal({ expr: ref("b1.customer"), value: ref("a1.customer") }),
  ],
});

// #region slaTest
export const slaBreach = workflowTest({
  name: "sla_monitor flags a ticket past its deadline, and only that one",
  stack: [
    s.set_var("past", withFilters(c.now(), fl.sub(c.int(60_000)))),
    s.set_var("future", withFilters(c.now(), fl.add(c.int(3_600_000)))),
    s.db.add({
      table: ticket,
      row: { organization: 1, number: 1, subject: "late", status: "open", priority: "normal", customer: 1, first_response_due_at: ref("past"), resolve_due_at: ref("future") },
      as: "late",
    }),
    s.db.add({
      table: ticket,
      row: { organization: 1, number: 2, subject: "fine", status: "open", priority: "normal", customer: 1, first_response_due_at: ref("future"), resolve_due_at: ref("future") },
      as: "fine",
    }),
    s.task.call({ task: slaMonitor, as: "_ran" }),
    s.db.get({ table: ticket, fieldValue: ref("late.id"), as: "late_after" }),
    s.db.get({ table: ticket, fieldValue: ref("fine.id"), as: "fine_after" }),
    guard.found("late_after"),
    guard.found("fine_after"),
    s.expect.to_be_true({ expr: ref("late_after.sla_breached") }),
    s.expect.to_be_false({ expr: ref("fine_after.sla_breached") }),
  ],
});
// #endregion

// #region retryTest
export const retries = workflowTest({
  name: "a failing webhook is retried with backoff, then marked dead",
  stack: [
    // Nothing listens on port 9, so every attempt fails with status 0, the way a timeout does.
    s.db.add({ table: webhook, row: { organization: 1, url: "http://127.0.0.1:9/hook", secret: c.text("s"), events: c.array(["ticket.created"]), active: true }, as: "hook" }),
    s.db.add({
      table: webhookDelivery,
      row: { organization: 1, webhook: ref("hook.id"), event: "ticket.created", payload: obj({ n: c.int(1) }), status: "pending", next_attempt_at: c.now() },
      as: "queued",
    }),
    s.function.run({ fn: deliverWebhook, input: { delivery: ref("queued.id") }, as: "first" }),
    s.expect.to_equal({ expr: ref("first.status"), value: c.text("pending") }),
    s.expect.to_equal({ expr: ref("first.attempts"), value: c.int(1) }),
    s.expect.to_equal({ expr: ref("first.last_status_code"), value: c.int(0) }),
    s.expect.to_be_greater_than({ expr: ref("first.next_attempt_at"), value: withFilters(c.now(), fl.add(c.int(50_000))) }),
    s.for({
      count: c.int(MAX_ATTEMPTS - 1),
      as: "i",
      body: [s.function.run({ fn: deliverWebhook, input: { delivery: ref("queued.id") }, as: "_again" })],
    }),
    s.db.get({ table: webhookDelivery, fieldValue: ref("queued.id"), as: "last" }),
    guard.found("last"),
    s.expect.to_equal({ expr: ref("last.status"), value: c.text("dead") }),
    s.expect.to_equal({ expr: ref("last.attempts"), value: c.int(MAX_ATTEMPTS) }),
  ],
});
// #endregion

export const workflowTests = [numbering, slaBreach, retries];
