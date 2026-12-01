import { clientIp, route } from "@/server/core/http";
import { requireCentreUserWithBioData } from "@/server/auth/guard";
import { openForCentre } from "@/server/modules/distribution/service";
import { paperFileResponse, readPaperFile } from "@/server/modules/papers/files";
import { pdfResponse, renderPaperPdf, watermarkPdf } from "@/server/modules/papers/pdf";
import { getInstitutionName } from "@/server/modules/settings/service";
import { localAndUtc } from "@/server/infra/timezone";

type Ctx = { params: { id: string } };

// FR-18 time-gated access + FR-19 usage logging + FR-20 auto-USED.
// ?mode=view opens in the browser (ACCESS), default downloads (DOWNLOAD).
// Centres always get a PDF generated here with the centre code and issue time on every page,
// so a leaked copy can be traced to the centre and matched against the access log.
export const GET = route(async (req: Request, { params }: Ctx) => {
  const u = await requireCentreUserWithBioData();
  const mode = new URL(req.url).searchParams.get("mode") === "view" ? "ACCESS" : "DOWNLOAD";
  const { paper: p, centre, now } = await openForCentre(u, params.id, mode, {
    ip: clientIp(),
    userAgent: req.headers.get("user-agent"),
  });
  const base = `${p.subject.code}-${p.subject.examType}-${centre.code}`;
  const watermark = { centreCode: centre.code, issuedAt: localAndUtc(now) };
  const attachment = mode === "DOWNLOAD";

  if (p.format === "FILE" && p.fileId) {
    const { file, ext, bytes } = await readPaperFile(p.fileId);
    if (file.mimeType === "application/pdf") {
      const stamped = await watermarkPdf(bytes, watermark);
      if (stamped) return pdfResponse(stamped, `${base}.pdf`, attachment);
      console.error(`[download] paper ${params.id}: uploaded PDF could not be watermarked (encrypted or damaged); served without a watermark`);
    } else {
      console.warn(`[download] paper ${params.id}: uploaded .${ext} file can't be watermarked; served as uploaded`);
    }
    return paperFileResponse(p.fileId, (e) => `${base}.${e}`, (mime) => !attachment && mime === "application/pdf");
  }

  const pdf = await renderPaperPdf(p, { institution: await getInstitutionName(), watermark });
  return pdfResponse(pdf, `${base}.pdf`, attachment);
});

export const dynamic = "force-dynamic";
