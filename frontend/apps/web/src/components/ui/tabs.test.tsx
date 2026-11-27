import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";
import { Tabs } from "@/components/ui/tabs";

const options = [
  { value: "a", label: "Một" },
  { value: "b", label: "Hai" },
  { value: "c", label: "Ba" },
] as const;

function Harness() {
  const [v, setV] = useState<"a" | "b" | "c">("a");
  return (
    <Tabs label="Thử" value={v} options={[...options]} onChange={setV}>
      <p>Nội dung {v}</p>
    </Tabs>
  );
}

it("tabs move focus with arrow keys and select", () => {
  render(<Harness />);
  const first = screen.getByRole("tab", { name: "Một" });
  expect(first).toHaveAttribute("aria-selected", "true");
  expect(first).toHaveAttribute("tabindex", "0");
  expect(screen.getByRole("tab", { name: "Hai" })).toHaveAttribute("tabindex", "-1");
  expect(screen.getByRole("tabpanel")).toHaveTextContent("Nội dung a");
  expect(first).toHaveAttribute("aria-controls", screen.getByRole("tabpanel").id);

  first.focus();
  fireEvent.keyDown(first, { key: "ArrowRight" });
  const second = screen.getByRole("tab", { name: "Hai" });
  expect(second).toHaveFocus();
  expect(second).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tabpanel")).toHaveTextContent("Nội dung b");

  fireEvent.keyDown(second, { key: "End" });
  expect(screen.getByRole("tab", { name: "Ba" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Ba" }), { key: "ArrowRight" });
  expect(screen.getByRole("tab", { name: "Một" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Một" }), { key: "ArrowLeft" });
  expect(screen.getByRole("tab", { name: "Ba" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("tab", { name: "Ba" }), { key: "Home" });
  expect(screen.getByRole("tab", { name: "Một" })).toHaveFocus();
});
