// Tickets, their messages, customers, macros (saved replies) and the dashboard numbers.
import {
  and,
  apiGroup,
  auth,
  c,
  cmp,
  col,
  expr,
  fl,
  guard,
  inp,
  input,
  obj,
  or,
  query,
  ref,
  s,
  statements,
  withFilters,
} from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";
import { ADMINS, AGENTS, ANYONE, emitEvent, member, openTicket, recordAudit, requireMember } from "../lib.js";
import { customer, macro, PRIORITIES, STATUSES, ticket, ticketMessage } from "../tables.js";

export const ticketsGroup = apiGroup({ name: "tickets", canonical: "tickets" });

const org = { org_id: input.int({ required: true }) };
const orgAndTicket = { ...org, ticket_id: input.int({ required: true }) };

// #region loadTicket
// A ticket by id, only if it belongs to the organization in the
// path; anything else is a 404.
function loadTicket() {
  return statements(
    s.db.get({
      table: ticket,
      fieldValue: inp("ticket_id"),
      as: "ticket",
    }),
    guard.found("ticket"),
    // Found is not enough: it must be this organization's ticket.
    guard.require(
      expr(ref("ticket.organization"), "=", inp("org_id")),
      { errorType: "notfound", message: "Not found." },
    ),
  );
}
// #endregion

const audit = (action: string, ticketRef = ref("ticket.id"), detail: Record<string, unknown> = {}) =>
  s.function.run({
    fn: recordAudit,
    input: { organization: inp("org_id"), actor: auth("id"), action: c.text(action), ticket: ticketRef, detail: obj(detail as never) },
    as: `_audit_${action.replace(/\W/g, "_")}`,
  });

const emit = (event: string, data: unknown) =>
  s.function.run({
    fn: emitEvent,
    input: { organization: inp("org_id"), event: c.text(event), data: data as never },
    as: `_event_${event.replace(/\W/g, "_")}`,
  });

// ---------------------------------------------------------------------------------------------------- customers

export const listCustomers = query({
  name: "orgs/{org_id}/customers",
  verb: "GET",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: { ...org, q: input.text() },
  stack: [
    ...member(inp("org_id"), ANYONE),
    s.db.query({
      table: customer,
      where: [
        expr(col("organization"), "=", inp("org_id")),
        or(cmp(col("name"), "includes", inp("q"), { ignoreEmpty: true }), cmp(col("email"), "includes", inp("q"), { ignoreEmpty: true })),
      ],
      sort: [{ sortBy: "name", dir: "asc" }],
      paging: { page: 1, per_page: 50, metadata: false },
      as: "rows",
    }),
  ],
  response: ref("rows"),
});

export const createCustomer = query({
  name: "orgs/{org_id}/customers",
  verb: "POST",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: { ...org, name: input.text({ required: true }), email: input.email({ required: true }), company: input.text() },
  stack: [
    ...member(inp("org_id"), AGENTS),
    s.db.query({
      table: customer,
      where: [expr(col("organization"), "=", inp("org_id")), expr(col("email"), "=", inp("email"))],
      returnType: "exists",
      as: "exists",
    }),
    guard.require(expr(ref("exists"), "=", c.bool(false)), { errorType: "badrequest", message: "A customer with that email already exists." }),
    s.db.add({ table: customer, row: { organization: inp("org_id"), name: inp("name"), email: inp("email"), company: inp("company") }, as: "row" }),
  ],
  response: ref("row"),
});

export const getCustomer = query({
  name: "orgs/{org_id}/customers/{customer_id}",
  verb: "GET",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: { ...org, customer_id: input.int({ required: true }) },
  stack: [
    ...member(inp("org_id"), ANYONE),
    s.db.get({ table: customer, fieldValue: inp("customer_id"), as: "customer" }),
    guard.found("customer"),
    guard.require(expr(ref("customer.organization"), "=", inp("org_id")), { errorType: "notfound", message: "Not found." }),
    s.db.query({
      table: ticket,
      where: [expr(col("organization"), "=", inp("org_id")), expr(col("customer"), "=", inp("customer_id"))],
      sort: [{ sortBy: "created_at", dir: "desc" }],
      as: "tickets",
    }),
  ],
  response: { customer: ref("customer"), tickets: ref("tickets") },
});

// ------------------------------------------------------------------------------------------------------ tickets

// Open a ticket as a member of the organization (agent or above). The work is openTicket in lib.ts, shared with
// the public support form.
export const createTicket = query({
  name: "orgs/{org_id}/tickets",
  verb: "POST",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: {
    ...org,
    subject: input.text({ required: true }),
    body: input.text({ required: true }),
    customer_email: input.email({ required: true }),
    customer_name: input.text(),
    priority: input.enum([...PRIORITIES], { nullable: true }),
    tags: input.list(input.text()),
  },
  stack: [
    ...member(inp("org_id"), AGENTS),
    s.function.run({
      fn: openTicket,
      input: {
        organization: inp("org_id"),
        actor: auth("id"),
        subject: inp("subject"),
        body: inp("body"),
        customer_email: inp("customer_email"),
        customer_name: inp("customer_name"),
        priority: inp("priority"),
        tags: inp("tags"),
      },
      as: "ticket",
    }),
  ],
  response: ref("ticket"),
});

