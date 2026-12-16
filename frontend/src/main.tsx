import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";

if (typeof document !== "undefined" && typeof __AIDEO_COMMIT_SHA__ === "string") {
  document.documentElement.dataset.releaseCommit = __AIDEO_COMMIT_SHA__;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
