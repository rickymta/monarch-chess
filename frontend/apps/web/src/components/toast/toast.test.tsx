import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster, ToastProvider, toast, useToast } from ".";

const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const push = (fn: () => void) => act(fn);
const cards = () => Array.from(document.querySelectorAll<HTMLElement>("[data-kind]"));
const card = () => {
  const all = cards();
  expect(all).toHaveLength(1);
  return all[0]!;
};
const mouse = { pointerType: "mouse" };

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  return render(
    <ToastProvider>
      <div />
    </ToastProvider>,
  );
}

describe("toast", () => {
  it("announces through a persistent polite live region; only errors are alerts", () => {
    setup();
    const region = screen.getByRole("region", { name: "Thông báo" });
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toHaveAttribute("aria-relevant", "additions text");
    push(() => toast.success("x"));
    const s = card();
    expect(s).toHaveAttribute("data-kind", "success");
    expect(s).not.toHaveAttribute("role");
    expect(s).not.toHaveAttribute("aria-live");
    expect(s).toHaveTextContent("x");
    push(() => toast.error("bad"));
    const a = screen.getByRole("alert");
    expect(a).toHaveAttribute("data-kind", "error");
    expect(region).toContainElement(a);
  });

  it("auto-dismisses after 3000ms and honours custom duration", () => {
    setup();
    push(() => toast.info("a"));
    advance(2999);
    expect(screen.getByText("a")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("a")).toBeNull();
    push(() => toast.info("b", { duration: 500 }));
    advance(499);
    expect(screen.getByText("b")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("b")).toBeNull();
  });

  it("pauses on hover and resumes with the remaining time", () => {
    setup();
    push(() => toast.info("a"));
    advance(1000);
    fireEvent.pointerEnter(card(), mouse);
    advance(5000);
    expect(card()).toHaveAttribute("data-paused", "true");
    fireEvent.pointerLeave(card(), mouse);
    expect(card()).toHaveAttribute("data-paused", "false");
    advance(1999);
    expect(screen.getByText("a")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("a")).toBeNull();
  });

  it("ignores touch pointer enter", () => {
    setup();
    push(() => toast.info("a"));
    fireEvent.pointerEnter(card(), { pointerType: "touch" });
    expect(card()).toHaveAttribute("data-paused", "false");
    advance(3000);
    expect(screen.queryByText("a")).toBeNull();
  });

  it("accumulates correctly over two pause/resume cycles", () => {
    setup();
    push(() => toast.info("a"));
    advance(1000);
    fireEvent.pointerEnter(card(), mouse);
    advance(4000);
    fireEvent.pointerLeave(card(), mouse);
    advance(1000);
    fireEvent.pointerEnter(card(), mouse);
    advance(4000);
    fireEvent.pointerLeave(card(), mouse);
    advance(999);
    expect(screen.getByText("a")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("a")).toBeNull();
  });

  it("pauses while focus is inside and resumes on blur", () => {
    setup();
    push(() => toast.info("a"));
    const btn = screen.getByRole("button", { name: "Đóng thông báo" });
    act(() => btn.focus());
    advance(10000);
    expect(screen.getByText("a")).toBeInTheDocument();
    expect(card()).toHaveAttribute("data-paused", "true");
    act(() => btn.blur());
    advance(2999);
    expect(screen.getByText("a")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("a")).toBeNull();
  });

  it("stays paused when the pointer leaves while focus is still inside", () => {
    setup();
    push(() => toast.info("a"));
    const btn = screen.getByRole("button", { name: "Đóng thông báo" });
    fireEvent.pointerEnter(card(), mouse);
    act(() => btn.focus());
    fireEvent.pointerLeave(card(), mouse);
    expect(card()).toHaveAttribute("data-paused", "true");
    advance(10000);
    expect(screen.getByText("a")).toBeInTheDocument();
    act(() => btn.blur());
    expect(card()).toHaveAttribute("data-paused", "false");
    advance(3000);
    expect(screen.queryByText("a")).toBeNull();
  });

  it("keeps max 4, dropping the oldest, newest last in DOM", () => {
    setup();
    push(() => {
      for (let i = 1; i <= 5; i++) toast.info(`t${i}`);
    });
    expect(screen.queryByText("t1")).toBeNull();
    expect(cards().map((e) => e.textContent)).toEqual(["t2", "t3", "t4", "t5"]);
  });

  it("closes via button and Escape, without stealing focus", () => {
    render(
      <ToastProvider>
        <input aria-label="field" />
      </ToastProvider>,
    );
    const input = screen.getByLabelText("field");
    input.focus();
    push(() => toast.info("a"));
    expect(document.activeElement).toBe(input);
    fireEvent.click(screen.getByRole("button", { name: "Đóng thông báo" }));
    expect(screen.queryByText("a")).toBeNull();
    push(() => toast.info("b"));
    const btn = screen.getByRole("button", { name: "Đóng thông báo" });
    act(() => btn.focus());
    fireEvent.keyDown(btn, { key: "Escape" });
    expect(screen.queryByText("b")).toBeNull();
  });

  it("Escape is defaultPrevented and does not propagate", () => {
    setup();
    const onWindowKey = vi.fn();
    window.addEventListener("keydown", onWindowKey);
    push(() => toast.info("a"));
    const btn = screen.getByRole("button", { name: "Đóng thông báo" });
    act(() => btn.focus());
    const notPrevented = fireEvent.keyDown(btn, { key: "Escape" });
    window.removeEventListener("keydown", onWindowKey);
    expect(notPrevented).toBe(false);
    expect(onWindowKey).not.toHaveBeenCalled();
  });

  it("moves focus to the nearest remaining toast when a focused one is closed", () => {
    setup();
    push(() => {
      toast.info("a");
      toast.info("b");
      toast.info("c");
    });
    const buttons = () => screen.getAllByRole("button", { name: "Đóng thông báo" });
    act(() => buttons()[1]!.focus());
    fireEvent.click(buttons()[1]!);
    expect(cards().map((e) => e.textContent)).toEqual(["a", "c"]);
    expect(document.activeElement).toBe(buttons()[1]);
    // newest has no newer sibling: falls back to the next older one
    fireEvent.keyDown(buttons()[1]!, { key: "Escape" });
    expect(document.activeElement).toBe(buttons()[0]);
    // last remaining toast: nothing to move to, focus is simply released
    fireEvent.click(buttons()[0]!);
    expect(cards()).toHaveLength(0);
  });

  it("does not move focus when an unfocused toast closes", () => {
    render(
      <ToastProvider>
        <input aria-label="field" />
      </ToastProvider>,
    );
    push(() => {
      toast.info("a");
      toast.info("b");
    });
    const [first] = screen.getAllByRole("button", { name: "Đóng thông báo" });
    act(() => first!.focus());
    const input = screen.getByLabelText("field");
    act(() => input.focus());
    advance(3000);
    expect(cards()).toHaveLength(0);
    expect(document.activeElement).toBe(input);
  });

  it("replaces a toast with the same id and restarts its timer", () => {
    setup();
    push(() => toast.info("a", { id: "k" }));
    advance(2000);
    push(() => toast.error("b", { id: "k" }));
    expect(screen.queryByText("a")).toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    advance(2999);
    expect(screen.getByText("b")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("b")).toBeNull();
  });

  it("replacing a hovered toast keeps it paused, then runs the full duration", () => {
    setup();
    push(() => toast.info("a", { id: "k" }));
    advance(1000);
    fireEvent.pointerEnter(card(), mouse);
    push(() => toast.info("b", { id: "k" }));
    advance(10000);
    expect(screen.getByText("b")).toBeInTheDocument();
    expect(card()).toHaveAttribute("data-paused", "true");
    fireEvent.pointerLeave(card(), mouse);
    advance(2999);
    expect(screen.getByText("b")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("b")).toBeNull();
  });

  it("puts the title on the text and gives auto ids a private prefix; useToast/show behave", () => {
    let api: ReturnType<typeof useToast> | undefined;
    function Probe() {
      api = useToast();
      return null;
    }
    render(
      <ToastProvider>
        <Probe />
      </ToastProvider>,
    );
    expect(api).toBe(toast);
    let id = "";
    push(() => void (id = toast.show("long text", "error")));
    expect(id.startsWith("__mk-toast-")).toBe(true);
    expect(screen.getByText("long text")).toHaveAttribute("title", "long text");
    expect(screen.getByRole("alert")).not.toHaveAttribute("title");
    push(() => void toast.show("plain"));
    expect(screen.getByText("plain").closest("[data-kind]")).toHaveAttribute("data-kind", "info");
    expect(screen.getAllByTestId("toast-progress")).toHaveLength(2);
  });

  it("shows toasts pushed before the Toaster mounted", () => {
    toast.info("early");
    render(<Toaster />);
    expect(screen.getByText("early")).toBeInTheDocument();
  });
});
