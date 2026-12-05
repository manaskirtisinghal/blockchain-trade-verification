// Copies the exported ABIs (abi/) into every consumer that embeds them at
// build time. Contract addresses are NOT copied: every service reads them at
// runtime from the deployment manifest written by scripts/deploy.ts.
//
//   npm run sync-abi        (runs export-abi first)
//   npm run sync-abi -- --check   (exit 1 if any consumer copy is stale)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.resolve(here, "../abi");
const consumers: Record<string, string[]> = {
  // Go indexer (go:embed): only the contracts whose events it decodes / calls.
  [path.resolve(here, "../../indexer/internal/chain/abi")]: [
    "TradeChainLC.json",
    "TradeChainDocumentVault.json",
  ],
  // React frontend: contract calls, token approvals, enum labels.
  [path.resolve(here, "../../src/frontend/src/abi")]: [
    "TradeChainLC.json",
    "TradeStablecoin.json",
    "constants.json",
  ],
};

const check = process.argv.includes("--check");
let stale = 0;
for (const [dir, files] of Object.entries(consumers)) {
  if (!check) fs.mkdirSync(dir, { recursive: true });
  for (const file of files) {
    const from = path.join(source, file);
    const to = path.join(dir, file);
    const wanted = fs.readFileSync(from);
    const current = fs.existsSync(to) ? fs.readFileSync(to) : null;
    if (current && current.equals(wanted)) continue;
    if (check) {
      console.error(`stale: ${path.relative(process.cwd(), to)}`);
      stale++;
    } else {
      fs.writeFileSync(to, wanted);
      console.log(`synced ${path.relative(process.cwd(), to)}`);
    }
  }
}
if (check && stale) process.exit(1);
console.log(check ? "ABI copies are up to date" : "ABI sync complete");
