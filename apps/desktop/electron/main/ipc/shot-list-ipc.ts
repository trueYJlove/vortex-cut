import {
  parseShotListConfirmInput,
  parseShotListConfirmResponse,
  parseShotListRevisionCreateInput,
  parseShotListRevisionCreateResponse,
  parseShotListRevisionDetail,
  parseShotListRevisionPage,
  parseShotListState,
} from "@aivideo/contracts";
import { asId, asRecord, pageQuery, rendererSafe } from "./shared.js";

const safeShotListResponse = (value: unknown) => rendererSafe(value, { allowKeys: ["visual_direction"] });

type Handler = (_event: unknown, value?: unknown) => Promise<unknown> | unknown;
type Registrar = { handle(channel: string, listener: Handler): void };
type FetchWithUi = (path: string, init?: RequestInit) => Promise<unknown>;

export { rendererSafe } from "./shared.js";

const rendererErrorCodes = new Set([
  "SHOT_LIST_NOT_FOUND", "SHOT_LIST_REVISION_NOT_FOUND", "SHOT_LIST_INVALID",
  "SHOT_LIST_CONFLICT", "SHOT_LIST_CONFIRMATION_CONFLICT",
]);

async function safeInvoke<T>(operation: () => Promise<T>): Promise<T> {
  try { return await operation(); }
  catch (error) {
    const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
    if (typeof code === "string" && rendererErrorCodes.has(code)) throw new Error(code);
    throw new Error("Core request failed");
  }
}

export function registerShotListIpc({ ipc, fetchWithUi }: { ipc: Registrar; fetchWithUi: FetchWithUi }): void {
  const fetchSafe = (path: string, init?: RequestInit) => safeInvoke(() => fetchWithUi(path, init));
  ipc.handle("shot-list:get", async (_event, projectId) =>
    parseShotListState(safeShotListResponse(await fetchSafe(`/api/v1/projects/${asId(projectId, "project_id")}/shot-list`))));

  ipc.handle("shot-list:revisions", async (_event, value) => {
    const input = asRecord(value, ["project_id", "limit", "cursor"], "shot list revision page");
    const projectId = asId(input.project_id, "project_id");
    return parseShotListRevisionPage(safeShotListResponse(await fetchSafe(`/api/v1/projects/${projectId}/shot-list/revisions${pageQuery(input)}`)));
  });

  ipc.handle("shot-list:revision:get", async (_event, revisionId) =>
    parseShotListRevisionDetail(safeShotListResponse(await fetchSafe(`/api/v1/shot-list-revisions/${asId(revisionId, "shot_list_revision_id")}`))));

  ipc.handle("shot-list:revision:create", async (_event, value) => {
    const input = asRecord(value, ["project_id", "revision"], "shot list revision create");
    const projectId = asId(input.project_id, "project_id");
    const revision = parseShotListRevisionCreateInput(input.revision);
    return parseShotListRevisionCreateResponse(safeShotListResponse(await fetchSafe(`/api/v1/projects/${projectId}/shot-list/revisions`, {
      method: "POST", body: JSON.stringify(revision),
    })));
  });

  ipc.handle("shot-list:confirm", async (_event, value) => {
    const input = asRecord(value, ["project_id", "confirmation"], "shot list confirmation");
    const projectId = asId(input.project_id, "project_id");
    const confirmation = parseShotListConfirmInput(input.confirmation);
    return parseShotListConfirmResponse(safeShotListResponse(await fetchSafe(`/api/v1/projects/${projectId}/shot-list/confirm`, {
      method: "POST", body: JSON.stringify(confirmation),
    })));
  });
}
