import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

// eslint-disable-next-line import/no-unassigned-import
import "./index.css";
import { App } from "./App";
import { useStore } from "./store";
import { applyTheme, watchSystemScheme } from "./theme";

// Before the first render, so the window never paints in the wrong theme.
const { theme, scheme, syncSystemScheme } = useStore.getState();
applyTheme(theme, scheme);
watchSystemScheme(syncSystemScheme);

createRoot(document.querySelector("#root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
