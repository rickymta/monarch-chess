import { timestampDate } from "@bufbuild/protobuf/wkt";
import { createConnectQueryKey, useMutation, useQuery } from "@connectrpc/connect-query";
import { AdminChatService, type AdminChatMessage, type UserSummary } from "@monarch/api";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useSearch } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { useState } from "react";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Tabs } from "@/components/ui/tabs";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { isUuid } from "@/lib/uuid";
import { canActOn } from "@/lib/role";
import { useClampPage } from "@/lib/use-clamp-page";

const PAGE_SIZE = 20;

const TABS = [
  { value: "all", label: "Tất cả" },
  { value: "global", label: "Sảnh (global)" },
  { value: "game", label: "Trong ván (game)" },
] as const;

const MUTE_DURATIONS = [
  { minutes: 15, label: "15 phút" },
  { minutes: 60, label: "1 giờ" },
  { minutes: 1440, label: "24 giờ" },
  { minutes: 10080, label: "7 ngày" },
  { minutes: 43200, label: "30 ngày" },
] as const;

const GAME_PREFIX = "game:";

/** dd/MM HH:mm in Vietnam time, derived from the full formatter. */
const shortTime = (m: AdminChatMessage) => {
  const full = formatDateTime(m.message?.createdAt);
  return full === "—" ? full : `${full.slice(0, 5)} ${full.slice(11, 16)}`;
};

const isMuted = (m: AdminChatMessage) =>
  !!m.senderMutedUntil && timestampDate(m.senderMutedUntil).getTime() > Date.now();

type Action =
  | { kind: "delete"; msg: AdminChatMessage }
  | { kind: "mute"; msg: AdminChatMessage }
  | { kind: "unmute"; msg: AdminChatMessage };

const senderName = (u?: UserSummary) => u?.displayName || u?.id || "—";

