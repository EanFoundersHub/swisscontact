const DASHBOARD_ORIGIN = "https://eanfoundershub.github.io";
const CUT_KEY = "company-progress-cut-2026-12-16.json";
const UPLOAD_PREFIX = "swc-enterprise-uploads/";
const SHAREPOINT_ORIGIN = "https://universidadeaneduco.sharepoint.com";
const SHAREPOINT_SITE_PATH = "/sites/CoordinacindeEmprendimientoEan";
const SHAREPOINT_CARGAS_ROOT = "/Documentos compartidos/IMPACTA 2026/6. Propuestas, proyectos y convenios/4. Contratos/Swisscontact/3. Ejecución con Empresas/Cargas";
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

function safeObjectName(value) {
  const key = String(value || "");
  if (!key || key.startsWith("/") || key.includes("..") || key.includes("\\")) return null;
  return key.slice(key.lastIndexOf("/") + 1).replace(/[\r\n"]/g, "_").slice(0, 180) || null;
}

function safeFolderName(value) {
  return String(value || "empresa").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 _-]/g, "").replace(/\s+/g, " ").trim().slice(0, 70) || "empresa";
}

function sharePointLinks(upload, company, stageNumber, deliverable) {
  if (!upload || upload.destination !== "sharepoint" || !company?.irCode || !company?.companyName) return null;
  const path = String(upload.path || "");
  const stageLabel = String(upload.stageLabel || "Etapa " + stageNumber).replace(/[\r\n]/g, " ").slice(0, 100);
  const expectedPrefix = SHAREPOINT_CARGAS_ROOT + "/" + company.irCode + " - " + safeFolderName(company.companyName) +
    "/Etapa " + stageNumber + " - " + safeFolderName(stageLabel) + "/" + safeFolderName(deliverable) + "/";
  const fileName = String(upload.fileName || "");
  if (!fileName || !path.startsWith(expectedPrefix) || path.split("/").pop() !== fileName ||
      /[?#\\\u0000-\u001f\u007f]/.test(path) || path.split("/").some(part => part === "." || part === "..")) return null;
  const encodedPath = path.split("/").map(segment => encodeURIComponent(segment)).join("/");
  const openUrl = SHAREPOINT_ORIGIN + SHAREPOINT_SITE_PATH + encodedPath;
  return { openUrl, downloadUrl: openUrl + "?download=1" };
}

export function buildSnapshot(cut, supplemental, records, availability = new Map()) {
  if (!cut || !Array.isArray(cut.companies)) throw new Error("Invalid cut");
  const roster = new Map();
  for (const company of cut.companies) {
    if (IR.test(company.irCode || "") && company.companyName) roster.set(company.irCode, company);
  }
  if (supplemental && IR.test(supplemental.irCode || "") && supplemental.companyName &&
      !roster.has(supplemental.irCode)) roster.set(supplemental.irCode, {
        ...supplemental, cohortIncluded: false,
        cohortStatus: supplemental.cohortStatus || "Perfil adicional · fuera de la cohorte del Hito 1"
      });
  const programStage = Number.isInteger(cut.programStage) ? cut.programStage : 2;
  const companies = [...roster.values()].sort((a, b) => a.irCode.localeCompare(b.irCode)).map(company => {
    const record = records.get(company.irCode);
    const uploads = record && record.owner === company.irCode && Array.isArray(record.uploads)
      ? record.uploads.filter(item => item && item.irCode === company.irCode) : [];
    const stages = STAGES.map(stage => {
      const source = (company.stages || []).find(item => Number(item.number) === stage.number);
      const deliverables = stage.names.map(name => {
        const mel = (source?.deliverables || []).find(item => item.name === name);
        const history = uploads.filter(item => Number(item.stageNumber) === stage.number && item.deliverable === name)
          .map(item => {
            const links = item.irCode === company.irCode ? sharePointLinks(item, company, stage.number, name) : null;
            return {
            fileName: String(item.fileName || "Archivo").slice(0, 180),
            uploadedAt: String(item.uploadedAt || "").slice(0, 40),
            status: String(item.status || "Recibido · pendiente de revisión").slice(0, 100),
            sharePointOpenUrl: links?.openUrl || null,
            sharePointDownloadUrl: links?.downloadUrl || null
          }; }).sort((a, b) => (Date.parse(b.uploadedAt) || 0) - (Date.parse(a.uploadedAt) || 0));
        const file = availability.get(company.irCode + "|" + stage.number + "|" + name) || {};
        const portalStatus = String(mel?.status || "Por confirmar").slice(0, 100);
        const rawMelStatus = String(mel?.melStatus || mel?.status || "Por confirmar").slice(0, 100);
        const melStatus = /^Sin estado MEL\b/i.test(rawMelStatus) ? "Por confirmar" : rawMelStatus;
        return {
          name,
          portalStatus,
          portalConfirmed: portalStatus !== "Por confirmar",
          melStatus,
          melConfirmed: melStatus !== "Por confirmar",
          associatedFileAvailable: file.fileAvailable === true,
          associatedFileName: file.fileName || null,
          checklistAvailable: name === "Data Room" && file.checklistAvailable === true,
          accessLinkState: name === "Data Room" ? String(file.accessLinkState || "Acceso por verificar").slice(0, 100) : null,
          dataRoomReadinessPct: name === "Data Room" && Number.isFinite(mel?.readinessPercentage)
            ? mel.readinessPercentage : null,
          statusSource: String(mel?.statusSource || "").slice(0, 180),
          currentUpload: history[0] || null,
          uploadCount: history.length,
          uploads: history
        };
      });
      const uploaded = deliverables.filter(item => item.currentUpload !== null).length;
      const associated = deliverables.filter(item => item.associatedFileAvailable).length;
      const received = deliverables.filter(item => item.associatedFileAvailable || item.checklistAvailable || item.currentUpload !== null).length;
      const portalComplete = deliverables.filter(item => item.portalStatus === "Completo").length;
      const portalKnown = deliverables.filter(item => item.portalConfirmed).length;
      const melComplete = deliverables.filter(item => item.melStatus === "Completo").length;
      const melKnown = deliverables.filter(item => item.melConfirmed).length;
      const uploadEvents = deliverables.reduce((n, item) => n + item.uploadCount, 0);
      return {
        number: stage.number, label: stage.label, enabled: source?.enabled === true, total: deliverables.length,
        uploaded, associated, received, portalComplete, portalKnown, melComplete, melKnown, uploadEvents,
        receivedPercentage: Math.round(received * 100 / deliverables.length),
        portalPercentage: portalKnown === deliverables.length
          ? Math.round(portalComplete * 100 / deliverables.length) : null,
        melPercentage: melKnown === deliverables.length
          ? Math.round(melComplete * 100 / deliverables.length) : null,
        deliverables
      };
    });
    return {
      irCode: company.irCode, name: company.companyName,
      cohortIncluded: company.cohortIncluded !== false,
      cohortStatus: String(company.cohortStatus || (company.cohortIncluded === false ? "Fuera de cohorte" : "En cohorte")).slice(0, 120),
      companyStatus: String(company.companyStatus || (company.cohortIncluded === false ? "Fuera de cohorte" : "Activa")).slice(0, 60),
      companyStage: Number.isInteger(company.currentStage) ? company.currentStage : null,
      programStage,
      updatedAt: company.updatedAt || null,
      stages,
      uploaded: stages.reduce((n, stage) => n + stage.uploaded, 0),
      associated: stages.reduce((n, stage) => n + stage.associated, 0),
      received: stages.reduce((n, stage) => n + stage.received, 0),
      portalComplete: stages.reduce((n, stage) => n + stage.portalComplete, 0),
      portalKnown: stages.reduce((n, stage) => n + stage.portalKnown, 0),
      melComplete: stages.reduce((n, stage) => n + stage.melComplete, 0),
      melKnown: stages.reduce((n, stage) => n + stage.melKnown, 0),
      uploadEvents: stages.reduce((n, stage) => n + stage.uploadEvents, 0),
      total: stages.reduce((n, stage) => n + stage.total, 0)
    };
  });
  const dates = cut.sourceDates || {};
  return { generatedAt: new Date().toISOString(), cohortSize: Number(cut.cohortSize) || 0, source: {
    melConsultedAt: dates.melConsultedAt || null, melOfficialCutoff: dates.melOfficialCutoff || null,
    melOfficialCutoffStatus: dates.melOfficialCutoffStatus || "Por confirmar",
    documentPackageCutoff: dates.documentPackageCutoff || null,
    reportUpdatedAt: dates.reportUpdatedAt || null,
    packageCapturedAt: dates.packageCapturedAt || null,
    cutPreparedAt: cut.preparedAt || null, cutLoadedAt: cut.loadedAt || null, programStage
  }, companies };
}

async function objectExists(bucket, key, cache) {
  if (!bucket || !key || typeof key !== "string" || key.startsWith("/") || key.includes("..")) return false;
  if (cache.has(key)) return cache.get(key);
  const pending = Promise.resolve().then(() => bucket.head(key)).then(Boolean, () => false);
  cache.set(key, pending);
  return pending;
}

async function deliverableAvailability(company, progressBucket, documentsBucket, progressCache, documentsCache) {
  const result = new Map();
  const tasks = [];
  for (const stage of [...(company.stages || []), ...(company.futureStages || [])]) {
    for (const item of stage.deliverables || []) tasks.push((async () => {
      const [testAvailable, sourceAvailable, checklistTestAvailable, checklistSourceAvailable] = await Promise.all([
        objectExists(progressBucket, item.testR2ObjectKey, progressCache),
        objectExists(documentsBucket, item.sourceR2ObjectKey, documentsCache),
        objectExists(progressBucket, item.checklistTestR2ObjectKey || item.checklistR2ObjectKey, progressCache),
        objectExists(documentsBucket, item.checklistSourceR2ObjectKey, documentsCache)
      ]);
      const fileAvailable = testAvailable || sourceAvailable;
      const checklistAvailable = checklistTestAvailable || checklistSourceAvailable ||
        (item.name === "Data Room" && fileAvailable);
      const fileKey = testAvailable ? item.testR2ObjectKey : sourceAvailable ? item.sourceR2ObjectKey :
        checklistTestAvailable ? (item.checklistTestR2ObjectKey || item.checklistR2ObjectKey) :
        checklistSourceAvailable ? item.checklistSourceR2ObjectKey : null;
      const accessLinkState = item.accessLinkVerified === true ? "Acceso verificado" :
        item.accessLink ? "Acceso por verificar" : "Enlace no asociado";
      result.set(company.irCode + "|" + Number(stage.number) + "|" + item.name, {
        fileAvailable, fileName: safeObjectName(fileKey), checklistAvailable, accessLinkState
      });
    })());
  }
  await Promise.all(tasks);
  return result;
}

async function snapshot(progressBucket, documentsBucket) {
  if (!progressBucket) throw new Error("Missing bucket");
  const cutObject = await progressBucket.get(CUT_KEY);
  if (!cutObject) throw new Error("Missing cut");
  const cut = await cutObject.json();
  const extraObject = await progressBucket.get("company-profiles/IR-029.json");
  const extra = extraObject ? await extraObject.json() : null;
  const records = new Map();
  let cursor;
  do {
    const page = await progressBucket.list({ prefix: UPLOAD_PREFIX, limit: 1000, ...(cursor ? { cursor } : {}) });
    const keys = page.objects.map(object => object.key).filter(key => {
      const id = key.slice(UPLOAD_PREFIX.length, -5);
      return key.endsWith(".json") && IR.test(id);
    });
    await Promise.all(keys.map(async key => {
      const object = await progressBucket.get(key);
      if (object) records.set(key.slice(UPLOAD_PREFIX.length, -5), await object.json());
    }));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const availability = new Map();
  const progressCache = new Map(), documentsCache = new Map();
  await Promise.all([...cut.companies, ...(extra ? [extra] : [])].map(async company => {
    for (const [key, value] of await deliverableAvailability(company, progressBucket, documentsBucket, progressCache, documentsCache)) availability.set(key, value);
  }));
  return buildSnapshot(cut, extra, records, availability);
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
      return response(await snapshot(env.PROGRESS_STORE, env.REPORTS));
    }
    return response({ error: "Método no permitido." }, 405);
  } catch { return response({ error: "No fue posible consultar el registro privado de cargas." }, 503); }
}

