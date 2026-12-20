import { resolve } from "node:path";
import { mkdtemp, mkdir, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { isPackaged: false, getPath: () => "/tmp", getAppMetrics: () => [], getGPUFeatureStatus: () => ({}), getGPUInfo: async () => ({}), quit: () => undefined },
  ipcMain: { handle: () => undefined },
  screen: { getPrimaryDisplay: () => ({ bounds: {}, workAreaSize: {}, scaleFactor: 1, displayFrequency: 60, colorDepth: 24, colorSpace: "" }) },
}));

import { resolveProbeArtifactTarget } from "../electron/main/ipc/probe-ipc.js";

describe("resolveProbeArtifactTarget", () => {
  it("resolves nested artifact paths inside evidence directory", async () => {
    const evidenceDir = await mkdtemp(resolve(tmpdir(), "probe-evidence-"));
    expect((await resolveProbeArtifactTarget(evidenceDir, "frames/f0.png")).toLowerCase())
      .toBe(resolve(evidenceDir, "frames/f0.png").toLowerCase());
  });

  it("handles filesystem root evidenceDir cleanly without double-separator bugs", async () => {
    const rootDir = resolve("/");
    expect(await resolveProbeArtifactTarget(rootDir, "out.json")).toBe(resolve(rootDir, "out.json"));
  });

  it("rejects empty, dot, traversal, absolute, ADS, NUL, and sibling-prefix escape paths", async () => {
    const evidenceDir = await mkdtemp(resolve(tmpdir(), "probe-evidence-"));
    await expect(resolveProbeArtifactTarget(evidenceDir, "")).rejects.toThrow(/Invalid artifact path/);
    await expect(resolveProbeArtifactTarget(evidenceDir, ".")).rejects.toThrow(/Artifact path escapes evidence dir/);
    await expect(resolveProbeArtifactTarget(evidenceDir, "./")).rejects.toThrow(/Artifact path escapes evidence dir/);
    await expect(resolveProbeArtifactTarget(evidenceDir, "../probe-evidence-evil/out.json")).rejects.toThrow(/Invalid artifact path/);
    await expect(resolveProbeArtifactTarget(evidenceDir, "/etc/passwd")).rejects.toThrow(/Invalid artifact path/);
    await expect(resolveProbeArtifactTarget(evidenceDir, "\\Windows\\System32\\x")).rejects.toThrow(/Invalid artifact path/);
    await expect(resolveProbeArtifactTarget(evidenceDir, "frames/out.json:stream")).rejects.toThrow(/Invalid artifact path/);
    await expect(resolveProbeArtifactTarget(evidenceDir, "frames/\0out.json")).rejects.toThrow(/Invalid artifact path/);
  });

  it("rejects a path that traverses an existing directory symlink", async () => {
    const evidenceDir = await mkdtemp(resolve(tmpdir(), "probe-evidence-"));
    const outside = await mkdtemp(resolve(tmpdir(), "probe-outside-"));
    await mkdir(evidenceDir, { recursive: true });
    try { await symlink(outside, resolve(evidenceDir, "redirect"), process.platform === "win32" ? "junction" : "dir"); }
    catch { return; }
    await expect(resolveProbeArtifactTarget(evidenceDir, "redirect/out.json")).rejects.toThrow(/escapes evidence dir/);
  });
});
