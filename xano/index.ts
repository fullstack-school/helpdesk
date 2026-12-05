import { workspace } from "@xano/sdk";
import { registerAuth } from "@xano-sdk/auth";
import { orgQueries, orgsGroup } from "./api/orgs.js";
import { publicGroup, publicQueries } from "./api/public.js";
import { settingsGroup, settingsQueries } from "./api/settings.js";
import { ticketQueries, ticketsGroup } from "./api/tickets.js";
import { functions } from "./lib.js";
import { tables } from "./tables.js";
import { tasks } from "./tasks.js";
import { workflowTests } from "./workflow-tests.js";

// The helpdesk backend: sign-up and log-in from @xano-sdk/auth, then organizations, tickets, settings, the public
// support form and demo, two background tasks, and the tests that run inside Xano.
const app = workspace("helpdesk");
registerAuth(app, { canonical: "authn" });

export default app
  .registerTables(tables)
  .registerApiGroups([orgsGroup, ticketsGroup, settingsGroup, publicGroup])
  .registerFunctions(functions)
  .registerQueries([...orgQueries, ...ticketQueries, ...settingsQueries, ...publicQueries])
  .registerTasks(tasks)
  .registerWorkflowTests(workflowTests);
