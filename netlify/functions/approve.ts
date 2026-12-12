// P2b (C3): the hosted connector's approve endpoint. All the work is in lib/connector/http.ts (approveResponse); this file only gives
// it the app's database (withTx, tried again only when the connection never opened).
// A database that can't be reached answers 503 "try again", never a crash page. Works only with DATA_BACKEND=sql; on
// Blobs it answers 503 "Connector available after the switch".
import { approveResponse } from "./lib/connector/http.ts";
import { guarded, retrying } from "./lib/connector/db.ts";
import { withTx } from "./lib/db/client.ts";


const run = retrying((fn) => withTx(fn));
export default guarded((req: Request): Promise<Response> => approveResponse(req, { run }));
