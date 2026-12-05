#!/usr/bin/env node
/**
 * check-site.mjs — predeploy hook for the public Nucleus site (site/).
 * Stops the deploy while any page still has a {{PLACEHOLDER}} (operator
 * name, support email, effective date), and checks that the pages the SMS
 * registration links to exist. Carrier reviewers read these pages, so a
 * half-filled one must never go live.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "site");
const required = ["index.html", "sms.html", "privacy.html", "terms.html",
  "img/optin-profile.png", "img/optin-empty.png", "img/optin-filled.png"];
let bad = 0;
for (const f of required) {
  if (!existsSync(join(SITE, f))) { console.error(`site: missing ${f}`); bad++; }
}
for (const f of readdirSync(SITE).filter((n) => n.endsWith(".html"))) {
  const left = [...new Set(readFileSync(join(SITE, f), "utf8").match(/\{\{[A-Z_]+\}\}/g) || [])];
  if (left.length) { console.error(`site: ${f} still has ${left.join(", ")}`); bad++; }
}
if (bad) {
  console.error("site: fill in the placeholders in site/*.html before deploying.");
  process.exit(1);
}
console.log("site: ok");
