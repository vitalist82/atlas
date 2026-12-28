import { parentPort, workerData } from "node:worker_threads";
import { engine } from "./owner.mjs";

const active = engine(workerData, (data) => parentPort.postMessage({ type: "inventory", data }));
let queue = Promise.resolve();
parentPort.on("message", ({ id, method, args }) => {
  queue = queue.then(async () => {
    try {
      if (method === "refresh") await active.scan();
      const result = await active.request(method === "refresh" ? "status" : method, args);
      parentPort.postMessage({ id, result });
    } catch (e) {
      parentPort.postMessage({ id, error: e.code ? "Local operation failed" : e.message });
    }
  });
});
