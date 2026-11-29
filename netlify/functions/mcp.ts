// P2b (C3): the hosted connector's mcp endpoint. All the work is in lib/connector/http.ts (mcpResponse); this file only gives
// it the app's database (withTx) and, for send_approved_plan only, AgentMail with the key saved in Settings. Works only with
// DATA_BACKEND=sql; on Blobs it answers 503 "Connector available after the switch".
import { mcpResponse } from "./lib/connector/http.ts";
import { withTx } from "./lib/db/client.ts";
import { agentmailFromSettings } from "./lib/connector/agentmail.ts";

export default async (req: Request): Promise<Response> =>
  mcpResponse(req, { run: (fn) => withTx(fn), agentmail: agentmailFromSettings });
