import { Send } from "lucide-react";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useToast } from "@/components/toast";
import { errorMessage } from "@/lib/errors";

export const MAX_BODY = 200;

/** Single-line composer: Enter sends, whitespace-only is blocked, text stays on error. */
export function ChatComposer({
  onSend,
  disabled,
}: {
  onSend: (body: string) => Promise<void>;
  disabled?: boolean;
}) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const length = Array.from(text).length;
  const body = text.trim();

  const submit = async () => {
    if (!body || busy.current || disabled) return;
    busy.current = true;
    setSending(true);
    try {
      await onSend(body);
      // Keep anything typed while the message was in flight.
      setText((cur) => (cur.trim() === body ? "" : cur));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      busy.current = false;
      setSending(false);
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter that confirms an IME composition (Telex/VNI) must not send.
    // (Safari reports the confirming Enter with keyCode 229 after composition has ended.)
    if (
      e.key !== "Enter" ||
      e.shiftKey ||
      e.nativeEvent.isComposing ||
      e.nativeEvent.keyCode === 229
    )
      return;
    e.preventDefault();
    void submit();
  };
  return (
    <form onSubmit={onSubmit} className="chat-composer">
      <div className="chat-composer__row">
        <input
          type="text"
          aria-label="Tin nhắn"
          placeholder="Nhập tin nhắn…"
          value={text}
          aria-busy={sending}
          disabled={disabled}
          autoComplete="off"
          // Counted in code points (an emoji is one), like the server.
          onChange={(e) => setText(Array.from(e.target.value).slice(0, MAX_BODY).join(""))}
          onKeyDown={onKeyDown}
          className="chat-composer__input"
        />
        <button
          type="submit"
          aria-label="Gửi"
          disabled={!body || sending || disabled}
          className="chat-composer__send"
        >
          <Send size={16} aria-hidden="true" />
        </button>
      </div>
      <span className="chat-composer__count" aria-live="off">
        {length}/{MAX_BODY}
      </span>
    </form>
  );
}
