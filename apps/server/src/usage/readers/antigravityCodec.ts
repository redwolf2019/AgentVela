import { totalTokens, type UsageRecord } from "../usageRecord.ts";
type FieldValue = number | bigint | Uint8Array;
type Fields = Map<number, FieldValue[]>;
const MAX_MODEL_NAMES = 1024;
const MAX_MODEL_NAME_LENGTH = 256;

function fields(bytes: Uint8Array): Fields {
  let offset = 0;
  let count = 0;
  const result: Fields = new Map();
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const byte = bytes[offset++];
      if (byte === undefined || (shift === 63n && byte > 1)) {
        throw new Error("Invalid Antigravity protobuf varint");
      }
      value |= BigInt(byte & 127) << shift;
      if (byte < 128) {
        return value > BigInt(Number.MAX_SAFE_INTEGER) ? value : Number(value);
      }
    }
    throw new Error("Invalid Antigravity protobuf varint");
  };
  while (offset < bytes.length) {
    if (++count > 100_000) throw new Error("Antigravity metadata has too many fields");
    const tag = varint();
    if (typeof tag !== "number") throw new Error("Invalid protobuf field");
    const number = Math.floor(tag / 8);
    const wire = tag % 8;
    if (number === 0) throw new Error("Invalid protobuf field");
    let value: FieldValue;
    if (wire === 0) {
      value = varint();
    } else if (wire === 1 || wire === 5 || wire === 2) {
      const length = wire === 2 ? varint() : wire === 1 ? 8 : 4;
      if (typeof length !== "number") throw new Error("Invalid protobuf field length");
      if (length > bytes.length - offset) throw new Error("Truncated protobuf field");
      value = bytes.subarray(offset, offset + length);
      offset += length;
      if (wire !== 2) continue;
    } else {
      throw new Error("Unsupported protobuf wire type");
    }
    const entries = result.get(number) ?? [];
    entries.push(value);
    result.set(number, entries);
  }
  return result;
}

const numberAt = (value: Fields, key: number) => {
  const entry = value.get(key)?.[0];
  if (typeof entry === "bigint") throw new Error("Antigravity counter exceeds the numeric range");
  return typeof entry === "number" ? entry : 0;
};
const bytesAt = (value: Fields, key: number) => {
  const entry = value.get(key)?.[0];
  return entry instanceof Uint8Array ? entry : undefined;
};
const nested = (value: Fields, key: number) => {
  const bytes = bytesAt(value, key);
  return bytes === undefined ? new Map<number, FieldValue[]>() : fields(bytes);
};
const textAt = (value: Fields, key: number) => {
  const bytes = bytesAt(value, key);
  return bytes === undefined ? "" : new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
};
const timestamp = (value: Fields) => {
  const seconds = numberAt(value, 1);
  return seconds > 0 ? seconds * 1000 + Math.floor(numberAt(value, 2) / 1_000_000) : null;
};

function modelName(name: string): string {
  if (name) {
    const normalized = name
      .toLowerCase()
      .replace(/\s*\(([^)]*)\)\s*$/, "-$1")
      .replace(/\s+/g, "-");
    if (normalized.startsWith("claude-")) {
      return normalized
        .replace(/^claude-(\d+(?:\.\d+)?)-(sonnet|opus|haiku)/, "claude-$2-$1")
        .replaceAll(".", "-");
    }
    return normalized;
  }
  return "";
}

function isConcreteModel(model: string): boolean {
  return (
    /^(?:gemini-\d|claude-(?:sonnet|opus|haiku)-\d|gpt-)/.test(model) &&
    !/^gemini-3-flash-(?:agent(?:-[ab])?|[ab])$/.test(model)
  );
}

interface Metadata {
  model: string;
  modelId: number;
  timestampMs: number | null;
  usages: Fields[];
}

function rememberModel(models: Map<number, string | null>, entry: Metadata) {
  if (
    !entry.modelId ||
    !entry.model ||
    entry.model.length > MAX_MODEL_NAME_LENGTH ||
    (models.size >= MAX_MODEL_NAMES && !models.has(entry.modelId))
  )
    return;
  const previous = models.get(entry.modelId);
  models.set(
    entry.modelId,
    previous === undefined || previous === entry.model ? entry.model : null,
  );
}

function metadata(bytes: Uint8Array, step: boolean): Metadata {
  const root = fields(bytes);
  if (!step && bytesAt(root, 1) === undefined) {
    throw new Error("Missing Antigravity generation metadata");
  }
  const data = step ? root : nested(root, 1);
  const model = step ? nested(data, 24) : data;
  const usage = bytesAt(data, step ? 9 : 4);
  const primaryUsage = usage === undefined ? undefined : fields(usage.slice());
  const usages = primaryUsage === undefined ? [] : [primaryUsage];
  for (const retry of data.get(step ? 28 : 17) ?? []) {
    if (!(retry instanceof Uint8Array)) throw new Error("Invalid retry metadata");
    const retryUsage = bytesAt(fields(retry), 2);
    if (retryUsage !== undefined) usages.push(fields(retryUsage.slice()));
  }
  const names = [textAt(model, step ? 12 : 19), textAt(model, step ? 8 : 21)].map(modelName);
  return {
    model:
      names.find(isConcreteModel) ?? names.find((name) => name && !/^model[_-]/.test(name)) ?? "",
    modelId:
      numberAt(model, step ? 1 : 3) || (primaryUsage === undefined ? 0 : numberAt(primaryUsage, 1)),
    timestampMs: step
      ? (timestamp(nested(data, 8)) ?? timestamp(nested(data, 1)))
      : timestamp(nested(nested(data, 9), 4)),
    usages,
  };
}

export function parseAntigravityMetadata(
  bytes: Uint8Array,
  step: boolean,
  sessionId: string,
  models?: Map<number, string | null>,
): readonly UsageRecord[] {
  const entry = metadata(bytes, step);
  if (!step && models !== undefined) rememberModel(models, entry);
  return entry.usages.flatMap((usage) => {
    const modelId = numberAt(usage, 1) || entry.modelId;
    const model =
      (modelId === 0 || modelId === entry.modelId ? entry.model : "") ||
      (step ? models?.get(modelId) : "") ||
      (modelId ? `antigravity-model-${modelId}` : "antigravity-unknown");
    const outputTokens = Math.max(numberAt(usage, 3), numberAt(usage, 9) + numberAt(usage, 10));
    const totals = {
      uncachedInputTokens: numberAt(usage, 2),
      cachedInputTokens: numberAt(usage, 5),
      cacheCreationTokens: numberAt(usage, 4),
      outputTokens,
      reasoningTokens: Math.min(outputTokens, numberAt(usage, 9)),
    };
    if (totalTokens(totals) === 0) return [];
    const aliases = [11, 12, 7].flatMap((field) => {
      const id = textAt(usage, field);
      return id ? [`antigravity:${field}:${id}`] : [];
    });
    return [
      {
        provider: "antigravity",
        timestampMs: entry.timestampMs,
        model,
        sessionId,
        totals,
        speed: "standard" as const,
        dedupeKey: aliases[0] ?? null,
        ...(aliases.length ? { aliases } : {}),
      },
    ];
  });
}
