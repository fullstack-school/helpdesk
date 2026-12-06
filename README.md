# helpdesk

[![ci](https://github.com/fullstack-school/helpdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/fullstack-school/helpdesk/actions/workflows/ci.yml) [![Node 24](https://img.shields.io/badge/node-24-2f6f4f)](https://nodejs.org) [![fullstack.school](https://img.shields.io/badge/from-fullstack.school-2f6f4f)](https://fullstack.school/) [![Try in Xano Studio](https://app.dev.xano.com/assets/badges/try-in-xano-studio-dark.svg)](https://app.dev.xano.com/try?repo=fullstack-school/helpdesk&ref=embed)

A support desk for teams, with organizations, four roles, service levels, signed webhooks and an audit log, on a Xano backend that runs and tests with no Xano account.

<!-- run -->
```console
$ npm test
→ Deploying xano/index.ts → Xano Engine
…
  PASS  a failing webhook is retried with backoff, then marked dead
  PASS  sla_monitor flags a ticket past its deadline, and only that one
  PASS  tickets are numbered per organization, and a returning customer is reused
✓ 3 passed, 0 failed
…
ℹ tests 64
ℹ pass 64
ℹ fail 0
```

## What it shows

Measured on 5 December 2026 on an Apple M5 Max (Node 24.22.0, Xano Engine v0.2.21):

- 38 endpoints, two scheduled tasks and 64 HTTP tests, plus 3 Xano workflow tests, all from TypeScript with `@xano/sdk`.
- `npm test` redeploys to the local engine and runs both suites in 3.9 seconds, so a coding agent can check every change it makes.
- The rules that matter in a multi-tenant app each have a test: another organization's ticket is a 404, a viewer can't write, an admin can't promote themselves, and two tickets opened at once never share a number.

## Run it

Needs Node 24. No Xano account.

```bash
git clone https://github.com/fullstack-school/helpdesk.git && cd helpdesk
npm install
npm test        # deploy to the Xano Engine on this machine, then run both test suites
npm run dev     # the app, against the same backend; press "Open the demo"
```

The demo creates an outdoor-gear shop with eight tickets and four people. Switch between the owner, an admin, an agent and a viewer from the sidebar to see what each role can do. Under Webhooks, "Test inbox" points a webhook at an endpoint of this backend, so you can watch signed deliveries arrive without another server.

## Use it in your project

Every endpoint inside an organization starts the same way: the caller must be a member, with one of the roles the endpoint names. Not a member is a 404, the same answer as an organization that doesn't exist, so an id never confirms that someone else's data is there:

<!-- include: xano/lib.ts#member -->
```ts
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
```

And this is the test that proves it, from a second organization's account:

<!-- include: test/tickets.test.ts#crossTenant -->
```ts
test("another org's ticket is a 404, either URL", async () => {
  const as = { token: rival.token };
  const route = "GET orgs/{org_id}/tickets/{ticket_id}" as const;
  const ticket_id = first.id;
  const get = (org_id: number) =>
    call(route, { ...as, params: { org_id, ticket_id } });
  assert.equal((await get(org)).status, 404); // their URL
  assert.equal((await get(rivalOrg)).status, 404); // your URL
  // A list has no id in its path, so the sweep can't see it.
  const list = "GET orgs/{org_id}/tickets" as const;
  const mine = await ok(
    call(list, { ...as, params: { org_id: rivalOrg } }),
  );
  assert.equal(mine.items.length, 0);
});
```

## How it works

| File | What it does |
|---|---|
| [`xano/tables.ts`](xano/tables.ts) | Twelve tables. Every row that belongs to an organization has an `organization` column, and every read filters on it |
| [`xano/lib.ts`](xano/lib.ts) | Membership and roles, the audit log, webhook events, signed delivery with retries, and opening a ticket |
| [`xano/api/`](xano/api/) | Organizations and invitations, tickets and replies, settings, and the public support form and demo |
| [`xano/tasks.ts`](xano/tasks.ts) | The SLA monitor (every 5 minutes) and the webhook dispatcher (every minute) |
| [`test/`](test/) | The HTTP tests, typed by the route manifest in `xano/routes.gen.ts` |
| [`frontend/`](frontend/) | The React app, using the same route manifest |

A webhook delivery signs the exact body it sends, and a receiver checks it by recomputing the HMAC over the raw body:

<!-- include: test/webhooks.test.ts#signature -->
```ts
test("a delivery is signed with HMAC-SHA256 of the exact body", async () => {
  const delivery = await ok(call("POST orgs/{org_id}/webhooks/{webhook_id}/ping", { token: owner.token, params: { org_id: org, webhook_id: hook.id } }));
  assert.equal(delivery.status, "succeeded");
  const [got] = await inbox();
  const expected = `sha256=${createHmac("sha256", secret).update(got.body).digest("hex")}`;
  assert.equal(got.headers["X-Helpdesk-Signature"], expected);
  assert.equal(got.headers["X-Helpdesk-Event"], "ping");
  assert.equal(JSON.parse(got.body).event, "ping");
});
```

The SLA monitor in [`xano/tasks.ts`](xano/tasks.ts) flags each late ticket once, records it in the audit log and sends a `ticket.sla_breached` event.

## What the tests prove

- Tenant isolation, on every route under `orgs/{org_id}` (the list comes from the route manifest, so a new route is swept the day it is added): a signed-in stranger gets 404, and another organization's ids get 404 through your own organization's URL too. With a planted bug, the sweep fails where the code is wrong: 2 tests for a missing membership check, 4 for a ticket loaded without checking its organization.
- Organizations and roles: the creator is the owner; a stranger gets 404; an invitation works only for its address; an agent can't invite; an admin can't make an admin or touch the owner; the last owner can't step down.
- Tickets: numbers are per organization and never repeat, even when created at the same time; a viewer can read but not write; another organization's ticket is a 404 through either URL, and so is another organization's user as an assignee; the first public reply stops the first-response clock, and an internal note doesn't.
- Webhooks: the secret is shown once; only admins manage webhooks; the signature matches the body; an internal note sends nothing.
- Inside Xano: the SLA monitor flags only late tickets, and a failing webhook is retried with backoff, then marked dead after 5 attempts.

## Limits

- Replies are stored, not emailed: connect an email provider to send them and to turn inbound mail into messages.
- The test inbox is for trying webhooks out. Anyone holding its key can read it, so don't point real data at it.
- Sign-in uses the `@xano-sdk/auth` module's email and password. The app keeps the token in `localStorage`.
- The app uses hash URLs (`#/orgs/1/tickets`), so it works from any static host with no rewrite rules.

MIT licence. Questions and corrections: [open an issue](https://github.com/fullstack-school/helpdesk/issues).
