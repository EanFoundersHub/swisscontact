import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { buildSnapshot } from "../src/mel-sync.js";

const origin = "https://eanfoundershub.github.io";
const cut = {
  sourceDates: { documentPackageCutoff: "23/11/2026" },
  companies: [
    { irCode: "IR-001", companyName: "Alfa", stages: [
      { number: 0, deliverables: [{ name: "Plan de acción", status: "Completo", melStatus: "Completo" }] }
    ] },
    { irCode: "IR-002", companyName: "Beta", stages: [] }
  ]
};
const records = new Map([
  ["IR-001", { owner: "IR-001", uploads: [
    { irCode: "IR-001", stageNumber: 0, deliverable: "Plan de acción", fileName: "nuevo.pdf", uploadedAt: "2026-12-10T12:00:00Z", fileId: "private", path: "private" },
    { irCode: "IR-001", stageNumber: 0, deliverable: "Plan de acción", fileName: "anterior.pdf", uploadedAt: "2026-12-01T12:00:00Z" },
    { irCode: "IR-002", stageNumber: 0, deliverable: "Autodiagnóstico", fileName: "ajeno.pdf" }
  ] }],
  ["IR-002", { owner: "IR-001", uploads: [{ irCode: "IR-002", stageNumber: 1, deliverable: "Data Room", fileName: "ajeno.pdf" }] }]
]);

test("cuenta entregables únicos y conserva MEL, sin referencias privadas", () => {
  const result = buildSnapshot(cut, null, records);
  assert.equal(result.companies.length, 2);
  assert.deepEqual(result.companies[0].stages.map(s => [s.received, s.total]), [[1, 3], [0, 1], [0, 2]]);
  const plan = result.companies[0].stages[0].deliverables[2];
  assert.equal(plan.melStatus, "Completo");
  assert.equal(plan.uploads.length, 2);
  assert.equal(plan.uploads[0].fileName, "nuevo.pdf");
  assert.equal(result.companies[1].received, 0);
  assert.doesNotMatch(JSON.stringify(result), /private|ajeno.pdf/);
});

const env = {
  SESSION_SECRET: "synthetic-test-secret",
  ALLOWED_EMAILS: "admin@example.test",
  PROGRESS_STORE: {
    async get(key) {
      const obj = key === "company-progress-cut-2026-11-28.json" ? cut :
        key === "swc-enterprise-uploads/IR-001.json" ? records.get("IR-001") : null;
      return obj ? { async json() { return obj; } } : null;
    },
    async list() { return { objects: [{ key: "swc-enterprise-uploads/IR-001.json" }], truncated: false }; }
  }
};
const b64 = bytes => Buffer.from(bytes).toString("base64url");
async function signed(claims) {
  const payload = b64(JSON.stringify(claims));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return payload + "." + b64(signature);
}
function request(path, method, token, requestOrigin = origin) {
  return new Request("https://admin.example.test" + path, { method, headers: {
    Origin: requestOrigin, ...(token ? { Authorization: "Bearer " + token } : {})
  } });
}
test("intercambio, autorización administrativa y rechazo de sesiones inválidas", async () => {
  const exp = Math.floor(Date.now() / 1000) + 60;
  const grant = await signed({ email: "admin@example.test", typ: "landing", exp });
  const exchange = await worker.fetch(request("/auth/mel-exchange", "POST", grant), env);
  assert.equal(exchange.status, 200);
  const { token } = await exchange.json();
  const ok = await worker.fetch(request("/api/mel/progress", "GET", token), env);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).companies[0].received, 1);
  assert.equal((await worker.fetch(request("/api/mel/progress", "GET"), env)).status, 401);
  assert.equal((await worker.fetch(request("/api/mel/progress", "GET", token + "x"), env)).status, 401);
  assert.equal((await worker.fetch(request("/api/mel/progress", "GET", token, "https://other.example"), env)).status, 403);
  const expired = await signed({ email: "admin@example.test", typ: "landing", exp: 1 });
  assert.equal((await worker.fetch(request("/auth/mel-exchange", "POST", expired), env)).status, 401);
  const outsider = await signed({ email: "outsider@example.test", typ: "landing", exp });
  assert.equal((await worker.fetch(request("/auth/mel-exchange", "POST", outsider), env)).status, 401);
});
