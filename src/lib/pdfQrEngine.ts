import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import jsQR from "jsqr";
import QRCode from "qrcode";
import { PDFDocument, rgb } from "pdf-lib";
import type { QrBoundingBox, QrDetectionResult } from "../types/qrdoc";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RenderedPageInfo {
  pageNumber: number;
  dataUrl: string;
  croppedDataUrl?: string;
  widthPx: number;
  heightPx: number;
  pageWidthPt: number;
  pageHeightPt: number;
}

function getSafePdfBytes(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(bytes);
}

/**
 * Crops solid white outer margins from a rendered PDF canvas so the inner
 * document border sits directly at the image edge (used for screen display only).
 */
function trimCanvasWhiteMargins(
  sourceCanvas: HTMLCanvasElement,
): string | undefined {
  const ctx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return undefined;

  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const { data } = ctx.getImageData(0, 0, w, h);
  const threshold = 242;

  const isInk = (idx: number) =>
    data[idx] < threshold ||
    data[idx + 1] < threshold ||
    data[idx + 2] < threshold;

  let top = 0;
  for (let y = 0; y < h; y++) {
    let count = 0;
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (isInk(rowOffset + x * 4)) {
        count++;
        if (count >= 2) break;
      }
    }
    if (count >= 2) {
      top = y;
      break;
    }
  }

  let bottom = h - 1;
  for (let y = h - 1; y >= top; y--) {
    let count = 0;
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (isInk(rowOffset + x * 4)) {
        count++;
        if (count >= 2) break;
      }
    }
    if (count >= 2) {
      bottom = y;
      break;
    }
  }

  let left = 0;
  for (let x = 0; x < w; x++) {
    let count = 0;
    for (let y = top; y <= bottom; y++) {
      if (isInk((y * w + x) * 4)) {
        count++;
        if (count >= 2) break;
      }
    }
    if (count >= 2) {
      left = x;
      break;
    }
  }

  let right = w - 1;
  for (let x = w - 1; x >= left; x--) {
    let count = 0;
    for (let y = top; y <= bottom; y++) {
      if (isInk((y * w + x) * 4)) {
        count++;
        if (count >= 2) break;
      }
    }
    if (count >= 2) {
      right = x;
      break;
    }
  }

  const hasTrim = left > 4 || top > 4 || right < w - 5 || bottom < h - 5;
  const pad = 1;
  const sx = Math.max(0, left - pad);
  const sy = Math.max(0, top - pad);
  const ex = Math.min(w - 1, right + pad);
  const ey = Math.min(h - 1, bottom + pad);
  const cw = ex - sx + 1;
  const ch = ey - sy + 1;

  if (!hasTrim || cw < w * 0.25 || ch < h * 0.25) {
    return undefined;
  }

  const out = document.createElement("canvas");
  out.width = cw;
  out.height = ch;
  const outCtx = out.getContext("2d");
  if (!outCtx) return undefined;

  outCtx.fillStyle = "#ffffff";
  outCtx.fillRect(0, 0, cw, ch);
  outCtx.drawImage(sourceCanvas, sx, sy, cw, ch, 0, 0, cw, ch);
  return out.toDataURL("image/png");
}

/**
 * Renders all pages of a PDF to high-DPI PNG data URLs for viewing and printing.
 */
export async function renderPdfPages(
  pdfBytes: Uint8Array,
  scale = 2.2,
  trimOuterMargins = false,
): Promise<RenderedPageInfo[]> {
  const loadingTask = pdfjsLib.getDocument({ data: getSafePdfBytes(pdfBytes) });
  const pdf = await loadingTask.promise;
  const pages: RenderedPageInfo[] = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const baseViewport = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable");
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      viewport,
      canvas,
    }).promise;

    const fullDataUrl = canvas.toDataURL("image/png");
    const croppedDataUrl = trimOuterMargins
      ? trimCanvasWhiteMargins(canvas)
      : undefined;

    pages.push({
      pageNumber: i,
      dataUrl: fullDataUrl,
      croppedDataUrl,
      widthPx: canvas.width,
      heightPx: canvas.height,
      pageWidthPt: baseViewport.width,
      pageHeightPt: baseViewport.height,
    });
  }

  await loadingTask.destroy();
  return pages;
}

