// The frame around every page inside an organization: the sidebar, the role, and in the demo the switch between
// the four people.
import { useEffect, useMemo } from "react";
import { NavLink, Outlet, useNavigate, useParams } from "react-router";
import { ClipboardList, Inbox, UserCog, LogOut, Megaphone, ScrollText, Timer, Users, Webhook } from "lucide-react";
import { cn } from "cn";
import { api, can, type Org, type Role } from "@/lib/api";
import { useLoad, useSession } from "@/lib/hooks";
import { OrgContext } from "@/lib/org";
import { session } from "@/lib/session";
import { Badge, ErrorText, Select, type Tone } from "@/components/ui/form";

const NAV: { to: string; label: string; icon: typeof Inbox; min: Role }[] = [
  { to: "tickets", label: "Tickets", icon: Inbox, min: "viewer" },
  { to: "customers", label: "Customers", icon: Users, min: "viewer" },
  { to: "team", label: "Team", icon: UserCog, min: "viewer" },
  { to: "service-levels", label: "Service levels", icon: Timer, min: "viewer" },
  { to: "macros", label: "Saved replies", icon: ClipboardList, min: "viewer" },
  { to: "webhooks", label: "Webhooks", icon: Webhook, min: "admin" },
  { to: "audit", label: "Audit log", icon: ScrollText, min: "admin" },
];

export const ROLE_TONE: Record<string, Tone> = { owner: "purple", admin: "blue", agent: "green", viewer: "neutral" };

export function Shell() {
  const { orgId } = useParams();
  const s = useSession();
  const navigate = useNavigate();
  useEffect(() => {
    if (!s) navigate("/", { replace: true });
  }, [s, navigate]);

  const org = useLoad(() => api<{ org: Org; role: Role }>("GET orgs/{org_id}", { params: { org_id: Number(orgId) } }), [orgId, s?.token]);
  const me = useLoad(() => api<{ id: number; name: string }>("GET auth/me"), [s?.token]);
  const ctx = useMemo(() => (org.data && me.data ? { ...org.data, me: me.data } : null), [org.data, me.data]);

  if (!s) return null;
  if (org.error || me.error)
    return (
      <main className="mx-auto max-w-md p-8">
        <ErrorText>{org.error || me.error}</ErrorText>
        <a className="text-sm underline" href="#/orgs">Back to your organizations</a>
      </main>
    );
  if (!ctx) return <main className="text-muted-foreground p-8 text-sm">Loading…</main>;

  const demo = s.demo;
  const persona = demo && Object.entries(demo.personas).find(([, p]) => p.token === s.token)?.[0];

  return (
    <OrgContext.Provider value={ctx}>
      <div className="flex min-h-screen flex-col md:flex-row">
        <aside className="bg-muted/40 flex shrink-0 flex-col gap-4 border-b p-4 md:sticky md:top-0 md:h-screen md:w-60 md:border-r md:border-b-0">
          <div className="flex items-center gap-2">
            <Megaphone className="text-primary size-5" />
            <div className="min-w-0">
              <div className="truncate font-semibold">{ctx.org.name}</div>
              <a className="text-muted-foreground hover:text-foreground block truncate text-xs" href={`#/support/${ctx.org.slug}`} target="_blank" rel="noreferrer">
                Customer support page ↗
              </a>
            </div>
          </div>
          <nav className="flex flex-wrap gap-1 md:flex-col">
            {NAV.filter((n) => can(ctx.role, n.min)).map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                className={({ isActive }) =>
                  cn("flex items-center gap-2 rounded-md px-2.5 py-1.5 text-sm", isActive ? "bg-background font-medium shadow-xs" : "text-muted-foreground hover:text-foreground")
                }
              >
                <n.icon className="size-4" />
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="mt-auto flex flex-col gap-2 border-t pt-4 text-sm">
            {demo ? (
              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground text-xs">Viewing the demo as</span>
                <Select
                  aria-label="Switch person"
                  value={persona}
                  onChange={(e) => {
                    const p = demo.personas[e.target.value];
                    session.set({ ...s, token: p.token, name: p.name });
                  }}
                >
                  {Object.entries(demo.personas).map(([key, p]) => (
                    <option key={key} value={key}>
                      {p.name} ({p.role})
                    </option>
                  ))}
                </Select>
              </label>
            ) : (
              <div className="truncate">{ctx.me.name}</div>
            )}
            <div className="flex items-center justify-between">
              <Badge tone={ROLE_TONE[ctx.role]}>{ctx.role}</Badge>
              <div className="flex gap-3">
                {!demo && (
                  <a className="text-muted-foreground hover:text-foreground text-xs" href="#/orgs">
                    Switch
                  </a>
                )}
                <button
                  className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs"
                  onClick={() => {
                    session.clear();
                    navigate("/");
                  }}
                >
                  <LogOut className="size-3" /> Sign out
                </button>
              </div>
            </div>
          </div>
        </aside>
        <main className="min-w-0 flex-1 p-4 md:p-8">
          <Outlet />
        </main>
      </div>
    </OrgContext.Provider>
  );
}
