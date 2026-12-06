// The two pages reached by link: a customer's support form, and an invitation to join a team.
import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { CheckCircle2 } from "lucide-react";
import { api, type Membership } from "@/lib/api";
import { useSession } from "@/lib/hooks";
import { Button } from "@/components/ui/button";
import { ErrorText, Field, Input, Panel, Textarea } from "@/components/ui/form";

export function Support() {
  const { slug } = useParams();
  const [done, setDone] = useState<{ number: number; organization: string } | null>(null);
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    try {
      setDone(await api("POST support/{slug}/tickets", { params: { slug: slug! }, body: f, token: "" }));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <main className="mx-auto max-w-lg p-6 md:p-10">
      <Panel className="p-6">
        {done ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <CheckCircle2 className="size-10 text-emerald-600" />
            <h1 className="text-xl font-semibold">Request #{done.number} received</h1>
            <p className="text-muted-foreground text-sm">The {done.organization} team will reply by email.</p>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-4">
            <h1 className="text-xl font-semibold">Contact support</h1>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Your name">
                <Input name="name" required />
              </Field>
              <Field label="Email">
                <Input name="email" type="email" required />
              </Field>
            </div>
            <Field label="Subject">
              <Input name="subject" required maxLength={200} />
            </Field>
            <Field label="How can we help?">
              <Textarea name="body" required rows={6} />
            </Field>
            <ErrorText>{error}</ErrorText>
            <Button type="submit">Send</Button>
          </form>
        )}
      </Panel>
    </main>
  );
}

export function Invite() {
  const { token } = useParams();
  const s = useSession();
  const navigate = useNavigate();
  const [error, setError] = useState("");

  async function accept() {
    try {
      const m = await api<Membership>("POST invitations/accept", { body: { token } });
      navigate(`/orgs/${m.organization}/tickets`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <main className="mx-auto max-w-md p-6 md:p-10">
      <Panel className="flex flex-col gap-4 p-6">
        <h1 className="text-xl font-semibold">You're invited to a helpdesk team</h1>
        {s && !s.demo ? (
          <>
            <p className="text-muted-foreground text-sm">The invitation works for the email address it was sent to.</p>
            <ErrorText>{error}</ErrorText>
            <Button onClick={accept}>Join the team</Button>
          </>
        ) : (
          <>
            <p className="text-muted-foreground text-sm">Sign in, or create an account with the invited email address, then come back to this link.</p>
            <Button asChild>
              <Link to="/" onClick={() => sessionStorage.setItem("helpdesk.after", `/invite/${token}`)}>
                Sign in
              </Link>
            </Button>
          </>
        )}
      </Panel>
    </main>
  );
}
