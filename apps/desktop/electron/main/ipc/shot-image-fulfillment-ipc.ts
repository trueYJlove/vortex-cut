import {
  parseShotRequirementImageAdoptInput,
  parseShotRequirementImageAdoptResponse,
  parseShotRequirementImageAdoptionPage,
  parseShotRequirementImageFulfillmentCreateInput,
  parseShotRequirementImageFulfillmentCreateResponse,
  parseShotRequirementImageFulfillmentPreparedPreview,
  parseShotRequirementImageFulfillmentPrepareInput,
  parseShotRequirementImageFulfillmentState,
  parseShotRequirementImageGenerationLinkPage,
} from "@aivideo/contracts";
import { asId, asRecord, pageQuery, rendererSafe } from "./shared.js";

type Handler = (_event: unknown, value?: unknown) => Promise<unknown> | unknown;
type Registrar = { handle(channel: string, listener: Handler): void };
type FetchWithUi = (path: string, init?: RequestInit) => Promise<unknown>;

const rendererErrorCodes = new Set([
  "SHOT_REQUIREMENT_NOT_FOUND",
  "SHOT_REQUIREMENT_REVISION_CONFLICT",
  "SHOT_REQUIREMENT_IMAGE_INELIGIBLE",
  "SHOT_REQUIREMENT_IMAGE_CONFIRMATION_INVALID",
  "SHOT_REQUIREMENT_IMAGE_ADOPTION_INVALID",
  "SHOT_REQUIREMENT_IMAGE_ADOPTION_CONFLICT",
]);

export { rendererSafe } from "./shared.js";

async function safeInvoke<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    const code = error && typeof error === "object"
      ? (error as { code?: unknown }).code
      : undefined;
    if (typeof code === "string" && rendererErrorCodes.has(code)) throw new Error(code);
    throw new Error("Core request failed");
  }
}

function basePath(input: Record<string, unknown>): string {
  const projectId = asId(input.project_id, "project_id");
  const requirementId = asId(input.requirement_id, "requirement_id");
  return `/api/v1/projects/${projectId}/shot-requirements/${requirementId}/image-fulfillment`;
}

export function registerShotImageFulfillmentIpc({
  ipc,
  fetchWithUi,
}: {
  ipc: Registrar;
  fetchWithUi: FetchWithUi;
}): void {
  const fetchSafe = (path: string, init?: RequestInit) =>
    safeInvoke(() => fetchWithUi(path, init));

  ipc.handle("shot-requirement-image-fulfillment:get", async (_event, value) => {
    const input = asRecord(value, ["project_id", "requirement_id"], "fulfillment get");
    return parseShotRequirementImageFulfillmentState(
      rendererSafe(await fetchSafe(basePath(input))),
    );
  });
  ipc.handle("shot-requirement-image-fulfillment:list-links", async (_event, value) => {
    const input = asRecord(
      value,
      ["project_id", "requirement_id", "limit", "cursor"],
      "fulfillment link page",
    );
    return parseShotRequirementImageGenerationLinkPage(
      rendererSafe(await fetchSafe(`${basePath(input)}/links${pageQuery(input)}`)),
    );
  });
  ipc.handle("shot-requirement-image-fulfillment:list-adoptions", async (_event, value) => {
    const input = asRecord(
      value,
      ["project_id", "requirement_id", "limit", "cursor"],
      "fulfillment adoption page",
    );
    return parseShotRequirementImageAdoptionPage(
      rendererSafe(await fetchSafe(`${basePath(input)}/adoptions${pageQuery(input)}`)),
    );
  });
  ipc.handle("shot-requirement-image-fulfillment:prepare", async (_event, value) => {
    const input = asRecord(
      value,
      ["project_id", "requirement_id", "request"],
      "fulfillment prepare",
    );
    const request = parseShotRequirementImageFulfillmentPrepareInput(input.request);
    return parseShotRequirementImageFulfillmentPreparedPreview(
      rendererSafe(await fetchSafe(`${basePath(input)}/prepare`, {
        method: "POST",
        body: JSON.stringify(request),
      })),
    );
  });
  ipc.handle("shot-requirement-image-fulfillment:create", async (_event, value) => {
    const input = asRecord(
      value,
      ["project_id", "requirement_id", "request"],
      "fulfillment create",
    );
    const request = parseShotRequirementImageFulfillmentCreateInput(input.request);
    return parseShotRequirementImageFulfillmentCreateResponse(
      rendererSafe(await fetchSafe(`${basePath(input)}/create`, {
        method: "POST",
        body: JSON.stringify(request),
      }), { allowKeys: ["request"] }),
    );
  });
  ipc.handle("shot-requirement-image-fulfillment:adopt", async (_event, value) => {
    const input = asRecord(
      value,
      ["project_id", "requirement_id", "request"],
      "fulfillment adopt",
    );
    const request = parseShotRequirementImageAdoptInput(input.request);
    return parseShotRequirementImageAdoptResponse(
      rendererSafe(await fetchSafe(`${basePath(input)}/adopt`, {
        method: "POST",
        body: JSON.stringify(request),
      })),
    );
  });
}
