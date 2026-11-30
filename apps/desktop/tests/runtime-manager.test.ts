import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRuntimeManager } from "../electron/main/bootstrap/runtime.js";
import type { DesktopSettings } from "../electron/main/desktop-settings.js";

const harness = vi.hoisted(() => ({
  app: { isPackaged: false, getPath: vi.fn(() => "C:\\user-data"), getVersion: vi.fn(() => "test") },
  sidecarStarts: [] as unknown[],
  supervisors: [] as unknown[],
  cores: [] as unknown[],
}));
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
let resourcesRoot = "";

vi.mock("electron", () => ({ app: harness.app }));
vi.mock("../electron/main/sidecar-supervisor.js", () => ({
  SidecarSupervisor: class {
    static packagedExecutable = vi.fn((root: string) => `${root}\\core\\aivs-core.exe`);
    stop = vi.fn(async () => undefined);
    constructor() { harness.supervisors.push(this); }
    async start() {
      const result = harness.sidecarStarts.shift();
      if (result instanceof Error) throw result;
      return result;
    }
  },
}));
vi.mock("../electron/main/core-admin-client.js", () => ({
  CoreAdminClient: class {
    ready = vi.fn(async () => undefined);
    health = vi.fn(async () => ({ status: "ready", protocol_version: 1, build_version: "test", scheduler: "test" }));
    createSession = vi.fn(async () => ({ token: "ui-session-token" }));
    shutdown = vi.fn(async () => undefined);
    constructor() { harness.cores.push(this); }
  },
}));
vi.mock("../electron/main/provider-secrets.js", () => ({
  ProviderSecretStore: class {},
  reinjectProviderSecrets: vi.fn(async () => undefined),
}));
vi.mock("../electron/main/image-provider-secrets.js", () => ({
  ImageProviderSecretStore: class {},
  reinjectImageProviderSecrets: vi.fn(async () => undefined),
}));
vi.mock("../electron/main/editor-load-lease.js", () => ({
  EditorLoadLeaseHeartbeat: class {
    start = vi.fn();
    stop = vi.fn();
    updateMode = vi.fn();
  },
  makeWindowOwnerId: vi.fn(() => "window_test"),
}));
vi.mock("../electron/main/logging.js", () => ({
  appendLog: vi.fn(async () => undefined),
  defaultLogPath: vi.fn(() => "C:\\user-data\\logs\\desktop.log"),
  redact: (value: string) => value,
}));

const ready = { protocol_version: 1, port: 43210, pid: 43210, build_version: "test" };

function manager() {
  const settings = { proxy_mode: "system", provider_proxy: null } as DesktopSettings;
  return createRuntimeManager({
    settingsStore: () => ({ get: () => settings }) as never,
    setLogPath: vi.fn(),
    getLogPath: () => "C:\\user-data\\logs\\desktop.log",
    getWindow: () => undefined,
  });
}

beforeEach(async () => {
  harness.sidecarStarts = [];
  harness.supervisors = [];
  harness.cores = [];
  await mkdir(join(repositoryRoot, ".tmp"), { recursive: true });
  resourcesRoot = await mkdtemp(join(repositoryRoot, ".tmp", "runtime-manager-resources-"));
  for (const file of [
    "core/aivs-core.exe",
    "ffmpeg/win-x64/ffmpeg.exe",
    "ffmpeg/win-x64/ffprobe.exe",
    "licenses/THIRD_PARTY_NOTICES.txt",
    "model-manifests/model.json",
    "recipes/manifest.json",
    "platform-presets/manifest.json",
    "renditions/manifest.json",
  ]) {
    const path = join(resourcesRoot, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, "");
  }
  vi.stubEnv("AIVS_RESOURCES_PATH", resourcesRoot);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (resourcesRoot) await rm(resourcesRoot, { recursive: true, force: true });
  resourcesRoot = "";
});

describe("RuntimeManager readiness and UI fetch", () => {
  it("rejects new renderer waiters when a Core restart fails", async () => {
    harness.sidecarStarts.push(ready, new Error("restart startup failed"));
    const runtime = manager();
    await runtime.startRuntime();
    await expect(runtime.waitForRendererRuntime()).resolves.toMatchObject({ status: "ready" });

    const restarting = runtime.restartCore();
    const waiting = runtime.waitForRendererRuntime();
    await expect(restarting).rejects.toThrow("restart startup failed");
    await expect(waiting).rejects.toThrow("restart startup failed");
    expect((harness.supervisors[1] as { stop: ReturnType<typeof vi.fn> }).stop).toHaveBeenCalledWith(true);
  });

  it("merges caller headers while preserving the Main-owned UI token", async () => {
    harness.sidecarStarts.push(ready);
    const runtime = manager();
    await runtime.startRuntime();
    let requestHeaders: Headers | undefined;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestHeaders = new Headers(init?.headers);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(runtime.fetchWithUi("/test", {
      method: "POST", body: "{}", headers: { "X-Trace": "trace-1", "Content-Type": "application/custom" },
    })).resolves.toEqual({ ok: true });
    expect(requestHeaders?.get("X-Trace")).toBe("trace-1");
    expect(requestHeaders?.get("Content-Type")).toBe("application/custom");
    expect(requestHeaders?.get("Authorization")).toBe("Bearer ui-session-token");
    await runtime.shutdownRuntime();
  });

  it.each([
    ["JSON", 30_000, false],
    ["binary", 60_000, true],
  ] as const)("aborts a stuck %s request at its default timeout", async (_label, timeoutMs, binary) => {
    harness.sidecarStarts.push(ready);
    const runtime = manager();
    await runtime.startRuntime();
    vi.useFakeTimers();
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      signal?.addEventListener("abort", () => reject(signal.reason ?? new Error("aborted")), { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);
    const request = binary ? runtime.fetchBinaryWithUi("/slow") : runtime.fetchWithUi("/slow");
    const rejected = expect(request).rejects.toThrow();

    await vi.advanceTimersByTimeAsync(timeoutMs - 1);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    await runtime.shutdownRuntime();
  });
});
