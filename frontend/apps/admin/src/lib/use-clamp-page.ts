import { useEffect } from "react";

/**
 * After a mutation removes the last row of a page > 1, steps back to the last page that
 * still has rows. `rows`/`total` are undefined while loading.
 */
export function useClampPage(
  rows: number | undefined,
  total: number | undefined,
  pageSize: number,
  page: number,
  setPage: (page: number) => void,
) {
  useEffect(() => {
    if (rows === 0 && page > 1 && total !== undefined) {
      setPage(Math.min(page - 1, Math.max(1, Math.ceil(total / pageSize))));
    }
  }, [rows, total, pageSize, page, setPage]);
}
