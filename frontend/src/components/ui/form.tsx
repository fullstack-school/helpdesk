// Small form and display pieces in the shadcn style the scaffold uses.
import type { ComponentProps, ReactNode } from "react";
import { cn } from "cn";

const field = "border-input bg-background w-full rounded-md border px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

export const Input = ({ className, ...p }: ComponentProps<"input">) => <input className={cn(field, "h-9", className)} {...p} />;
export const Textarea = ({ className, ...p }: ComponentProps<"textarea">) => <textarea className={cn(field, className)} {...p} />;
export const Select = ({ className, ...p }: ComponentProps<"select">) => <select className={cn(field, "h-9", className)} {...p} />;

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {label}
      {children}
      {hint && <span className="text-muted-foreground text-xs font-normal">{hint}</span>}
    </label>
  );
}

const tones = {
  neutral: "bg-muted text-muted-foreground",
  blue: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  amber: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  green: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  red: "bg-red-500/15 text-red-700 dark:text-red-300",
  purple: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
};

export type Tone = keyof typeof tones;

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", tones[tone])}>{children}</span>;
}

export const STATUS_TONE: Record<string, Tone> = { open: "blue", pending: "amber", resolved: "green", closed: "neutral" };
export const PRIORITY_TONE: Record<string, Tone> = { urgent: "red", high: "amber", normal: "neutral", low: "neutral" };

export function ErrorText({ children }: { children?: ReactNode }) {
  return children ? <p role="alert" className="text-destructive text-sm">{children}</p> : null;
}

export function PageHeader({ title, children, sub }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {sub && <p className="text-muted-foreground mt-1 text-sm">{sub}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn("bg-card rounded-lg border", className)}>{children}</section>;
}
