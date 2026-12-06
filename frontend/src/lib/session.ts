// The signed-in session, kept in localStorage. A demo session also keeps the four personas' tokens, so the app
// can switch between them and show the same helpdesk through each role.
export type Persona = { name: string; role: string; token: string };
export type Session = { token: string; name?: string; demo?: { org: number; slug: string; personas: Record<string, Persona> } };

const KEY = "helpdesk.session";
const listeners = new Set<() => void>();

export const session = {
  get(): Session | null {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? "null");
    } catch {
      return null;
    }
  },
  set(s: Session) {
    localStorage.setItem(KEY, JSON.stringify(s));
    for (const l of listeners) l();
  },
  clear() {
    localStorage.removeItem(KEY);
    for (const l of listeners) l();
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
