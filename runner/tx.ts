// One transaction per unit of work (a lead, a batch of drafts): a real transaction when the runner holds the database client,
// a savepoint when it was handed a transaction (the tests).
import type { Q } from "../netlify/functions/lib/sql/leads.ts";

export const inTx = <T>(q: Q, fn: (tx: Q) => Promise<T>): Promise<T> =>
  typeof (q as { begin?: unknown }).begin === "function"
    ? (q as unknown as { begin: (f: (t: Q) => Promise<T>) => Promise<T> }).begin(fn)
    : (q as unknown as { savepoint: (f: (t: Q) => Promise<T>) => Promise<T> }).savepoint(fn);