export const listTickets = query({
  name: "orgs/{org_id}/tickets",
  verb: "GET",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: {
    ...org,
    status: input.enum([...STATUSES], { nullable: true }),
    view: input.enum(["all", "mine", "unassigned", "breached"], { nullable: true }),
    q: input.text(),
    page: input.int(),
  },
  stack: [
    ...member(inp("org_id"), ANYONE),
    s.set_var("view", withFilters(inp("view"), fl.first_notnull(c.text("all")))),
    s.set_var("page", withFilters(inp("page"), fl.first_notempty(c.int(1)))),
    s.set_var("assignee", c.int(-1)),
    s.conditional({ when: expr(ref("view"), "=", c.text("mine")), then: [s.update_var("assignee", auth("id"))] }),
    s.conditional({ when: expr(ref("view"), "=", c.text("unassigned")), then: [s.update_var("assignee", c.int(0))] }),
    s.db.query({
      table: ticket,
      where: [
        expr(col("organization"), "=", inp("org_id")),
        cmp(col("status"), "=", inp("status"), { ignoreEmpty: true }),
        cmp(col("subject"), "includes", inp("q"), { ignoreEmpty: true }),
        // -1 means "any assignee"; 0 is unassigned.
        or(expr(ref("assignee"), "=", c.int(-1)), expr(col("assignee"), "=", ref("assignee"))),
        or(expr(ref("view"), "!=", c.text("breached")), expr(col("sla_breached"), "=", c.bool(true))),
      ],
      bind: [{ table: customer, as: "cu", join: "left", where: expr(col("customer"), "=", col("cu.id")) }],
      eval: [
        { name: "cu.name", as: "customer_name" },
        { name: "cu.email", as: "customer_email" },
      ],
      sort: [{ sortBy: "updated_at", dir: "desc" }],
      paging: { page: ref("page"), per_page: 25, totals: true },
      as: "result",
    }),
  ],
  response: ref("result"),
});

export const getTicket = query({
  name: "orgs/{org_id}/tickets/{ticket_id}",
  verb: "GET",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: orgAndTicket,
  stack: [
    ...member(inp("org_id"), ANYONE),
    ...loadTicket(),
    s.db.get({ table: customer, fieldValue: ref("ticket.customer"), as: "customer" }),
    s.db.query({
      table: ticketMessage,
      where: expr(col("ticket"), "=", inp("ticket_id")),
      bind: [{ table: userTable, as: "au", join: "left", where: expr(col("author_user"), "=", col("au.id")) }],
      eval: [{ name: "au.name", as: "author_user_name" }],
      sort: [{ sortBy: "created_at", dir: "asc" }],
      as: "messages",
    }),
  ],
  response: { ticket: ref("ticket"), customer: ref("customer"), messages: ref("messages") },
});

// #region updateTicket
// Change a ticket's status, priority, assignee, subject or tags; only the fields sent change. The assignee must
// be an agent, admin or owner of the same organization.
export const updateTicket = query({
  name: "orgs/{org_id}/tickets/{ticket_id}",
  verb: "PATCH",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: {
    ...orgAndTicket,
    status: input.enum([...STATUSES], { nullable: true }),
    priority: input.enum([...PRIORITIES], { nullable: true }),
    assignee: input.int({ nullable: true }),
    subject: input.text({ nullable: true }),
    tags: input.list(input.text(), { nullable: true }),
  },
  stack: [
    ...member(inp("org_id"), AGENTS),
    ...loadTicket(),
    s.set_var("now", c.now()),
    s.conditional({
      when: and(expr(inp("assignee"), "!=", c.null()), expr(inp("assignee"), "!=", c.int(0))),
      then: [
        s.function.run({ fn: requireMember, input: { organization: inp("org_id"), user: inp("assignee"), roles: AGENTS }, as: "_assignee" }),
      ],
    }),
    s.set_var(
      "changes",
      withFilters(
        c.obj({}),
        fl.set_ifnotnull("status", inp("status")),
        fl.set_ifnotnull("priority", inp("priority")),
        fl.set_ifnotnull("assignee", inp("assignee")),
        fl.set_ifnotnull("subject", inp("subject")),
        fl.set_ifnotnull("tags", inp("tags")),
        fl.set("updated_at", ref("now")),
      ),
    ),
    s.conditional({
      when: and(expr(inp("status"), "=", c.text("resolved")), expr(ref("ticket.resolved_at"), "=", c.null())),
      then: [s.update_var("changes", withFilters(ref("changes"), fl.set("resolved_at", ref("now"))))],
    }),
    s.db.patch({ table: ticket, fieldValue: inp("ticket_id"), data: ref("changes"), as: "updated" }),
    audit("ticket.updated", ref("ticket.id"), { changes: ref("changes") }),
    emit("ticket.updated", obj({ ticket: ref("updated"), changes: ref("changes") })),
  ],
  response: ref("updated"),
});
// #endregion

