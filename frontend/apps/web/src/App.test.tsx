import { render, screen } from "@testing-library/react";
import { App } from "./App";

it("renders the placeholder page", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: /đang xây dựng/ })).toBeInTheDocument();
});
