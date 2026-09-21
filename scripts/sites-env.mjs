import { mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const runtimeRoot = process.env.SITES_RUNTIME_ROOT || path.join(projectRoot, ".sites-runtime");

process.env.CLOUDFLARE_CF_FETCH_ENABLED ||= "false";
process.env.WRANGLER_SEND_METRICS ||= "false";
process.env.WRANGLER_WRITE_LOGS ||= "false";
process.env.WRANGLER_LOG_PATH ||= path.join(runtimeRoot, "wrangler/logs");
process.env.WRANGLER_REGISTRY_PATH ||= path.join(runtimeRoot, "wrangler/dev-registry");
process.env.MINIFLARE_REGISTRY_PATH ||= path.join(runtimeRoot, "wrangler/registry");

process.chdir(projectRoot);
// Wrangler normally resolves .env beside dist/server/wrangler.json. Point
// local runs at the root file, without copying credentials into build output.
if (process.argv.some(arg => /wrangler(?:\.js|\/bin\/)/.test(arg.replaceAll('\\', '/')))
    && process.argv.includes('dev') && !process.argv.includes('--env-file')) {
  for (const file of ['.env', '.env.local']) {
    const fullPath = path.join(projectRoot, file);
    if (existsSync(fullPath)) process.argv.push('--env-file', fullPath);
  }
}
for (const directory of [
  path.dirname(process.env.WRANGLER_LOG_PATH),
  process.env.WRANGLER_REGISTRY_PATH,
  process.env.MINIFLARE_REGISTRY_PATH,
]) {
  mkdirSync(directory, { recursive: true });
}
