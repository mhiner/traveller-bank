const repo = new URL("../", import.meta.url);

interface Manifest {
  id?: string;
  title?: string;
  version?: string;
  esmodules?: string[];
  styles?: string[];
  languages?: { lang?: string; path?: string }[];
  packs?: { name?: string; path?: string }[];
}

const manifest = JSON.parse(await Deno.readTextFile(new URL("module.json", repo))) as Manifest;
if (!manifest.id?.trim()) throw new Error("module.json is missing id");
if (!manifest.version?.trim()) throw new Error("module.json is missing version");

const requiredPaths = [
  ...(manifest.esmodules ?? []),
  ...(manifest.styles ?? []),
  ...(manifest.languages ?? []).map((entry) => entry.path ?? ""),
  ...(manifest.packs ?? []).map((entry) => entry.path ?? "")
].filter(Boolean);

for (const relative of requiredPaths) {
  try {
    await Deno.stat(new URL(relative, repo));
  } catch {
    throw new Error(`module.json references missing path: ${relative}`);
  }
}

for (const entry of manifest.languages ?? []) {
  if (!entry.path) continue;
  JSON.parse(await Deno.readTextFile(new URL(entry.path, repo)));
}

const modules: string[] = [];
await collectMjs(new URL("scripts/", repo), modules);
for (const file of modules) {
  const result = await new Deno.Command("node", { args: ["--check", file] }).output();
  if (!result.success) {
    const err = new TextDecoder().decode(result.stderr);
    throw new Error(`Syntax error in ${file}:\n${err}`);
  }
}

console.log(
  `Check passed: ${manifest.id}@${manifest.version} (${modules.length} scripts, ${requiredPaths.length} manifest assets)`
);

async function collectMjs(dir: URL, out: string[]): Promise<void> {
  for await (const entry of Deno.readDir(dir)) {
    if (entry.isDirectory) {
      await collectMjs(new URL(`${entry.name}/`, dir), out);
    } else if (entry.isFile && entry.name.endsWith(".mjs") && !entry.name.endsWith(".test.mjs")) {
      out.push(new URL(entry.name, dir).pathname);
    }
  }
}
