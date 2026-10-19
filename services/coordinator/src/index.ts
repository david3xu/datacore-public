import { loadConfig } from "./config/index.js";
import { startCoordinatorApp } from "./app/runtime.js";

startCoordinatorApp(loadConfig());
