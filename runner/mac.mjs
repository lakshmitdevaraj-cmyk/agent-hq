// The Mac emergency backup: takes queued jobs until none are left.   node runner/mac.mjs
// The database address comes from db/local/.env (DEV_DATABASE_URL, alcance-test only: the project guard applies). Never printed.
process.argv.push("--by", "mac", "--until-empty");
await import("./local.mjs");
