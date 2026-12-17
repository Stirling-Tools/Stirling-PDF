// Dev-only worker entry: worker threads do not inherit tsx, so register it before loading the TS worker.
import { register } from "tsx/esm/api";

register();
await import("../src/fastWorker.ts");
