import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import ChaosGame from "./ChaosGame";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ChaosGame />
  </StrictMode>
);
