// Item 14: the Netlify fallback runner. Claims and runs ONE job, and only one that waited 5 minutes (or that it put back itself).
// Database only; prints job ids, kinds, counts and error codes (runner/log.ts).
import type { Handler } from "@netlify/functions";
import { db } from "./lib/db/client";
import { callFunction } from "./lib/runnerwake";
import { jobId } from "./lib/jobid";
import type { Q } from "./lib/sql/leads";
import { runOnNetlify } from "../../runner/netlify";

export const handler: Handler = async (event) => {
  const id = jobId(event.body);
  if (!id) return { statusCode: 400 };
  if ((await runOnNetlify(db() as unknown as Q, id)) === "requeued") await callFunction("runner-run-background", id);
  return { statusCode: 202 };
};
