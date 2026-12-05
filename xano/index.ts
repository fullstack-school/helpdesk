import { workspace } from "@xano/sdk";
import { registerAuth } from "@xano-sdk/auth";

/**
 * The helpdesk backend.
 *
 * A workspace is assembled by registering typed objects onto a workspace()
 * instance and default-exporting it. The add-ons below were installed by
 * `xanosdk init --marketplace` and registered for you.
 *
 * Each register* call mutates the workspace, so the order does not matter and
 * the thing exported is the workspace itself. Add your own tables and endpoints
 * beside them — xano/EXAMPLE.md walks through the first one.
 */
const app = workspace("helpdesk");

registerAuth(app, { canonical: "authn" });

export default app;
