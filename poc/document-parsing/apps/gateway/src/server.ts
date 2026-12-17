import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { fastParser } from "./fastParser.js";
import { WorkerPool } from "./workerPool.js";

const config = loadConfig();
const pool = new WorkerPool(config.poolSize, config.parseTimeoutMs);
const app = await buildApp({
  config,
  runFast: (data) => pool.run(data),
  validate: fastParser.validate,
  logger: true,
});

async function shutdown(): Promise<void> {
  await app.close();
  await pool.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ port: config.port, host: config.host });
app.log.info(
  `gateway on :${config.port}, engine ${config.engineUrl}, samples ${config.samplesDir}, fast pool ${pool.size}`,
);
