// Members and their roles, and invitations. Admins manage agents and viewers; only an owner can make an admin or
// owner. The backend enforces all of it: the controls here only hide what would be refused.
import { useState, type FormEvent } from "react";
import { Copy } from "lucide-react";
import { api, can, type Invitation, type Membership, type Role } from "@/lib/api";
import { relative, useLoad } from "@/lib/hooks";
import { useOrg } from "@/lib/org";
import { Button } from "@/components/ui/button";
import { Badge, ErrorText, Field, Input, PageHeader, Panel, Select } from "@/components/ui/form";
import { ROLE_TONE } from "./Shell";

const ROLES: Role[] = ["viewer", "agent", "admin", "owner"];
export const ROLE_NOTE: Record<Role, string> = {
  viewer: "Reads tickets",
  agent: "Replies to and updates tickets",
  admin: "Also manages the team, service levels, saved replies and webhooks",
  owner: "Everything, including admins and owners",
};

export function Team() {
  const { org, role, me } = useOrg();
  const params = { org_id: org.id };
  const members = useLoad(() => api<Membership[]>("GET orgs/{org_id}/members", { params }), [org.id]);
  const admin = can(role, "admin");
  const invites = useLoad(() => (admin ? api<Invitation[]>("GET orgs/{org_id}/invitations", { params }) : Promise.resolve([])), [org.id, admin]);
  const [error, setError] = useState("");
  const [link, setLink] = useState("");

  const run = async (p: Promise<unknown>) => {
    setError("");
    try {
      await p;
      members.reload();
      invites.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    try {
      const inv = await api<Invitation>("POST orgs/{org_id}/invitations", { params, body: Object.fromEntries(new FormData(form)) });
      setLink(`${location.origin}${location.pathname}#/invite/${inv.token}`);
      form.reset();
      invites.reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  // What this person may set another member to: owners anything, admins only agent and viewer.
  const assignable = (target: Role) => (role === "owner" ? ROLES : admin && (target === "agent" || target === "viewer") ? (["viewer", "agent"] as Role[]) : []);

  return (
    <>
      <PageHeader title="Team" />
      <ErrorText>{error}</ErrorText>
      <Panel className="mb-6 divide-y">
        {members.data?.map((m) => {
          const options = m.user === me.id ? [] : assignable(m.role as Role);
          return (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
              <div>
                <div className="font-medium">
                  {m.name} {m.user === me.id && <span className="text-muted-foreground font-normal">(you)</span>}
                </div>
                <div className="text-muted-foreground">{m.email}</div>
              </div>
              <div className="flex items-center gap-2">
                {options.length ? (
                  <Select
                    aria-label={`Role for ${m.name}`}
                    className="w-auto"
                    value={m.role}
                    onChange={(e) => run(api("PATCH orgs/{org_id}/members/{member_id}", { params: { ...params, member_id: m.id }, body: { role: e.target.value } }))}
                  >
                    {options.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </Select>
                ) : (
                  <Badge tone={ROLE_TONE[m.role]}>{m.role}</Badge>
                )}
                {!!options.length && m.role !== "owner" && (
                  <Button variant="ghost" size="sm" onClick={() => run(api("DELETE orgs/{org_id}/members/{member_id}", { params: { ...params, member_id: m.id } }))}>
                    Remove
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </Panel>

      <div className="text-muted-foreground mb-6 grid gap-1 text-xs sm:grid-cols-2">
        {ROLES.map((r) => (
          <div key={r}>
            <span className="text-foreground font-medium">{r}</span>: {ROLE_NOTE[r]}
          </div>
        ))}
      </div>

      {admin && (
        <Panel className="max-w-2xl p-6">
          <h2 className="mb-4 font-semibold">Invite someone</h2>
          <form onSubmit={invite} className="grid gap-4 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
            <Field label="Email">
              <Input name="email" type="email" required />
            </Field>
            <Field label="Role">
              <Select name="role" defaultValue="agent">
                {(role === "owner" ? ["viewer", "agent", "admin"] : ["viewer", "agent"]).map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </Select>
            </Field>
            <Button type="submit">Invite</Button>
          </form>
          {link && (
            <div className="bg-muted mt-4 flex items-center gap-2 rounded-md p-2 text-xs">
              <code className="min-w-0 flex-1 truncate">{link}</code>
              <Button size="xs" variant="outline" onClick={() => navigator.clipboard.writeText(link)}>
                <Copy /> Copy
              </Button>
            </div>
          )}
          {!!invites.data?.length && (
            <ul className="text-muted-foreground mt-4 flex flex-col gap-1 text-sm">
              {invites.data.map((i) => (
                <li key={i.id}>
                  {i.email} as {i.role}, expires {relative(i.expires_at)}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </>
  );
}
