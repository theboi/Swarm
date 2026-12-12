import "@testing-library/jest-dom/vitest";

// jsdom does not implement layout observers used by Eden overlays.
if (typeof window !== "undefined" && typeof ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
