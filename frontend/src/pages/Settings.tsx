// Organization settings: service levels, saved replies, webhooks (with a built-in inbox to watch deliveries
// arrive) and the audit log.
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Copy, Inbox, Send, Trash2 } from "lucide-react";
import { routePath, routeUrl } from "../../../xano/routes.gen.js";
import { api, can, XANO_HOST, type AuditEvent, type Delivery, type Macro, type Page, type Sla, type Webhook } from "@/lib/api";
import { relative, useLoad } from "@/lib/hooks";
import { useOrg } from "@/lib/org";
import { Button } from "@/components/ui/button";
import { Badge, ErrorText, Field, Input, PageHeader, Panel, Textarea, type Tone } from "@/components/ui/form";

const hours = (min: number) => (min % 60 === 0 ? `${min / 60} h` : `${min} min`);

export function ServiceLevels() {
  const { org, role } = useOrg();
  const list = useLoad(() => api<Sla[]>("GET orgs/{org_id}/sla", { params: { org_id: org.id } }), [org.id]);
  const [error, setError] = useState("");
  const admin = can(role, "admin");

  async function save(e: FormEvent<HTMLFormElement>, p: Sla) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError("");
    if (!f.getAll("events").length) return setError("Pick at least one event.");
    try {
      await api("PUT orgs/{org_id}/sla/{priority}", {
        params: { org_id: org.id, priority: p.priority },
        body: { first_response_minutes: Number(f.get("first")), resolve_minutes: Number(f.get("resolve")) },
      });
      list.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader title="Service levels" sub="How soon each priority gets a first reply and a resolution. The SLA monitor checks every 5 minutes and flags any ticket past either deadline." />
      <ErrorText>{error}</ErrorText>
      <Panel className="max-w-2xl divide-y">
        {list.data?.map((p) => (
          <form key={p.id} onSubmit={(e) => save(e, p)} className="flex flex-wrap items-end gap-4 p-4 text-sm">
            <div className="w-20 font-medium capitalize">{p.priority}</div>
            {admin ? (
              <>
                <Field label="First reply (minutes)">
                  <Input name="first" type="number" min={1} defaultValue={p.first_response_minutes} className="w-32" />
                </Field>
                <Field label="Resolve (minutes)">
                  <Input name="resolve" type="number" min={1} defaultValue={p.resolve_minutes} className="w-32" />
                </Field>
                <Button type="submit" variant="outline" size="sm">
                  Save
                </Button>
              </>
            ) : (
              <span className="text-muted-foreground">
                first reply within {hours(p.first_response_minutes)}, resolved within {hours(p.resolve_minutes)}
              </span>
            )}
          </form>
        ))}
      </Panel>
    </>
  );
}

