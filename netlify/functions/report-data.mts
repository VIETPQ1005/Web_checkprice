import { getStore } from "@netlify/blobs";
import type { Config, Context } from "@netlify/functions";
import { gunzipSync } from "node:zlib";

const PRICE_BLOB_KEY = "latest-price-compare-ocgn";
const PRICE_LOA_BLOB_KEY = "latest-price-compare-loa";
const PKKN_SPECS_BLOB_KEY = "latest-pkkn-specs";
const MAX_PAYLOAD_BYTES = 12_000_000;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  });
}

function checkAuth(req: Request): { ok: boolean; authRequired: boolean } {
  const configuredKey = (Netlify.env.get("UPDATE_DATA_KEY") || "").trim();
  if (!configuredKey) return { ok: true, authRequired: false };
  const supplied = (req.headers.get("x-update-key") || "").trim();
  return { ok: supplied === configuredKey, authRequired: true };
}

function getCheckPriceStore(context: Context) {
  const siteId = (Netlify.env.get("NETLIFY_SITE_ID") || context.site?.id || "").trim();
  const token = (Netlify.env.get("NETLIFY_AUTH_TOKEN") || "").trim();
  if (siteId && token) {
    return getStore({ name: "cyberpulse-bi-data", siteID: siteId, token });
  }
  return getStore({ name: "cyberpulse-bi-data", consistency: "strong" });
}

export default async (req: Request, context: Context) => {
  const url = new URL(req.url);
  const store = getCheckPriceStore(context);
  const authRequired = Boolean((Netlify.env.get("UPDATE_DATA_KEY") || "").trim());
  const reqType = url.searchParams.get("type") || "price-compare";
  const blobKey =
    reqType === "price-compare-loa"
      ? PRICE_LOA_BLOB_KEY
      : reqType === "pkkn-specs"
        ? PKKN_SPECS_BLOB_KEY
        : PRICE_BLOB_KEY;

  if (req.method === "GET") {
    try {
      if (url.searchParams.get("meta") === "1") {
        const metaEntry = await store.getMetadata(blobKey, { consistency: "strong" });
        return jsonResponse({
          ok: true,
          cloudAvailable: true,
          exists: metaEntry !== null,
          authRequired,
          metadata: metaEntry ? metaEntry.metadata : null,
        });
      }
      const entry = await store.getWithMetadata(blobKey, { type: "text", consistency: "strong" });
      if (entry === null) {
        return jsonResponse({ exists: false }, 404);
      }
      return new Response(entry.data as string, {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "X-Data-Source": "netlify-blobs",
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return jsonResponse({ ok: false, error: `Lỗi đọc dữ liệu cloud: ${msg}` }, 500);
    }
  }

  if (req.method === "POST") {
    const auth = checkAuth(req);
    if (!auth.ok) {
      return jsonResponse({ ok: false, authRequired: true, error: "Mã bảo vệ (Passcode) không đúng." }, 401);
    }
    try {
      const contentEncoding = (req.headers.get("content-encoding") || "").toLowerCase();
      let rawText = "";
      if (contentEncoding === "gzip") {
        const ab = await req.arrayBuffer();
        if (!ab || ab.byteLength === 0) return jsonResponse({ ok: false, error: "Body trống." }, 400);
        rawText = gunzipSync(Buffer.from(ab)).toString("utf-8");
      } else {
        rawText = await req.text();
      }
      if (!rawText) return jsonResponse({ ok: false, error: "Body trống." }, 400);
      if (new TextEncoder().encode(rawText).byteLength > MAX_PAYLOAD_BYTES) {
        return jsonResponse({ ok: false, error: "Payload vượt quá giới hạn 12 MB." }, 413);
      }
      const parsed = JSON.parse(rawText);
      const updatedAt = new Date().toISOString();
      await store.set(blobKey, JSON.stringify(parsed), { metadata: { updatedAt, reqType } });
      return jsonResponse({ ok: true, source: "netlify-blobs", updatedAt, reqType });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return jsonResponse({ ok: false, error: `Lỗi lưu dữ liệu cloud: ${msg}` }, 500);
    }
  }

  return jsonResponse({ ok: false, error: "Method not allowed" }, 405);
};

export const config: Config = {
  path: "/api/report-data",
  method: ["GET", "POST"],
};
