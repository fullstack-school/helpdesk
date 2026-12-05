// The parts anyone can reach without signing in: the support form a customer fills in, and the demo.
import { apiGroup, c, fl, guard, inp, input, obj, query, ref, s, statements, withFilters } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";
import { openTicket } from "../lib.js";
import { macro, membership, organization, slaPolicy, ticket, ticketMessage } from "../tables.js";

export const publicGroup = apiGroup({ name: "public", canonical: "public" });

// #region supportForm
// A customer opens a ticket from the organization's support page. No sign-in: the organization is named by its
// public slug, and the response says only that the ticket exists and its number, nothing else about the team.
export const supportForm = query({
  name: "support/{slug}/tickets",
  verb: "POST",
  apiGroup: publicGroup,
  input: {
    slug: input.text({ required: true }),
    name: input.text({ required: true }),
    email: input.email({ required: true }),
    subject: input.text({ required: true, max: 200 }),
    body: input.text({ required: true, max: 10_000 }),
  },
  stack: [
    s.db.get({ table: organization, fieldName: "slug", fieldValue: inp("slug"), as: "org" }),
    guard.found("org"),
    s.function.run({
      fn: openTicket,
      input: {
        organization: ref("org.id"),
        actor: c.int(0),
        subject: inp("subject"),
        body: inp("body"),
        customer_email: inp("email"),
        customer_name: inp("name"),
      },
      as: "ticket",
    }),
  ],
  response: { number: ref("ticket.number"), organization: ref("org.name") },
});
// #endregion

// ------------------------------------------------------------------------------------------------------- demo

const PERSONAS = [
  { key: "jordan", name: "Jordan Reyes", role: "owner" },
  { key: "priya", name: "Priya Nair", role: "admin" },
  { key: "sam", name: "Sam Okafor", role: "agent" },
  { key: "lee", name: "Lee Ward", role: "viewer" },
] as const;

type Demo = {
  key: string;
  subject: string;
  name: string;
  email: string;
  body: string;
  priority: "low" | "normal" | "high" | "urgent";
  tags: string[];
  assignee?: "priya" | "sam";
  reply?: { by: "priya" | "sam"; body: string };
  note?: { by: "priya" | "sam"; body: string };
  status?: "pending" | "resolved";
  breached?: boolean;
};

// Larkspur Outfitters, an outdoor gear shop, partway through a busy week.
const TICKETS: Demo[] = [
  { key: "t1", subject: "Tent pole snapped on the first night", name: "Maya Chen", email: "maya.chen", body: "The front pole of my Ridgeline 2 snapped on the first night out. I bought it three weeks ago. Can I get a replacement pole?", priority: "high", tags: ["warranty"], assignee: "sam", reply: { by: "sam", body: "Sorry about your trip, Maya. A replacement pole is covered by the warranty. I've sent one by express; you'll get tracking by email today." } },
  { key: "t2", subject: "Order LK-20417 hasn't shipped", name: "Daniel Ortiz", email: "daniel.ortiz", body: "I ordered a rain jacket six days ago and it still says processing. I leave on Friday.", priority: "normal", tags: ["shipping"] },
  { key: "t3", subject: "Wrong size hiking boots delivered", name: "Aisha Bello", email: "aisha.bello", body: "I ordered the Talus boots in size 9 and received size 10. How do I swap them?", priority: "normal", tags: ["returns"], assignee: "sam", note: { by: "sam", body: "Size 9 is in stock at the Portland warehouse. Waiting on the return label before sending." } },
  { key: "t4", subject: "Discount code SUMMIT10 not working", name: "Tom Becker", email: "tom.becker", body: "The checkout page says the code is invalid. It was in your newsletter this week.", priority: "low", tags: ["billing"] },
  { key: "t5", subject: "Stove leaks fuel at the valve", name: "Ruth Okonkwo", email: "ruth.okonkwo", body: "My Ember stove leaks fuel where the canister screws in. I've stopped using it. Is this a known problem?", priority: "urgent", tags: ["safety", "warranty"], assignee: "priya", breached: true },
  { key: "t6", subject: "Can I change my delivery address?", name: "Kenji Watanabe", email: "kenji.watanabe", body: "I moved last week. Order LK-20388 is going to my old address.", priority: "normal", tags: ["shipping"], assignee: "sam", reply: { by: "sam", body: "Done: LK-20388 now ships to your new address. It leaves the warehouse tomorrow." }, status: "resolved" },
  { key: "t7", subject: "Sleeping bag zipper keeps sticking", name: "Elena Rossi", email: "elena.rossi", body: "The zipper on my Drift 20 bag catches on the fabric every time. Is there a fix, or should I send it back?", priority: "normal", tags: ["warranty"] },
  { key: "t8", subject: "Bulk order for a scout troop", name: "Marcus Hill", email: "marcus.hill", body: "We need 24 headlamps and 12 water filters for a troop trip in March. Do you offer a group price?", priority: "high", tags: ["sales"], assignee: "priya", reply: { by: "priya", body: "Thanks Marcus. For 24 or more of one item we take 15% off. I'll send a quote today." } },
];