export function ChatPage() {
  const rawUser = (useSearch({ strict: false }) as { user?: string }).user;
  // Defence in depth: the route validates too, but never send a malformed id to the API.
  const userParam = isUuid(rawUser) ? rawUser : "";
  const [tab, setTab] = useState<string>("all");
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [page, setPage] = useState(1);
  const [action, setAction] = useState<Action>();
  const [minutes, setMinutes] = useState<number>(60);
  const { role, me } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const del = useMutation(AdminChatService.method.deleteChatMessage);
  const mute = useMutation(AdminChatService.method.muteUser);
  const unmute = useMutation(AdminChatService.method.unmuteUser);

  const list = useQuery(AdminChatService.method.listChatMessages, {
    page: { page, pageSize: PAGE_SIZE },
    channel: tab === "all" ? "" : tab,
    userId: userParam,
    includeDeleted,
  });

  useClampPage(list.data?.messages.length, list.data?.page?.total, PAGE_SIZE, page, setPage);

  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: createConnectQueryKey({
        schema: AdminChatService.method.listChatMessages,
        cardinality: undefined,
      }),
    });

  const close = () => {
    setAction(undefined);
    setMinutes(60);
  };

  const confirm = async (reason: string) => {
    if (!action) return;
    const { msg } = action;
    if (action.kind === "delete") {
      await del.mutateAsync({ messageId: msg.message?.id ?? "", reason });
    } else if (action.kind === "mute") {
      await mute.mutateAsync({ userId: msg.message?.sender?.id ?? "", minutes, reason });
    } else {
      await unmute.mutateAsync({ userId: msg.message?.sender?.id ?? "", reason });
    }
    await refresh();
    toast.show(
      action.kind === "delete"
        ? "Đã xoá tin nhắn"
        : action.kind === "mute"
          ? "Đã cấm chat"
          : "Đã bỏ cấm chat",
      "success",
    );
  };

  const columns: ColumnDef<AdminChatMessage>[] = [
    { header: "Thời gian", cell: ({ row }) => shortTime(row.original) },
    {
      header: "Kênh",
      cell: ({ row }) => {
        const channel = row.original.message?.channel ?? "";
        if (channel.startsWith(GAME_PREFIX)) {
          return (
            <Link
              to="/games/$id"
              params={{ id: channel.slice(GAME_PREFIX.length) }}
              className="text-primary underline"
            >
              Ván
            </Link>
          );
        }
        return channel === "global" ? "Sảnh" : channel || "—";
      },
    },
    {
      header: "Người gửi",
      cell: ({ row }) => {
        const sender = row.original.message?.sender;
        if (!sender) return "—";
        return (
          <div className="flex flex-col items-start gap-1">
            <Link to="/users/$id" params={{ id: sender.id }} className="text-primary underline">
              {senderName(sender)}
            </Link>
            {isMuted(row.original) && (
              <Badge tone="danger">
                Đang cấm chat đến {formatDateTime(row.original.senderMutedUntil)}
              </Badge>
            )}
          </div>
        );
      },
    },
    {
      header: "Nội dung",
      cell: ({ row }) => (
        <span className="whitespace-pre-wrap break-words">{row.original.message?.body}</span>
      ),
    },
    {
      header: "Trạng thái",
      cell: ({ row }) =>
        row.original.deletedAt ? (
          <Badge tone="danger">Đã xoá bởi {row.original.deletedBy?.displayName || "—"}</Badge>
        ) : (
          "—"
        ),
    },
    {
      header: "Thao tác",
      cell: ({ row }) => {
        const m = row.original;
        const sender = m.message?.sender;
        const canAct =
          !!sender && canActOn(role, me?.user?.id, { id: sender.id, role: sender.role });
        return (
          <div className="flex flex-wrap gap-2">
            {!m.deletedAt && (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => setAction({ kind: "delete", msg: m })}
              >
                Xoá
              </Button>
            )}
            {isMuted(m) ? (
              <Button
                size="sm"
                variant="outline"
                disabled={!canAct}
                onClick={() => setAction({ kind: "unmute", msg: m })}
              >
                Bỏ cấm
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={!canAct}
                onClick={() => setAction({ kind: "mute", msg: m })}
              >
                Cấm chat
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  const target = action ? senderName(action.msg.message?.sender) : "";
  const title =
    action?.kind === "delete"
      ? "Xoá tin nhắn"
      : action?.kind === "mute"
        ? `Cấm chat ${target}`
        : `Bỏ cấm chat ${target}`;

  return (
    <div>
      <PageHeader title="Kiểm duyệt chat" />
      {userParam ? (
        <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
          <span>Đang lọc theo người gửi</span>
          <Link to="/chat" search={{}} className="text-primary underline">
            Bỏ lọc
          </Link>
        </p>
      ) : null}
      <Tabs
        tabs={TABS}
        value={tab}
        onValueChange={(v) => {
          setTab(v);
          setPage(1);
        }}
        aria-label="Kênh chat"
      >
        <label className="mb-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={includeDeleted}
            onChange={(e) => {
              setIncludeDeleted(e.target.checked);
              setPage(1);
            }}
          />
          Gồm tin đã xoá
        </label>
        {list.error && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            {errorMessage(list.error)}
          </p>
        )}
        <DataTable
          columns={columns}
          data={list.data?.messages ?? []}
          page={page}
          pageSize={PAGE_SIZE}
          total={list.data?.page?.total ?? 0}
          onPageChange={setPage}
          loading={list.isLoading}
          empty="Không có tin nhắn nào"
        />
      </Tabs>
      <ReasonDialog
        open={!!action}
        title={title}
        description={
          action?.kind === "delete" ? `Tin của ${target}: ${action.msg.message?.body}` : undefined
        }
        confirmLabel={
          action?.kind === "delete"
            ? "Xác nhận xoá"
            : action?.kind === "mute"
              ? "Xác nhận cấm chat"
              : "Xác nhận bỏ cấm"
        }
        requireReason
        destructive={action?.kind !== "unmute"}
        onClose={close}
        onConfirm={confirm}
        extra={
          action?.kind === "mute" && (
            <div>
              <Label htmlFor="mute-duration">Thời hạn</Label>
              <Select
                id="mute-duration"
                value={String(minutes)}
                onChange={(e) => setMinutes(Number(e.target.value))}
              >
                {MUTE_DURATIONS.map((d) => (
                  <option key={d.minutes} value={d.minutes}>
                    {d.label}
                  </option>
                ))}
              </Select>
            </div>
          )
        }
      />
    </div>
  );
}
