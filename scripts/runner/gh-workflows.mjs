// Lists the workflows GitHub knows in the runner repo (name, path, state) and the default branch. Never prints the token.
import { localVar } from "../db/env.mjs";
const t = localVar("GITHUB_DISPATCH_TOKEN"), r = localVar("GITHUB_REPO");
const gh = async (p) => { const x = await fetch("https://api.github.com" + p, { headers: { Authorization: "Bearer " + t, Accept: "application/vnd.github+json", "User-Agent": "alcance-runner" } }); return { s: x.status, j: await x.json().catch(() => ({})) }; };
const repo = await gh(`/repos/${r}`);
console.log("repo", repo.s, "default branch:", repo.j.default_branch, "private:", repo.j.private);
const w = await gh(`/repos/${r}/actions/workflows`);
console.log("workflows", w.s);
for (const x of w.j.workflows ?? []) console.log(" ", x.path, "| name:", x.name, "|", x.state);
