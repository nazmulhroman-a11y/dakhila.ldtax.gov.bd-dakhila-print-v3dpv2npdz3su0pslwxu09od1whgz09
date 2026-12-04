import React, { useEffect, useState } from "react";
import { Download, ExternalLink } from "lucide-react";
import { fetchDocumentForPrint } from "../lib/documentStore";
import { renderPdfPages, type RenderedPageInfo } from "../lib/pdfQrEngine";
import type { QrDocumentRecord } from "../types/qrdoc";

interface PublicPrintPageProps {
  docId: string;
}

const PrinterIconSvg: React.FC<{ className?: string }> = ({
  className = "w-5 h-5",
}) => (
  <svg
    viewBox="0 0 36 36"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* Back tray shadow */}
    <rect x="8.5" y="5" width="19" height="8" rx="2.5" fill="#46377A" />
    {/* Top paper */}
    <path
      d="M11 4.5C11 3.39543 11.8954 2.5 13 2.5H23C24.1046 2.5 25 3.39543 25 4.5V12H11V4.5Z"
      fill="#DFDCEB"
    />
    <path
      d="M11 4.5C11 3.39543 11.8954 2.5 13 2.5H15V12H11V4.5Z"
      fill="#CECADC"
    />
    {/* Main printer body left side */}
    <path
      d="M3 14.5C3 12.8431 4.34315 11.5 6 11.5H8.5V27.5H6C4.34315 27.5 3 26.1569 3 24.5V14.5Z"
      fill="#DFDCEB"
    />
    <path
      d="M3 14.5C3 12.8431 4.34315 11.5 6 11.5V27.5C4.34315 27.5 3 26.1569 3 24.5V14.5Z"
      fill="#C5C0D6"
    />
    {/* Main printer body right side */}
    <path
      d="M27.5 11.5H30C31.6569 11.5 33 12.8431 33 14.5V24.5C33 26.1569 31.6569 27.5 30 27.5H27.5V11.5Z"
      fill="#ECEAF5"
    />
    {/* Right indicator dots */}
    <circle cx="30.2" cy="19.2" r="1.25" fill="#8C87A0" />
    <circle cx="30.2" cy="22.4" r="1.25" fill="#8C87A0" />
    <circle cx="30.2" cy="25.5" r="1.3" fill="#EA2E59" />
    {/* Center purple body */}
    <rect x="7.5" y="11.5" width="21" height="16" fill="#5D4D97" />
    {/* Lower dark purple band */}
    <rect x="7.5" y="22.5" width="21" height="5" fill="#2A2249" />
    {/* Center slot */}
    <rect x="13.5" y="17.5" width="9" height="2.8" rx="1.4" fill="#2A2249" />
    {/* Bottom output tray */}
    <rect x="9.5" y="21.5" width="17" height="11.5" rx="2.5" fill="#46377A" />
    {/* Inner output tray shadow */}
    <path
      d="M11 22H25V29.5C25 30.8807 23.8807 32 22.5 32H13.5C12.1193 32 11 30.8807 11 29.5V22Z"
      fill="#F2F0F8"
    />
    {/* Top shadow on output paper */}
    <rect x="11" y="22" width="14" height="2.4" fill="#A9A3BD" />
    {/* Printed text lines on paper */}
    <rect x="13.2" y="26.1" width="9.6" height="1.2" rx="0.6" fill="#ACA7BF" />
    <rect x="13.2" y="28.6" width="9.6" height="1.2" rx="0.6" fill="#ACA7BF" />
  </svg>
);

