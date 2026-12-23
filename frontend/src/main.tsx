import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { IconContext } from "@phosphor-icons/react"
import "./index.css"
import App from "./App"

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <IconContext.Provider
      value={{
        size: 20,
        weight: "regular",
        color: "currentColor",
        "aria-hidden": true,
      }}
    >
      <App />
    </IconContext.Provider>
  </StrictMode>
)
