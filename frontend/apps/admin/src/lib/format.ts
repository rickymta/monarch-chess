import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";

const TZ = "Asia/Ho_Chi_Minh";
const dateTime = new Intl.DateTimeFormat("vi-VN", {
  timeZone: TZ,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const date = new Intl.DateTimeFormat("vi-VN", {
  timeZone: TZ,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
const number = new Intl.NumberFormat("vi-VN");

type Input = Timestamp | Date | undefined;
const toDate = (v: Input): Date | undefined => (v instanceof Date ? v : v && timestampDate(v));

/** "27/11/2026 14:05:09" in Ho Chi Minh time; "—" when absent. */
export function formatDateTime(v: Input): string {
  const d = toDate(v);
  if (!d) return "—";
  const p = Object.fromEntries(dateTime.formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}:${p.second}`;
}

export function formatDate(v: Input): string {
  const d = toDate(v);
  return d ? date.format(d) : "—";
}

export function formatNumber(n: number | bigint | undefined): string {
  return n === undefined ? "—" : number.format(n);
}
