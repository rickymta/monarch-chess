import "@testing-library/jest-dom/vitest";
import { __resetToasts } from "@/components/toast/store";

// jsdom does not implement scrolling; TanStack Router's scroll reset calls it on every navigation.
// Node-environment test files have no window at all.
if (typeof window !== "undefined") window.scrollTo = () => {};

// Toasts live in a module-level store; drop whatever a test left behind.
afterEach(() => __resetToasts());
