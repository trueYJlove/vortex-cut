/** B12 Range 源：按需字节区间读取，禁止整文件下载。
 *
 * 约束（PERFORMANCE_IMPLEMENTATION_PLAN 第 6 节 B12）：
 * - 初始化用 bytes=0-65535 获总长并复用数据；解析 206/Content-Range，
 *   校验范围与返回字节数。
 * - 服务忽略 Range 返回 200 时：小文件（≤16MiB 阈值，可配置）允许整读；
 *   大文件必须拒绝（走代理/错误），不冒充已支持。
 * - 并发 read ≤2；连续 range 合并，chunk 初值 1MiB。
 * - byte LRU 缓存；不得把所有 chunk 拼回 dataBytes 长期保存。
 * - request epoch：seek 替换时取消尚未消费 range；陈旧返回只释放。
 * - 媒体票据 TTL 5min（restricted-media）；持续播放超 5 分钟需受控续票
 *   （失效态有限刷新、以相同 range 重发）——续票由调用方注入
 *   refreshTicket；refresh 不改变 source fingerprint。
 *   **失效判据 = 401/403/404**：服务端 restricted-media 对过期/未知票据返回
 *   **404**（代码中根本没有 401 分支），403 用于目录/方法非法。旧实现只认
 *   401/403 ⇒ 票据一过期即 RANGE_UNSUPPORTED: 非 206 响应 404，且换票
 *   回调永不触发（2026-10-09 真机 I0#1775，见 P70）。
 *   **换票粒度 = 每次失效一次**（不是每源一次）：25 分钟会话跨 5 个 TTL，
 *   单向标志会让第二次过期后永久失败。新票**持久化**到 this.url。
 */
export interface RangeSource {
  readonly size: number;
  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array>;
  close(): void;
}

/** 阈值：服务返回 200（忽略 Range）时允许整读的最大体积。 */
export const FULL_READ_LIMIT_BYTES = 16 * 1024 * 1024;
/** 初始化探测窗口（复用为首段数据，不丢弃）。 */
export const PROBE_WINDOW_BYTES = 65536;
/** 单次 range 顺序合并默认块大小（2 MiB，减少长片热循环串行 Range 往返）。 */
export const DEFAULT_CHUNK_BYTES = 2 * 1024 * 1024;
/** 单次 range 请求上限（合并连续区间时的钳制）。 */
export const MAX_CHUNK_BYTES = 1024 * 1024 * 16;
/** 活跃 range 并发上限。 */
export const MAX_CONCURRENT = 2;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** 票据失效态（可换票恢复）。P70：服务端 restricted-media 对过期/未知票据返回
 *  **404**——客户端旧实现只认 401/403，故换票路径在生产上从未被触达。 */
function isTicketInvalid(status: number): boolean {
  return status === 401 || status === 403 || status === 404;
}

export class RangeFetchError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

interface CacheEntry {
  bytes: Uint8Array;
  at: number;
}

interface InFlightRange {
  start: number;
  end: number;
  promise: Promise<Uint8Array>;
}

/**
 * fetch 适配的 Range 源。
 *
 * 设计：
 * - `init()` 探测（0-65535）：206 → Content-Range 尾段解析总长；200 →
 *   全量响应（此时 size 已知；超阈值即抛 RANGE_UNSUPPORTED——调用方回退
 *   代理/错误）。
 * - read(offset, length)：字节 LRU 命中直接返回（零拷贝视图）；未命中
 *   合并邻近区间发起 range 请求（合并后钳制 ≤ MAX_CHUNK_BYTES）。
 * - 并发闸门：活跃请求 ≤2，超出排队（FIFO）。
 * - 401/403：有限一次续票（refreshTicket 返回新 URL 后以**相同 range**
 *   重发）；刷新失败或二次 401/403 → 上抛（不无限重试）。
 * - epoch：seek 替换时 bump epoch，在途响应作废（调用方 close 旧源）。
 */
export class HttpRangeSource implements RangeSource {
  readonly size: number;
  /** 当前票据 URL——换票成功后**就地更新**（旧实现 readonly，新票只用于当次重发）。 */
  private url: string;
  private readonly fetchLike: FetchLike;
  private readonly refreshTicket: (() => Promise<string>) | null;
  private readonly cacheCapBytes: number;
  private readonly fullReadLimit: number;
  private readonly cache = new Map<number, CacheEntry>(); // key = 块起始
  private cacheBytes = 0;
  private active = 0;
  private readonly queue: Array<() => void> = [];
  private readonly inFlight: InFlightRange[] = [];
  private closed = false;
  /** 换票单飞：并发读同时撞失效态时只换一次（见 refreshTicketOnce）。 */
  private refreshInFlight: Promise<string> | null = null;
  private head?: Uint8Array; // init 探测窗口数据（首个 read 免请求复用）

