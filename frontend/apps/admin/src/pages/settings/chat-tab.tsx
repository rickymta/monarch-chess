import type { JsonValue } from "@bufbuild/protobuf";
import { useState } from "react";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  bannedWordsError,
  decodeBannedWords,
  encodeBannedWords,
  MAX_BANNED_WORDS,
  MAX_BANNED_WORD_LENGTH,
} from "./codec";
import { IntFieldGrid, intsEntries, intsError, useInts, type IntField } from "./int-fields";
import { SaveBar } from "./use-save-settings";

const RETENTION_FIELDS: IntField[] = [
  { key: "chat_global_retention_days", label: "Giữ chat sảnh (ngày)", min: 1 },
  { key: "chat_game_retention_days", label: "Giữ chat trong ván (ngày)", min: 1 },
];

/** Defaults used when the server has no value for a key yet. */
const DEFAULTS: Record<string, JsonValue> = {
  chat_global_retention_days: 30,
  chat_game_retention_days: 180,
};

/** Banned words (one per line) and retention days of the chat. */
export function ChatTab({ values }: { values: Record<string, JsonValue> }) {
  const [ints, setInts] = useInts(RETENTION_FIELDS, { ...DEFAULTS, ...values });
  const [text, setText] = useState(() => decodeBannedWords(values.chat_banned_words));
  const words = encodeBannedWords(text);

  return (
    <div>
      <div className="mb-6 max-w-xl">
        <Label htmlFor="setting-chat_banned_words">Từ cấm (mỗi dòng một từ)</Label>
        <Textarea
          id="setting-chat_banned_words"
          rows={10}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <p className="mt-1 text-xs text-muted-foreground">
          Tối đa {MAX_BANNED_WORDS} từ, mỗi từ tối đa {MAX_BANNED_WORD_LENGTH} ký tự. Dòng trống và
          từ trùng sẽ bị bỏ khi lưu.
        </p>
      </div>
      <IntFieldGrid fields={RETENTION_FIELDS} state={ints} onChange={setInts} />
      <SaveBar
        entries={{ chat_banned_words: words, ...intsEntries(RETENTION_FIELDS, ints) }}
        error={bannedWordsError(words) ?? intsError(RETENTION_FIELDS, ints)}
      />
    </div>
  );
}
