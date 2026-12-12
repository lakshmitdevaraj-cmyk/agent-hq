// Run K data budget: the app's lists and counts read every lead, email and follow-up in the database, so a test with its own fixture
// campaign still pulled the whole copy (about 4 MB) on every call. Inside the test's own rolled-back transaction this empties the data
// tables first (a DELETE sends nothing back and is undone with the rollback), so those reads see only the fixture.
// Settings, country profiles, holidays, access keys and migrations are kept. Not for equivalence tests, which need the full copy.
const TABLES = ["approvals", "outbox", "lead_social_links", "social_pages", "lead_facts", "lead_screenshots", "clicks", "click_links", "replies", "emails", "social_messages", "touches",
  "follow_up_state", "follow_ups", "contacts", "activity", "campaign_jobs", "leads", "campaigns"];
export async function emptyWorld(tx) {
  for (const t of TABLES) await tx.unsafe(`delete from ${t}`);
}
