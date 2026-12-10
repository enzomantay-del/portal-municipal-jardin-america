import { hasFirestoreAdmin, recordHistoriaVista } from "../lib/firestore-admin.mjs";

function jsonResponse(status, body, extraHeaders) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}

function sanitizeId(value) {
  return String(value || "")
    .trim()
    .replace(/[^\w-]/g, "")
    .slice(0, 128);
}

export default async function handler(req) {
  var origin = req.headers.get("origin") || "";

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  if (req.method !== "POST") {
    return jsonResponse(405, { ok: false, error: "Método no permitido" }, corsHeaders(origin));
  }

  if (!hasFirestoreAdmin()) {
    return jsonResponse(503, { ok: false, error: "No configurado" }, corsHeaders(origin));
  }

  var payload = {};
  try {
    payload = await req.json();
  } catch (_err) {
    return jsonResponse(400, { ok: false, error: "JSON inválido" }, corsHeaders(origin));
  }

  var id = sanitizeId(payload.id);
  var fingerprint = String(payload.fingerprint || "").trim().slice(0, 80);
  if (!id || fingerprint.length < 8) {
    return jsonResponse(400, { ok: false, error: "Faltan datos" }, corsHeaders(origin));
  }

  try {
    var result = await recordHistoriaVista(id, fingerprint);
    return jsonResponse(
      result.reason === "not_found" ? 404 : 200,
      { ok: result.reason !== "not_found", recorded: !!result.recorded },
      corsHeaders(origin)
    );
  } catch (err) {
    console.error("historia-vista", err);
    return jsonResponse(500, { ok: false, error: "No se pudo registrar" }, corsHeaders(origin));
  }
}
