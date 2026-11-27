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

it("with stacked dialogs only the top one handles Tab and Escape", () => {
  const closed: string[] = [];
  render(
    <>
      <Dialog open title="Dưới" onClose={() => closed.push("under")}>
        <button>Dưới 1</button>
        <button>Dưới 2</button>
      </Dialog>
      <Dialog open title="Trên" onClose={() => closed.push("top")}>
        <button>Trên 1</button>
        <button>Trên 2</button>
      </Dialog>
    </>,
  );
  // Mount order puts "Trên" last, so it is the top dialog.
  expect(screen.getByRole("button", { name: "Trên 1" })).toHaveFocus();
  screen.getByRole("button", { name: "Trên 2" }).focus();
  fireEvent.keyDown(window, { key: "Tab" });
  expect(screen.getByRole("button", { name: "Trên 1" })).toHaveFocus();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(closed).toEqual(["top"]);
});

it("pulls focus back when it escapes the top dialog (radio group Shift+Tab)", () => {
  render(
    <>
      <button>Ngoài</button>
      <Dialog open title="Hộp" onClose={() => {}}>
        <input type="radio" name="r" aria-label="A" />
        <input type="radio" name="r" aria-label="B" defaultChecked />
        <button>Gửi</button>
      </Dialog>
    </>,
  );
  const b = screen.getByRole("radio", { name: "B" });
  b.focus();
  // Browser tab order: a radio group is one stop, so Shift+Tab leaves the box.
  fireEvent.keyDown(b, { key: "Tab", shiftKey: true });
  screen.getByRole("button", { name: "Ngoài" }).focus();
  expect(screen.getByRole("button", { name: "Gửi" })).toHaveFocus();
});

it("does not throw when the opener is gone on close", () => {
  function Gone() {
    const [state, setState] = useState<"closed" | "open">("closed");
    return (
      <>
        {state === "closed" ? <button onClick={() => setState("open")}>Mở</button> : null}
        <Dialog open={state === "open"} title="Hộp" onClose={() => setState("closed")}>
          <button>Một</button>
        </Dialog>
      </>
    );
  }
  render(<Gone />);
  const opener = screen.getByRole("button", { name: "Mở" });
  opener.focus();
  fireEvent.click(opener);
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
