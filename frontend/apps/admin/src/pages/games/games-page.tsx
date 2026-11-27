import { useQuery } from "@connectrpc/connect-query";
import { AdminGameService, GameStatus, Termination, type Game } from "@monarch/api";
import { useNavigate } from "@tanstack/react-router";
import type { ColumnDef } from "@tanstack/react-table";
import { useEffect, useState } from "react";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { PlayerName } from "@/components/player-name";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { errorMessage } from "@/lib/errors";
import { formatDateTime } from "@/lib/format";
import { formatTimeControl, RESULT_LABEL, STATUS_LABEL, TERMINATION_LABEL } from "./labels";

const PAGE_SIZE = 20;
const DEBOUNCE_MS = 300;

const columns: ColumnDef<Game>[] = [
  { header: "Trắng", cell: ({ row }) => <PlayerName user={row.original.white} /> },
  { header: "Đen", cell: ({ row }) => <PlayerName user={row.original.black} /> },
  { header: "Thể thức", cell: ({ row }) => formatTimeControl(row.original.timeControl) },
  { header: "Rated", cell: ({ row }) => (row.original.rated ? "Có" : "Không") },
  { header: "Trạng thái", cell: ({ row }) => STATUS_LABEL[row.original.status] ?? "—" },
  { header: "Kết quả", cell: ({ row }) => RESULT_LABEL[row.original.result] ?? "—" },
  { header: "Kết thúc", cell: ({ row }) => TERMINATION_LABEL[row.original.termination] ?? "—" },
  { header: "Bắt đầu", cell: ({ row }) => formatDateTime(row.original.createdAt) },
];

export function GamesPage() {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<GameStatus>(GameStatus.UNSPECIFIED);
  const [termination, setTermination] = useState<Termination>(Termination.UNSPECIFIED);
  const [ratedOnly, setRatedOnly] = useState(false);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(text.trim());
      setPage(1);
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [text]);

  const list = useQuery(AdminGameService.method.listGames, {
    page: { page, pageSize: PAGE_SIZE },
    status,
    termination,
    ratedOnly,
    query,
  });

  return (
    <div>
      <PageHeader title="Ván đấu" />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input
          aria-label="Tìm ván"
          placeholder="Mã phòng hoặc tên người chơi"
          className="max-w-xs"
          maxLength={64}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Select
          aria-label="Lọc trạng thái"
          className="w-44"
          value={status}
          onChange={(e) => {
            setStatus(Number(e.target.value) as GameStatus);
            setPage(1);
          }}
        >
          <option value={GameStatus.UNSPECIFIED}>Mọi trạng thái</option>
          {Object.entries(STATUS_LABEL).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Lọc kiểu kết thúc"
          className="w-48"
          value={termination}
          onChange={(e) => {
            setTermination(Number(e.target.value) as Termination);
            setPage(1);
          }}
        >
          <option value={Termination.UNSPECIFIED}>Mọi kiểu kết thúc</option>
          {Object.entries(TERMINATION_LABEL).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            aria-label="Chỉ ván rated"
            checked={ratedOnly}
            onChange={(e) => {
              setRatedOnly(e.target.checked);
              setPage(1);
            }}
          />
          Chỉ ván rated
        </label>
      </div>
      {list.error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {errorMessage(list.error)}
        </p>
      )}
      <DataTable
        columns={columns}
        data={list.data?.games ?? []}
        page={page}
        pageSize={PAGE_SIZE}
        total={list.data?.page?.total ?? 0}
        onPageChange={setPage}
        loading={list.isLoading}
        empty="Không tìm thấy ván nào"
        onRowClick={(g) => void navigate({ to: "/games/$id", params: { id: g.id } })}
      />
    </div>
  );
}