const MACROS = [
  { name: "Warranty replacement sent", body: "This is covered by our warranty. I've sent a replacement by express, and you'll get tracking by email today." },
  { name: "Return label", body: "Here's a prepaid return label. Drop the parcel at any post office, and we'll send the right item as soon as it's scanned." },
  { name: "Order delayed", body: "Sorry for the wait. Your order is packed and leaves the warehouse in the next 24 hours." },
];

function demoUser(p: (typeof PERSONAS)[number]) {
  return statements(
    s.db.add({
      table: userTable,
      row: {
        name: p.name,
        email: withFilters(c.text(`${p.key}+`), fl.concat(ref("suffix")), fl.concat(c.text("@larkspur.example"))),
        password: ref("password"),
        role: "member",
      } as never,
      as: `u_${p.key}`,
    }),
    s.db.add({ table: membership, row: { organization: ref("org.id"), user: ref(`u_${p.key}.id`), role: p.role }, as: `m_${p.key}` }),
    s.security.create_auth_token({ table: userTable, id: ref(`u_${p.key}.id`), extras: c.obj({}), expiration: c.int(86_400), as: `token_${p.key}` }),
  );
}

function demoTicket(t: Demo) {
  const out: ReturnType<typeof s.set_var>[] = [];
  out.push(
    s.function.run({
      fn: openTicket,
      input: {
        organization: ref("org.id"),
        actor: c.int(0),
        subject: c.text(t.subject),
        body: c.text(t.body),
        customer_email: withFilters(c.text(`${t.email}@example.com`), fl.lower()),
        customer_name: c.text(t.name),
        priority: c.text(t.priority),
        tags: c.array(t.tags),
      },
      as: t.key,
    }) as never,
  );
  const changes: Record<string, unknown> = {};
  if (t.assignee) changes.assignee = ref(`u_${t.assignee}.id`);
  for (const m of [t.note && { ...t.note, internal: true }, t.reply && { ...t.reply, internal: false }]) {
    if (!m) continue;
    out.push(
      s.db.add({
        table: ticketMessage,
        row: { organization: ref("org.id"), ticket: ref(`${t.key}.id`), author_user: ref(`u_${m.by}.id`), body: m.body, internal: m.internal },
        as: `${t.key}_${m.internal ? "note" : "reply"}`,
      }) as never,
    );
  }
  if (t.reply) {
    changes.first_responded_at = c.now();
    changes.status = c.text("pending");
  }
  if (t.status === "resolved") {
    changes.status = c.text("resolved");
    changes.resolved_at = c.now();
  }
  if (t.breached) {
    changes.sla_breached = c.bool(true);
    changes.first_response_due_at = ref("an_hour_ago");
  }
  if (Object.keys(changes).length) {
    out.push(s.db.patch({ table: ticket, fieldValue: ref(`${t.key}.id`), data: obj(changes as never), as: `${t.key}_set` }) as never);
  }
  return out;
}

// #region demo
// A fresh demo organization with four people, eight tickets, three macros and default service levels, and a
// sign-in token for each person so the app can show the same helpdesk through each role.
export const startDemo = query({
  name: "demo/start",
  verb: "POST",
  apiGroup: publicGroup,
  stack: [
    s.security.create_uuid({ as: "uuid" }),
    s.set_var("suffix", withFilters(ref("uuid"), fl.substr(0, 8))),
    s.security.create_uuid({ as: "password" }),
    s.set_var("an_hour_ago", withFilters(c.now(), fl.sub(c.int(3_600_000)))),
    s.db.add({
      table: organization,
      row: { name: "Larkspur Outfitters", slug: withFilters(c.text("larkspur-"), fl.concat(ref("suffix"))), next_ticket_number: 1 },
      as: "org",
    }),
    ...(["urgent", "high", "normal", "low"] as const).map((priority, i) =>
      s.db.add({
        table: slaPolicy,
        row: { organization: ref("org.id"), priority, first_response_minutes: [30, 120, 480, 1440][i], resolve_minutes: [240, 1440, 4320, 10080][i] },
        as: `sla_${priority}`,
      }),
    ),
    ...PERSONAS.flatMap((p) => demoUser(p)),
    ...TICKETS.flatMap((t) => demoTicket(t)),
    ...MACROS.map((m, i) => s.db.add({ table: macro, row: { organization: ref("org.id"), name: m.name, body: m.body }, as: `macro_${i}` })),
  ],
  response: {
    org: ref("org.id"),
    slug: ref("org.slug"),
    personas: Object.fromEntries(
      PERSONAS.map((p) => [p.key, obj({ name: c.text(p.name), role: c.text(p.role), token: ref(`token_${p.key}`) })]),
    ),
  },
});
// #endregion

export const publicQueries = [supportForm, startDemo];
