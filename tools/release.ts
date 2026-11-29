/** Top-level files included in the Foundry module archive. */
const FILES = [
  "module.json",
  "LICENSE",
  "README.md",
  "lang/en.json"
];

/** Directories copied recursively into the archive. */
const DIRECTORIES = ["scripts", "styles", "templates"];

/** LevelDB lock and log files omitted when copying an existing pack directory. */
const SKIP_PACK_FILES = new Set(["LOCK", "LOG", "LOG.old"]);

const repo = new URL("../", import.meta.url);
const release = new URL("../release/", import.meta.url);
const { versionArg, skipPack } = parseArgs(Deno.args);

if (versionArg) assertVersionArg(versionArg);

await run("deno", ["task", "check"], fileUrl(repo));
await run("deno", ["task", "test"], fileUrl(repo));

if (versionArg) {
  await run("deno", ["task", "bump", versionArg], fileUrl(repo));
}

const manifest = JSON.parse(await Deno.readTextFile(new URL("module.json", repo))) as {
  id?: string;
  version?: string;
};
const id = manifest.id?.trim() ?? "";
const version = manifest.version?.trim() ?? "";
if (!id || !version) throw new Error("module.json needs an id and a version");

await Deno.remove(release, { recursive: true }).catch(() => {});
const stage = new URL(`${id}/`, release);
await Deno.mkdir(stage, { recursive: true });

for (const path of FILES) {
  await copyFile(new URL(path, repo), new URL(path, stage));
}
for (const path of DIRECTORIES) {
  await copyTree(new URL(`${path}/`, repo), new URL(`${path}/`, stage));
}

const stagedPack = new URL("packs/documentation/", stage);
if (skipPack) {
  await copyTree(new URL("packs/documentation/", repo), stagedPack, SKIP_PACK_FILES);
} else {
  await run("node", ["tools/build-compendium.mjs", "--out", fileUrl(stagedPack)], fileUrl(repo));
  for (const name of SKIP_PACK_FILES) {
    await Deno.remove(new URL(name, stagedPack)).catch(() => {});
  }
}

const zipName = "module.zip";
await run("zip", ["-r", "-X", zipName, id], fileUrl(release));
await Deno.remove(stage, { recursive: true });

console.log(`Foundry release (${id} v${version}): release/${zipName}`);
console.log("Foundry release manifest: release/module.json");

/** Copies one file, creating parent directories. A missing source stops the release. */
async function copyFile(source: URL, destination: URL): Promise<void> {
  try {
    await Deno.stat(source);
  } catch {
    throw new Error(`release is missing ${fileUrl(source)}`);
  }
  await Deno.mkdir(new URL("./", destination), { recursive: true });
  await Deno.copyFile(source, destination);
  if (source.pathname.endsWith("/module.json")) {
    await Deno.copyFile(source, new URL("module.json", release));
  }
}

/** Copies a directory tree. Test files stay out of the Foundry release archive. */
async function copyTree(source: URL, destination: URL, skip: Set<string> = new Set()): Promise<void> {
  await Deno.mkdir(destination, { recursive: true });
  for await (const entry of Deno.readDir(source)) {
    if (skip.has(entry.name) || /\.test\.[cm]?[jt]sx?$/.test(entry.name)) continue;
    const from = new URL(entry.name, source);
    const to = new URL(entry.name, destination);
    if (entry.isDirectory) {
      await copyTree(new URL(`${entry.name}/`, source), new URL(`${entry.name}/`, destination), skip);
    } else if (entry.isFile) {
      await Deno.copyFile(from, to);
    }
  }
}

/** Filesystem path for a file URL. */
function fileUrl(url: URL): string {
  return url.pathname;
}

/** Parses optional version and flags for `deno task release [version] [--skip-pack]`. */
function parseArgs(args: string[]): { versionArg: string | null; skipPack: boolean } {
  let versionArg: string | null = null;
  let skipPack = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--skip-pack") {
      skipPack = true;
    } else if (arg === "--version" || arg === "-v") {
      const next = args[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error("Expected a version after --version (e.g. 1.1.0, patch, minor, major).");
      }
      versionArg = next.trim();
      i += 1;
    } else if (arg.startsWith("--version=")) {
      versionArg = arg.slice("--version=".length).trim();
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option "${arg}". Usage: deno task release [version|patch|minor|major] [--skip-pack]`);
    } else if (!versionArg) {
      versionArg = arg.trim();
    } else {
      throw new Error(`Unexpected argument "${arg}". Usage: deno task release [version|patch|minor|major] [--skip-pack]`);
    }
  }
  return { versionArg, skipPack };
}

/** Fails fast before running checks if the requested version parameter is malformed. */
function assertVersionArg(target: string): void {
  if (["patch", "minor", "major"].includes(target)) return;
  const normalized = target.replace(/^v(?=\d)/, "");
  if (/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(normalized)) return;
  throw new Error(`Invalid version "${target}". Expected patch, minor, major, or X.Y.Z.`);
}

/** Runs a command in a directory and prints its output. A failed command stops the release. */
async function run(command: string, args: string[], cwd: string): Promise<void> {
  let result: Deno.CommandOutput;
  try {
    result = await new Deno.Command(command, { args, cwd }).output();
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      throw new Error(`${command} is not installed`);
    }
    throw error;
  }
  const output = new TextDecoder().decode(result.stdout) +
    new TextDecoder().decode(result.stderr);
  if (output.trim()) console.log(output.trim());
  if (!result.success) Deno.exit(result.code);
}
