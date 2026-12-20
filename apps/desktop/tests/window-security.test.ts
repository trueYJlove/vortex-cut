import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const electronRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../electron");

function preloadSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return preloadSources(path);
    if (!entry.isFile() || !entry.name.endsWith(".ts")) return [];
    return [readFileSync(path, "utf8")];
  });
}

describe("Electron sandbox boundary", () => {
  it("enables sandbox while keeping Node integration off and context isolation on", () => {
    const source = readFileSync(join(electronRoot, "main", "bootstrap", "window.ts"), "utf8");
    expect(source).toMatch(/nodeIntegration:\s*false/);
    expect(source).toMatch(/contextIsolation:\s*true/);
    expect(source).toMatch(/sandbox:\s*true/);
  });

  it("keeps the preload bridge within Electron and local bundled modules", () => {
    const sources = preloadSources(join(electronRoot, "preload"));
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(source).not.toMatch(/from\s*["']node:/);
      expect(source).not.toMatch(/require\s*\(\s*["']node:/);
    }
  });
});
