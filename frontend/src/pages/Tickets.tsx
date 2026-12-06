// The ticket queue, with the counts across the top, and the form to open a ticket for a customer.
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { AlertTriangle, Plus } from "lucide-react";
import { cn } from "cn";
import { api, can, type Page, type Ticket } from "@/lib/api";
import { relative, useLoad } from "@/lib/hooks";
import { useOrg } from "@/lib/org";
import { Button } from "@/components/ui/button";
import { Badge, ErrorText, Field, Input, PageHeader, Panel, PRIORITY_TONE, Select, STATUS_TONE, Textarea } from "@/components/ui/form";

type Stats = { open: number; pending: number; resolved: number; closed: number; breached: number; mine: number };
const VIEWS = [
  ["all", "All"],
  ["mine", "Mine"],
  ["unassigned", "Unassigned"],
  ["breached", "Missed SLA"],
] as const;

export function TicketList() {
  const { org, role } = useOrg();
  const [params, setParams] = useSearchParams();
  const view = params.get("view") ?? "all";
  const status = params.get("status") ?? "";
  const q = params.get("q") ?? "";
  const page = Number(params.get("page") ?? 1);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== "page") next.delete("page");
    setParams(next, { replace: true });
  };

  const stats = useLoad(() => api<Stats>("GET orgs/{org_id}/stats", { params: { org_id: org.id } }), [org.id]);
  const list = useLoad(
    () => api<Page<Ticket>>("GET orgs/{org_id}/tickets", { params: { org_id: org.id }, query: { view, status, q, page } }),
    [org.id, view, status, q, page],
  );

  return (
    <>
      <PageHeader title="Tickets">
        {can(role, "agent") && (
          <Button asChild>
            <Link to="new">
              <Plus /> New ticket
            </Link>
          </Button>
        )}
      </PageHeader>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(
          [
            ["Open", stats.data?.open, ""],
            ["Waiting on customer", stats.data?.pending, ""],
            ["Assigned to me", stats.data?.mine, ""],
            ["Missed SLA", stats.data?.breached, stats.data?.breached ? "text-red-600 dark:text-red-400" : ""],
          ] as const
        ).map(([label, n, tone]) => (
          <Panel key={label} className="p-4">
            <div className={cn("text-2xl font-semibold tabular-nums", tone)}>{n ?? "–"}</div>
            <div className="text-muted-foreground text-xs">{label}</div>
          </Panel>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="bg-muted flex rounded-md p-0.5">
          {VIEWS.map(([v, label]) => (
            <button
              key={v}
              onClick={() => set("view", v === "all" ? "" : v)}
              className={cn("rounded px-3 py-1 text-sm", view === v ? "bg-background font-medium shadow-xs" : "text-muted-foreground")}
            >
              {label}
            </button>
          ))}
        </div>
        <Select aria-label="Status" className="w-auto" value={status} onChange={(e) => set("status", e.target.value)}>
          <option value="">Any status</option>
          {["open", "pending", "resolved", "closed"].map((st) => (
            <option key={st}>{st}</option>
          ))}
        </Select>
        <Input aria-label="Search subjects" placeholder="Search subjects" className="w-48" defaultValue={q} onKeyDown={(e) => e.key === "Enter" && set("q", e.currentTarget.value)} />
      </div>

      <ErrorText>{list.error}</ErrorText>
      <Panel className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-muted-foreground border-b text-left text-xs">
            <tr>
              <th className="p-3 font-medium">#</th>
              <th className="p-3 font-medium">Subject</th>
              <th className="hidden p-3 font-medium sm:table-cell">Customer</th>
              <th className="p-3 font-medium">Status</th>
              <th className="hidden p-3 font-medium sm:table-cell">Priority</th>
              <th className="hidden p-3 font-medium sm:table-cell">Updated</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {list.data?.items.map((t) => (
              <tr key={t.id} className="hover:bg-muted/40">
                <td className="text-muted-foreground p-3 tabular-nums">{t.number}</td>
                <td className="min-w-48 p-3">
                  <Link to={String(t.id)} className="flex items-center gap-1.5 font-medium hover:underline">
                    {t.sla_breached && <AlertTriangle aria-label="Missed SLA" className="size-3.5 text-red-600" />}
                    {t.subject}
                  </Link>
                  {!!t.tags?.length && <div className="text-muted-foreground text-xs">{t.tags.join(" · ")}</div>}
                </td>
                <td className="hidden p-3 sm:table-cell">{t.customer_name}</td>
                <td className="p-3">
                  <Badge tone={STATUS_TONE[t.status]}>{t.status}</Badge>
                </td>
                <td className="hidden p-3 sm:table-cell">
                  <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority}</Badge>
                </td>
                <td className="text-muted-foreground hidden p-3 whitespace-nowrap sm:table-cell">{relative(t.updated_at ?? t.created_at)}</td>
              </tr>
            ))}
            {list.data?.items.length === 0 && (
              <tr>
                <td colSpan={6} className="text-muted-foreground p-6 text-center">
                  No tickets here.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Panel>
      {list.data && list.data.pageTotal > 1 && (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={!list.data.prevPage} onClick={() => set("page", String(page - 1))}>
            Previous
          </Button>
          <span className="text-muted-foreground">
            Page {list.data.curPage} of {list.data.pageTotal}
          </span>
          <Button variant="outline" size="sm" disabled={!list.data.nextPage} onClick={() => set("page", String(page + 1))}>
            Next
          </Button>
        </div>
      )}
    </>
  );
}

export function NewTicket() {
  const { org } = useOrg();
  const navigate = useNavigate();
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const tags = f.tags.split(",").map((t) => t.trim()).filter(Boolean);
    try {
      const t = await api<Ticket>("POST orgs/{org_id}/tickets", { params: { org_id: org.id }, body: { ...f, tags } });
      navigate(`../tickets/${t.id}`, { relative: "path" });
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader title="New ticket" sub="For a request that came in by phone or email. Customers can also use the support page." />
      <Panel className="max-w-2xl p-6">
        <form onSubmit={submit} className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Customer email">
              <Input name="customer_email" type="email" required />
            </Field>
            <Field label="Customer name" hint="Used if this is a new customer">
              <Input name="customer_name" />
            </Field>
          </div>
          <Field label="Subject">
            <Input name="subject" required />
          </Field>
          <Field label="What they asked">
            <Textarea name="body" rows={5} required />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Priority">
              <Select name="priority" defaultValue="normal">
                {["low", "normal", "high", "urgent"].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </Select>
            </Field>
            <Field label="Tags" hint="Comma-separated">
              <Input name="tags" />
            </Field>
          </div>
          <ErrorText>{error}</ErrorText>
          <div>
            <Button type="submit">Open ticket</Button>
          </div>
        </form>
      </Panel>
    </>
  );
}
