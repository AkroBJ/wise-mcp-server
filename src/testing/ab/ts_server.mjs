// A/B harness launcher for the TypeScript server: same hooks as py_server.py (base URL of the
// harness mock, instant retry sleep reported on stderr), then the normal stdio server.
import { Settings } from "../../.ab-build/config.js";
import { buildServer } from "../../.ab-build/server.js";
import { PyStdioServerTransport } from "../../.ab-build/transport.js";
import { floatRepr } from "../../.ab-build/py.js";

const base = process.env.AB_BASE_URL;
const settings = Settings.fromEnv(process.env);
const { server } = buildServer(settings, {
  baseUrl: settings.sandbox ? `${base}/__sandbox` : base,
  sleep: async (s) => {
    process.stderr.write(`AB-SLEEP ${Number.isInteger(s) ? s.toFixed(0) : floatRepr(s)}\n`);
  },
});
await server.connect(new PyStdioServerTransport());
process.stdin.on("end", () => process.exit(0));
