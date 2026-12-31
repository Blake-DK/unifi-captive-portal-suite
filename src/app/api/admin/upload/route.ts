import { NextRequest, NextResponse } from "next/server";
import { writeFile } from "fs/promises";
import { requireAdmin } from "@/lib/adminGuard";
import { audit } from "@/lib/audit";
import { uploadName, uploadPath } from "@/lib/uploadPath";

export async function POST(req: NextRequest) {
  const { session, error } = await requireAdmin(req, { settings: true });
  if (error) return error;

  try {
    const formData = await req.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }

    const fileName = uploadName(file.name);
    const path = fileName && uploadPath(fileName);
    if (!fileName || !path) {
      return NextResponse.json(
        { error: "Only PNG, JPG, GIF, WebP, SVG and ICO images can be uploaded" },
        { status: 400 },
      );
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    await writeFile(path, buffer);

    audit(req, {
      actorType: "admin",
      actor: session.sub,
      action: "settings.upload",
      target: fileName,
      detail: { size: buffer.length },
    });

    return NextResponse.json({
      success: true, 
      url: `/api/uploads/${fileName}` 
    });
  } catch (error) {
    console.error("Upload error:", error);
    return NextResponse.json({ error: "Upload failed" }, { status: 500 });
  }
}