/**
 * Converts normalized percentage box (top-left origin) to PDF points (bottom-left origin).
 */
export function pctBoxToPdfBox(
  xPct: number,
  yPct: number,
  sizePct: number,
  pageNumber: number,
  pageWidthPt: number,
  pageHeightPt: number,
): QrBoundingBox {
  const clampedSizePct = Math.max(0.03, Math.min(0.6, sizePct));
  const clampedXPct = Math.max(0, Math.min(1 - clampedSizePct, xPct));
  const maxYPct = Math.max(
    0,
    1 - (clampedSizePct * pageWidthPt) / pageHeightPt,
  );
  const clampedYPct = Math.max(0, Math.min(maxYPct, yPct));

  const pdfSize = clampedSizePct * pageWidthPt;
  const pdfX = clampedXPct * pageWidthPt;
  const pdfTopFromBottom = pageHeightPt - clampedYPct * pageHeightPt;
  const pdfY = Math.max(0, pdfTopFromBottom - pdfSize);

  return {
    pageNumber,
    xPct: clampedXPct,
    yPct: clampedYPct,
    sizePct: clampedSizePct,
    pdfX,
    pdfY,
    pdfSize,
    pageWidthPt,
    pageHeightPt,
  };
}

function scanCanvasRegionWithJsQr(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
) {
  const imageData = ctx.getImageData(sx, sy, sw, sh);
  const code = jsQR(imageData.data, sw, sh, {
    inversionAttempts: "attemptBoth",
  });
  if (!code) return null;

  const xs = [
    code.location.topLeftCorner.x,
    code.location.topRightCorner.x,
    code.location.bottomRightCorner.x,
    code.location.bottomLeftCorner.x,
  ];
  const ys = [
    code.location.topLeftCorner.y,
    code.location.topRightCorner.y,
    code.location.bottomRightCorner.y,
    code.location.bottomLeftCorner.y,
  ];

  const minX = sx + Math.min(...xs);
  const maxX = sx + Math.max(...xs);
  const minY = sy + Math.min(...ys);
  const maxY = sy + Math.max(...ys);

  return {
    data: code.data,
    minX,
    minY,
    maxX,
    maxY,
  };
}

/**
 * Automatically scans every page of the PDF at high resolution using full-page and overlapping
 * tile passes to locate any QR code with pixel accuracy.
 */
export async function detectQrInPdf(
  pdfBytes: Uint8Array,
): Promise<QrDetectionResult> {
  const loadingTask = pdfjsLib.getDocument({ data: getSafePdfBytes(pdfBytes) });
  const pdf = await loadingTask.promise;

  try {
    const scanScale = 3.0;

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: scanScale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) continue;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        viewport,
        canvas,
      }).promise;

      const W = canvas.width;
      const H = canvas.height;

      // Pass 1: Full-page scan
      const fullHit = scanCanvasRegionWithJsQr(ctx, 0, 0, W, H);
      if (fullHit) {
        const box = buildBoxFromHit(
          fullHit,
          pageNum,
          W,
          H,
          baseViewport.width,
          baseViewport.height,
        );
        return {
          found: true,
          originalText: fullHit.data,
          box,
          method: "full-scan",
        };
      }

      // Pass 2: Overlapping 3x3 and 4x4 grid tiles for smaller QR codes
      for (const grid of [3, 4]) {
        const tileW = Math.round((W / grid) * 1.35);
        const tileH = Math.round((H / grid) * 1.35);
        const stepX = grid > 1 ? (W - tileW) / (grid - 1) : 0;
        const stepY = grid > 1 ? (H - tileH) / (grid - 1) : 0;

        for (let row = 0; row < grid; row++) {
          for (let col = 0; col < grid; col++) {
            const sx = Math.max(
              0,
              Math.min(W - tileW, Math.round(col * stepX)),
            );
            const sy = Math.max(
              0,
              Math.min(H - tileH, Math.round(row * stepY)),
            );
            const hit = scanCanvasRegionWithJsQr(
              ctx,
              sx,
              sy,
              Math.min(tileW, W - sx),
              Math.min(tileH, H - sy),
            );
            if (hit) {
              const box = buildBoxFromHit(
                hit,
                pageNum,
                W,
                H,
                baseViewport.width,
                baseViewport.height,
              );
              return {
                found: true,
                originalText: hit.data,
                box,
                method: "tile-scan",
              };
            }
          }
        }
      }
    }

    return {
      found: false,
      originalText: "",
      box: null,
      method: "none",
    };
  } finally {
    await loadingTask.destroy();
  }
}

