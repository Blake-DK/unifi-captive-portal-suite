import path from "node:path";

/** Where uploaded images live (the portal-uploads volume). */
export const UPLOADS_DIR = path.join(process.cwd(), "public", "uploads");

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
