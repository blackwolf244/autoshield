import * as fs from "fs";
import * as path from "path";
import { execFile } from "child_process";
import * as vscode from "vscode";
import * as prettier from "prettier";

export interface FormatterEngine {
  id: "prettier" | "biome";
  label: string;
  /** Available for `cwd` (async because biome detection hits the filesystem/PATH). */
  isAvailable(cwd: string): Promise<boolean>;
  /** Returns formatted source, or undefined when the document is not supported / engine unavailable. */
  format(document: vscode.TextDocument): Promise<string | undefined>;
}

export interface DetectedEngine {
  id: "prettier" | "biome";
  label: string;
  available: boolean;
}

const PRETTIER_PARSERS: Record<string, string> = {
  javascript: "babel",
  javascriptreact: "babel",
  typescript: "typescript",
  typescriptreact: "typescript",
  json: "json",
  jsonc: "jsonc",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  vue: "vue",
  markdown: "markdown",
  yaml: "yaml",
  graphql: "graphql",
};

class PrettierEngine implements FormatterEngine {
  readonly id = "prettier" as const;
  readonly label = "Prettier (built-in)";

  isAvailable(_cwd: string): Promise<boolean> {
    return Promise.resolve(true);
  }

  async format(document: vscode.TextDocument): Promise<string | undefined> {
    if (document.isUntitled) {
      return undefined;
    }
    const parser = PRETTIER_PARSERS[document.languageId];
    const filepath = document.uri.fsPath;
    if (!parser) {
      return undefined;
    }
    try {
      const resolved = await prettier.resolveConfig(filepath);
      const options: prettier.Options = {
        parser,
        filepath,
        ...(resolved ?? {}),
      };
      return await prettier.format(document.getText(), options);
    } catch {
      // Prettier failed to parse - leave the file untouched rather than fighting it.
      return undefined;
    }
  }
}

function workspaceFolderFor(document: vscode.TextDocument): string | undefined {
  if (document.isUntitled) {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  }
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  return folder ? folder.uri.fsPath : path.dirname(document.uri.fsPath);
}

async function findBiomeBin(cwd: string): Promise<string | null> {
  const candidates = [
    path.join(cwd, "node_modules", ".bin", "biome"),
    path.join(cwd, "node_modules", "@biomejs", "biome", "bin", "biome"),
  ];
  for (const c of candidates) {
    if (await fileIsExecutable(c)) {
      return c;
    }
  }
  return new Promise((resolve) => {
    execFile("which", ["biome"], (err, stdout) => resolve(err ? null : stdout.trim().split("\n")[0] || null));
  });
}

async function fileIsExecutable(p: string): Promise<boolean> {
  try {
    const st = await fs.promises.stat(p);
    return st.isFile() || st.isSymbolicLink();
  } catch {
    return false;
  }
}

function runWithStdin(bin: string, args: string[], cwd: string, input: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { cwd, timeout: 30_000, maxBuffer: 50 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error(stderr || String(err)));
        return;
      }
      resolve(stdout);
    });
    child.stdin?.end(input);
  });
}

class BiomeEngine implements FormatterEngine {
  readonly id = "biome" as const;
  readonly label = "Biome (workspace CLI)";
  private cache = new Map<string, Promise<string | null>>();

  isAvailable(cwd: string): Promise<boolean> {
    return this.binFor(cwd).then((bin) => bin !== null);
  }

  async format(document: vscode.TextDocument): Promise<string | undefined> {
    const cwd = workspaceFolderFor(document);
    if (!cwd) {
      return undefined;
    }
    const bin = await this.binFor(cwd);
    if (!bin) {
      return undefined;
    }
    try {
      return await runWithStdin(bin, ["format", "--stdin-file-path", document.uri.fsPath], cwd, document.getText());
    } catch {
      return undefined;
    }
  }

  private binFor(cwd: string): Promise<string | null> {
    let hit = this.cache.get(cwd);
    if (!hit) {
      hit = findBiomeBin(cwd);
      this.cache.set(cwd, hit);
    }
    return hit;
  }
}

const prettierEngine = new PrettierEngine();
const biomeEngine = new BiomeEngine();

export function allEngines(): FormatterEngine[] {
  return [prettierEngine, biomeEngine];
}

export function engineById(id: string): FormatterEngine | undefined {
  return allEngines().find((e) => e.id === id);
}

/** Detect every known engine and report whether it's usable in `cwd`. */
export async function detectEngines(cwd: string): Promise<DetectedEngine[]> {
  const out: DetectedEngine[] = [];
  for (const e of allEngines()) {
    out.push({
      id: e.id,
      label: e.label,
      available: await e.isAvailable(cwd),
    });
  }
  return out;
}