// #region reply
// Reply to the customer, or leave an internal note. The first public reply stops the first-response clock and
// moves an open ticket to pending (waiting on the customer). Internal notes never reach the customer or a webhook.
export const reply = query({
  name: "orgs/{org_id}/tickets/{ticket_id}/messages",
  verb: "POST",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: { ...orgAndTicket, body: input.text({ required: true }), internal: input.bool() },
  stack: [
    ...member(inp("org_id"), AGENTS),
    ...loadTicket(),
    s.set_var("now", c.now()),
    s.db.add({
      table: ticketMessage,
      row: { organization: inp("org_id"), ticket: inp("ticket_id"), author_user: auth("id"), body: inp("body"), internal: inp("internal") },
      as: "message",
    }),
    s.conditional({
      when: expr(inp("internal"), "=", c.bool(false)),
      then: [
        s.set_var("changes", obj({ updated_at: ref("now") })),
        s.conditional({
          when: expr(ref("ticket.first_responded_at"), "=", c.null()),
          then: [s.update_var("changes", withFilters(ref("changes"), fl.set("first_responded_at", ref("now"))))],
        }),
        s.conditional({
          when: expr(ref("ticket.status"), "=", c.text("open")),
          then: [s.update_var("changes", withFilters(ref("changes"), fl.set("status", c.text("pending"))))],
        }),
        s.db.patch({ table: ticket, fieldValue: inp("ticket_id"), data: ref("changes"), as: "_patched" }),
        emit("ticket.replied", obj({ ticket_id: inp("ticket_id"), message: ref("message") })),
      ],
      else: [s.db.patch({ table: ticket, fieldValue: inp("ticket_id"), data: obj({ updated_at: ref("now") }), as: "_touched" })],
    }),
    audit("ticket.replied", ref("ticket.id"), { internal: inp("internal") }),
  ],
  response: ref("message"),
});
// #endregion

export const stats = query({
  name: "orgs/{org_id}/stats",
  verb: "GET",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: org,
  stack: [
    ...member(inp("org_id"), ANYONE),
    ...STATUSES.map((st) =>
      s.db.query({
        table: ticket,
        where: [expr(col("organization"), "=", inp("org_id")), expr(col("status"), "=", c.text(st))],
        returnType: "count",
        as: st,
      }),
    ),
    s.db.query({
      table: ticket,
      where: [
        expr(col("organization"), "=", inp("org_id")),
        expr(col("sla_breached"), "=", c.bool(true)),
        cmp(col("status"), "in", c.array(["open", "pending"])),
      ],
      returnType: "count",
      as: "breached",
    }),
    s.db.query({
      table: ticket,
      where: [
        expr(col("organization"), "=", inp("org_id")),
        expr(col("assignee"), "=", auth("id")),
        cmp(col("status"), "in", c.array(["open", "pending"])),
      ],
      returnType: "count",
      as: "mine",
    }),
  ],
  response: {
    open: ref("open"),
    pending: ref("pending"),
    resolved: ref("resolved"),
    closed: ref("closed"),
    breached: ref("breached"),
    mine: ref("mine"),
  },
});

// ------------------------------------------------------------------------------------------------------- macros

export const listMacros = query({
  name: "orgs/{org_id}/macros",
  verb: "GET",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: org,
  stack: [
    ...member(inp("org_id"), ANYONE),
    s.db.query({ table: macro, where: expr(col("organization"), "=", inp("org_id")), sort: [{ sortBy: "name", dir: "asc" }], as: "rows" }),
  ],
  response: ref("rows"),
});

export const createMacro = query({
  name: "orgs/{org_id}/macros",
  verb: "POST",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: { ...org, name: input.text({ required: true }), body: input.text({ required: true }) },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.add({ table: macro, row: { organization: inp("org_id"), name: inp("name"), body: inp("body") }, as: "row" }),
  ],
  response: ref("row"),
});

export const deleteMacro = query({
  name: "orgs/{org_id}/macros/{macro_id}",
  verb: "DELETE",
  apiGroup: ticketsGroup,
  auth: userTable,
  input: { ...org, macro_id: input.int({ required: true }) },
  stack: [
    ...member(inp("org_id"), ADMINS),
    s.db.get({ table: macro, fieldValue: inp("macro_id"), as: "m" }),
    guard.found("m"),
    guard.require(expr(ref("m.organization"), "=", inp("org_id")), { errorType: "notfound", message: "Not found." }),
    s.db.del({ table: macro, fieldValue: inp("macro_id"), as: "_deleted" }),
  ],
  response: { deleted: c.bool(true) },
});

export const ticketQueries = [
  listCustomers,
  createCustomer,
  getCustomer,
  createTicket,
  listTickets,
  getTicket,
  updateTicket,
  reply,
  stats,
  listMacros,
  createMacro,
  deleteMacro,
];
