import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { shutdownDatabase } from "./db";
import { isTauriRuntime } from "./utils";
import App from "./App";
import TvDisplayWindow from "./TvDisplayWindow";
import "./fonts.css";
import "./styles/tokens.css";
import "./styles/layout.css";
import "./styles/karaoke.css";
import "./styles/settings.css";
import "./styles/tv.css";
import "./styles/desktop.css";

const isTvDisplay =
  new URLSearchParams(window.location.search).get("display") === "tv";

if (!isTvDisplay && isTauriRuntime()) {
  const currentWindow = getCurrentWindow();
  let closing = false;
  let unlisten: (() => void) | undefined;
  void currentWindow
    .onCloseRequested((event) => {
      if (closing) return;
      event.preventDefault();
      closing = true;
      void shutdownDatabase()
        .then(async () => {
          unlisten?.();
          await currentWindow.close();
        })
        .catch((error) => {
          console.error("[db] Window close cancelled because SQLite could not shut down cleanly:", error);
          closing = false;
        });
    })
    .then((removeListener) => {
      unlisten = removeListener;
    })
    .catch((error) => {
      console.error("[db] Could not register SQLite shutdown handling:", error);
    });
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isTvDisplay ? <TvDisplayWindow /> : <App />}
  </React.StrictMode>,
);
