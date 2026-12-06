// The organizations you belong to, and a new one.
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api, type Membership, type Org } from "@/lib/api";
import { useLoad, useSession } from "@/lib/hooks";
import { session } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Badge, ErrorText, Field, Input, PageHeader, Panel } from "@/components/ui/form";
import { ROLE_TONE } from "./Shell";

export function Orgs() {
  const s = useSession();
  const navigate = useNavigate();
  useEffect(() => {
    if (!s) navigate("/", { replace: true });
  }, [s, navigate]);
  const list = useLoad(() => api<Membership[]>("GET orgs"), [s?.token]);
  const [error, setError] = useState("");

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    try {
      const org = await api<Org>("POST orgs", { body: f });
      navigate(`/orgs/${org.id}/tickets`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <main className="mx-auto max-w-2xl p-6 md:p-10">
      <PageHeader title="Your organizations">
        <Button variant="ghost" size="sm" onClick={() => session.clear()}>
          Sign out
        </Button>
      </PageHeader>
      <ErrorText>{list.error}</ErrorText>
      <Panel className="mb-8 divide-y">
        {list.data?.length === 0 && <p className="text-muted-foreground p-4 text-sm">None yet. Make one below, or open an invitation link.</p>}
        {list.data?.map((m) => (
          <Link key={m.id} to={`/orgs/${m.organization}/tickets`} className="hover:bg-muted/50 flex items-center justify-between p-4">
            <span className="font-medium">{m.name}</span>
            <Badge tone={ROLE_TONE[m.role]}>{m.role}</Badge>
          </Link>
        ))}
      </Panel>
      <Panel className="p-6">
        <h2 className="mb-4 font-semibold">New organization</h2>
        <form onSubmit={create} className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input name="name" required />
          </Field>
          <Field label="Support page address" hint="Lowercase letters, numbers and dashes">
            <Input name="slug" required pattern="[a-z0-9-]+" />
          </Field>
          <div className="sm:col-span-2">
            <ErrorText>{error}</ErrorText>
            <Button type="submit">Create</Button>
          </div>
        </form>
      </Panel>
    </main>
  );
}
