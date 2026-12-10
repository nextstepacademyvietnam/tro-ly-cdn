import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@fontsource/be-vietnam-pro/400.css";
import "@fontsource/be-vietnam-pro/500.css";
import "@fontsource/be-vietnam-pro/600.css";
import "@fontsource/be-vietnam-pro/700.css";
import "./tokens.css";
import "./styles.css";
import "./shell.css";
import "./groups.css";
import "./screens.css";
import "./a11y.css"; // nạp cuối: focus bàn phím, viền chỗ gõ, vùng chạm 44px

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
