// A pull request's own code must never run in a job that can see a secret.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const root = process.cwd();
const workflow = readFileSync(path.join(root, ".github/workflows/deploy.yml"), "utf8");
const jobs: Record<string, string> = {};
let current = "";
for (const line of workflow.slice(workflow.indexOf("\njobs:\n") + 7).split("\n")) {
  const name = /^ {2}([\w-]+):\s*$/.exec(line)?.[1];
  if (name) {
    current = name;
    jobs[name] = "";
  } else if (current) jobs[current] += `${line}\n`;
}

describe("deploy workflow", () => {
  it("check runs pull request code and holds no secret or environment", () => {
    expect(jobs.check).not.toMatch(/\$\{\{\s*(secrets|toJSON)|^ {4}environment:/m);
    expect(workflow.slice(0, workflow.indexOf("\njobs:\n"))).not.toMatch(/\$\{\{/);
    expect(jobs.check).toContain("persist-credentials: false");
    expect(jobs.check).toContain("--dry-run");
  });

  it("config holds the secrets but never touches repo code", () => {
    expect(jobs.config).not.toMatch(/uses:|pnpm|npx|\bnode\b/);
  });

  it("preview holds the key, uses scripts and config from main, and never builds", () => {
    const checkouts = jobs.preview!.split(/\n {6}- /).filter((s) => s.includes("actions/checkout"));
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]).toContain("ref: main");
    expect(checkouts[0]).toContain("path: trusted");
    expect(jobs.preview).toContain('stage-preview.sh "$RUNNER_TEMP/bundle" trusted/wrangler.toml');
    expect(jobs.preview).toContain('cd "$RUNNER_TEMP/deploy"');
    expect(jobs.preview).toContain("--no-bundle");
    expect(jobs.preview).not.toMatch(/pnpm|opennextjs|npm (ci|install|run)/);
  });

  it("only main reaches production, and no other job or trigger exists", () => {
    expect(jobs.deploy).toContain("github.event_name == 'push' && github.ref == 'refs/heads/main'");
    expect(Object.keys(jobs).sort()).toEqual(["check", "config", "deploy", "preview"]);
    for (const f of readdirSync(path.join(root, ".github/workflows"))) {
      expect(readFileSync(path.join(root, ".github/workflows", f), "utf8")).not.toMatch(/pull_request_target|workflow_run/);
    }
  });
});

describe("stage-preview.sh", () => {
  let dir = "";
  const stage = (config = path.join(root, "wrangler.toml")) =>
    spawnSync("bash", [path.join(root, "scripts/stage-preview.sh"), path.join(dir, "bundle"), config, path.join(dir, "out")], { encoding: "utf8" });

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "stage-"));
    mkdirSync(path.join(dir, "bundle/worker"), { recursive: true });
    mkdirSync(path.join(dir, "bundle/assets"));
    writeFileSync(path.join(dir, "bundle/worker/worker.js"), "export default {}");
    writeFileSync(path.join(dir, "bundle/assets/a.css"), "a{}");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("stages the worker, the assets and main's config", () => {
    const r = stage();
    expect(r.stdout + r.stderr).toContain("staged: OK");
    expect(readFileSync(path.join(dir, "out/wrangler.toml"), "utf8")).toBe(readFileSync(path.join(root, "wrangler.toml"), "utf8"));
    expect(existsSync(path.join(dir, "out/.open-next/assets/a.css"))).toBe(true);
  });

  it.each(["wrangler.toml", ".env", "open-next.config.ts", "package.json", ".open-next"])("refuses a bundle that brings %s", (name) => {
    writeFileSync(path.join(dir, "bundle", name), "x");
    const r = stage();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("GUARD FAIL");
  });

  it("refuses links and a config with a build step", () => {
    const config = path.join(dir, "w.toml");
    writeFileSync(config, 'name = "x"\n[build]\ncommand = "echo hi"\n');
    expect(stage(config).stdout).toContain("GUARD FAIL");
    symlinkSync("/etc/hosts", path.join(dir, "bundle/assets/link"));
    expect(stage().stdout).toContain("GUARD FAIL");
  });
});
