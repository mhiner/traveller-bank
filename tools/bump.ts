const repo = new URL("../", import.meta.url);
const manifestUrl = new URL("module.json", repo);

const arg = Deno.args[0]?.trim();
if (!arg) {
  console.error("Usage: deno task bump <patch|minor|major|X.Y.Z>");
  Deno.exit(1);
}

const manifest = JSON.parse(await Deno.readTextFile(manifestUrl)) as { version?: string; [key: string]: unknown };
const current = String(manifest.version ?? "0.0.0").trim();
const next = resolveNextVersion(current, arg);

manifest.version = next;
await Deno.writeTextFile(manifestUrl, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Updated module.json version: ${current} -> ${next}`);

function resolveNextVersion(version: string, target: string): string {
  const normalized = target.replace(/^v(?=\d)/, "");
  if (/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(normalized)) return normalized;
  const match = version.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) throw new Error(`Current version "${version}" is not semver.`);
  const [, majorStr, minorStr, patchStr] = match;
  const major = Number(majorStr);
  const minor = Number(minorStr);
  const patch = Number(patchStr);
  switch (target) {
    case "major":
      return `${major + 1}.0.0`;
    case "minor":
      return `${major}.${minor + 1}.0`;
    case "patch":
      return `${major}.${minor}.${patch + 1}`;
    default:
      throw new Error(`Expected patch, minor, major, or X.Y.Z; got "${target}".`);
  }
}
