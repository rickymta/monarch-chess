import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { resolveChatFrame } from "./chat-frames";
import "./cosmetics.css";

/** Wraps a chat body (`message`) or a lobby speech bubble (`bubble`) in the sender's frame. */
export function ChatFrame({
  frameId,
  variant = "message",
  className,
  children,
}: {
  frameId?: string;
  variant?: "message" | "bubble";
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "chat-frame",
        `chat-frame--${variant}`,
        resolveChatFrame(frameId).className,
        className,
      )}
    >
      {children}
    </div>
  );
}
