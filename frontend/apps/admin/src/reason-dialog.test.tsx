import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
