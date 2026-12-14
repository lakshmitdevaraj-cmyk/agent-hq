/** The job id in a background function's request body, or null. */
export function jobId(body: string | null | undefined): string | null {
  try {
    const id = (JSON.parse(body || "{}") as { id?: unknown }).id;
    return typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id) ? id : null;
  } catch { return null; }
}
