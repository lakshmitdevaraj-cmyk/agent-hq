// UAT 7: creates the public "Get your free demo" form (name, business, phone, best time, what they need) in the database you point at.
//   node scripts/db/seed-demo-form.mjs dev                          (alcance-test)
//   node scripts/db/seed-demo-form.mjs dev --project alcance-live   (go-live, after the app is deployed)
// Safe to run again: if the form is already there it says so and changes nothing. Uses the app's own form.create, so the same rules apply.
import { fileURLToPath } from "node:url";

export const DEMO_FORM = {
  slug: "free-demo",
  title: "Get your free demo",
  description: "Tell us a little about your business and we will set up a short demo of an AI assistant answering your calls.",
  fields: [
    { name: "name", label: "Your name", type: "text", required: true },
    { name: "business", label: "Business name", type: "text", required: true },
    { name: "phone", label: "Phone number", type: "tel", required: true },
    { name: "best_time", label: "Best time to call", type: "text", required: false },
    { name: "need", label: "What do you need help with?", type: "textarea", required: false },
  ],
  thank_you: "Thank you. We will call you at the time you gave, to set up your free demo.",
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await import("./equiv/ts-ext.mjs");
  const { connect, PROJECT } = await import("./env.mjs");
  const { runFormAction } = await import("../../netlify/functions/lib/sql/forms.ts");
  const sql = connect("dev");
  try {
    const [have] = await sql`select 1 as x from lead_forms where slug = ${DEMO_FORM.slug}`;
    if (have) console.log(`project ${PROJECT}: the form "${DEMO_FORM.slug}" already exists, nothing changed`);
    else {
      await runFormAction(sql, "form.create", DEMO_FORM, { newId: () => crypto.randomUUID() });
      console.log(`project ${PROJECT}: created the form "${DEMO_FORM.title}" (${DEMO_FORM.fields.length} fields), public address /form/${DEMO_FORM.slug}`);
    }
  } finally { await sql.end({ timeout: 5 }); }
}
