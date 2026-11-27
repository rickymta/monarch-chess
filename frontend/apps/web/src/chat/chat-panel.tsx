import type { ChatMessage } from "@monarch/api";
import { Link } from "@tanstack/react-router";
import { ChevronDown, ChevronUp, MessageCircle } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useMe } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { ReportDialog } from "@/report/report-dialog";
import { ChatComposer } from "./chat-composer";
import { ChatMessageItem } from "./chat-message";
import { isNearBottom, newAfter } from "./scroll";
import { useChatChannel } from "./use-chat-channel";
import "./chat.css";

type Props = {
  /** "global" or `game:<id>`. */
  channel: string;
  title: string;
  /** Idle (no history, no subscription) while false. */
  enabled?: boolean;
  /** Replaces the composer (and the guest login link) with a note, e.g. for spectators. */
  notice?: string;
  /** Game id attached to reports made from this panel. */
  gameId?: string;
  emptyText?: string;
  /** Uncontrolled initial state. */
  defaultCollapsed?: boolean;
  /** Controlled state (the lobby remembers it). */
  collapsed?: boolean;
  onCollapsedChange?: (collapsed: boolean) => void;
  onMessage?: (m: ChatMessage) => void;
  className?: string;
};

export function ChatPanel({
  channel,
  title,
  enabled,
  notice,
  gameId,
  emptyText = "Chưa có tin nhắn nào.",
  defaultCollapsed = false,
  collapsed: collapsedProp,
  onCollapsedChange,
  onMessage,
  className,
}: Props) {
  const { me, isGuest } = useMe();
  const chat = useChatChannel(channel, { enabled, onMessage });
  const [inner, setInner] = useState(defaultCollapsed);
  const collapsed = collapsedProp ?? inner;
  const toggle = () => {
    const next = !collapsed;
    setInner(next);
    onCollapsedChange?.(next);
  };

  const listRef = useRef<HTMLUListElement>(null);
  const atBottom = useRef(true);
  const lastId = useRef<string>(undefined);
  const [unseen, setUnseen] = useState(0);
  const [report, setReport] = useState<ChatMessage>();

  const scrollToBottom = useCallback(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    atBottom.current = true;
    setUnseen(0);
  }, []);

  // New messages: follow them when the reader is at the bottom, otherwise count them.
  const ids = chat.messages.map((m) => m.id);
  const wasCollapsed = useRef(collapsed);
  useLayoutEffect(() => {
    const added = newAfter(ids, lastId.current);
    lastId.current = ids.at(-1);
    if (collapsed) {
      wasCollapsed.current = true;
      // Count what arrives while collapsed, for the badge on the header.
      if (added > 0) setUnseen((n) => n + added);
      return;
    }
    if (wasCollapsed.current) {
      // Just expanded: show the newest messages, whatever the old scroll position was.
      wasCollapsed.current = false;
      atBottom.current = true;
      setUnseen(0);
    }
    if (atBottom.current) {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    } else if (added > 0) {
      setUnseen((n) => n + added);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids.join(","), collapsed]);

  const onScroll = () => {
    const el = listRef.current;
    if (!el) return;
    atBottom.current = isNearBottom(el);
    if (atBottom.current) setUnseen(0);
  };

  const send = async (body: string) => {
    await chat.send(body);
    atBottom.current = true; // only once it went through
  };

  const body = collapsed ? null : (
    <>
      <div className="chat-panel__body">
        {chat.error && chat.messages.length === 0 ? (
          <p className="chat-panel__empty">Không tải được tin nhắn. Hãy thử lại sau.</p>
        ) : chat.messages.length === 0 && !chat.isLoading ? (
          <p className="chat-panel__empty">{emptyText}</p>
        ) : (
          <ul ref={listRef} className="chat-panel__list" onScroll={onScroll} aria-label={title}>
            {chat.messages.map((m) => (
              <ChatMessageItem
                key={m.id}
                message={m}
                onReport={me && m.sender && m.sender.id !== me.user?.id ? setReport : undefined}
              />
            ))}
          </ul>
        )}
        {unseen > 0 ? (
          <button type="button" className="chat-panel__pill" onClick={scrollToBottom}>
            {unseen} tin mới
          </button>
        ) : null}
      </div>
      {notice ? (
        <p className="chat-panel__notice">{notice}</p>
      ) : me ? (
        <ChatComposer onSend={send} />
      ) : isGuest ? (
        <p className="chat-panel__notice">
          <Link to="/dang-nhap" search={{}} className="text-primary underline">
            Đăng nhập để chat
          </Link>
        </p>
      ) : null}
    </>
  );

  return (
    <section className={cn("chat-panel", className)} aria-label={title}>
      {/* The whole header is a big tap target; the toggle button stays the keyboard/AT control. */}
      <div
        className="chat-panel__header"
        onClick={(e) => {
          if (!(e.target as Element).closest("button")) toggle();
        }}
      >
        <MessageCircle size={16} aria-hidden="true" />
        <h2 className="chat-panel__title">{title}</h2>
        <button
          type="button"
          className="chat-panel__toggle"
          aria-expanded={!collapsed}
          data-escape-passthrough=""
          aria-label={
            collapsed ? `Mở ${title}${unseen > 0 ? `, ${unseen} tin mới` : ""}` : `Thu gọn ${title}`
          }
          onClick={toggle}
        >
          {collapsed && unseen > 0 ? (
            <span className="chat-panel__badge" aria-hidden="true">
              {unseen > 99 ? "99+" : unseen}
            </span>
          ) : null}
          {collapsed ? (
            <ChevronUp size={16} aria-hidden="true" />
          ) : (
            <ChevronDown size={16} aria-hidden="true" />
          )}
        </button>
      </div>
      {body}
      {report?.sender
        ? // Out of the (possibly fixed, stacked) panel, so nothing can cover it.
          createPortal(
            <ReportDialog
              open
              onClose={() => setReport(undefined)}
              target={report.sender}
              gameId={gameId}
              chatMessageId={report.id}
              quote={report.body}
            />,
            document.body,
          )
        : null}
    </section>
  );
}
