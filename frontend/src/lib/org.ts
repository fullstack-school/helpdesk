// The organization the app is inside, and the signed-in person's role in it, for every page under /orgs/:orgId.
import { createContext, useContext } from "react";
import type { Org, Role } from "./api";

export type OrgCtx = { org: Org; role: Role; me: { id: number; name: string } };
export const OrgContext = createContext<OrgCtx | null>(null);

export function useOrg() {
  const ctx = useContext(OrgContext);
  if (!ctx) throw new Error("useOrg outside an organization");
  return ctx;
}
