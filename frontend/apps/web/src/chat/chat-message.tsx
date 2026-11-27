import { timestampDate } from "@bufbuild/protobuf/wkt";
import type { ChatMessage } from "@monarch/api";
import { Flag } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { ChatFrame } from "@/cosmetics/chat-frame";
import { Nameplate } from "@/cosmetics/nameplate";

export function formatTime(m: ChatMessage): string {
  if (!m.createdAt) return "";
  const d = timestampDate(m.createdAt);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** One message. The body is a React text node only: never HTML. */
export function ChatMessageItem({
  message,
  onReport,
}: {
  message: ChatMessage;
  /** Omit for the viewer's own messages and when logged out. */
  onReport?: (m: ChatMessage) => void;
}) {
  const sender = message.sender;
  const name = sender?.displayName ?? "";
  const deleted = !!sender?.deleted;
  return (
    <li className="chat-message">
      <Avatar value={sender?.avatar ?? ""} size={28} />
      <div className="chat-message__main">
        <div className="chat-message__head">
          <Nameplate plateId={message.senderCosmetics?.nameplate} variant="inline">
            {name}
          </Nameplate>
          <time className="chat-message__time">{formatTime(message)}</time>
          {onReport && !deleted ? (
            <button
              type="button"
              className="chat-message__report"
              aria-label={`Báo cáo tin của ${name}`}
              onClick={() => onReport(message)}
            >
              <Flag size={12} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <ChatFrame frameId={message.senderCosmetics?.chatFrame} variant="message">
          {message.body}
        </ChatFrame>
      </div>
    </li>
  );
}
