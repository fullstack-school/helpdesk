// One ticket: the conversation, the reply box (public reply or internal note, with saved replies), and the
// ticket's status, priority, assignee and service-level clock.
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { AlertTriangle, ArrowLeft, Lock } from "lucide-react";
import { cn } from "cn";
import { api, can, type Customer, type Macro, type Membership, type Message, type Ticket } from "@/lib/api";
import { relative, useLoad } from "@/lib/hooks";
import { useOrg } from "@/lib/org";
import { Button } from "@/components/ui/button";
import { Badge, ErrorText, Field, Panel, PRIORITY_TONE, Select, STATUS_TONE, Textarea } from "@/components/ui/form";

type Full = { ticket: Ticket; customer: Customer; messages: Message[] };

export function TicketView() {
  const { org, role } = useOrg();
  const { ticketId } = useParams();
  const params = { org_id: org.id, ticket_id: Number(ticketId) };
  const t = useLoad(() => api<Full>("GET orgs/{org_id}/tickets/{ticket_id}", { params }), [ticketId]);
  const members = useLoad(() => api<Membership[]>("GET orgs/{org_id}/members", { params: { org_id: org.id } }), [org.id]);
  const macros = useLoad(() => api<Macro[]>("GET orgs/{org_id}/macros", { params: { org_id: org.id } }), [org.id]);
  const [error, setError] = useState("");
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const agent = can(role, "agent");

  async function update(change: Record<string, unknown>) {
    setError("");
    try {
      await api("PATCH orgs/{org_id}/tickets/{ticket_id}", { params, body: change });
      t.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function send(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api("POST orgs/{org_id}/tickets/{ticket_id}/messages", { params, body: { body, internal } });
      setBody("");
      t.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  if (t.error) return <ErrorText>{t.error}</ErrorText>;
  if (!t.data) return <p className="text-muted-foreground text-sm">Loading…</p>;
  const { ticket, customer, messages } = t.data;
  const staff = members.data?.filter((m) => m.role !== "viewer") ?? [];
  const nameOf = (m: Message) => (m.author_customer ? customer.name : m.author_user_name ?? "Someone");

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
      <div className="min-w-0">
        <Link to=".." relative="path" className="text-muted-foreground mb-3 inline-flex items-center gap-1 text-sm hover:underline">
          <ArrowLeft className="size-3.5" /> Tickets
        </Link>
        <h1 className="mb-1 text-2xl font-semibold tracking-tight">
          <span className="text-muted-foreground font-normal">#{ticket.number}</span> {ticket.subject}
        </h1>
        <div className="mb-6 flex flex-wrap gap-2">
          <Badge tone={STATUS_TONE[ticket.status]}>{ticket.status}</Badge>
          <Badge tone={PRIORITY_TONE[ticket.priority]}>{ticket.priority}</Badge>
          {ticket.sla_breached && (
            <Badge tone="red">
              <AlertTriangle className="mr-1 size-3" /> missed SLA
            </Badge>
          )}
          {ticket.tags?.map((tag) => (
            <Badge key={tag}>{tag}</Badge>
          ))}
        </div>

        <ol className="flex flex-col gap-3">
          {messages.map((m) => (
            <li
              key={m.id}
              className={cn(
                "rounded-lg border p-4",
                m.internal && "border-amber-500/40 bg-amber-500/10",
                !m.internal && m.author_user && "bg-muted/40",
              )}
            >
              <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                <span className="font-medium">
                  {nameOf(m)}
                  {m.internal && (
                    <span className="ml-2 inline-flex items-center gap-1 text-amber-700 dark:text-amber-300">
                      <Lock className="size-3" /> internal note
                    </span>
                  )}
                </span>
                <span className="text-muted-foreground">{relative(m.created_at)}</span>
              </div>
              <p className="text-sm whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ol>

        {agent && (
          <form onSubmit={send} className="mt-4 flex flex-col gap-2">
            <Textarea
              aria-label={internal ? "Internal note" : "Reply"}
              rows={5}
              required
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={internal ? "Only your team sees this." : `Reply to ${customer.name}…`}
              className={cn(internal && "border-amber-500/60 bg-amber-500/5")}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit">{internal ? "Add note" : "Send reply"}</Button>
              <label className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note
              </label>
              {!!macros.data?.length && (
                <Select
                  aria-label="Insert a saved reply"
                  className="ml-auto w-auto"
                  value=""
                  onChange={(e) => {
                    const m = macros.data!.find((x) => x.id === Number(e.target.value));
                    if (m) setBody((b) => (b ? `${b}\n\n${m.body}` : m.body));
                  }}
                >
                  <option value="">Insert a saved reply…</option>
                  {macros.data.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </Select>
              )}
            </div>
          </form>
        )}
        <ErrorText>{error}</ErrorText>
      </div>

      <aside className="flex flex-col gap-4">
        <Panel className="flex flex-col gap-4 p-4">
          <Field label="Status">
            <Select disabled={!agent} value={ticket.status} onChange={(e) => update({ status: e.target.value })}>
              {["open", "pending", "resolved", "closed"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </Field>
          <Field label="Priority">
            <Select disabled={!agent} value={ticket.priority} onChange={(e) => update({ priority: e.target.value })}>
              {["low", "normal", "high", "urgent"].map((p) => (
                <option key={p}>{p}</option>
              ))}
            </Select>
          </Field>
          <Field label="Assignee">
            <Select disabled={!agent} value={ticket.assignee} onChange={(e) => update({ assignee: Number(e.target.value) })}>
              <option value={0}>Unassigned</option>
              {staff.map((m) => (
                <option key={m.user} value={m.user}>
                  {m.name}
                </option>
              ))}
            </Select>
          </Field>
        </Panel>
        <Panel className="flex flex-col gap-2 p-4 text-sm">
          <h2 className="font-semibold">Service level</h2>
          <Clock label="First reply" due={ticket.first_response_due_at} done={ticket.first_responded_at} />
          <Clock label="Resolve" due={ticket.resolve_due_at} done={ticket.resolved_at} />
        </Panel>
        <Panel className="flex flex-col gap-1 p-4 text-sm">
          <h2 className="font-semibold">Customer</h2>
          <Link to={`../../customers/${customer.id}`} relative="path" className="hover:underline">
            {customer.name}
          </Link>
          <span className="text-muted-foreground break-all">{customer.email}</span>
        </Panel>
      </aside>
    </div>
  );
}

function Clock({ label, due, done }: { label: string; due: number | null; done: number | null }) {
  const late = !done && due && due < Date.now();
  return (
    <div className="flex justify-between gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className={cn(late && "font-medium text-red-600 dark:text-red-400", done && "text-emerald-700 dark:text-emerald-400")}>
        {done ? `done ${relative(done)}` : due ? (late ? `due ${relative(due)}` : `due ${relative(due)}`) : "–"}
      </span>
    </div>
  );
}
