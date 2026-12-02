// Port of tests/test_client.py
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PolicyError, ScaRequiredError, WiseApiError } from "./errors.js";
import { TOKEN, auditLines, makeServer, res, text, tmpDir, writesSent } from "./testing/helpers.js";

describe("client", () => {
  it("GET is retried on 5xx and 429", async () => {
    const { app, router } = makeServer();
    const route = router.get("/v1/me").mock(res(503), res(429, {}, { "retry-after": "1" }), res(200, { id: 1 }));
    expect(await app.client.get("/v1/me")).toEqual({ id: 1 });
    expect(route.callCount).toBe(3);
  });

  it("writes are never retried", async () => {
    const { app, router } = makeServer({ WISE_ENABLE: "invoices" });
    const route = router.post("/v2/profiles/1/acquiring/payment-requests").mock(res(503));
    await expect(app.client.request("POST", "/v2/profiles/1/acquiring/payment-requests", { json: {} })).rejects.toThrow(WiseApiError);
    expect(route.callCount).toBe(1);
  });

  it("token sent but never echoed in errors", async () => {
    const { app, router } = makeServer();
    const route = router.get("/v1/me").mock(res(401, { message: `bad token ${TOKEN}` }));
    const err = await app.client.get("/v1/me").catch((e: Error) => e);
    expect(err).toBeInstanceOf(WiseApiError);
    expect(String((err as Error).message)).not.toContain(TOKEN);
    expect(route.calls[0].headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(JSON.stringify(app.settings)).not.toContain(TOKEN);
  });

  it("blocked write never hits network and is audited", async () => {
    const { app, router } = makeServer({ WISE_ENABLE: "invoices" });
    router.any().mock(res(200, {}));
    await expect(app.client.request("POST", "/v1/transfers", { json: { targetAccount: 1 } })).rejects.toThrow(PolicyError);
    await expect(app.client.request("POST", "https://evil.example/v1/transfers")).rejects.toThrow(PolicyError);
    expect(router.calls.length).toBe(0);
    expect(auditLines(app).map((e) => e["event"])).toEqual(["write_blocked", "write_blocked"]);
  });

  it("allowed write is audited without secrets", async () => {
    const { app, router } = makeServer({ WISE_ENABLE: "recipients" });
    router.post("/v1/accounts").mock(res(200, { id: 9 }));
    await app.client.request("POST", "/v1/accounts", {
      json: { details: { iban: "DE89370400440532013000" }, accountHolderName: "A" },
    });
    const raw = fs.readFileSync(app.settings.auditPath, "utf-8");
    expect(raw).not.toContain("DE89370400440532013000");
    expect(raw).not.toContain(TOKEN);
    expect(auditLines(app).map((e) => e["event"])).toEqual(["write_attempt", "write_ok"]);
  });

  it("write fails closed if audit log unwritable", async () => {
    const dir = tmpDir();
    const blocker = path.join(dir, "file");
    fs.writeFileSync(blocker, "x");
    const { app, router } = makeServer({ WISE_ENABLE: "recipients", WISE_AUDIT_LOG: path.join(blocker, "sub", "audit.jsonl") });
    const route = router.post("/v1/accounts").mock(res(200, {}));
    await expect(app.client.request("POST", "/v1/accounts", { json: {} })).rejects.toThrow(/audit/);
    expect(route.callCount).toBe(0);
  });

  it("SCA challenge without key gives clear error", async () => {
    const { app, router } = makeServer();
    router
      .get("/v1/profiles/1/balance-statements/2/statement.json")
      .mock(res(403, undefined, { "x-2fa-approval-result": "REJECTED", "x-2fa-approval": "ott-1" }));
    await expect(app.client.get("/v1/profiles/1/balance-statements/2/statement.json", { currency: "EUR" })).rejects.toThrow(
      /WISE_SCA_PRIVATE_KEY_PATH/,
    );
    await expect(app.client.get("/v1/profiles/1/balance-statements/2/statement.json")).rejects.toThrow(ScaRequiredError);
  });

  it("SCA challenge is signed and retried", async () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
    const keyPath = path.join(tmpDir(), "private.pem");
    fs.writeFileSync(keyPath, privateKey.export({ type: "pkcs8", format: "pem" }));
    const { app, router } = makeServer({ WISE_SCA_PRIVATE_KEY_PATH: keyPath });
    const route = router
      .get("/v1/profiles/1/balance-statements/2/statement.json")
      .mock(res(403, undefined, { "x-2fa-approval-result": "REJECTED", "x-2fa-approval": "ott-xyz" }), res(200, { transactions: [] }));
    expect(await app.client.get("/v1/profiles/1/balance-statements/2/statement.json")).toEqual({ transactions: [] });
    const retry = route.calls[1];
    expect(retry.headers.get("x-2fa-approval")).toBe("ott-xyz");
    const ok = crypto.verify("sha256", Buffer.from("ott-xyz"), publicKey, Buffer.from(retry.headers.get("x-signature")!, "base64"));
    expect(ok).toBe(true);
  });

  it("sandbox base URL", async () => {
    const { app } = makeServer({ WISE_SANDBOX: "true" });
    expect(app.settings.baseUrl).toBe("https://api.wise-sandbox.com");
    const calls: string[] = [];
    const { buildServer } = await import("./server.js");
    const { makeSettings } = await import("./testing/helpers.js");
    const built = buildServer(makeSettings({ WISE_SANDBOX: "true" }), {
      fetch: async (url) => {
        calls.push(url);
        return res(200, { ok: true });
      },
    });
    expect(await built.app.client.get("/v1/me")).toEqual({ ok: true });
    expect(calls[0]).toBe("https://api.wise-sandbox.com/v1/me");
  });

  it("non-JSON and empty bodies", async () => {
    const { app, router } = makeServer({ WISE_ENABLE: "webhooks" });
    router.delete("/v3/profiles/1/subscriptions/abc").mock(res(204));
    expect(await app.client.request("DELETE", "/v3/profiles/1/subscriptions/abc")).toEqual({});
    router.get("/v1/me").mock(text(200, "hello"));
    expect(await app.client.get("/v1/me")).toEqual({ raw: "hello" });
    expect(writesSent(router)).toEqual(["DELETE /v3/profiles/1/subscriptions/abc"]);
    JSON.stringify(auditLines(app));
  });

  it("network errors become WiseApiError(0) after GET retries", async () => {
    const { app, router } = makeServer();
    const route = router.get("/v1/me").mock(() => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    });
    await expect(app.client.get("/v1/me")).rejects.toThrow("Wise API error 0: Network error contacting Wise (ConnectError)");
    expect(route.callCount).toBe(3);
  });
});
