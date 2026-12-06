// The people who write in, and each one's tickets.
import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { ArrowLeft } from "lucide-react";
import { api, can, type Customer, type Ticket } from "@/lib/api";
import { relative, useLoad } from "@/lib/hooks";
import { useOrg } from "@/lib/org";
import { Button } from "@/components/ui/button";
import { Badge, ErrorText, Field, Input, PageHeader, Panel, STATUS_TONE } from "@/components/ui/form";

export function Customers() {
  const { org, role } = useOrg();
  const [q, setQ] = useState("");
  const list = useLoad(() => api<Customer[]>("GET orgs/{org_id}/customers", { params: { org_id: org.id }, query: { q } }), [org.id, q]);
  const [error, setError] = useState("");

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      await api("POST orgs/{org_id}/customers", { params: { org_id: org.id }, body: Object.fromEntries(new FormData(form)) });
      form.reset();
      setError("");
      list.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <PageHeader title="Customers">
        <Input aria-label="Search customers" placeholder="Search name or email" className="w-56" onKeyDown={(e) => e.key === "Enter" && setQ(e.currentTarget.value)} />
      </PageHeader>
      <Panel className="mb-6 divide-y">
        {list.data?.map((c) => (
          <Link key={c.id} to={String(c.id)} className="hover:bg-muted/40 flex flex-wrap items-baseline justify-between gap-2 p-3 text-sm">
            <span className="font-medium">{c.name}</span>
            <span className="text-muted-foreground">
              {c.email}
              {c.company && ` · ${c.company}`}
            </span>
          </Link>
        ))}
        {list.data?.length === 0 && <p className="text-muted-foreground p-4 text-sm">No customers match.</p>}
      </Panel>
      {can(role, "agent") && (
        <Panel className="max-w-2xl p-6">
          <h2 className="mb-4 font-semibold">Add a customer</h2>
          <form onSubmit={add} className="grid gap-4 sm:grid-cols-3">
            <Field label="Name">
              <Input name="name" required />
            </Field>
            <Field label="Email">
              <Input name="email" type="email" required />
            </Field>
            <Field label="Company">
              <Input name="company" />
            </Field>
            <div className="sm:col-span-3">
              <ErrorText>{error}</ErrorText>
              <Button type="submit">Add</Button>
            </div>
          </form>
        </Panel>
      )}
    </>
  );
}

export function CustomerView() {
  const { org } = useOrg();
  const { customerId } = useParams();
  const d = useLoad(
    () => api<{ customer: Customer; tickets: Ticket[] }>("GET orgs/{org_id}/customers/{customer_id}", { params: { org_id: org.id, customer_id: Number(customerId) } }),
    [customerId],
  );
  if (d.error) return <ErrorText>{d.error}</ErrorText>;
  if (!d.data) return <p className="text-muted-foreground text-sm">Loading…</p>;
  const { customer, tickets } = d.data;
  return (
    <>
      <Link to=".." relative="path" className="text-muted-foreground mb-3 inline-flex items-center gap-1 text-sm hover:underline">
        <ArrowLeft className="size-3.5" /> Customers
      </Link>
      <PageHeader title={customer.name} sub={`${customer.email}${customer.company ? ` · ${customer.company}` : ""}`} />
      <Panel className="divide-y">
        {tickets.map((t) => (
          <Link key={t.id} to={`../../tickets/${t.id}`} relative="path" className="hover:bg-muted/40 flex items-center justify-between gap-2 p-3 text-sm">
            <span>
              <span className="text-muted-foreground">#{t.number}</span> {t.subject}
            </span>
            <span className="flex items-center gap-3">
              <Badge tone={STATUS_TONE[t.status]}>{t.status}</Badge>
              <span className="text-muted-foreground">{relative(t.created_at)}</span>
            </span>
          </Link>
        ))}
      </Panel>
    </>
  );
}