function buildBoxFromHit(
  hit: { minX: number; minY: number; maxX: number; maxY: number },
  pageNumber: number,
  canvasWidth: number,
  canvasHeight: number,
  pageWidthPt: number,
  pageHeightPt: number,
): QrBoundingBox {
  const rawW = hit.maxX - hit.minX;
  const rawH = hit.maxY - hit.minY;
  const rawSize = Math.max(rawW, rawH);

  // Add subtle quiet-zone padding (7% per side) so whiteout covers module edges cleanly
  const pad = rawSize * 0.07;
  const paddedSize = rawSize + pad * 2;
  const centerX = (hit.minX + hit.maxX) / 2;
  const centerY = (hit.minY + hit.maxY) / 2;

  const leftPx = Math.max(0, centerX - paddedSize / 2);
  const topPx = Math.max(0, centerY - paddedSize / 2);

  const xPct = leftPx / canvasWidth;
  const yPct = topPx / canvasHeight;
  const sizePct = paddedSize / canvasWidth;

  return pctBoxToPdfBox(
    xPct,
    yPct,
    sizePct,
    pageNumber,
    pageWidthPt,
    pageHeightPt,
  );
}

/**
 * Generates a crisp PNG QR code data URL for preview or PDF embedding.
 */
export async function generateQrPngDataUrl(
  text: string,
  width = 640,
): Promise<string> {
  return QRCode.toDataURL(text, {
    errorCorrectionLevel: "M",
    margin: 1,
    width,
    color: {
      dark: "#000000",
      light: "#FFFFFF",
    },
  });
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(",")[1] || "";
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Replaces the target QR area in the PDF with a white mask and embeds a crisp new QR code.
 * Preserves all original vector text, fonts, borders, and layout.
 */
export async function replaceQrInPdf(
  originalPdfBytes: Uint8Array,
  placement: QrBoundingBox,
  targetUrl: string,
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(getSafePdfBytes(originalPdfBytes));
  const pages = pdfDoc.getPages();
  const pageIndex = Math.max(
    0,
    Math.min(pages.length - 1, placement.pageNumber - 1),
  );
  const page = pages[pageIndex];

  const cropBox = page.getCropBox();
  const boxX = cropBox.x;
  const boxY = cropBox.y;
  const boxW = cropBox.width;
  const boxH = cropBox.height;

  // Map normalized percentage coordinates into actual CropBox PDF points
  const pdfSize = placement.sizePct * boxW;
  const pdfX = boxX + placement.xPct * boxW;
  const pdfY = boxY + (boxH - placement.yPct * boxH - pdfSize);

  // Whiteout mask slightly larger (1.5pt) to cleanly cover old QR edges
  const maskPad = 1.5;
  page.drawRectangle({
    x: pdfX - maskPad,
    y: pdfY - maskPad,
    width: pdfSize + maskPad * 2,
    height: pdfSize + maskPad * 2,
    color: rgb(1, 1, 1),
    borderWidth: 0,
  });

  const qrPngUrl = await generateQrPngDataUrl(targetUrl, 640);
  const qrPngBytes = dataUrlToUint8Array(qrPngUrl);
  const qrImage = await pdfDoc.embedPng(qrPngBytes);

  page.drawImage(qrImage, {
    x: pdfX,
    y: pdfY,
    width: pdfSize,
    height: pdfSize,
  });

  return pdfDoc.save();
}
