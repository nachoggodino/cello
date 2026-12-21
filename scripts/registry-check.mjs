import { setTimeout as delay } from "node:timers/promises";

// Only repeat reads. In particular, never repeat an upload after a lost response.
export async function checkRegistry(label, timeoutMs, read) {
  const deadline = Date.now() + timeoutMs;
  let interval = 5000;
  for (;;) {
    try {
      const result = await read();
      if (result !== undefined) return result;
    } catch (error) {
      const code = error.cause?.code ?? error.code;
      if (
        error.code === "ERR_ASSERTION" ||
        (error.name !== "TimeoutError" &&
          !["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"].includes(code) &&
          !/\b(429|5\d\d|ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b/.test(error.stderr ?? error.message))
      )
        throw error;
      console.warn(label, "transient registry failure", code ?? error.name);
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error(label + " could not be verified. Rerun this job with the same artifact.");
    console.log(label + " pending, checking again in " + Math.min(interval, remaining) / 1000 + "s");
    await delay(Math.min(interval, remaining));
    interval = Math.min(interval * 2, 30000);
  }
}
