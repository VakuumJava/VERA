import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import App from "./app/App";
import { client } from "./lib/client";
import { listenForClose } from "./lib/closing";
import { initializeConnection } from "./lib/api";
import "flexlayout-react/style/dark.css";
import "@xyflow/react/dist/style.css";
import "./styles/index.css";
import { cancelFlight, flight } from "./app/flight";
flight();
listenForClose();
void initializeConnection()
  .then(() => {
    ReactDOM.createRoot(document.getElementById("root")!).render(
      <React.StrictMode>
        <QueryClientProvider client={client}>
          <App />
        </QueryClientProvider>
      </React.StrictMode>,
    );
  })
  .catch((error) => {
    cancelFlight();
    const root = document.getElementById("root")!;
    root.textContent = `VERA could not connect to the desktop service: ${String(error)}`;
  });
