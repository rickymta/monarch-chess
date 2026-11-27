import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { ReasonDialog } from "@/components/reason-dialog";

const props = { open: true, title: "Khoá tài khoản", confirmLabel: "Khoá", onClose: () => {} };

it("disables confirm until a reason is typed", async () => {
  const onConfirm = vi.fn();
  render(<ReasonDialog {...props} requireReason onConfirm={onConfirm} />);
  const confirm = screen.getByRole("button", { name: "Khoá" });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Lý do"), { target: { value: "  spam  " } });
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  await waitFor(() => expect(onConfirm).toHaveBeenCalledWith("spam"));
});

it("allows an empty reason when it is optional", () => {
  render(<ReasonDialog {...props} requireReason={false} onConfirm={() => {}} />);
  expect(screen.getByRole("button", { name: "Khoá" })).toBeEnabled();
});

it("locks confirm while submitting", async () => {
  let release: () => void = () => {};
  const onConfirm = () => new Promise<void>((r) => (release = r));
  render(<ReasonDialog {...props} requireReason={false} onConfirm={onConfirm} />);
  const confirm = screen.getByRole("button", { name: "Khoá" });
  fireEvent.click(confirm);
  await waitFor(() => expect(confirm).toBeDisabled());
  await act(async () => release());
});

it("focuses the reason field, traps Tab, and restores focus on close", async () => {
  function Host() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Mở</button>
        <ReasonDialog
          {...props}
          open={open}
          requireReason
          onClose={() => setOpen(false)}
          onConfirm={() => {}}
        />
      </>
    );
  }
  render(<Host />);
  const opener = screen.getByRole("button", { name: "Mở" });
  opener.focus();
  fireEvent.click(opener);
  const textarea = screen.getByLabelText("Lý do");
  await waitFor(() => expect(textarea).toHaveFocus());
  // Shift+Tab from the first focusable wraps to the last (confirm is disabled, so "Huỷ").
  fireEvent.keyDown(textarea, { key: "Tab", shiftKey: true });
  expect(screen.getByRole("button", { name: "Huỷ" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("button", { name: "Huỷ" }), { key: "Tab" });
  expect(textarea).toHaveFocus();
  fireEvent.keyDown(textarea, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(opener).toHaveFocus();
});

it("keeps confirm disabled while the caller says so", () => {
  render(<ReasonDialog {...props} requireReason={false} confirmDisabled onConfirm={() => {}} />);
  expect(screen.getByRole("button", { name: "Khoá" })).toBeDisabled();
});

it("does not close when a drag that started inside ends on the backdrop", () => {
  const onClose = vi.fn();
  render(<ReasonDialog {...props} requireReason onClose={onClose} onConfirm={() => {}} />);
  const field = screen.getByLabelText("Lý do");
  const backdrop = screen.getByRole("dialog").parentElement!;
  fireEvent.mouseDown(field);
  fireEvent.mouseUp(backdrop);
  fireEvent.click(backdrop);
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.mouseDown(backdrop);
  fireEvent.click(backdrop);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("refocuses the reason field after a failed confirm", async () => {
  render(
    <ReasonDialog {...props} requireReason onConfirm={() => Promise.reject(new Error("x"))} />,
  );
  const field = screen.getByLabelText("Lý do");
  fireEvent.change(field, { target: { value: "a" } });
  const confirm = screen.getByRole("button", { name: "Khoá" });
  confirm.focus();
  fireEvent.click(confirm);
  await waitFor(() => expect(field).toHaveFocus());
});
