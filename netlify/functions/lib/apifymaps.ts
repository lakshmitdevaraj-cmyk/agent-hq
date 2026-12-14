// The Google Maps search on Apify and the lead read from one of its results, moved out of command.ts (batch 13 Dec, item 13)
// so the lead import job can use the same code. The key is passed in; nothing is stored here.
import { cleanEmail, isJunkEmail, isGovEduEmail } from "./outreach";

type ApifyLead = {
  title?: string;
  subTitle?: string;
  category?: string;
  categoryName?: string;
  address?: string;
  neighborhood?: string;
  street?: string;
  city?: string;
  state?: string;
  countryCode?: string;
  phone?: string;
  phoneUnformatted?: string;
  website?: string;
  url?: string;
  emails?: string[];
  totalScore?: number;
  reviewsCount?: number;
  placeId?: string;
  // We pass through whatever Apify gives us; this type only documents the
  // fields we actually read.
};

export async function startApifyGoogleMapsRun(
  apifyKey: string,
  searchTerms: string[],
  location: string,
  maxResults: number,
): Promise<{ runId: string; defaultDatasetId: string | null; status: string }> {
  const input = {
    searchStringsArray: searchTerms,
    locationQuery: location,
    maxCrawledPlacesPerSearch: Math.max(5, Math.min(200, Math.ceil(maxResults / Math.max(1, searchTerms.length)))),
    language: "en",
    scrapePlaceDetailPage: true,
    skipClosedPlaces: true,
    allPlacesNoSearchAction: "",
  };
  const r = await fetch(
    `https://api.apify.com/v2/acts/compass~crawler-google-places/runs?token=${encodeURIComponent(apifyKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  if (!r.ok) {
    const txt = await r.text();
    throw new Error(`Apify run start failed (${r.status}): ${txt.slice(0, 300)}`);
  }
  const data = (await r.json()) as { data?: { id?: string; defaultDatasetId?: string; status?: string } };
  if (!data.data?.id) throw new Error("Apify did not return a run id");
  return {
    runId: data.data.id,
    defaultDatasetId: data.data.defaultDatasetId ?? null,
    status: data.data.status ?? "READY",
  };
}

export async function getApifyRunStatus(
  apifyKey: string,
  runId: string,
): Promise<{ status: string; defaultDatasetId: string | null; statusMessage: string | null }> {
  const r = await fetch(
    `https://api.apify.com/v2/actor-runs/${runId}?token=${encodeURIComponent(apifyKey)}`,
  );
  if (!r.ok) {
    const txt = await r.text();
    throw new Error(`Apify run fetch failed (${r.status}): ${txt.slice(0, 200)}`);
  }
  const data = (await r.json()) as { data?: { status?: string; defaultDatasetId?: string; statusMessage?: string } };
  return {
    status: data.data?.status ?? "UNKNOWN",
    defaultDatasetId: data.data?.defaultDatasetId ?? null,
    statusMessage: data.data?.statusMessage ?? null,
  };
}

export async function getApifyDatasetItems(
  apifyKey: string,
  datasetId: string,
  limit: number,
): Promise<Array<Record<string, unknown>>> {
  const r = await fetch(
    `https://api.apify.com/v2/datasets/${datasetId}/items?token=${encodeURIComponent(apifyKey)}&clean=true&limit=${limit}`,
  );
  if (!r.ok) {
    const txt = await r.text();
    throw new Error(`Apify dataset fetch failed (${r.status}): ${txt.slice(0, 200)}`);
  }
  return (await r.json()) as Array<Record<string, unknown>>;
}

export function extractLeadFromApify(raw: Record<string, unknown>): {
  name: string;
  email: string | null;
  phone: string | null;
  website: string | null;
  address: string | null;
  category: string | null;
  rating: number | null;
  reviews_count: number | null;
  maps_url: string | null;
} {
  const r = raw as ApifyLead;
  const emails = Array.isArray(r.emails)
    ? r.emails.map((e) => (typeof e === "string" ? cleanEmail(e) : null)).filter((e): e is string => !!e && !isJunkEmail(e) && !isGovEduEmail(e))
    : [];
  return {
    name: String(r.title ?? r.subTitle ?? "Unknown"),
    email: emails[0] ?? null,
    phone: (r.phone as string | undefined) ?? (r.phoneUnformatted as string | undefined) ?? null,
    website: (r.website as string | undefined) ?? null,
    address: (r.address as string | undefined) ?? null,
    category: (r.categoryName as string | undefined) ?? (r.category as string | undefined) ?? null,
    rating: typeof r.totalScore === "number" ? r.totalScore : null,
    reviews_count: typeof r.reviewsCount === "number" ? r.reviewsCount : null,
    maps_url: (r.url as string | undefined) ?? null,
  };
}
