import {
  parseModelDetail,
  parseModelSummary,
  parseTranscript,
  parseTranscriptSummary,
  type ModelSummary,
} from "@aivideo/contracts";

export const API_PREFIX = "/api/v1";

export type IpcHandle = (channel: string, listener: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => Promise<unknown> | unknown) => void;
export type FetchWithUi = <T = unknown>(path: string, init?: RequestInit) => Promise<T>;
export type FetchBinaryWithUi = (path: string, init?: RequestInit) => Promise<ArrayBuffer>;

const rendererSensitiveKeys = new Set([
  "path", "uri", "root_dir", "database", "database_path", "admin_token", "ui_token", "token", "authorization",
  "installed_path", "install_dir", "source_file", "model_path", "model_dir", "runtime_dir", "ready_file",
  "absolute_path", "api_key", "secret", "stderr", "traceback", "raw_exception", "prompt", "transcript",
  "caption", "payload", "raw_response", "request", "response", "body", "request_body", "response_body",
  "http_body", "system_message", "base64", "b64_json", "command", "visual_direction", "narration_text",
  "requirement", "sse", "document", "instruction", "ticket", "ticket_ref",
]);

export interface RendererSafeOptions {
  /** A narrowly scoped DTO exception. Keep sensitive values opt-in at the call site. */
  allowKeys?: readonly string[];
}

/** Strip sensitive local path, token, and internal directory keys before returning Core DTOs to Renderer. */
export function isRendererSensitiveKey(key: string): boolean {
  const lowered = key.toLowerCase();
  const normalized = lowered.replace(/[^a-z0-9]/g, "");
  return rendererSensitiveKeys.has(lowered)
    || rendererSensitiveKeys.has(normalized)
    || /(?:^|_)(?:absolute|source|model|runtime|install|ready|root|database)?_?path$/.test(lowered)
    || /(?:admin|ui|access|refresh|auth)?_?token$/.test(lowered)
    || /(?:api|provider)_?key$/.test(lowered)
    || /(?:password|secret|stderr|traceback|raw_exception)$/.test(lowered);
}

export function rendererSafe(value: unknown, options: RendererSafeOptions = {}): unknown {
  if (Array.isArray(value)) return value.map(item => rendererSafe(item, options));
  if (!value || typeof value !== "object") return value;
  const result: Record<string, unknown> = {};
  const allowed = new Set(options.allowKeys?.map(key => key.toLowerCase()) ?? []);
  for (const [key, item] of Object.entries(value)) {
    if (allowed.has(key.toLowerCase()) || !isRendererSensitiveKey(key)) result[key] = rendererSafe(item, options);
  }
  return result;
}

export function containsRendererSensitiveKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsRendererSensitiveKey);
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key, item]) => isRendererSensitiveKey(key) || containsRendererSensitiveKey(item));
}

/** Canonical validation and serialization for the limit/cursor page DTOs used by IPC. */
export function pageQuery(input: Record<string, unknown>): string {
  const search = new URLSearchParams();
  if (input.limit !== undefined) {
    if (!Number.isInteger(input.limit) || (input.limit as number) < 1 || (input.limit as number) > 100) {
      throw new Error("Invalid limit");
    }
    search.set("limit", String(input.limit));
  }
  if (input.cursor !== undefined) {
    if (typeof input.cursor !== "string" || !/^\d{1,10}$/.test(input.cursor)) throw new Error("Invalid cursor");
    search.set("cursor", input.cursor);
  }
  const result = search.toString();
  return result ? `?${result}` : "";
}

export function asId(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw new Error(`Invalid ${name}`);
  return value;
}

export function asRecord(value: unknown, allowedKeys: readonly string[], name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !allowedKeys.includes(key))) {
    throw new Error(`Invalid ${name}`);
  }
  return value as Record<string, unknown>;
}

export function buildQuery(input: Record<string, unknown>, omit: string[] = []): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (omit.includes(key) || value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const result = search.toString();
  return result ? `?${result}` : "";
}

export function modelSummary(value: unknown): ModelSummary { return parseModelSummary(rendererSafe(value)); }
export function modelDetail(value: unknown) { return parseModelDetail(rendererSafe(value)); }
export function transcript(value: unknown) { return parseTranscript(rendererSafe(value)); }
export function transcriptSummary(value: unknown) { return parseTranscriptSummary(rendererSafe(value)); }
