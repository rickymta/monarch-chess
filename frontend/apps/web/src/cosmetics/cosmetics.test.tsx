import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ChatFrame } from "./chat-frame";
import { CHAT_FRAMES, resolveChatFrame } from "./chat-frames";
import { Nameplate } from "./nameplate";
import { NAMEPLATES, resolveNameplate } from "./nameplates";

it("falls back to default for empty and unknown ids", () => {
  expect(resolveChatFrame()).toBe(CHAT_FRAMES.default);
  expect(resolveChatFrame("")).toBe(CHAT_FRAMES.default);
  expect(resolveChatFrame("nope")).toBe(CHAT_FRAMES.default);
  expect(resolveChatFrame("toString")).toBe(CHAT_FRAMES.default);
  expect(resolveNameplate("nope")).toBe(NAMEPLATES.default);
  expect(resolveNameplate("nameplate-royal")).toBe(NAMEPLATES["nameplate-royal"]);
});

it("registers the sample templates", () => {
  for (const id of ["chat-frame-gilded", "chat-frame-jade"]) expect(CHAT_FRAMES[id]).toBeDefined();
  for (const id of ["nameplate-royal", "nameplate-ember"]) expect(NAMEPLATES[id]).toBeDefined();
});

it("applies the class of the chosen template", () => {
  render(
    <>
      <ChatFrame frameId="chat-frame-jade" variant="bubble">
        hi
      </ChatFrame>
      <Nameplate plateId="nameplate-ember" variant="floating">
        An
      </Nameplate>
      <Nameplate plateId="zzz">Bo</Nameplate>
    </>,
  );
  expect(screen.getByText("hi")).toHaveClass("chat-frame--jade", "chat-frame--bubble");
  expect(screen.getByText("An")).toHaveClass("nameplate--ember", "nameplate--floating");
  expect(screen.getByText("Bo")).toHaveClass("nameplate--default", "nameplate--inline");
});
