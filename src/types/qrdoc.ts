export interface QrBoundingBox {
  pageNumber: number;
  /** Normalized 0..1 from left edge of visible page */
  xPct: number;
  /** Normalized 0..1 from top edge of visible page */
  yPct: number;
  /** Normalized 0..1 width/height relative to page width */
  sizePct: number;
  /** PDF coordinate X in points */
  pdfX: number;
  /** PDF coordinate Y in points (bottom-left origin) */
  pdfY: number;
  /** PDF square size in points */
  pdfSize: number;
  pageWidthPt: number;
  pageHeightPt: number;
}

export interface QrDetectionResult {
  found: boolean;
  originalText: string;
  box: QrBoundingBox | null;
  method: 'full-scan' | 'tile-scan' | 'manual' | 'none';
}

export interface QrDocumentRecord {
  docId: string;
  ownerId: string;
  fileName: string;
  originalQrText: string;
  targetUrl: string;
  qrPage: number;
  qrX: number;
  qrY: number;
  qrSize: number;
  pageCount: number;
  fileSize: number;
  chunkCount: number;
  status: 'active' | 'archived';
  createdAt: Date | null;
  updatedAt: Date | null;
}
