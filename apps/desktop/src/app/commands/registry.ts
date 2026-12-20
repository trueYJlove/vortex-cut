import { playbackCommands } from "./playbackCommands.js";
import { renderCommands } from "./renderCommands.js";
import { timelineCommands } from "./timelineCommands.js";
import { uiCommands } from "./uiCommands.js";
import { safeErrorMessage } from "../safeErrors.js";
import type {
  CommandDefinition,
  CommandResult,
  CommandRuntimeContext,
  JsonSchemaObject,
} from "./types.js";

export const allCommandDefinitions: readonly CommandDefinition<any, any>[] = [
  ...timelineCommands,
  ...playbackCommands,
  ...renderCommands,
  ...uiCommands,
];

export const commandRegistryMap = new Map<string, CommandDefinition<any, any>>(
  allCommandDefinitions.map(command => [command.id, command]),
);

export const mcpCandidateCommands = allCommandDefinitions.filter(command => command.mcpExpose);

export interface McpToolDescriptor {
  name: string;
  commandId: string;
  description: string;
  inputSchema: JsonSchemaObject;
}

export function listMcpToolDescriptors(): McpToolDescriptor[] {
  return mcpCandidateCommands.map(command => ({
    name: `vortex_${command.id.replace(/\./g, "_")}`,
    commandId: command.id,
    description: command.description,
    inputSchema: command.inputSchema,
  }));
}

/** 验证入参是否为纯 JSON 可序列化对象（禁止 DOM 节点、函数或合成事件泄漏）。 */
export function isPlainJsonSerializable(value: unknown, seen = new WeakSet<object>()): boolean {
  if (value === null) return true;
  const kind = typeof value;
  if (kind === "string" || kind === "boolean") return true;
  if (kind === "number") return Number.isFinite(value);
  if (kind !== "object") return false;
  if (seen.has(value as object)) return false;
  if (typeof Node !== "undefined" && value instanceof Node) return false;
  if (typeof Event !== "undefined" && value instanceof Event) return false;
  if (Object.getOwnPropertySymbols(value as object).length > 0) return false;
  seen.add(value as object);
  let valid: boolean;
  if (Array.isArray(value)) {
    valid = Array.from(value).every(item => isPlainJsonSerializable(item, seen));
    seen.delete(value);
    return valid;
  }
  const proto = Object.getPrototypeOf(value);
  valid = (proto === Object.prototype || proto === null)
    && Object.values(value as Record<string, unknown>).every(v => isPlainJsonSerializable(v, seen));
  seen.delete(value as object);
  return valid;
}

function matchesPropertySchema(value: unknown, schema: import("./types.js").JsonSchemaProperty): boolean {
  if (value === null) return false;
  switch (schema.type) {
    case "string": if (typeof value !== "string") return false; break;
    case "number": if (typeof value !== "number" || !Number.isFinite(value)) return false; break;
    case "integer": if (typeof value !== "number" || !Number.isSafeInteger(value)) return false; break;
    case "boolean": if (typeof value !== "boolean") return false; break;
    case "array":
      if (!Array.isArray(value)) return false;
      if (schema.minItems !== undefined && value.length < schema.minItems) return false;
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return false;
      if (schema.items && !value.every(item => matchesPropertySchema(item, schema.items!))) return false;
      break;
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) return false;
      const record = value as Record<string, unknown>;
      if (schema.required?.some(key => !Object.prototype.hasOwnProperty.call(record, key))) return false;
      if (schema.additionalProperties === false && Object.keys(record).some(key => !schema.properties?.[key])) return false;
      for (const [key, childSchema] of Object.entries(schema.properties ?? {})) {
        if (Object.prototype.hasOwnProperty.call(record, key) && !matchesPropertySchema(record[key], childSchema)) return false;
      }
      break;
    }
  }
  if ((schema.type === "number" || schema.type === "integer")
    && ((schema.minimum !== undefined && (value as number) < schema.minimum)
      || (schema.maximum !== undefined && (value as number) > schema.maximum))) return false;
  if (schema.enum && !schema.enum.some(item => item === value)) return false;
  return true;
}

export function matchesCommandInputSchema(payload: unknown, schema: JsonSchemaObject): boolean {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  const record = payload as Record<string, unknown>;
  if (schema.required?.some(key => !Object.prototype.hasOwnProperty.call(record, key))) return false;
  if (schema.additionalProperties === false && Object.keys(record).some(key => !schema.properties[key])) return false;
  return Object.entries(schema.properties).every(([key, propertySchema]) =>
    !Object.prototype.hasOwnProperty.call(record, key) || matchesPropertySchema(record[key], propertySchema));
}

export function createEditorCommandDispatcher(getContext: () => CommandRuntimeContext) {
  const disabledReason = (id: string, payload?: Record<string, unknown>): string | undefined => {
    const command = commandRegistryMap.get(id);
    if (!command) return "未知命令";
    try { return command.disabledReason?.(getContext(), payload); }
    catch { return "命令状态暂不可用"; }
  };

  const dispatch = async <TData = Record<string, unknown>>(
    id: string,
    payload: Record<string, unknown> = {},
  ): Promise<CommandResult<TData>> => {
    const command = commandRegistryMap.get(id);
    if (!command) {
      return { ok: false, command: id, code: "COMMAND_NOT_FOUND", message: "未知命令" };
    }
    let serializable = false;
    try { serializable = isPlainJsonSerializable(payload); } catch { /* hostile objects fail closed */ }
    if (!serializable || !matchesCommandInputSchema(payload, command.inputSchema)) {
      return { ok: false, command: id, code: "INVALID_PAYLOAD", message: "命令入参必须是纯 JSON 可序列化数据" };
    }
    try {
      const ctx = getContext();
      const blockedReason = command.disabledReason?.(ctx, payload);
      if (blockedReason) {
        return { ok: false, command: id, code: "COMMAND_DISABLED", message: blockedReason };
      }
      return (await command.execute(ctx, payload)) as CommandResult<TData>;
    } catch (error) {
      return {
        ok: false,
        command: id,
        code: "EXECUTION_FAILED",
        message: safeErrorMessage(error, "命令执行失败"),
      };
    }
  };

  return {
    dispatch,
    disabledReason,
    listMcpTools: listMcpToolDescriptors,
  };
}
