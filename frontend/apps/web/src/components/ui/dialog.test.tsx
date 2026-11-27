import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";
import { Dialog } from "./dialog";

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Mở</button>
      <Dialog open={open} title="Hộp" onClose={() => setOpen(false)}>
        <button>Một</button>
        <button>Hai</button>
      </Dialog>
    </>
  );
}

it("dialog traps focus and restores it on close", () => {
  render(<Harness />);
  const opener = screen.getByRole("button", { name: "Mở" });
  opener.focus();
  fireEvent.click(opener);
  const one = screen.getByRole("button", { name: "Một" });
  const two = screen.getByRole("button", { name: "Hai" });
  expect(one).toHaveFocus();
  two.focus();
  fireEvent.keyDown(window, { key: "Tab" });
  expect(one).toHaveFocus();
  fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
  expect(two).toHaveFocus();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
});
