// The front door: start the demo, or sign in / sign up.
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { Megaphone, Play } from "lucide-react";
import { api } from "@/lib/api";
import { session, type Persona } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { ErrorText, Field, Input, Panel } from "@/components/ui/form";

export function Welcome() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function demo() {
    setBusy(true);
    setError("");
    try {
      const d = await api<{ org: number; slug: string; personas: Record<string, Persona> }>("POST demo/start");
      session.set({ token: d.personas.jordan.token, name: d.personas.jordan.name, demo: d });
      navigate(`/orgs/${d.org}/tickets`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError("");
    try {
      const r = await api<{ authToken: string }>(mode === "login" ? "POST auth/login" : "POST auth/signup", { body: f, token: "" });
      session.set({ token: r.authToken, name: f.name });
      const back = sessionStorage.getItem("helpdesk.after");
      sessionStorage.removeItem("helpdesk.after");
      navigate(back ?? "/orgs");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-4xl items-center gap-10 p-6 md:grid-cols-2 md:p-10">
      <div>
        <div className="text-primary mb-4 flex items-center gap-2 font-semibold">
          <Megaphone className="size-5" /> helpdesk
        </div>
        <h1 className="text-3xl font-semibold tracking-tight">A support desk for a team, on a Xano backend</h1>
        <p className="text-muted-foreground mt-3">
          Organizations with four roles, tickets with service levels that go red when they're missed, saved replies,
          internal notes, signed webhooks with retries, and an audit log.
        </p>
        <Button className="mt-6" size="lg" onClick={demo} disabled={busy}>
          <Play /> Open the demo
        </Button>
        <p className="text-muted-foreground mt-2 text-sm">
          A fresh outdoor-gear shop with eight tickets. Switch between the owner, an admin, an agent and a viewer to see what each can do.
        </p>
      </div>
      <Panel className="p-6">
        <div className="mb-4 flex gap-4 text-sm">
          {(["login", "signup"] as const).map((m) => (
            <button key={m} onClick={() => setMode(m)} className={mode === m ? "font-semibold" : "text-muted-foreground"}>
              {m === "login" ? "Sign in" : "Create an account"}
            </button>
          ))}
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4">
          {mode === "signup" && (
            <Field label="Name">
              <Input name="name" required autoComplete="name" />
            </Field>
          )}
          <Field label="Email">
            <Input name="email" type="email" required autoComplete="email" />
          </Field>
          <Field label="Password">
            <Input name="password" type="password" required minLength={8} autoComplete={mode === "login" ? "current-password" : "new-password"} />
          </Field>
          <ErrorText>{error}</ErrorText>
          <Button type="submit" disabled={busy}>
            {mode === "login" ? "Sign in" : "Create account"}
          </Button>
        </form>
      </Panel>
    </main>
  );
}
