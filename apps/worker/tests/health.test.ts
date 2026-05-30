import { describe, it, expect, afterAll } from "vitest";
import { createServer } from "../src/server.js";

const server = createServer();

describe("worker health", () => {
  afterAll(() => server.close());

  it("responds 200 with ok status on /health", async () => {
    await new Promise<void>((r) => server.listen(0, r));
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: "ok", service: "worker" });
  });
});
