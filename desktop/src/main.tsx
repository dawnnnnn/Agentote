import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import { App } from "./App";
import { NotchIsland } from "./components/NotchIsland";

const isNotchView = new URLSearchParams(window.location.search).get("view") === "notch";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isNotchView ? <NotchIsland /> : <App />}
  </StrictMode>
);
