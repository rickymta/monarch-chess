import { useMutation } from "@connectrpc/connect-query";
import { Color, GameService } from "@monarch/api";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PRESETS, UNLIMITED } from "@/game/presets";
import { hasTimeLimit } from "@/game/rules";
import { useMe, useRefetchMe } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useMaintenance } from "@/system/system-status";

type Choice = { initialSeconds: number; incrementSeconds: number; label: string };

const GROUPS = ["Bullet", "Blitz", "Rapid"] as const;
const COLORS = [
  { label: "Trắng", value: Color.WHITE },
  { label: "Đen", value: Color.BLACK },
  { label: "Ngẫu nhiên", value: Color.UNSPECIFIED },
] as const;
const DEFAULT_PRESET: Choice = PRESETS.find((p) => p.label === "5+0") ?? UNLIMITED;

function chip(on: boolean) {
  return cn(
    "h-9 rounded-md border px-3 text-sm font-semibold",
    on ? "border-primary bg-primary/15 text-primary" : "hover:border-primary/60",
  );
}

function CreateRoomCard() {
  const { me } = useMe();
  const navigate = useNavigate();
  const refetchMe = useRefetchMe();
  const maintenance = useMaintenance();
  const [choice, setChoice] = useState<Choice>(DEFAULT_PRESET);
  const [rated, setRated] = useState(false);
  const [color, setColor] = useState<Color>(Color.UNSPECIFIED);
  const unlimited = !hasTimeLimit(choice);
  const verified = !!me?.emailVerified;
  const canRate = verified && !unlimited;
  const create = useMutation(GameService.method.createRoom, {
    onSuccess: (res) => {
      void refetchMe();
      if (res.game) void navigate({ to: "/van/$id", params: { id: res.game.id } });
    },
    onError: () => void refetchMe(),
  });
  const submit = () =>
    create.mutate({
      timeControl: {
        initialSeconds: choice.initialSeconds,
        incrementSeconds: choice.incrementSeconds,
      },
      rated: rated && canRate,
      preferredColor: color,
    });
  return (
    <Card>
      <CardTitle>Tạo phòng</CardTitle>
      <div className="space-y-3">
        {GROUPS.map((g) => (
          <div key={g}>
            <div className="mb-1 text-xs text-muted-foreground">{g}</div>
            <div className="flex flex-wrap gap-2">
              {PRESETS.filter((p) => p.group === g).map((p) => (
                <button
                  key={p.label}
                  type="button"
                  aria-pressed={choice.label === p.label}
                  className={chip(choice.label === p.label)}
                  onClick={() => setChoice(p)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        ))}
        <button
          type="button"
          aria-pressed={unlimited}
          className={chip(unlimited)}
          onClick={() => {
            setChoice(UNLIMITED);
            setRated(false);
          }}
        >
          {UNLIMITED.label}
        </button>
        <div className="flex items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-label="Tính Elo"
            aria-checked={rated && canRate}
            disabled={!canRate}
            onClick={() => setRated((r) => !r)}
            className={cn(
              "h-6 w-11 rounded-full border p-0.5 transition-colors disabled:opacity-50",
              rated && canRate ? "bg-primary" : "bg-background",
            )}
          >
            <span
              className={cn(
                "block h-4 w-4 rounded-full bg-foreground transition-transform",
                rated && canRate && "translate-x-5",
              )}
            />
          </button>
          <span className="text-sm">Tính Elo</span>
        </div>
        {!verified ? (
          <p className="text-xs text-muted-foreground">Xác minh email để chơi ván tính Elo</p>
        ) : null}
        <div role="radiogroup" aria-label="Màu quân" className="flex flex-wrap gap-2">
          {COLORS.map((c) => (
            <button
              key={c.label}
              type="button"
              role="radio"
              aria-checked={color === c.value}
              className={chip(color === c.value)}
              onClick={() => setColor(c.value)}
            >
              {c.label}
            </button>
          ))}
        </div>
        {create.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(create.error)}
            {me?.activeGameId ? (
              <>
                {" "}
                <Link
                  to="/van/$id"
                  params={{ id: me.activeGameId }}
                  className="font-semibold text-primary"
                >
                  Quay lại ván
                </Link>
              </>
            ) : null}
          </p>
        ) : null}
        <Button className="w-full" disabled={create.isPending || maintenance} onClick={submit}>
          Tạo phòng
        </Button>
      </div>
    </Card>
  );
}

function JoinCard() {
  const { me } = useMe();
  const navigate = useNavigate();
  const refetchMe = useRefetchMe();
  const maintenance = useMaintenance();
  const [code, setCode] = useState("");
  const join = useMutation(GameService.method.joinRoom, {
    onSuccess: (res) => {
      void refetchMe();
      if (res.game) void navigate({ to: "/van/$id", params: { id: res.game.id } });
    },
    onError: () => void refetchMe(),
  });
  return (
    <Card>
      <CardTitle>Vào phòng bằng mã</CardTitle>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) join.mutate({ code: code.trim() });
        }}
      >
        <label className="block text-sm">
          <span className="mb-1 block text-muted-foreground">Mã phòng</span>
          <Input value={code} maxLength={32} onChange={(e) => setCode(e.target.value)} />
        </label>
        {join.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(join.error)}
            {me?.activeGameId ? (
              <>
                {" "}
                <Link
                  to="/van/$id"
                  params={{ id: me.activeGameId }}
                  className="font-semibold text-primary"
                >
                  Quay lại ván
                </Link>
              </>
            ) : null}
          </p>
        ) : null}
        <Button type="submit" className="w-full" disabled={join.isPending || maintenance}>
          Vào phòng
        </Button>
      </form>
    </Card>
  );
}

export function LobbyPage() {
  const { me } = useMe();
  const maintenance = useMaintenance();
  return (
    <div className="space-y-4">
      {me?.activeGameId ? (
        <Card className="flex items-center justify-between gap-3 border-primary">
          <span className="font-semibold">Bạn đang có ván dở</span>
          <Link
            to="/van/$id"
            params={{ id: me.activeGameId }}
            className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
          >
            Quay lại
          </Link>
        </Card>
      ) : null}
      {maintenance ? (
        <p className="text-sm text-muted-foreground">
          Đang bảo trì, tạm thời chưa thể bắt đầu ván mới.
        </p>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <CreateRoomCard />
        <JoinCard />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {["Ghép trận", "Xem ván live", "Bảng xếp hạng"].map((t) => (
          <Card key={t} aria-disabled="true" className="opacity-50">
            <div className="font-semibold">{t}</div>
            <div className="text-xs text-muted-foreground">Sắp có</div>
          </Card>
        ))}
      </div>
    </div>
  );
}
