/**
 * Pause (deactivate) or resume companies so their agents stop / start running.
 *
 * A paused company (status = "paused") is treated as a hard stop by the budget
 * guard before every agent run, so none of its agents will start new work.
 * The change is fully reversible with --resume.
 *
 * Usage:
 *   tsx scripts/pause-companies.ts <id-or-name> [<id-or-name> ...]
 *   tsx scripts/pause-companies.ts "Acme Corp" 4d2f... --reason manual
 *   tsx scripts/pause-companies.ts <id-or-name> ... --resume
 *   tsx scripts/pause-companies.ts <id-or-name> ... --dry-run
 *
 * Selectors match either a company id (UUID) or an exact, case-insensitive
 * company name. A name that matches more than one company is reported and
 * skipped so you never pause the wrong tenant by accident.
 *
 * Flags:
 *   --resume            Reactivate the companies (status -> active) instead of pausing.
 *   --reason <reason>   Pause reason to record: manual (default) | budget | system.
 *   --dry-run           Print what would change without writing to the database.
 */
import { createDb } from "../packages/db/src/index.js";
import { loadConfig } from "../server/src/config.js";
import { companyService } from "../server/src/services/companies.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAUSE_REASONS = ["manual", "budget", "system"] as const;
type PauseReason = (typeof PAUSE_REASONS)[number];

function parseFlagValue(name: string): string | null {
  const index = process.argv.indexOf(name);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

function parseArgs() {
  const resume = process.argv.includes("--resume");
  const dryRun = process.argv.includes("--dry-run");
  const reasonRaw = parseFlagValue("--reason") ?? "manual";
  if (!PAUSE_REASONS.includes(reasonRaw as PauseReason)) {
    throw new Error(`Invalid --reason "${reasonRaw}". Expected one of: ${PAUSE_REASONS.join(", ")}`);
  }
  const reason = reasonRaw as PauseReason;

  // Positional selectors are every non-flag arg that is not the value of --reason.
  const reasonValueIndex = process.argv.indexOf("--reason") + 1;
  const selectors: string[] = [];
  for (let i = 2; i < process.argv.length; i++) {
    const arg = process.argv[i]!;
    if (arg.startsWith("--")) continue;
    if (i === reasonValueIndex) continue;
    selectors.push(arg);
  }
  return { resume, dryRun, reason, selectors };
}

async function main() {
  const { resume, dryRun, reason, selectors } = parseArgs();

  if (selectors.length === 0) {
    console.error("No companies specified. Pass one or more company ids or names.");
    console.error("Usage: tsx scripts/pause-companies.ts <id-or-name> [...] [--resume] [--reason manual] [--dry-run]");
    process.exitCode = 1;
    return;
  }

  const config = loadConfig();
  const dbUrl =
    process.env.DATABASE_URL?.trim()
    || config.databaseUrl
    || `postgres://paperclip:paperclip@127.0.0.1:${config.embeddedPostgresPort}/paperclip`;

  const db = createDb(dbUrl);
  const svc = companyService(db);
  const companies = await svc.list();

  const action = resume ? "resume" : "pause";
  const targetStatus = resume ? "active" : "paused";

  // Resolve every selector to a single company, deduped by id.
  const resolved = new Map<string, { id: string; name: string; status: string }>();
  let hadError = false;

  for (const selector of selectors) {
    const byId = UUID_RE.test(selector)
      ? companies.find((c) => c.id.toLowerCase() === selector.toLowerCase())
      : undefined;
    const matches = byId
      ? [byId]
      : companies.filter((c) => c.name.toLowerCase() === selector.toLowerCase());

    if (matches.length === 0) {
      console.error(`✗ No company found for "${selector}".`);
      hadError = true;
      continue;
    }
    if (matches.length > 1) {
      console.error(
        `✗ "${selector}" matches ${matches.length} companies: ${matches
          .map((c) => c.id)
          .join(", ")}. Re-run with the specific id(s).`,
      );
      hadError = true;
      continue;
    }
    const match = matches[0]!;
    resolved.set(match.id, { id: match.id, name: match.name, status: match.status });
  }

  if (resolved.size === 0) {
    console.error("Nothing to do — no selectors resolved to a company.");
    process.exitCode = 1;
    return;
  }

  console.log(
    `${dryRun ? "[dry-run] " : ""}Will ${action} ${resolved.size} compan${resolved.size === 1 ? "y" : "ies"} (target status: ${targetStatus})${resume ? "" : `, reason: ${reason}`}:`,
  );

  for (const company of resolved.values()) {
    if (company.status === targetStatus) {
      console.log(`  • ${company.name} (${company.id}) — already ${targetStatus}, skipping.`);
      continue;
    }
    if (company.status === "archived") {
      console.error(`  ✗ ${company.name} (${company.id}) — archived companies cannot be ${action}d, skipping.`);
      hadError = true;
      continue;
    }
    if (dryRun) {
      console.log(`  • ${company.name} (${company.id}) — ${company.status} -> ${targetStatus}`);
      continue;
    }
    const updated = resume ? await svc.resume(company.id) : await svc.pause(company.id, reason);
    if (!updated) {
      console.error(`  ✗ ${company.name} (${company.id}) — update returned no row.`);
      hadError = true;
      continue;
    }
    console.log(`  ✓ ${company.name} (${company.id}) — now ${updated.status}`);
  }

  console.log(dryRun ? "Dry run complete. No changes were written." : `Done. Companies ${action}d.`);
  if (hadError) process.exitCode = 1;
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`pause-companies failed: ${message}`);
  process.exitCode = 1;
});
