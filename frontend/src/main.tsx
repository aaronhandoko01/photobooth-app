import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { Oriented } from "./Oriented";
import Diagnostics from "./Diagnostics";
import HopeDemo from "./hope/HopeDemo";

const root = createRoot(document.getElementById("root")!);
root.render(<StrictMode>{location.hash === "#diag" ? <Diagnostics /> : location.hash === "#hope" ? <HopeDemo /> : <Oriented><App /></Oriented>}</StrictMode>);
