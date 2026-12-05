// Every table the helpdesk owns. Rows that belong to an organization carry an `organization` column, and every
// read filters on it: that column is the boundary between one customer of the helpdesk and the next.
import { f, table } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";

export const ROLES = ["viewer", "agent", "admin", "owner"] as const;
export const STATUSES = ["open", "pending", "resolved", "closed"] as const;
export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const EVENTS = ["ticket.created", "ticket.updated", "ticket.replied", "ticket.sla_breached"] as const;

export const organization = table({
  name: "organization",
  schema: {
    name: f.text({ required: true, methods: ["trim"] }),
    slug: f.text({ required: true, methods: ["trim", "lower"] }),
    // The next ticket number, raised with s.db.increment so two new tickets never share one.
    next_ticket_number: f.int({ default: 1 }),
  },
  index: [{ type: "unique", fields: [{ name: "slug" }] }],
});

export const membership = table({
  name: "membership",
  schema: {
    organization: f.tableRef(organization, { required: true }),
    user: f.tableRef(userTable, { required: true }),
    role: f.enum([...ROLES], { default: "agent" }),
  },
  index: [{ type: "unique", fields: [{ name: "organization" }, { name: "user" }] }],
});

export const invitation = table({
  name: "invitation",
  schema: {
    organization: f.tableRef(organization, { required: true }),
    email: f.email({ required: true, methods: ["trim", "lower"] }),
    role: f.enum([...ROLES], { default: "agent" }),
    token: f.text({ required: true }),
    invited_by: f.tableRef(userTable, { required: true, default: 0 }),
    expires_at: f.timestamp(),
    accepted_at: f.timestamp({ nullable: true }),
  },
  index: [{ type: "unique", fields: [{ name: "token" }] }, { type: "btree", fields: [{ name: "organization" }] }],
});

export const customer = table({
  name: "customer",
  schema: {
    organization: f.tableRef(organization, { required: true }),
    name: f.text({ required: true, methods: ["trim"] }),
    email: f.email({ required: true, methods: ["trim", "lower"] }),
    company: f.text({ methods: ["trim"] }),
  },
  index: [{ type: "unique", fields: [{ name: "organization" }, { name: "email" }] }],
});

export const slaPolicy = table({
  name: "sla_policy",
  schema: {
    organization: f.tableRef(organization, { required: true }),
    priority: f.enum([...PRIORITIES], { default: "normal" }),
    first_response_minutes: f.int({ default: 240 }),
    resolve_minutes: f.int({ default: 2880 }),
  },
  index: [{ type: "unique", fields: [{ name: "organization" }, { name: "priority" }] }],
});

export const ticket = table({
  name: "ticket",
  schema: {
    organization: f.tableRef(organization, { required: true }),
    number: f.int({ required: true }),
    subject: f.text({ required: true, methods: ["trim"] }),
    status: f.enum([...STATUSES], { default: "open" }),
    priority: f.enum([...PRIORITIES], { default: "normal" }),
    customer: f.tableRef(customer, { required: true }),
    // 0 = unassigned (an optional foreign key takes a 0 sentinel, never null).
    assignee: f.tableRef(userTable, { required: true, default: 0 }),
    tags: f.text({ array: true }),
    first_response_due_at: f.timestamp({ nullable: true }),
    resolve_due_at: f.timestamp({ nullable: true }),
    first_responded_at: f.timestamp({ nullable: true }),
    resolved_at: f.timestamp({ nullable: true }),
    sla_breached: f.bool({ default: false }),
    updated_at: f.timestamp({ nullable: true }),
  },
  index: [
    { type: "unique", fields: [{ name: "organization" }, { name: "number" }] },
    { type: "btree", fields: [{ name: "organization" }, { name: "status" }] },
  ],
});

export const ticketMessage = table({
  name: "ticket_message",
  schema: {
    organization: f.tableRef(organization, { required: true }),
    ticket: f.tableRef(ticket, { required: true }),
    // Exactly one author: an agent (author_user) or the customer (author_customer); the other is 0.
    author_user: f.tableRef(userTable, { required: true, default: 0 }),
    author_customer: f.tableRef(customer, { required: true, default: 0 }),
    body: f.text({ required: true }),
    // An internal note is visible to the team only, never to the customer or in a webhook.
    internal: f.bool({ default: false }),
  },
  index: [{ type: "btree", fields: [{ name: "ticket" }] }],
});

export const macro = table({
  name: "macro",
  schema: {
    organization: f.tableRef(organization, { required: true }),
    name: f.text({ required: true, methods: ["trim"] }),
    body: f.text({ required: true }),
  },
  index: [{ type: "btree", fields: [{ name: "organization" }] }],
});

export const webhook = table({
  name: "webhook",
  schema: {
    organization: f.tableRef(organization, { required: true }),
    url: f.text({ required: true, methods: ["trim"] }),
    // Signs every delivery (HMAC-SHA256 of the body, in the X-Helpdesk-Signature header).
    secret: f.text({ required: true, access: "internal" }),
    events: f.text({ array: true }),
    active: f.bool({ default: true }),
  },
  index: [{ type: "btree", fields: [{ name: "organization" }] }],
});

export const webhookDelivery = table({
  name: "webhook_delivery",
  schema: {
    organization: f.tableRef(organization, { required: true }),
    webhook: f.tableRef(webhook, { required: true }),
    event: f.text({ required: true }),
    payload: f.json(),
    status: f.enum(["pending", "succeeded", "dead"], { default: "pending" }),
    attempts: f.int({ default: 0 }),
    next_attempt_at: f.timestamp({ nullable: true }),
    last_status_code: f.int({ default: 0 }),
    last_error: f.text(),
    delivered_at: f.timestamp({ nullable: true }),
  },
  index: [{ type: "btree", fields: [{ name: "status" }, { name: "next_attempt_at" }] }],
});

export const auditEvent = table({
  name: "audit_event",
  schema: {
    organization: f.tableRef(organization, { required: true }),
    actor: f.tableRef(userTable, { required: true, default: 0 }),
    action: f.text({ required: true }),
    ticket: f.tableRef(ticket, { required: true, default: 0 }),
    detail: f.json(),
  },
  index: [{ type: "btree", fields: [{ name: "organization" }] }],
});

// What the webhook inbox endpoint received: the raw body and the headers, to check a delivery and its signature.
export const webhookInbox = table({
  name: "webhook_inbox",
  schema: {
    key: f.text({ required: true }),
    headers: f.json(),
    body: f.text(),
  },
  index: [{ type: "btree", fields: [{ name: "key" }] }],
});

export const tables = [
  organization,
  membership,
  invitation,
  customer,
  slaPolicy,
  ticket,
  ticketMessage,
  macro,
  webhook,
  webhookDelivery,
  auditEvent,
  webhookInbox,
];
