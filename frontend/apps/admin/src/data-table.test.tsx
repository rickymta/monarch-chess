import type { ColumnDef } from "@tanstack/react-table";
import { fireEvent, render, screen } from "@testing-library/react";
import { DataTable } from "@/components/data-table";

type Row = { name: string };
const columns: ColumnDef<Row>[] = [{ accessorKey: "name", header: "Tên" }];

it("shows the page counter and asks for the next page", () => {
  const onPageChange = vi.fn();
  render(
    <DataTable
      columns={columns}
      data={[{ name: "An" }]}
      page={1}
      pageSize={20}
      total={45}
      onPageChange={onPageChange}
    />,
  );
  expect(screen.getByText("Trang 1 / 3")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Trang trước" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Trang sau" }));
  expect(onPageChange).toHaveBeenCalledWith(2);
});

it("shows the empty text", () => {
  render(
    <DataTable
      columns={columns}
      data={[]}
      page={1}
      pageSize={20}
      total={0}
      onPageChange={() => {}}
      empty="Chưa có ai"
    />,
  );
  expect(screen.getByText("Chưa có ai")).toBeInTheDocument();
  expect(screen.getByText("Trang 1 / 1")).toBeInTheDocument();
});
