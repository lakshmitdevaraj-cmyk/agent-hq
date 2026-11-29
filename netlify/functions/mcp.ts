// P2b (C3): the hosted connector's mcp endpoint. All the work is in lib/connector/http.ts (mcpResponse); this file only gives
// it the app's database (withTx, tried again only when the connection never opened) and, for send_approved_plan only, AgentMail with the key saved in Settings.
// A database that can't be reached answers 503 "try again", never a crash page. Works only with DATA_BACKEND=sql; on
// Blobs it answers 503 "Connector available after the switch".
import { mcpResponse } from "./lib/connector/http.ts";
import { guarded, retrying } from "./lib/connector/db.ts";
import { withTx } from "./lib/db/client.ts";
import { agentmailFromSettings } from "./lib/connector/agentmail.ts";

const run = retrying((fn) => withTx(fn));
export default guarded((req: Request): Promise<Response> => mcpResponse(req, { run, agentmail: agentmailFromSettings }));
