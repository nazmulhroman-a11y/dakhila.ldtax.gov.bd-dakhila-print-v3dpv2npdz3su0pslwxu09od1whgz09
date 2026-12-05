import React, { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ScanSearch } from "lucide-react";
import type { QrBoundingBox } from "../types/qrdoc";
import { pctBoxToPdfBox, type RenderedPageInfo } from "../lib/pdfQrEngine";

interface PdfQrInspectorProps {
  pages: RenderedPageInfo[];
  activePage: number;
  onPageChange: (page: number) => void;
  box: QrBoundingBox | null;
  onBoxChange: (box: QrBoundingBox) => void;
  newQrPreviewUrl: string;
  showNewQrOverlay: boolean;
  onToggleOverlay: (val: boolean) => void;
  onRedetect: () => void;
  isDetecting: boolean;
}

type DragMode = "move" | "resize" | null;

export const PdfQrInspector: React.FC<PdfQrInspectorProps> = ({
  pages,
  activePage,
  onPageChange,
  box,
  onBoxChange,
  newQrPreviewUrl,
  showNewQrOverlay,
  onToggleOverlay,
  onRedetect,
  isDetecting,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragState, setDragState] = useState<{
    mode: DragMode;
    startX: number;
    startY: number;
    initialBox: QrBoundingBox;
  } | null>(null);

  const currentPage =
    pages.find((p) => p.pageNumber === activePage) || pages[0];
  if (!currentPage) return null;

  const isBoxOnCurrentPage = box && box.pageNumber === currentPage.pageNumber;

  const handlePointerDown = (
    e: React.PointerEvent,
    mode: "move" | "resize",
  ) => {
    if (!box) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDragState({
      mode,
      startX: e.clientX,
      startY: e.clientY,
      initialBox: box,
    });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!dragState || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dxPct = (e.clientX - dragState.startX) / rect.width;
    const dyPct = (e.clientY - dragState.startY) / rect.height;
    const { initialBox } = dragState;

    if (dragState.mode === "move") {
      const updated = pctBoxToPdfBox(
        initialBox.xPct + dxPct,
        initialBox.yPct + dyPct,
        initialBox.sizePct,
        currentPage.pageNumber,
        currentPage.pageWidthPt,
        currentPage.pageHeightPt,
      );
      onBoxChange(updated);
    } else if (dragState.mode === "resize") {
      const delta = Math.max(dxPct, dyPct);
      const updated = pctBoxToPdfBox(
        initialBox.xPct,
        initialBox.yPct,
        initialBox.sizePct + delta,
        currentPage.pageNumber,
        currentPage.pageWidthPt,
        currentPage.pageHeightPt,
      );
      onBoxChange(updated);
    }
  };

  const handlePointerUp = () => {
    setDragState(null);
  };

  const placeDefaultBoxOnPage = () => {
    const defaultBox = pctBoxToPdfBox(
      0.45,
      0.55,
      0.13,
      currentPage.pageNumber,
      currentPage.pageWidthPt,
      currentPage.pageHeightPt,
    );
    onBoxChange(defaultBox);
  };

  const aspectBoxHeightPct =
    isBoxOnCurrentPage && currentPage.pageHeightPt > 0
      ? (box.sizePct * currentPage.pageWidthPt) / currentPage.pageHeightPt
      : 0;

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="flex items-center gap-2">
          {pages.length > 1 && (
            <div className="inline-flex items-center gap-1 border border-slate-200 bg-white rounded-lg p-0.5">
              <button
                type="button"
                disabled={activePage <= 1}
                onClick={() => onPageChange(activePage - 1)}
                className="p-1.5 text-slate-600 hover:text-slate-900 disabled:opacity-40 cursor-pointer"
                aria-label="Next Page"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                Page {activePage} / {pages.length}
              </span>
              <button
                type="button"
                disabled={activePage >= pages.length}
                onClick={() => onPageChange(activePage + 1)}
                className="p-1.5 text-slate-600 hover:text-slate-900 disabled:opacity-40 cursor-pointer"
                aria-label="পরবর্তী পৃষ্ঠা"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}

          <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
            <button
              type="button"
              onClick={() => onToggleOverlay(false)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                !showNewQrOverlay
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Main document
            </button>
            <button
              type="button"
              onClick={() => onToggleOverlay(true)}
              className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showNewQrOverlay
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              New QR preview
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!isBoxOnCurrentPage && (
            <button
              type="button"
              onClick={placeDefaultBoxOnPage}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Place a QR code on this page
            </button>
          )}
          <button
            type="button"
            onClick={onRedetect}
            disabled={isDetecting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ScanSearch className="w-3.5 h-3.5" />
            {isDetecting ? "Searching..." : "Search for QR again"}
          </button>
        </div>
      </div>

      {/* Document Viewport */}
      <div className="bg-slate-100 border border-slate-200 rounded-xl p-3 sm:p-5 overflow-auto">
        <div
          ref={containerRef}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="relative mx-auto bg-white border border-slate-300 shadow-xs select-none"
          style={{
            maxWidth: "640px",
            aspectRatio: `${currentPage.pageWidthPt} / ${currentPage.pageHeightPt}`,
          }}
        >
          <img
            src={currentPage.dataUrl}
            alt={`PDF Page ${currentPage.pageNumber}`}
            draggable={false}
            className="w-full h-full block pointer-events-none"
          />

          {isBoxOnCurrentPage && (
            <div
              onPointerDown={(e) => handlePointerDown(e, "move")}
              title="Change the position of the QR code by dragging it."
              style={{
                left: `${box.xPct * 100}%`,
                top: `${box.yPct * 100}%`,
                width: `${box.sizePct * 100}%`,
                height: `${aspectBoxHeightPct * 100}%`,
              }}
              className={`absolute cursor-move touch-none transition-shadow ${
                showNewQrOverlay
                  ? "ring-2 ring-teal-600 bg-white"
                  : "ring-2 ring-teal-600 bg-teal-500/15"
              }`}
            >
              {showNewQrOverlay && newQrPreviewUrl && (
                <img
                  src={newQrPreviewUrl}
                  alt="New QR preview"
                  draggable={false}
                  className="w-full h-full object-contain pointer-events-none p-[2%]"
                />
              )}

              {/* Corner Resize Handle */}
              <div
                onPointerDown={(e) => handlePointerDown(e, "resize")}
                title="Adjust the size"
                className="absolute -right-1.5 -bottom-1.5 w-3.5 h-3.5 bg-teal-700 border-2 border-white rounded-xs cursor-nwse-resize"
              />
            </div>
          )}
        </div>
      </div>

      <p className="text-xs text-slate-500 px-1">
        You can fine-tune the size of the QR code by dragging the green box or
        using the corner handles.
      </p>
    </div>
  );
};
