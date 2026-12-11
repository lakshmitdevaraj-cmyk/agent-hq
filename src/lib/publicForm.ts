// The public form page's plain helpers (no React, no network).

/** The form's API address, with the personal link's token (`?l=`) passed on when the page address has one. */
export function formApiUrl(slug: string, search: string): string {
  const token = new URLSearchParams(search).get("l");
  return `/api/form/${slug}${token ? `?l=${encodeURIComponent(token)}` : ""}`;
}

/** The thank-you text of the POST answer (the form's own words). */
export const thankYouText = (answer: { thank_you?: unknown }): string => (typeof answer.thank_you === "string" && answer.thank_you.trim() ? answer.thank_you : "Thank you.");