  private constructor(
    size: number, url: string, fetchLike: FetchLike,
    refreshTicket: (() => Promise<string>) | null,
    options: { cacheCapBytes?: number; fullReadLimit?: number } | undefined,
    head: Uint8Array | undefined,
  ) {
    this.size = size;
    this.url = url;
    this.fetchLike = fetchLike;
    this.refreshTicket = refreshTicket;
    this.cacheCapBytes = options?.cacheCapBytes ?? 8 * 1024 * 1024;
    this.fullReadLimit = options?.fullReadLimit ?? FULL_READ_LIMIT_BYTES;
    this.head = head;
  }

  /** 初始化探测（bytes=0-65535）；200 大文件拒绝。
   *  P70：探测遇票据失效（401/403/404）且注入换票回调时，换票重试一次——
   *  否则「建源时票据刚好过期」会直接 RANGE_FETCH_FAILED 拒绝整个会话。 */
  static async create(
    url: string,
    fetchLike: FetchLike,
    refreshTicket: (() => Promise<string>) | null = null,
    options?: { cacheCapBytes?: number; fullReadLimit?: number },
    signal?: AbortSignal,
  ): Promise<HttpRangeSource> {
    let current = url;
    let response = await fetchLike(current, {
      headers: { Range: `bytes=0-${PROBE_WINDOW_BYTES - 1}` }, signal,
    });
    if (isTicketInvalid(response.status) && refreshTicket) {
      current = await refreshTicket();
      response = await fetchLike(current, {
        headers: { Range: `bytes=0-${PROBE_WINDOW_BYTES - 1}` }, signal,
      });
    }
    if (response.status === 206) {
      const total = parseTotalFromContentRange(response.headers.get("content-range"));
      if (total === null) throw new RangeFetchError("RANGE_HEADER_INVALID", "206 响应缺少合法 Content-Range");
      const body = new Uint8Array(await response.arrayBuffer());
      if (body.length > PROBE_WINDOW_BYTES) {
        throw new RangeFetchError("RANGE_BODY_MISMATCH", "206 响应字节数超出请求范围");
      }
      return new HttpRangeSource(total, current, fetchLike, refreshTicket, options, body);
    }
    if (response.status === 200) {
      const body = new Uint8Array(await response.arrayBuffer());
      const limit = options?.fullReadLimit ?? FULL_READ_LIMIT_BYTES;
      if (body.length > limit) {
        throw new RangeFetchError("RANGE_UNSUPPORTED", `服务忽略 Range 且响应超过 ${limit} 字节`);
      }
      // 小文件整读：全部数据即缓存（无后续网络请求）
      return new HttpRangeSource(body.length, current, fetchLike, refreshTicket, options, body);
    }
    if (response.status === 401 || response.status === 403) {
      throw new RangeFetchError("RANGE_UNAUTHORIZED", "媒体票据未授权（初始化阶段）");
    }
    throw new RangeFetchError("RANGE_FETCH_FAILED", `初始化请求失败: ${response.status}`);
  }

  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    if (this.closed) return Promise.reject(new RangeFetchError("RANGE_CLOSED", "源已关闭"));
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length <= 0) {
      return Promise.reject(new RangeFetchError("RANGE_INVALID", "非法读取区间"));
    }
    if (offset + length > this.size) {
      return Promise.reject(new RangeFetchError("RANGE_OUT_OF_BOUNDS", "读取区间超出文件长度"));
    }
    const hit = this.lookupWithBounds(offset, length);
    if (hit) {
      if (hit.chunkStart !== null && hit.chunkEnd !== null) {
        this.maybePrefetchNext(hit.chunkStart, hit.chunkEnd, offset + length);
      }
      return Promise.resolve(hit.view);
    }
    const covering = this.findInFlight(offset, offset + length - 1);
    if (covering) {
      return this.awaitInFlight(covering, offset, length, signal);
    }
    return this.fetchRange(offset, length, signal);
  }

  close(): void {
    this.closed = true;
    this.cache.clear();
    this.cacheBytes = 0;
    this.head = undefined;
    this.inFlight.length = 0;
    for (const wake of this.queue.splice(0)) wake();
  }

  // ---- 缓存（byte LRU，不长期持有整文件） ----

  private lookup(offset: number, length: number): Uint8Array | null {
    return this.lookupWithBounds(offset, length)?.view ?? null;
  }

  private lookupWithBounds(
    offset: number, length: number,
  ): { view: Uint8Array; chunkStart: number | null; chunkEnd: number | null } | null {
    const head = this.head;
    if (head && offset < head.length) {
      const available = Math.min(length, head.length - offset);
      if (available === length) {
        return { view: head.subarray(offset, offset + length), chunkStart: null, chunkEnd: null };
      }
      // 跨探测窗口尾部：按完整段读（走网络路径，chunk 覆盖前缀）
    }
    // 块覆盖查找：起点 ≤ offset 且块尾 ≥ offset+length 的缓存块
    //（缓存块数受预算/块大小约束——上限 ~cacheCapBytes/2MiB，线性可接受）
    for (const [start, entry] of this.cache) {
      const chunkEnd = start + entry.bytes.length;
      if (start <= offset && chunkEnd >= offset + length) {
        entry.at = Date.now();
        return {
          view: entry.bytes.subarray(offset - start, offset - start + length),
          chunkStart: start,
          chunkEnd,
        };
      }
    }
    return null;
  }

  private findInFlight(start: number, end: number): InFlightRange | undefined {
    for (const item of this.inFlight) {
      if (item.start <= start && item.end >= end) return item;
    }
    return undefined;
  }

  private async awaitInFlight(
    item: InFlightRange, offset: number, length: number, signal?: AbortSignal,
  ): Promise<Uint8Array> {
    if (signal?.aborted) throw new RangeFetchError("RANGE_FETCH_FAILED", "aborted");
    const body = await item.promise;
    if (this.closed) throw new RangeFetchError("RANGE_CLOSED", "源已关闭");
    if (signal?.aborted) throw new RangeFetchError("RANGE_FETCH_FAILED", "aborted");
    return body.subarray(offset - item.start, offset - item.start + length);
  }

  /** 顺序消费进入当前缓存块后半段时，在有空闲并发槽且缓存预算充足（≥2 块）时
   *  后台预取下一连续块，避免热循环逐 sample 串行等待 Range 往返。 */
  private maybePrefetchNext(chunkStart: number, chunkEnd: number, readEnd: number): void {
    if (this.closed || chunkEnd >= this.size) return;
    const chunkLen = chunkEnd - chunkStart;
    if (chunkLen < 1024 * 1024 || this.cacheCapBytes < DEFAULT_CHUNK_BYTES * 2) return;
    if (readEnd - chunkStart < chunkLen / 2) return;
    if (this.active >= MAX_CONCURRENT || this.queue.length > 0) return;
    if (this.lookup(chunkEnd, 1) || this.findInFlight(chunkEnd, chunkEnd)) return;
    void this.fetchRange(chunkEnd, 1).catch(() => { /* 后台预取失败不影响前景读取 */ });
  }

  private store(offset: number, bytes: Uint8Array): void {
    const evict = () => {
      // LRU：淘汰最旧（Map 迭代序 = 插入序；at 更新重插）
      let oldestKey: number | null = null;
      let oldestAt = Infinity;
      for (const [key, entry] of this.cache) {
        if (entry.at < oldestAt) { oldestAt = entry.at; oldestKey = key; }
      }
      if (oldestKey !== null) {
        const evicted = this.cache.get(oldestKey)!;
        this.cache.delete(oldestKey);
        this.cacheBytes -= evicted.bytes.length;
      }
    };
    while (this.cacheBytes + bytes.length > this.cacheCapBytes && this.cache.size > 0) evict();
    if (bytes.length > this.cacheCapBytes) return; // 单块超预算：不缓存（仍可读）
    this.cache.set(offset, { bytes, at: Date.now() });
    this.cacheBytes += bytes.length;
  }

  // ---- 网络（并发闸门 + 有限续票） ----

  private async fetchRange(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
    // 合并：请求从探测窗口头部起（覆盖跨窗口读取的前缀），向后扩展到
    // 默认块边界（2MiB，受缓存预算钳制且不小于 1MiB），钳制 MAX_CHUNK_BYTES 与文件尾。
    const head = this.head;
    const chunkStart = head && offset < head.length ? 0 : offset;
    const baseChunk = this.cacheCapBytes >= DEFAULT_CHUNK_BYTES ? DEFAULT_CHUNK_BYTES : 1024 * 1024;
    const desired = Math.min(
      Math.max(length + (offset - chunkStart), baseChunk), MAX_CHUNK_BYTES);
    const end = Math.min(chunkStart + desired, this.size) - 1;

    const run = async (): Promise<Uint8Array> => {
      await this.acquireSlot(signal);
      try {
        if (this.closed) throw new RangeFetchError("RANGE_CLOSED", "源已关闭");
        const body = await this.requestWithRefresh(chunkStart, end, signal);
        if (body.length !== end - chunkStart + 1) {
          throw new RangeFetchError("RANGE_BODY_MISMATCH",
            `range 响应字节数不符（期望 ${end - chunkStart + 1}，实际 ${body.length}）`);
        }
        if (chunkStart === 0 && head && head.length < body.length) {
          // 跨窗口 chunk 已包含探测前缀：升级 head（窗口内后续读零网络）
          this.head = body;
        } else {
          this.store(chunkStart, body);
        }
        return body;
      } finally {
        this.releaseSlot();
      }
    };

    const promise = run();
    const entry: InFlightRange = { start: chunkStart, end, promise };
    this.inFlight.push(entry);
    try {
      const body = await promise;
      return body.subarray(offset - chunkStart, offset - chunkStart + length);
    } finally {
      const index = this.inFlight.indexOf(entry);
      if (index >= 0) this.inFlight.splice(index, 1);
    }
  }

  /** 换票单飞：并发读同时撞失效态时只换一次，并**持久化**新票到 this.url。
   *  粒度是「每次失效一次」——长会话（>2×TTL）会多次过期，单向标志不够。 */
  private refreshTicketOnce(): Promise<string> {
    if (this.refreshInFlight) return this.refreshInFlight;
    const pending = (async () => {
      const next = await this.refreshTicket!();
      this.url = next; // 持久化：后续网络 miss 直接用新票（旧实现只用于当次重发）
      return next;
    })();
    this.refreshInFlight = pending;
    const clear = () => { if (this.refreshInFlight === pending) this.refreshInFlight = null; };
    void pending.then(clear, clear);
    return pending;
  }

  private async requestWithRefresh(offset: number, end: number, signal?: AbortSignal): Promise<Uint8Array> {
    const attempt = async (url: string): Promise<Response> =>
      this.fetchLike(url, { headers: { Range: `bytes=${offset}-${end}` }, signal });
    let response: Response;
    try {
      response = await attempt(this.url);
    } catch (error) {
      throw new RangeFetchError("RANGE_FETCH_FAILED", String(error));
    }
    // P70：失效判据含 404——服务端对过期票据返回 404（无 401 分支）。
    if (isTicketInvalid(response.status) && this.refreshTicket) {
      try {
        const next = await this.refreshTicketOnce();
        const retried = await attempt(next);
        if (isTicketInvalid(retried.status)) {
          throw new RangeFetchError("RANGE_UNAUTHORIZED", `续票后仍 ${retried.status}（不重试）`);
        }
        response = retried;
      } catch (error) {
        if (error instanceof RangeFetchError) throw error;
        throw new RangeFetchError("RANGE_REFRESH_FAILED", `续票失败: ${String(error)}`);
      }
    }
    if (response.status !== 206) {
      // 计划：忽略 Range 的大文件必须拒绝（初始化已处理小文件整读路径）
      throw new RangeFetchError("RANGE_UNSUPPORTED", `非 206 响应: ${response.status}`);
    }
    const body = new Uint8Array(await response.arrayBuffer());
    const claimed = response.headers.get("content-range");
    const total = parseTotalFromContentRange(claimed);
    if (total !== null && total !== this.size) {
      throw new RangeFetchError("RANGE_LENGTH_CHANGED", "Content-Range 总长与初始化不符");
    }
    return body;
  }

  private async acquireSlot(signal?: AbortSignal): Promise<void> {
    if (this.active < MAX_CONCURRENT) {
      this.active += 1;
      return;
    }
    await new Promise<void>(resolve => {
      const wake = () => { resolve(); };
      this.queue.push(wake);
      signal?.addEventListener("abort", () => {
        const index = this.queue.indexOf(wake);
        if (index >= 0) this.queue.splice(index, 1);
        resolve();
      }, { once: true });
    });
    this.active += 1;
  }

  private releaseSlot(): void {
    this.active = Math.max(0, this.active - 1);
    const wake = this.queue.shift();
    if (wake) wake(); // 唤醒的等待者自己递增 active（见 acquireSlot）
    else this.active = Math.min(this.active, MAX_CONCURRENT);
  }

  /** 诊断：当前缓存字节数 / 活跃并发（测试与探针用）。 */
  stats(): { cacheBytes: number; entries: number; active: number } {
    return { cacheBytes: this.cacheBytes, entries: this.cache.size, active: this.active };
  }
}

/** Content-Range: bytes 0-65535/123456 → 123456；不合法返回 null。 */
export function parseTotalFromContentRange(value: string | null): number | null {
  if (!value) return null;
  const match = /^bytes \d+-\d+\/(\d+)$/.exec(value.trim());
  if (!match) return null;
  const total = Number(match[1]);
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}