function downloadPdfFile(bytes: Uint8Array, fileName: string) {
  const safeCopy = new Uint8Array(bytes);
  const blob = new Blob([safeCopy], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const PublicPrintPage: React.FC<PublicPrintPageProps> = ({ docId }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<QrDocumentRecord | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pages, setPages] = useState<RenderedPageInfo[]>([]);
  const [iframePrintNotice, setIframePrintNotice] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchDocumentForPrint(docId);
        if (cancelled) return;
        if (!result) {
          setError("Sorry, no document could be found for this link.");
          setLoading(false);
          return;
        }
        setMetadata(result.metadata);
        setPdfBytes(result.pdfBytes);
        const rendered = await renderPdfPages(result.pdfBytes, 2.4, true);
        if (cancelled) return;
        setPages(rendered);
        document.title =
          result.metadata.fileName.replace(/\.pdf$/i, "") || "Print document";

        const params = new URLSearchParams(window.location.search);
        if (params.get("autoprint") === "1") {
          window.setTimeout(() => {
            try {
              window.print();
            } catch {
              // ignore
            }
          }, 250);
        }
      } catch (err) {
        if (!cancelled) {
          console.error(err);
          setError(
            "There was an issue loading the document. Please try again.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [docId]);

  const getDownloadFileName = () => {
    if (!metadata) return "document-updated.pdf";
    return metadata.fileName.toLowerCase().endsWith(".pdf")
      ? metadata.fileName.replace(/\.pdf$/i, "-updated.pdf")
      : `${metadata.fileName}-updated.pdf`;
  };

  const getNewTabPrintUrl = () => {
    const url = new URL(window.location.href);
    url.searchParams.set("autoprint", "1");
    return url.toString();
  };

  const handlePrint = () => {
    let printDialogTriggered = false;
    const onBeforePrint = () => {
      printDialogTriggered = true;
      setIframePrintNotice(false);
    };

    window.addEventListener("beforeprint", onBeforePrint, { once: true });

    try {
      window.print();
    } catch {
      // Blocked in restricted context
    }

    window.setTimeout(() => {
      window.removeEventListener("beforeprint", onBeforePrint);
      if (!printDialogTriggered) {
        // Inside sandboxed iframes (like preview mode), browser blocks window.print().
        // Automatically download the printable PDF and show a direct new-tab print option.
        if (pdfBytes) {
          downloadPdfFile(pdfBytes, getDownloadFileName());
        }
        setIframePrintNotice(true);
      }
    }, 300);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f2fde8] flex items-center justify-center p-6">
        <div className="text-sm text-slate-700 font-medium">
          Document loading...
        </div>
      </div>
    );
  }

  if (error || !metadata) {
    return (
      <div className="min-h-screen bg-[#f2fde8] flex items-center justify-center p-6">
        <div className="bg-white border border-dotted border-[#555555] rounded-[10px] p-6 max-w-md w-full text-center space-y-3">
          <p className="text-sm text-slate-800">
            {error || "ডকুমেন্ট পাওয়া যায়নি।"}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="print-sheet-wrapper dakhila-page-shell pt-10 pb-12 px-4">
      <div className="w-[794px] mx-auto">
        {/* Print Button Bar: centered on desktop, top-right on mobile viewport */}
        <div className="no-print dakhila-btn-bar gap-2.5 mb-10">
          <button
            type="button"
            onClick={handlePrint}
            className="dakhila-print-btn inline-flex items-center justify-center gap-1.5 px-3.5 py-[3px] min-w-[78px] text-[14px] leading-snug font-medium tracking-normal transition-colors cursor-pointer select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1f4ea8]"
          >
            <PrinterIconSvg className="w-[15px] h-[15px] shrink-0" />
            <span>প্রিন্ট</span>
          </button>

          {iframePrintNotice && (
            <div className="w-full max-w-[794px] bg-white border border-dotted border-[#555555] rounded-[6px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700">
              <span>
                Due to limitations on direct printing from the browser within
                the preview frame, a PDF has been downloaded. To print directly,
                please open it in a new tab.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                {pdfBytes && (
                  <button
                    type="button"
                    onClick={() =>
                      downloadPdfFile(pdfBytes, getDownloadFileName())
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-[4px] font-medium cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download again</span>
                  </button>
                )}
                <a
                  href={getNewTabPrintUrl()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#3680f7] hover:bg-[#2b73e8] text-white rounded-[4px] font-medium"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Print in a new tab</span>
                </a>
              </div>
            </div>
          )}
        </div>

        {/* Fixed-width Non-Responsive A4 Document Sheet */}
        <div className="print-paper-card dakhila-paper-sheet">
          <div className="space-y-6 print:space-y-0">
            {pages.map((page) => (
              <div
                key={page.pageNumber}
                className="print-page-break dakhila-page-frame w-full"
              >
                <img
                  src={page.croppedDataUrl || page.dataUrl}
                  alt={`${metadata.fileName} - পৃষ্ঠা ${page.pageNumber}`}
                  className="screen-only-img w-full h-auto"
                />
                <img
                  src={page.dataUrl}
                  alt={`${metadata.fileName} - পৃষ্ঠা ${page.pageNumber}`}
                  className="print-only-img w-full h-auto"
                />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
