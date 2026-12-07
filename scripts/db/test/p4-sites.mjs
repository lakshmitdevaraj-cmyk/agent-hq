// Made-up websites for the P4 site-check tests. Only these hosts answer; anything else is refused.
export const SITES = {
  "alpha.alcance-test.invalid": (p) => p === "/contact"
    ? `<html><head><title>Contact Made-up Alpha Plumbing</title></head><body><p>Call (555) 010-0001 or email info@alpha.alcance-test.invalid</p><form action="/send"><input name="email"></form></body></html>`
    : p === "/about" ? `<html><body><h1>About us</h1><p>Made-up Alpha Plumbing was founded by Dana Madeup, owner and master plumber, in 2001. We serve Madeupville.</p></body></html>`
    : `<html><head><title>Made-up Alpha Plumbing</title><script src="https://embed.tawk.to/abc/def"></script></head><body><a href="https://www.facebook.com/madeupalpha">Facebook</a><p>24/7 emergency plumbing in Madeupville, TX. Call (555) 010-0001.</p></body></html>`,
  "gamma.alcance-test.invalid": (p) => p === "" || p === "/" ? `<html><head><title>Gamma</title></head><body><p>Hello. Sales@gamma.alcance-test.invalid and support@gamma.alcance-test.invalid.</p></body></html>` : `<html><body>nothing here</body></html>`,
};
export const routes = async (url) => {
  const u = new URL(url), host = u.hostname.replace(/^www\./, "");
  const f = SITES[host];
  return f ? new Response(f(u.pathname === "/" ? "" : u.pathname), { status: 200, headers: { "content-type": "text/html" } }) : undefined; // beta: refused = did not load
};
export const LEADS = [
  { id: "l1", name: "Made-up Alpha Plumbing", website: "https://alpha.alcance-test.invalid", category: "Plumber", address: "1 Main St, Madeupville, TX 75001", phone: "(555) 010-0001", rating: 4.8, reviews_count: 120 },
  { id: "l2", name: "Made-up Beta Plumbing", website: "https://beta.alcance-test.invalid", category: "Plumber", address: "2 Main St, Madeupville, TX 75001", phone: "(555) 010-0002", rating: 4.1, reviews_count: 12 },
  { id: "l3", name: "Made-up Gamma HVAC", website: "gamma.alcance-test.invalid", category: "HVAC contractor", address: "3 Main St, Madeupville, TX 75001", phone: "(555) 010-0003", rating: 4.5, reviews_count: 40 },
  { id: "l4", name: "Made-up Delta Roofing", website: null, category: "Roofing contractor", address: "4 Main St, Madeupville, TX 75001", phone: "(555) 010-0004", rating: 3.9, reviews_count: 5 },
];