export function Macros() {
  const { org, role } = useOrg();
  const params = { org_id: org.id };
  const list = useLoad(() => api<Macro[]>("GET orgs/{org_id}/macros", { params }), [org.id]);
  const [error, setError] = useState("");
  const admin = can(role, "admin");

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      await api("POST orgs/{org_id}/macros", { params, body: Object.fromEntries(new FormData(form)) });
      form.reset();
      list.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader title="Saved replies" sub="Text an agent can drop into a reply from the ticket page." />
      <ErrorText>{error}</ErrorText>
      <div className="mb-6 grid gap-3 md:grid-cols-2">
        {list.data?.map((m) => (
          <Panel key={m.id} className="p-4 text-sm">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="font-medium">{m.name}</span>
              {admin && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Delete ${m.name}`}
                  onClick={() => api("DELETE orgs/{org_id}/macros/{macro_id}", { params: { ...params, macro_id: m.id } }).then(list.reload, (e) => setError(e.message))}
                >
                  <Trash2 />
                </Button>
              )}
            </div>
            <p className="text-muted-foreground whitespace-pre-wrap">{m.body}</p>
          </Panel>
        ))}
      </div>
      {admin && (
        <Panel className="max-w-2xl p-6">
          <h2 className="mb-4 font-semibold">New saved reply</h2>
          <form onSubmit={add} className="flex flex-col gap-4">
            <Field label="Name">
              <Input name="name" required />
            </Field>
            <Field label="Text">
              <Textarea name="body" rows={4} required />
            </Field>
            <div>
              <Button type="submit">Save</Button>
            </div>
          </form>
        </Panel>
      )}
    </>
  );
}

const EVENTS = ["ticket.created", "ticket.updated", "ticket.replied", "ticket.sla_breached"];
const DELIVERY_TONE: Record<string, Tone> = { pending: "amber", succeeded: "green", dead: "red" };
const inboxUrl = (key: string) => new URL(routeUrl(routePath("POST inbox/{key}", { key }), XANO_HOST), location.href).href;

export function Webhooks() {
  const { org } = useOrg();
  const params = { org_id: org.id };
  const hooks = useLoad(() => api<Webhook[]>("GET orgs/{org_id}/webhooks", { params }), [org.id]);
  const [open, setOpen] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const [secret, setSecret] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setError("");
    try {
      const r = await api<{ webhook: Webhook; secret: string }>("POST orgs/{org_id}/webhooks", { params, body: { url, events: f.getAll("events") } });
      setSecret(r.secret);
      setUrl("");
      setOpen(r.webhook.id);
      hooks.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader title="Webhooks" sub="Each event is sent as JSON, signed with HMAC-SHA256 in the X-Helpdesk-Signature header. A failed delivery is retried after 1, 2, 4 and 8 minutes, then marked dead." />
      <ErrorText>{error}</ErrorText>
      {secret && (
        <Panel className="mb-6 border-amber-500/50 p-4 text-sm">
          <div className="mb-2 font-medium">Signing secret: copy it now, it isn't shown again</div>
          <div className="bg-muted flex items-center gap-2 rounded-md p-2">
            <code className="min-w-0 flex-1 truncate text-xs">{secret}</code>
            <Button size="xs" variant="outline" onClick={() => navigator.clipboard.writeText(secret)}>
              <Copy /> Copy
            </Button>
          </div>
        </Panel>
      )}
      <div className="mb-6 flex flex-col gap-3">
        {hooks.data?.map((h) => (
          <Panel key={h.id} className="text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 p-4">
              <div className="min-w-0">
                <div className="truncate font-mono text-xs">{h.url}</div>
                <div className="text-muted-foreground text-xs">{h.events?.join(", ")}</div>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => api("POST orgs/{org_id}/webhooks/{webhook_id}/ping", { params: { ...params, webhook_id: h.id } }).then(() => {
                      setOpen(h.id);
                      setTick((n) => n + 1);
                    }, (e) => setError(e.message))}
                >
                  <Send /> Send a ping
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setOpen(open === h.id ? null : h.id)}>
                  Deliveries
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Delete webhook"
                  onClick={() => api("DELETE orgs/{org_id}/webhooks/{webhook_id}", { params: { ...params, webhook_id: h.id } }).then(hooks.reload, (e) => setError(e.message))}
                >
                  <Trash2 />
                </Button>
              </div>
            </div>
            {open === h.id && <Deliveries key={tick} hook={h} />}
          </Panel>
        ))}
        {hooks.data?.length === 0 && <p className="text-muted-foreground text-sm">No webhooks yet.</p>}
      </div>
      <Panel className="max-w-2xl p-6">
        <h2 className="mb-4 font-semibold">Add a webhook</h2>
        <form onSubmit={add} className="flex flex-col gap-4">
          <Field label="URL" hint="No server to point it at? Use the test inbox: it records each delivery so you can read it here.">
            <div className="flex gap-2">
              <Input required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/hooks/helpdesk" />
              <Button type="button" variant="outline" onClick={() => setUrl(inboxUrl(crypto.randomUUID()))}>
                <Inbox /> Test inbox
              </Button>
            </div>
          </Field>
          <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <legend className="mb-1.5 font-medium">Events</legend>
            {EVENTS.map((ev) => (
              <label key={ev} className="flex items-center gap-1.5">
                <input type="checkbox" name="events" value={ev} defaultChecked /> {ev}
              </label>
            ))}
          </fieldset>
          <div>
            <Button type="submit">Add webhook</Button>
          </div>
        </form>
      </Panel>
    </>
  );
}

function Deliveries({ hook }: { hook: Webhook }) {
  const { org } = useOrg();
  const list = useLoad(() => api<Delivery[]>("GET orgs/{org_id}/webhooks/{webhook_id}/deliveries", { params: { org_id: org.id, webhook_id: hook.id } }), [hook.id]);
  const key = /\/inbox\/([^/?#]+)$/.exec(hook.url)?.[1];
  const inbox = useLoad(() => (key ? api<{ id: number; headers: Record<string, string>; body: string }[]>("GET inbox/{key}", { params: { key }, token: "" }) : Promise.resolve([])), [key, list.data]);
  return (
    <div className="border-t">
      <div className="flex items-center justify-between px-4 pt-3">
        <span className="text-muted-foreground text-xs">Newest first</span>
        <Button variant="ghost" size="xs" onClick={list.reload}>
          Refresh
        </Button>
      </div>
      <table className="w-full text-xs">
        <tbody className="divide-y">
          {list.data?.map((d) => (
            <tr key={d.id}>
              <td className="p-3">{d.event}</td>
              <td className="p-3">
                <Badge tone={DELIVERY_TONE[d.status]}>{d.status}</Badge>
              </td>
              <td className="text-muted-foreground p-3">
                {d.attempts} attempt{d.attempts === 1 ? "" : "s"}
                {d.last_status_code ? `, last HTTP ${d.last_status_code}` : ""}
              </td>
              <td className="text-muted-foreground p-3">
                {d.status === "pending" && d.next_attempt_at ? `next ${relative(d.next_attempt_at)}` : relative(d.delivered_at ?? d.created_at)}
              </td>
              <td className="p-3 text-right">
                {d.status !== "succeeded" && (
                  <Button size="xs" variant="outline" onClick={() => api("POST orgs/{org_id}/deliveries/{delivery_id}/retry", { params: { org_id: org.id, delivery_id: d.id } }).then(list.reload)}>
                    Retry now
                  </Button>
                )}
              </td>
            </tr>
          ))}
          {list.data?.length === 0 && (
            <tr>
              <td className="text-muted-foreground p-3">Nothing sent yet.</td>
            </tr>
          )}
        </tbody>
      </table>
      {!!inbox.data?.length && (
        <div className="border-t p-4">
          <div className="mb-2 text-xs font-medium">What the test inbox received</div>
          {inbox.data.slice(-3).reverse().map((r) => (
            <pre key={r.id} className="bg-muted mb-2 overflow-x-auto rounded-md p-2 text-[11px] leading-relaxed">
              {`X-Helpdesk-Signature: ${r.headers["X-Helpdesk-Signature"] ?? "(none)"}\n${r.body}`}
            </pre>
          ))}
        </div>
      )}
    </div>
  );
}

export function Audit() {
  const { org } = useOrg();
  const [page, setPage] = useState(1);
  const list = useLoad(() => api<Page<AuditEvent>>("GET orgs/{org_id}/audit", { params: { org_id: org.id }, query: { page } }), [org.id, page]);
  return (
    <>
      <PageHeader title="Audit log" sub="Every change anyone makes, and what the SLA monitor flags." />
      <ErrorText>{list.error}</ErrorText>
      <Panel className="divide-y text-sm">
        {list.data?.items.map((a) => (
          <div key={a.id} className="flex flex-wrap items-baseline justify-between gap-2 p-3">
            <span>
              <span className="font-medium">{a.actor_name ?? "System"}</span> <code className="bg-muted rounded px-1 text-xs">{a.action}</code>
              {a.ticket ? (
                <>
                  {" "}
                  <Link to={`../tickets/${a.ticket}`} relative="path" className="text-muted-foreground underline-offset-2 hover:underline">
                    on this ticket
                  </Link>
                </>
              ) : null}
            </span>
            <span className="text-muted-foreground text-xs">{relative(a.created_at)}</span>
          </div>
        ))}
      </Panel>
      {list.data && list.data.pageTotal > 1 && (
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" size="sm" disabled={!list.data.prevPage} onClick={() => setPage(page - 1)}>
            Newer
          </Button>
          <Button variant="outline" size="sm" disabled={!list.data.nextPage} onClick={() => setPage(page + 1)}>
            Older
          </Button>
        </div>
      )}
    </>
  );
}
