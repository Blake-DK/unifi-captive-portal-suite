import path from "node:path";

/** Where uploaded images live (the portal-uploads volume). */
export const UPLOADS_DIR = path.join(process.cwd(), "public", "uploads");

const IMAGE_NAME = /^(.*)\.(png|jpe?g|gif|webp|svg|ico)$/i;

/**
 * Name to store an upload under, or null when it is not an image. The original
 * name comes from the client, so only its last segment's plain characters are
 * kept; the timestamp keeps names unique.
 */
export function uploadName(original: string, now: number = Date.now()): string | null {
  const m = IMAGE_NAME.exec(original.split(/[/\\]/).pop() ?? "");
  if (!m) return null;
  const base = m[1].replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 80) || "image";
  return `${now}_${base}.${m[2].toLowerCase()}`;
}

/**
 * Absolute path of an uploaded file, or null when `filename` is not a plain
 * file name. The route parameter arrives URL-decoded, so it is validated here.
 */
export function uploadPath(filename: string, dir: string = UPLOADS_DIR): string | null {
  if (!filename || filename === "." || filename === "..") return null;
  if (/[/\\\0]/.test(filename)) return null;
  const resolved = path.resolve(dir, filename);
  return path.dirname(resolved) === path.resolve(dir) ? resolved : null;
}
