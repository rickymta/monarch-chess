import { Color, GameStatus, type Game } from "@monarch/api";
import { ChatPanel } from "@/chat/chat-panel";
import { useMe } from "@/lib/auth";
import { myColorIn } from "./permissions";
import "./game-chat.css";

/**
 * Chat of one game, in the room's right column. Players can read and send (the server decides
 * whether sending is still allowed after the game ends); spectators only read the players'
 * messages while the game is active.
 */
export function GameChat({ game, spectator }: { game: Game; spectator: boolean }) {
  const { me } = useMe();
  const seated = !!me && myColorIn(game, me.user?.id ?? "") !== Color.UNSPECIFIED;
  const active = game.status === GameStatus.ACTIVE;
  if (game.status === GameStatus.WAITING) return null;
  if (spectator ? !active : !seated) return null;
  return (
    <ChatPanel
      channel={`game:${game.id}`}
      title="Chat ván"
      gameId={game.id}
      className="game-chat"
      notice={spectator ? "Khán giả chỉ xem tin của người chơi" : undefined}
      emptyText="Chưa có tin nhắn. Gõ “gg” khi kết thúc nhé."
    />
  );
}
