// The two background jobs: one marks tickets that missed their SLA, the other sends queued webhook deliveries.
import { and, c, col, every, expr, obj, or, ref, s, task } from "@xano/sdk";
import { deliverWebhook, emitEvent, recordAudit } from "./lib.js";
import { ticket, webhookDelivery } from "./tables.js";

// #region slaMonitor
// Every 5 minutes: an open or pending ticket breaches its SLA when the first-response deadline passes with no
// public reply, or the resolve deadline passes. Each breach is flagged once, audited, and sent as a webhook event.
export const slaMonitor = task({
  name: "sla_monitor",
  description: "Flags tickets past their first-response or resolve deadline.",
  schedule: [{ startsOn: "2026-01-01T00:00:00Z", freq: every("5m") }],
  stack: [
    s.set_var("now", c.now()),
    s.db.query({
      table: ticket,
      where: [
        expr(col("sla_breached"), "=", c.bool(false)),
        or(expr(col("status"), "=", c.text("open")), expr(col("status"), "=", c.text("pending"))),
        or(
          and(expr(col("first_responded_at"), "=", c.null()), expr(col("first_response_due_at"), "<", ref("now"))),
          expr(col("resolve_due_at"), "<", ref("now")),
        ),
      ],
      paging: { page: 1, per_page: 200, metadata: false },
      as: "late",
    }),
    s.foreach({
      list: ref("late"),
      as: "t",
      body: [
        s.db.patch({ table: ticket, fieldValue: ref("t.id"), data: obj({ sla_breached: c.bool(true) }), as: "_flagged" }),
        s.function.run({
          fn: recordAudit,
          input: { organization: ref("t.organization"), actor: c.int(0), action: c.text("ticket.sla_breached"), ticket: ref("t.id"), detail: obj({}) },
          as: "_audit",
        }),
        s.function.run({
          fn: emitEvent,
          input: { organization: ref("t.organization"), event: c.text("ticket.sla_breached"), data: obj({ ticket_id: ref("t.id"), number: ref("t.number") }) },
          as: "_event",
        }),
      ],
    }),
  ],
});
// #endregion

// Every minute: send each pending delivery whose next attempt is due. deliverWebhook does the retry bookkeeping.
export const webhookDispatcher = task({
  name: "webhook_dispatcher",
  description: "Sends queued webhook deliveries and retries failed ones with backoff.",
  schedule: [{ startsOn: "2026-01-01T00:00:00Z", freq: every("1m") }],
  stack: [
    s.set_var("now", c.now()),
    s.db.query({
      table: webhookDelivery,
      where: [expr(col("status"), "=", c.text("pending")), expr(col("next_attempt_at"), "<=", ref("now"))],
      sort: [{ sortBy: "next_attempt_at", dir: "asc" }],
      paging: { page: 1, per_page: 50, metadata: false },
      as: "due",
    }),
    s.foreach({
      list: ref("due"),
      as: "d",
      body: [s.function.run({ fn: deliverWebhook, input: { delivery: ref("d.id") }, as: "_sent" })],
    }),
  ],
});

export const tasks = [slaMonitor, webhookDispatcher];
