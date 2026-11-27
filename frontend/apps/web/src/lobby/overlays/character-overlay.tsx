import { ChatFrame } from "@/cosmetics/chat-frame";
import { Nameplate } from "@/cosmetics/nameplate";
import { useBubble } from "./use-bubble";
import "./overlays.css";

/**
 * Anchor contract: the PARENT element is positioned by the hall's `onOverlay` every frame at
 * the character's head (this component's own box is centred on that point, bubble above, nameplate
 * below). It adds no positioning relative to the world, so any future remote-player overlay can
 * reuse it with another `userId`.
 */
export function CharacterOverlay({
  userId,
  name,
  nameplateId,
  chatFrameId,
}: {
  userId: string;
  name: string;
  nameplateId?: string;
  chatFrameId?: string;
}) {
  const bubble = useBubble(userId);
  return (
    <div className="character-overlay">
      {bubble ? (
        <div className="character-overlay__bubble" role="status">
          <ChatFrame frameId={bubble.chatFrame || chatFrameId} variant="bubble">
            {bubble.text}
          </ChatFrame>
          <span className="character-overlay__tail" aria-hidden="true" />
        </div>
      ) : null}
      <Nameplate plateId={nameplateId} variant="floating">
        {name}
      </Nameplate>
    </div>
  );
}
