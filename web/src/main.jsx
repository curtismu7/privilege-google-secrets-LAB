import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import "./standalone-ui.css";
import "./components/JsonPane.css";
import "./tokens.css";
import "./top-menu/top-menu.css";
import "./components/VerifyMark.css";
import "./chat-agent/chat-agent.css";
import "./agent-run/agent-run.css";
import "./agent-run/ping-spinner.css";
import "./evidence/evidence.css";
import "./diagram-kit/diagram-kit.css";
import "./gateway-trace/gateway-trace.css";
import "./console/console.css";
import "./app.css";

createRoot(document.getElementById("root")).render(<App />);
