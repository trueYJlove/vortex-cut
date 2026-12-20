import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { isAbsolute, normalize, resolve } from "node:path";
import { Readable } from "node:stream";

export const RESTRICTED_MEDIA_SCHEME = "aivideo";
export type RestrictedMediaPurpose = "asset" | "proxy" | "artifact";

export interface RestrictedMediaTicket {
  ticket: string;
  entity_id: string;
  purpose: RestrictedMediaPurpose;
  path: string;
  expires_at: number;
}

export interface CachedFileStat {
  size: number;
  isFile: boolean;
  checkedAt: number;
}

const DEFAULT_TICKET_TTL_MS = 30 * 60_000;
const STAT_CACHE_TTL_MS = 30_000;

export class RestrictedMediaRegistry {
  private readonly entities = new Map<string, { path: string; purpose: RestrictedMediaPurpose }>();
  private readonly tickets = new Map<string, RestrictedMediaTicket>();
  private readonly statCache = new Map<string, CachedFileStat>();
  private nextTicketPurgeAt = 0;

  constructor(
    private readonly ttlMs = DEFAULT_TICKET_TTL_MS,
    private readonly now = () => Date.now(),
    private readonly statFn: (path: string) => Promise<{ size: number; isFile(): boolean }> = stat,
  ) {}

  register(entityId: string, inputPath: string, purpose: RestrictedMediaPurpose = "asset"): void {
    // 派生媒体缓存键（B10/B14/B15）形如 "sha256:<64hex>"——冒号是键格式的一部分，
    // 放行 "sha256:" 前缀（冒号后仍按 entityId 白名单严拒，防路径/任意串注入）。
    const bare = entityId.startsWith("sha256:") ? entityId.slice("sha256:".length) : entityId;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(bare) || !isAbsolute(inputPath)) throw new Error("Invalid restricted media registration");
    const resolved = normalize(resolve(inputPath));
    this.entities.set(`${purpose}:${entityId}`, { path: resolved, purpose });
    this.statCache.delete(resolved);
  }

  remove(entityId: string, purpose: RestrictedMediaPurpose = "asset"): void {
    const key = `${purpose}:${entityId}`;
    const existing = this.entities.get(key);
    if (existing) this.statCache.delete(existing.path);
    this.entities.delete(key);
  }

  async resolveStat(filePath: string): Promise<CachedFileStat> {
    const now = this.now();
    const cached = this.statCache.get(filePath);
    if (cached && now - cached.checkedAt < STAT_CACHE_TTL_MS) {
      return cached;
    }
    const info = await this.statFn(filePath);
    const entry: CachedFileStat = { size: info.size, isFile: info.isFile(), checkedAt: now };
    this.statCache.set(filePath, entry);
    return entry;
  }

  invalidateStat(filePath: string): void {
    this.statCache.delete(filePath);
  }
  registeredPath(entityId: string, purpose: RestrictedMediaPurpose = "asset"): string | undefined { return this.entities.get(`${purpose}:${entityId}`)?.path; }

  issue(entityId: string, purpose: RestrictedMediaPurpose = "asset"): string {
    this.purgeExpiredTickets();
    const entity = this.entities.get(`${purpose}:${entityId}`);
    if (!entity) throw new Error("Restricted media entity is not registered");
    let ticket = randomBytes(24).toString("base64url");
    while (this.tickets.has(ticket)) ticket = randomBytes(24).toString("base64url");
    this.tickets.set(ticket, { ticket, entity_id: entityId, purpose, path: entity.path, expires_at: this.now() + this.ttlMs });
    return `${RESTRICTED_MEDIA_SCHEME}://media/${ticket}`;
  }

  resolveUrl(value: string, expectedPurpose?: RestrictedMediaPurpose): RestrictedMediaTicket | undefined {
    this.purgeExpiredTickets();
    let url: URL;
    try { url = new URL(value); } catch { return undefined; }
    if (url.protocol !== `${RESTRICTED_MEDIA_SCHEME}:` || url.hostname !== "media" || url.search || url.hash) return undefined;
    const raw = url.pathname.replace(/^\//, "");
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(raw) || raw.includes("..") || raw.includes("%")) return undefined;
    const item = this.tickets.get(raw);
    if (!item || item.expires_at <= this.now() || (expectedPurpose && item.purpose !== expectedPurpose)) { if (item?.expires_at && item.expires_at <= this.now()) this.tickets.delete(raw); return undefined; }
    return item;
  }

  private purgeExpiredTickets(): void {
    const now = this.now();
    if (now < this.nextTicketPurgeAt) return;
    for (const [ticket, item] of this.tickets) {
      if (item.expires_at <= now) this.tickets.delete(ticket);
    }
    this.nextTicketPurgeAt = now + Math.max(1_000, Math.min(this.ttlMs, 60_000));
  }
}

/**
 * P30：decode-frames 等媒体面消费前的票据校验（§2.5 复用 restricted-media
 * 鉴权面）——票据必须存在、未过期、purpose 匹配且属于该实体；否则拒绝。
 */
export function requireAssetTicket(
  registry: RestrictedMediaRegistry,
  ticketRef: unknown,
  entityId: string,
  purpose: RestrictedMediaPurpose = "asset",
): void {
  const item = typeof ticketRef === "string" ? registry.resolveUrl(ticketRef, purpose) : undefined;
  if (!item || item.entity_id !== entityId) {
    throw new Error("DECODE_TICKET_INVALID");
  }
}

export function ticketFromRestrictedUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== `${RESTRICTED_MEDIA_SCHEME}:` || url.hostname !== "media" || url.search || url.hash) return null;
    const ticket = url.pathname.replace(/^\//, "");
    return /^[A-Za-z0-9_-]{32,128}$/.test(ticket) && !ticket.includes("..") ? ticket : null;
  } catch { return null; }
}

export async function serveRestrictedMedia(
  request: Request,
  registry: RestrictedMediaRegistry,
  allowedOrigins: ReadonlySet<string> = new Set(["null"]),
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 403 });
  const item = registry.resolveUrl(request.url);
  if (!item) return new Response(null, { status: 404 });
  try {
    const info = await registry.resolveStat(item.path);
    if (!info.isFile) return new Response(null, { status: 403 });
    const range = request.headers.get("range");
    let start = 0; let end = info.size - 1; let status = 200;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!match) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${info.size}` } });
      if (match[1] === "" && match[2] !== "") { const suffix = Number(match[2]); start = Math.max(0, info.size - suffix); }
      else { start = Number(match[1] || 0); end = match[2] ? Number(match[2]) : end; }
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= info.size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${info.size}` } });
      end = Math.min(end, info.size - 1); status = 206;
    }
    const headers = new Headers({ "Accept-Ranges": "bytes", "Content-Length": String(Math.max(0, end - start + 1)), "Cache-Control": "no-store" });
    const origin = request.headers.get("origin");
    if (origin && allowedOrigins.has(origin)) {
      headers.set("Access-Control-Allow-Origin", origin);
      headers.set("Vary", "Origin");
    }
    if (status === 206) headers.set("Content-Range", `bytes ${start}-${end}/${info.size}`);
    if (request.method === "HEAD") return new Response(null, { status, headers });
    if (info.size === 0) return new Response(null, { status, headers });
    return new Response(Readable.toWeb(createReadStream(item.path, { start, end })) as ReadableStream, { status, headers });
  } catch { registry.invalidateStat(item.path); return new Response(null, { status: 404 }); }
}
