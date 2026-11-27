import "@testing-library/jest-dom/vitest";

// jsdom does not implement scrolling; TanStack Router's scroll reset calls it on every navigation.
// Node-environment test files have no window at all.
if (typeof window !== "undefined") window.scrollTo = () => {};
