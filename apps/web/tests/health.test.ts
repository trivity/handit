import { describe, it, expect } from "vitest";
import { GET } from "../app/api/health/route.js";

describe("web health route", () => {
  it("returns 200 with ok status", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: "ok", service: "web" });
  });
});
