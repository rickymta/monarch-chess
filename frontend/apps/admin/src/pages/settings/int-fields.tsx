import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { decodeInt, encodeInt, intError } from "./codec";
import type { JsonValue } from "@bufbuild/protobuf";
import { useState } from "react";

export type IntField = { key: string; label: string; min: number };
export type IntState = Record<string, string>;

export function initialInts(
  fields: readonly IntField[],
  values: Record<string, JsonValue>,
): IntState {
  return Object.fromEntries(fields.map((f) => [f.key, decodeInt(values[f.key])]));
}

export function useInts(fields: readonly IntField[], values: Record<string, JsonValue>) {
  return useState<IntState>(() => initialInts(fields, values));
}

/** First error among the fields, prefixed with the field label. */
export function intsError(fields: readonly IntField[], state: IntState): string | undefined {
  for (const f of fields) {
    const e = intError(state[f.key] ?? "", f.min);
    if (e) return `${f.label}: ${e}`;
  }
  return undefined;
}

export function intsEntries(
  fields: readonly IntField[],
  state: IntState,
): Record<string, JsonValue> {
  return Object.fromEntries(fields.map((f) => [f.key, encodeInt(state[f.key] ?? "")]));
}

export function IntFieldGrid({
  fields,
  state,
  onChange,
}: {
  fields: readonly IntField[];
  state: IntState;
  onChange: (next: IntState) => void;
}) {
  return (
    <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
      {fields.map((f) => (
        <div key={f.key}>
          <Label htmlFor={`setting-${f.key}`}>{f.label}</Label>
          <Input
            id={`setting-${f.key}`}
            inputMode="numeric"
            value={state[f.key] ?? ""}
            onChange={(e) => onChange({ ...state, [f.key]: e.target.value })}
          />
        </div>
      ))}
    </div>
  );
}
