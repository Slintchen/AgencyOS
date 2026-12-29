// Capture installation offers before the lazy workspace loads.
import "./platform/InstallApp";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import "./platform/base.css";

// Chromium 92 (including older Android browsers) lacks this ES2022 method.
// API envelope parsing and lazy character-sheet views both rely on own keys.
if (typeof Object.hasOwn !== "function") {
  Object.defineProperty(Object, "hasOwn", {
    configurable: true,
    writable: true,
    value: (object: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(object, key),
  });
}

// Older Android engines support aborting fetch but not the synchronous guard.
if (!AbortSignal.prototype.throwIfAborted) {
  Object.defineProperty(AbortSignal.prototype, "throwIfAborted", {
    configurable: true,
    writable: true,
    value: function (this: AbortSignal) {
      if (this.aborted) throw this.reason ?? new DOMException("Aborted", "AbortError");
    },
  });
}

// The room timelines and TA dice animations read the last item with .at(-1).
if (!Array.prototype.at) {
  Object.defineProperty(Array.prototype, "at", {
    configurable: true,
    writable: true,
    value: function (this: unknown[], index: number) {
      const offset = Math.trunc(index) || 0;
      const position = offset < 0 ? this.length + offset : offset;
      return position < 0 || position >= this.length ? undefined : this[position];
    },
  });
}

// Keep operation IDs random on pre-95 secure Android browsers without randomUUID.
if (window.isSecureContext && typeof crypto.randomUUID !== "function") {
  Object.defineProperty(crypto, "randomUUID", {
    configurable: true,
    writable: true,
    value: () => {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = (bytes[6] & 15) | 64;
      bytes[8] = (bytes[8] & 63) | 128;
      return Array.from(
        bytes,
        (b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0"),
      ).join("");
    },
  });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
