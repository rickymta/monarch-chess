import type { ChatMessage } from "@monarch/api";
import { useCallback, useState } from "react";
import { ChatPanel } from "@/chat/chat-panel";
import { useGuestRealtime } from "@/realtime/realtime-provider";
import { lobbyBubbles } from "../overlays/bubbles";
import "./lobby-chat.css";

const STORAGE_KEY = "monarch.lobbyChat.collapsed";

function initialCollapsed(): boolean {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "1") return true;
    if (stored === "0") return false;
  } catch {
    // Storage may be blocked: fall back to the screen size.
  }
  return typeof window.matchMedia === "function" && window.matchMedia("(max-width: 767px)").matches;
}

/**
 * Global chat in the lobby, bottom left (the zone panel lives on the right). Collapsed by
 * default on narrow screens; the choice is remembered. While a zone is open, phones hide it
 * (`inZone`): the zone's sheet and dialog use the space above the dock. Every live or sent message also feeds
 * the speech-bubble store of its sender.
 */
export function LobbyChat({ inZone = false }: { inZone?: boolean }) {
  // Guests read the global chat live too, so they need a socket.
  useGuestRealtime(true);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const onCollapsedChange = useCallback((next: boolean) => {
    setCollapsed(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Not remembered; the panel still works.
    }
  }, []);
  const onMessage = useCallback((m: ChatMessage) => {
    if (m.sender && !m.sender.deleted)
      lobbyBubbles.push(m.sender.id, m.body, Date.now(), m.senderCosmetics?.chatFrame);
  }, []);
  return (
    <ChatPanel
      channel="global"
      title="Chat sảnh"
      className={inZone ? "lobby-chat lobby-chat--in-zone" : "lobby-chat"}
      collapsed={collapsed}
      onCollapsedChange={onCollapsedChange}
      onMessage={onMessage}
      emptyText="Chưa ai nói gì. Hãy chào mọi người!"
    />
  );
}
