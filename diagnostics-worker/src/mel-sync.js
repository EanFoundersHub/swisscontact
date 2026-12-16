const DASHBOARD_ORIGIN = "https://eanfoundershub.github.io";
const CUT_KEY = "company-progress-cut-2026-11-28.json";
const UPLOAD_PREFIX = "swc-enterprise-uploads/";
const IR = /^IR-(?:00[1-9]|0[12][0-9])$/;
const STAGES = [
  { number: 0, label: "Etapa 0 · Diagnóstico integral", names: ["Carta de inicio de acompañamiento", "Autodiagnóstico", "Plan de acción"] },
  { number: 1, label: "Etapa 1 · Panorama de inversión", names: ["Data Room"] },
  { number: 2, label: "Etapa 2 · Modelo de negocio y crecimiento", names: ["Modelo de negocio de impacto", "Matriz de indicadores de impacto"] }
];

function response(data, status = 200, preflight = false) {
  const headers = {
    "Access-Control-Allow-Origin": DASHBOARD_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Vary": "Origin",
    "Cache-Control": "private, no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff"
  };
  return new Response(preflight ? null : JSON.stringify(data), { status, headers });
}

function bearer(request) {
  const value = request.headers.get("Authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}

async function readAdminToken(token, env, auth) {
  if (!token || token.length > 3000 || !env.SESSION_SECRET) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra) return null;
  if (!(await auth.sameSecret(signature, await auth.hmac(payload, env.SESSION_SECRET)))) return null;
  try {
    const claims = JSON.parse(new TextDecoder().decode(auth.fromBase64Url(payload)));
    if (claims.typ !== "mel-read" || claims.aud !== "swc-mel-admin" ||
        !Number.isFinite(claims.exp) || claims.exp <= Math.floor(Date.now() / 1000) ||
        !auth.allowedEmails(env).includes(String(claims.email || "").toLowerCase())) return null;
    return claims;
  } catch { return null; }
}

export function buildSnapshot(cut, supplemental, records) {
  if (!cut || !Array.isArray(cut.companies)) throw new Error("Invalid cut");
  const roster = new Map();
  for (const company of cut.companies) {
    if (IR.test(company.irCode || "") && company.companyName) roster.set(company.irCode, company);
  }
  if (supplemental && IR.test(supplemental.irCode || "") && supplemental.companyName &&
      !roster.has(supplemental.irCode)) roster.set(supplemental.irCode, supplemental);
  const companies = [...roster.values()].sort((a, b) => a.irCode.localeCompare(b.irCode)).map(company => {
    const record = records.get(company.irCode);
    const uploads = record && record.owner === company.irCode && Array.isArray(record.uploads)
      ? record.uploads.filter(item => item && item.irCode === company.irCode) : [];
    const stages = STAGES.map(stage => {
      const source = (company.stages || []).find(item => Number(item.number) === stage.number);
      const deliverables = stage.names.map(name => {
        const mel = (source?.deliverables || []).find(item => item.name === name);
        const history = uploads.filter(item => Number(item.stageNumber) === stage.number && item.deliverable === name)
          .map(item => ({
            fileName: String(item.fileName || "Archivo").slice(0, 180),
            uploadedAt: String(item.uploadedAt || "").slice(0, 40),
            status: String(item.status || "Recibido · pendiente de revisión").slice(0, 100)
          })).sort((a, b) => (Date.parse(b.uploadedAt) || 0) - (Date.parse(a.uploadedAt) || 0));
        return { name, melStatus: String(mel?.melStatus || mel?.status || "Por confirmar").slice(0, 100), uploads: history };
      });
      const received = deliverables.filter(item => item.uploads.length > 0).length;
      return { number: stage.number, label: stage.label, total: deliverables.length, received,
        percentage: Math.round(received * 100 / deliverables.length), deliverables };
    });
    return { irCode: company.irCode, name: company.companyName, stages,
      received: stages.reduce((n, stage) => n + stage.received, 0),
      total: stages.reduce((n, stage) => n + stage.total, 0) };
  });
  const dates = cut.sourceDates || {};
  return { generatedAt: new Date().toISOString(), source: {
    melConsultedAt: dates.melConsultedAt || null, melOfficialCutoff: dates.melOfficialCutoff || null,
    documentPackageCutoff: dates.documentPackageCutoff || null
  }, companies };
}

async function snapshot(bucket) {
  if (!bucket) throw new Error("Missing bucket");
  const cutObject = await bucket.get(CUT_KEY);
  if (!cutObject) throw new Error("Missing cut");
  const cut = await cutObject.json();
  const extraObject = await bucket.get("company-profiles/IR-029.json");
  const extra = extraObject ? await extraObject.json() : null;
  const records = new Map();
  let cursor;
  do {
    const page = await bucket.list({ prefix: UPLOAD_PREFIX, limit: 1000, ...(cursor ? { cursor } : {}) });
    const keys = page.objects.map(object => object.key).filter(key => {
      const id = key.slice(UPLOAD_PREFIX.length, -5);
      return key.endsWith(".json") && IR.test(id);
    });
    await Promise.all(keys.map(async key => {
      const object = await bucket.get(key);
      if (object) records.set(key.slice(UPLOAD_PREFIX.length, -5), await object.json());
    }));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return buildSnapshot(cut, extra, records);
}

export async function handleMelRequest(request, env, auth) {
  const path = new URL(request.url).pathname;
  if (path !== "/auth/mel-exchange" && path !== "/api/mel/progress") return null;
  if (request.headers.get("Origin") !== DASHBOARD_ORIGIN) return response({ error: "Origen no permitido." }, 403);
  if (request.method === "OPTIONS") return response(null, 204, true);
  try {
    if (path === "/auth/mel-exchange" && request.method === "POST") {
      const grant = await auth.verifyLandingGrant(bearer(request), env);
      if (!grant || !env.SESSION_SECRET) return response({ error: "Sesión requerida." }, 401);
      const exp = Math.floor(Date.now() / 1000) + 900;
      const payload = auth.base64Url(new TextEncoder().encode(JSON.stringify({
        typ: "mel-read", aud: "swc-mel-admin", email: grant.email, exp
      })));
      const token = payload + "." + await auth.hmac(payload, env.SESSION_SECRET);
      return response({ token, expiresAt: exp });
    }
    if (path === "/api/mel/progress" && request.method === "GET") {
      if (!(await readAdminToken(bearer(request), env, auth))) return response({ error: "Sesión requerida." }, 401);
      return response(await snapshot(env.PROGRESS_STORE));
    }
    return response({ error: "Método no permitido." }, 405);
  } catch { return response({ error: "No fue posible consultar el registro privado de cargas." }, 503); }
}
