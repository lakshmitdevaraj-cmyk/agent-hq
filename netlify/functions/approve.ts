// P2b (C3): the hosted connector's approve endpoint. All the work is in lib/connector/http.ts (approveResponse); this file only gives
// it the app's database (withTx). Works only with
// DATA_BACKEND=sql; on Blobs it answers 503 "Connector available after the switch".
import { approveResponse } from "./lib/connector/http.ts";
import { withTx } from "./lib/db/client.ts";


export default async (req: Request): Promise<Response> =>
  approveResponse(req, { run: (fn) => withTx(fn) });
