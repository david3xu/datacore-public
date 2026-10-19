import { loadConfig } from "./config/index.js";
import { startGatewayApp } from "./gateway/runtime.js";

startGatewayApp(loadConfig());
