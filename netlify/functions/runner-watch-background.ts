// Item 14: watches one queued job so it runs with no page open. Every 20 s: at 2 minutes it asks GitHub, at 5 minutes it starts
// runner-run-background; it stops as soon as any runner takes the job. It gets only the job id and acts only by the job's age.
import type { Handler } from "@netlify/functions";
import { db } from "./lib/db/client";
import { callFunction, watchStep } from "./lib/runnerwake";
import { jobId } from "./lib/jobid";
import type { Q } from "./lib/sql/leads";

const EVERY_MS = 20_000;
const LOOKS = 21; // a little over 5 minutes, far below the 15-minute limit

export const handler: Handler = async (event) => {
  const id = jobId(event.body);
  if (!id) return { statusCode: 400 };
  const q = db() as unknown as Q;
  for (let i = 0; i < LOOKS; i++) {
    const step = await watchStep(q, id);
    if (step === "done") break;
    if (step === "run_netlify") { await callFunction("runner-run-background", id); break; }
    await new Promise((r) => setTimeout(r, EVERY_MS));
  }
  return { statusCode: 202 };
};
