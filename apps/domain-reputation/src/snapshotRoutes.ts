import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { Hono } from "hono";
import { CUSTOM_DOMAIN_ALLOWLIST } from "./customAllowlist.js";
import type { SnapshotManager } from "./snapshotManager.js";
import type { DirectoryManager } from "./directory/manager.js";
import {
  CURATED_DOMAINS_URL,
  DIRECTORY_REFRESH_MS,
  PROTOCOLS_URL,
} from "./directory/model.js";

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function wantsGzip(value: string): boolean {
  const encodings = value.split(",").map((part) => part.trim().split(";"));
  const match =
    encodings.find(([encoding]) => encoding.toLowerCase() === "gzip") ??
    encodings.find(([encoding]) => encoding === "*");
  if (!match) return false;
  const quality = match.slice(1).find((part) => part.trim().startsWith("q="));
  return !quality || Number(quality.trim().slice(2)) > 0;
}

/** Public data only. These routes never fetch upstream or accept a hostname. */
export function registerSnapshotRoutes(
  app: Hono,
  manager: SnapshotManager,
  directory?: Pick<DirectoryManager, "snapshot">,
) {
  const register = (
    path: string,
    load: () => { identity: object; payload: () => object } | null,
  ) => {
    let cached: {
      identity: object;
      text: string;
      gzip: ArrayBuffer;
      etag: string;
    } | null = null;
    app.options(
      path,
      (context) =>
        new Response(null, {
          status: 204,
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "GET, HEAD, OPTIONS",
            "access-control-allow-headers": "If-None-Match",
            "access-control-max-age": "86400",
          },
        }),
    );
    app.get(path, (context) => {
      context.header("access-control-allow-origin", "*");
      context.header("access-control-expose-headers", "ETag");
      context.header("cache-control", "no-store");
      if (new URL(context.req.url).search) {
        return context.json(
          { error: "Snapshot endpoints accept no query parameters" },
          400,
        );
      }
      const loaded = load();
      if (!loaded)
        return context.json({ error: "Snapshot is unavailable" }, 503);
      if (cached?.identity !== loaded.identity) {
        const text = JSON.stringify(loaded.payload());
        cached = {
          identity: loaded.identity,
          text,
          gzip: new Uint8Array(gzipSync(text)).buffer as ArrayBuffer,
          etag: `W/"${hash(text)}"`,
        };
      }
      context.header("cache-control", "public, max-age=300, must-revalidate");
      context.header("etag", cached.etag);
      context.header("vary", "Accept-Encoding");
      context.header("x-content-type-options", "nosniff");
      const validators = (context.req.header("if-none-match") ?? "")
        .split(",")
        .map((v) => v.trim());
      if (
        validators.some(
          (v) =>
            v === "*" ||
            v.replace(/^W\//, "") === cached!.etag.replace(/^W\//, ""),
        )
      ) {
        return context.body(null, 304);
      }
      context.header("content-type", "application/json; charset=utf-8");
      if (wantsGzip(context.req.header("accept-encoding") ?? "")) {
        context.header("content-encoding", "gzip");
        return context.body(cached.gzip);
      }
      return context.body(cached.text);
    });
  };

  register("/v1/snapshots/phishing", () => {
    const snapshot = manager.detector?.snapshot;
    if (!snapshot) return null;
    const data = {
      config: snapshot.config,
      customAllowlist: CUSTOM_DOMAIN_ALLOWLIST,
    };
    return {
      identity: snapshot,
      payload: () => ({
        schemaVersion: 1,
        dataset: "phishing",
        revision: hash(JSON.stringify(data)),
        fetchedAt: snapshot.fetchedAt,
        refreshAfterSeconds: 300,
        sources: [snapshot.sourceUrl],
        ...data,
      }),
    };
  });
  register("/v1/snapshots/directory", () => {
    const snapshot = directory?.snapshot;
    if (!snapshot) return null;
    const data = {
      protocols: snapshot.protocols,
      curatedDomains: snapshot.curatedDomains,
    };
    return {
      identity: snapshot,
      payload: () => ({
        schemaVersion: 1,
        dataset: "directory",
        revision: hash(JSON.stringify(data)),
        fetchedAt: snapshot.fetchedAt,
        refreshAfterSeconds: DIRECTORY_REFRESH_MS / 1_000,
        sources: [PROTOCOLS_URL, CURATED_DOMAINS_URL],
        ...data,
      }),
    };
  });
}
