import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { buildSnapshot } from "../src/mel-sync.js";

const origin = "https://eanfoundershub.github.io";
const deliverables = [
  { name: "Carta de inicio de acompañamiento", status: "Completo", melStatus: "Completo" },
  { name: "Autodiagnóstico", status: "Completo", melStatus: "Completo" },
  { name: "Plan de acción", status: "Completo", melStatus: "Pendiente", sourceR2ObjectKey: "plan-ir-001.pdf" }
];
const cut = {
  sourceDates: { melConsultedAt: "2026-11-28", melOfficialCutoff: null, documentPackageCutoff: "2026-11-23" },
  preparedAt: "2026-11-28",
  companies: [
    { irCode: "IR-001", companyName: "Alfa", stages: [
      { number: 0, deliverables },
      { number: 1, deliverables: [{ name: "Data Room", status: "Pendiente", melStatus: "Pendiente" }] },
      { number: 2, deliverables: [
        { name: "Modelo de negocio de impacto", status: "Pendiente", melStatus: "Sin estado MEL; decisión visual" },
        { name: "Matriz de indicadores de impacto", status: "Pendiente", melStatus: "Sin estado MEL; decisión visual" }
      ] }
    ] },
    { irCode: "IR-002", companyName: "Beta", stages: [] }
  ]
};
const records = new Map([
  ["IR-001", { owner: "IR-001", uploads: [
    { irCode: "IR-001", stageNumber: 0, stageLabel: "Etapa 0 · Diagnóstico integral", deliverable: "Plan de acción", fileName: "nuevo.pdf", uploadedAt: "2026-12-10T12:00:00Z", destination: "sharepoint", fileId: "private", path: "/Documentos compartidos/IMPACTA 2026/6. Propuestas, proyectos y convenios/4. Contratos/Swisscontact/3. Ejecución con Empresas/Cargas/IR-001 - Alfa/Etapa 0 - Etapa 0 Diagnostico integral/Plan de accion/nuevo.pdf" },
    { irCode: "IR-001", stageNumber: 0, deliverable: "Plan de acción", fileName: "anterior.pdf", uploadedAt: "2026-12-01T12:00:00Z" },
    { irCode: "IR-002", stageNumber: 0, deliverable: "Autodiagnóstico", fileName: "ajeno.pdf" }
  ] }],
  ["IR-002", { owner: "IR-001", uploads: [{ irCode: "IR-002", stageNumber: 1, deliverable: "Data Room", fileName: "ajeno.pdf" }] }]
]);

test("separa estado MEL, archivos asociados y cargas; cuenta entregables únicos", () => {
  const availability = new Map([["IR-001|0|Plan de acción", { fileAvailable: true, fileName: "plan-ir-001.pdf" }]]);
  const result = buildSnapshot(cut, null, records, availability);
  const alfa = result.companies[0];
  assert.equal(alfa.stages[0].uploaded, 1);
  assert.equal(alfa.stages[0].associated, 1);
  assert.equal(alfa.stages[0].received, 1);
  assert.equal(alfa.stages[0].uploadEvents, 2);
  assert.equal(alfa.stages[0].portalComplete, 3);
  assert.equal(alfa.stages[0].melComplete, 2);
  assert.equal(alfa.stages[2].melKnown, 0);
  assert.equal(alfa.stages[2].melPercentage, null);
  const plan = alfa.stages[0].deliverables[2];
  assert.equal(plan.melStatus, "Pendiente");
  assert.equal(plan.portalStatus, "Completo");
  assert.equal(plan.uploads.length, 2);
  assert.equal(plan.uploads[0].fileName, "nuevo.pdf");
  assert.equal(new URL(plan.uploads[0].sharePointOpenUrl).hostname, "universidadeaneduco.sharepoint.com");
  assert.ok(plan.uploads[0].sharePointDownloadUrl.endsWith("?download=1"));
  assert.equal(plan.uploads[1].sharePointOpenUrl, null);
  assert.equal(alfa.programStage, 2);
  assert.equal(alfa.companyStage, null);
  assert.equal(result.companies[1].received, 0);
  assert.doesNotMatch(JSON.stringify(result), /private|ajeno\.pdf|fileId|"path"/);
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
  const output = await ok.json();
  assert.equal(output.companies[0].received, 1);
  assert.equal(output.companies[0].programStage, 2);
  assert.equal((await worker.fetch(request("/api/mel/progress", "GET"), env)).status, 401);
  assert.equal((await worker.fetch(request("/api/mel/progress", "GET", token + "x"), env)).status, 401);
  assert.equal((await worker.fetch(request("/api/mel/progress", "GET", token, "https://other.example"), env)).status, 403);
  const expired = await signed({ email: "admin@example.test", typ: "landing", exp: 1 });
  assert.equal((await worker.fetch(request("/auth/mel-exchange", "POST", expired), env)).status, 401);
  const outsider = await signed({ email: "outsider@example.test", typ: "landing", exp });
  assert.equal((await worker.fetch(request("/auth/mel-exchange", "POST", outsider), env)).status, 401);
});

