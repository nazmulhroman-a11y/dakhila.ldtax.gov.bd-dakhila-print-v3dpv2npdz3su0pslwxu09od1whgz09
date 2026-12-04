import React, { useEffect, useMemo, useRef, useState } from "react";
import { signInWithPopup, signOut, type User } from "firebase/auth";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  LogIn,
  LogOut,
  Search,
  Trash2,
} from "lucide-react";
import { auth, googleProvider } from "../lib/firebase";
import {
  deleteProcessedDocument,
  ensureUserProfile,
  fetchDocumentForPrint,
  generateSecureDocToken,
  saveProcessedDocument,
  subscribeUserDocuments,
} from "../lib/documentStore";
import {
  detectQrInPdf,
  generateQrPngDataUrl,
  pctBoxToPdfBox,
  renderPdfPages,
  replaceQrInPdf,
  type RenderedPageInfo,
} from "../lib/pdfQrEngine";
import type { QrBoundingBox, QrDocumentRecord } from "../types/qrdoc";
import { PdfQrInspector } from "./PdfQrInspector";

interface WorkspacePageProps {
  user: User | null;
  authReady: boolean;
  onNavigatePrint: (docId: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function formatDateBn(date: Date | null): string {
  if (!date) return "এখনই";
  return date.toLocaleDateString("bn-BD", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function triggerPdfDownload(bytes: Uint8Array, fileName: string) {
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

export const WorkspacePage: React.FC<WorkspacePageProps> = ({
  user,
  authReady,
  onNavigatePrint,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Uploaded PDF state
  const [fileName, setFileName] = useState<string>("");
  const [originalPdfBytes, setOriginalPdfBytes] = useState<Uint8Array | null>(
    null,
  );
  const [pages, setPages] = useState<RenderedPageInfo[]>([]);
  const [activePage, setActivePage] = useState<number>(1);
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [isDetecting, setIsDetecting] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // QR detection & configuration state
  const [originalQrText, setOriginalQrText] = useState<string>("");
  const [detectionNote, setDetectionNote] = useState<string>("");
  const [box, setBox] = useState<QrBoundingBox | null>(null);
  const [pendingDocId, setPendingDocId] = useState<string>(() =>
    generateSecureDocToken(),
  );
  const [linkMode, setLinkMode] = useState<"print-page" | "custom">(
    "print-page",
  );
  const [customUrl, setCustomUrl] = useState<string>("");
  const [newQrPreviewUrl, setNewQrPreviewUrl] = useState<string>("");
  const [showNewQrOverlay, setShowNewQrOverlay] = useState<boolean>(true);

  // Processing & result state
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [completedResult, setCompletedResult] = useState<{
    docId: string;
    fileName: string;
    targetUrl: string;
    printUrl: string;
    pdfBytes: Uint8Array;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Saved documents table state
  const [savedDocs, setSavedDocs] = useState<QrDocumentRecord[]>([]);
  const [docsLoading, setDocsLoading] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [downloadingDocId, setDownloadingDocId] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState<boolean>(false);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const generatedPrintUrl = `${origin}/dakhila-print/${pendingDocId}`;
  const effectiveTargetUrl =
    linkMode === "print-page" ? generatedPrintUrl : customUrl.trim();

  // Generate live QR preview image whenever target URL changes
  useEffect(() => {
    let cancelled = false;
    const urlToEncode = effectiveTargetUrl || generatedPrintUrl;
    generateQrPngDataUrl(urlToEncode, 320)
      .then((dataUrl) => {
        if (!cancelled) setNewQrPreviewUrl(dataUrl);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [effectiveTargetUrl, generatedPrintUrl]);

  // Subscribe to user's saved documents
  useEffect(() => {
    if (!authReady || !user) {
      setSavedDocs([]);
      setDocsLoading(false);
      return;
    }
    setDocsLoading(true);
    const unsub = subscribeUserDocuments(
      user.uid,
      (docs) => {
        setSavedDocs(docs);
        setDocsLoading(false);
      },
      (err) => {
        console.error(err);
        setDocsLoading(false);
      },
    );
    return () => unsub();
  }, [authReady, user]);

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return savedDocs;
    return savedDocs.filter(
      (d) =>
        d.fileName.toLowerCase().includes(q) ||
        d.docId.toLowerCase().includes(q) ||
        d.originalQrText.toLowerCase().includes(q) ||
        d.targetUrl.toLowerCase().includes(q),
    );
  }, [savedDocs, searchQuery]);

  const handleGoogleSignIn = async (): Promise<User | null> => {
    setAuthBusy(true);
    setStatusError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await ensureUserProfile(cred.user.uid, cred.user.displayName || "User");
      return cred.user;
    } catch (err) {
      console.error(err);
      setStatusError(
        "Google sign-in could not be completed. If pop-ups are blocked, please allow them.",
      );
      return null;
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const processLoadedPdf = async (bytes: Uint8Array, name: string) => {
    setStatusError(null);
    setCompletedResult(null);
    setIsParsing(true);
    setIsDetecting(true);
    setFileName(name);
    setOriginalPdfBytes(bytes);
    setPendingDocId(generateSecureDocToken());

    try {
      const rendered = await renderPdfPages(bytes, 2.0);
      setPages(rendered);
      setActivePage(1);

      const detection = await detectQrInPdf(bytes);
      if (detection.found && detection.box) {
        setBox(detection.box);
        setActivePage(detection.box.pageNumber);
        setOriginalQrText(detection.originalText);
        setDetectionNote(
          `Page ${detection.box.pageNumber}-This QR code has been automatically detected.`,
        );
      } else {
        setOriginalQrText("");
        const first = rendered[0];
        if (first) {
          setBox(
            pctBoxToPdfBox(
              0.45,
              0.55,
              0.13,
              1,
              first.pageWidthPt,
              first.pageHeightPt,
            ),
          );
        } else {
          setBox(null);
        }
        setDetectionNote(
          "No QR code found during the automatic scan—drag the green box in the preview to position it correctly.",
        );
      }
    } catch (err) {
      console.error(err);
      setStatusError(
        "The PDF file could not be read. Please upload a valid and unlocked PDF file.",
      );
      setPages([]);
      setOriginalPdfBytes(null);
      setBox(null);
    } finally {
      setIsParsing(false);
      setIsDetecting(false);
    }
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    if (
      file.type !== "application/pdf" &&
      !file.name.toLowerCase().endsWith(".pdf")
    ) {
      setStatusError("Please upload only PDF (.pdf) files.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setStatusError("You can upload a PDF of up to 10 MB.");
      return;
    }
    const buf = await file.arrayBuffer();
    await processLoadedPdf(new Uint8Array(buf), file.name);
  };

  const handleLoadSamplePdf = async () => {
    setStatusError(null);
    try {
      const res = await fetch("/assets/aistudio/qr_sample_c726bd42.pdf");
      if (!res.ok) throw new Error("Sample file not found");
      const buf = await res.arrayBuffer();
      await processLoadedPdf(new Uint8Array(buf), "dakhila-sample.pdf");
    } catch (err) {
      console.error(err);
      setStatusError("Sample file not found");
    }
  };

  const handleRedetect = async () => {
    if (!originalPdfBytes) return;
    setIsDetecting(true);
    setStatusError(null);
    try {
      const detection = await detectQrInPdf(originalPdfBytes);
      if (detection.found && detection.box) {
        setBox(detection.box);
        setActivePage(detection.box.pageNumber);
        setOriginalQrText(detection.originalText);
        setDetectionNote(
          `Page ${detection.box.pageNumber}This QR code has been detected again.`,
        );
      } else {
        setDetectionNote(
          "Not automatically detected—manually drag the green box into position.",
        );
      }
    } finally {
      setIsDetecting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!originalPdfBytes || !box) {
      setStatusError("First, upload a PDF and confirm the QR code's position.");
      return;
    }
    if (!effectiveTargetUrl) {
      setStatusError("Enter a valid link for the new QR code.");
      return;
    }

    setIsSubmitting(true);
    setStatusError(null);

    try {
      let activeUser = user;
      if (!activeUser) {
        activeUser = await handleGoogleSignIn();
        if (!activeUser) {
          setIsSubmitting(false);
          return;
        }
      }

      const docId = pendingDocId;
      const finalTargetUrl =
        linkMode === "print-page"
          ? `${origin}/dakhila-print/${docId}`
          : customUrl.trim();
      const printUrl = `${origin}/dakhila-print/${docId}`;

      const updatedPdfBytes = await replaceQrInPdf(
        originalPdfBytes,
        box,
        finalTargetUrl,
      );

      await saveProcessedDocument({
        docId,
        ownerId: activeUser.uid,
        fileName: fileName || "document.pdf",
        originalQrText,
        targetUrl: finalTargetUrl,
        box,
        pageCount: pages.length || 1,
        updatedPdfBytes,
      });

      const downloadName = fileName.toLowerCase().endsWith(".pdf")
        ? fileName.replace(/\.pdf$/i, "-updated.pdf")
        : `${fileName}-updated.pdf`;

      setCompletedResult({
        docId,
        fileName: downloadName,
        targetUrl: finalTargetUrl,
        printUrl,
        pdfBytes: updatedPdfBytes,
      });

      // Prepare fresh token for next submission
      setPendingDocId(generateSecureDocToken());
    } catch (err) {
      console.error(err);
      setStatusError(
        err instanceof Error
          ? err.message
          : "There was an issue with processing and storing the document.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopy = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(
        () => setCopiedId((prev) => (prev === id ? null : prev)),
        2000,
      );
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownloadSaved = async (record: QrDocumentRecord) => {
    setDownloadingDocId(record.docId);
    try {
      const fetched = await fetchDocumentForPrint(record.docId);
      if (fetched) {
        const downloadName = record.fileName.toLowerCase().endsWith(".pdf")
          ? record.fileName.replace(/\.pdf$/i, "-updated.pdf")
          : `${record.fileName}-updated.pdf`;
        triggerPdfDownload(fetched.pdfBytes, downloadName);
      }
    } finally {
      setDownloadingDocId(null);
    }
  };

  const handleDeleteSaved = async (record: QrDocumentRecord) => {
    try {
      await deleteProcessedDocument(record.docId, record.chunkCount);
      setConfirmDeleteId(null);
    } catch (err) {
      console.error(err);
      setStatusError("ডকুমেন্ট মুছতে সমস্যা হয়েছে।");
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones, gap-8, single-line controls */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#upload"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            QRDoc Studio
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a
              href="#upload"
              className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              PDF Upload
            </a>
            <a
              href="#documents"
              className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Saved list
            </a>
            <a
              href="#deploy-guide"
              className="hover:text-slate-900 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              Deployment Guide
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {!authReady ? (
              <span className="text-xs text-slate-500 whitespace-nowrap">
                Loading...
              </span>
            ) : user ? (
              <div className="flex items-center gap-3">
                <span className="hidden sm:inline text-xs font-medium text-slate-600 truncate max-w-[160px]">
                  {user.displayName || user.email}
                </span>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={authBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{authBusy ? "Please wait..." : "Google Sign in"}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 space-y-12">
        {/* Workspace Hero & Upload Studio */}
        <section id="upload" className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                QR Code Modification and Verification Portal for PDF Documents
              </h1>
              <p className="text-sm sm:text-base text-slate-600">
                When a PDF is uploaded, the system automatically locates the old
                QR code, replaces it with a QR code linked to the new print
                page, and saves it to Firebase.
              </p>
            </div>

            <button
              type="button"
              onClick={handleLoadSamplePdf}
              disabled={isParsing}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              <span>Load sample entry</span>
            </button>
          </div>

          {statusError && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-800">
              {statusError}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Upload Dropzone & PDF QR Inspector */}
            <div className="lg:col-span-7 space-y-5">
              {/* Upload Area */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const dropped = e.dataTransfer.files?.[0];
                  void handleFileSelected(dropped);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`border border-dashed rounded-xl p-6 text-center transition-colors cursor-pointer ${
                  isDragging
                    ? "border-teal-600 bg-teal-50/70"
                    : "border-slate-300 bg-white hover:border-slate-400"
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={(e) => {
                    const selected = e.target.files?.[0];
                    void handleFileSelected(selected);
                    e.target.value = "";
                  }}
                  className="hidden"
                />
                <div className="flex flex-col items-center gap-2">
                  <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center text-slate-700">
                    <FileUp className="w-5 h-5" />
                  </div>
                  <div className="text-sm font-medium text-slate-900">
                    {fileName
                      ? `Selected file: ${fileName}`
                      : "Drag a PDF file here, or click to select one."}
                  </div>
                  <div className="text-xs text-slate-500">
                    Maximum 10 MB · Any PDF with one or more pages is supported
                  </div>
                </div>
              </div>

              {/* Parsing Loader or Inspector */}
              {isParsing && (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-600">
                  Analyzing PDF pages and scanning QR codes...
                </div>
              )}

              {!isParsing && pages.length > 0 && (
                <PdfQrInspector
                  pages={pages}
                  activePage={activePage}
                  onPageChange={setActivePage}
                  box={box}
                  onBoxChange={setBox}
                  newQrPreviewUrl={newQrPreviewUrl}
                  showNewQrOverlay={showNewQrOverlay}
                  onToggleOverlay={setShowNewQrOverlay}
                  onRedetect={handleRedetect}
                  isDetecting={isDetecting}
                />
              )}
            </div>

            {/* Right Column: QR Settings & Submit Panel */}
            <div className="lg:col-span-5 space-y-5">
              <form
                onSubmit={handleSubmit}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
              >
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-slate-900">
                    QR Code replacement settings
                  </h2>
                  <p className="text-xs text-slate-500">
                    {detectionNote ||
                      "Once a PDF is uploaded, the previous QR information and location will be displayed here."}
                  </p>
                </div>

                {/* Detected Old QR Content */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700">
                    Previously identified QR link / text
                  </label>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs font-mono text-slate-700 break-all min-h-[38px] flex items-center">
                    {originalQrText || "No previous QR text found"}
                  </div>
                </div>

                {/* Link Mode Selector */}
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-slate-700">
                    Which link should be placed in the new QR code?
                  </label>
                  <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setLinkMode("print-page")}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        linkMode === "print-page"
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Print page link
                    </button>
                    <button
                      type="button"
                      onClick={() => setLinkMode("custom")}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        linkMode === "custom"
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      Custom Link
                    </button>
                  </div>

                  {linkMode === "print-page" ? (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 space-y-1">
                      <div className="text-xs text-slate-600">
                        Scanning will take you directly to a simple print page:
                      </div>
                      <div className="text-xs font-mono text-teal-800 break-all">
                        {generatedPrintUrl}
                      </div>
                    </div>
                  ) : (
                    <input
                      type="url"
                      required
                      placeholder="https://example.com/verify"
                      value={customUrl}
                      onChange={(e) => setCustomUrl(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600 font-mono"
                    />
                  )}
                </div>

                {/* Live New QR Preview */}
                <div className="flex items-center gap-4 pt-1">
                  <div className="w-24 h-24 shrink-0 border border-slate-200 rounded-lg bg-white p-1.5 flex items-center justify-center">
                    {newQrPreviewUrl ? (
                      <img
                        src={newQrPreviewUrl}
                        alt="New QR preview"
                        className="w-full h-full object-contain"
                      />
                    ) : null}
                  </div>
                  <div className="space-y-1 text-xs text-slate-600">
                    <div className="font-medium text-slate-900">
                      New QR preview
                    </div>
                    <div>
                      {box
                        ? `পৃষ্ঠা ${box.pageNumber} · X: ${Math.round(box.pdfX)}pt · Y: ${Math.round(box.pdfY)}pt · আকার: ${Math.round(box.pdfSize)}pt`
                        : "PDF আপলোডের পর অবস্থান নির্ধারিত হবে"}
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={
                    !originalPdfBytes || !box || isSubmitting || isParsing
                  }
                  className="w-full py-2.5 px-4 bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting
                    ? "Processing and saving..."
                    : "Submit and change QR"}
                </button>
              </form>

              {/* Completed Output Card */}
              {completedResult && (
                <div className="bg-white border border-teal-300 rounded-xl p-6 space-y-4">
                  <div className="space-y-1">
                    <h3 className="text-base font-semibold text-slate-900">
                      Update complete and saved to Firebase
                    </h3>
                    <p className="text-xs text-slate-600">
                      Download the updated PDF from below, or view the print
                      page via the scan link.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        triggerPdfDownload(
                          completedResult.pdfBytes,
                          completedResult.fileName,
                        )
                      }
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download updated PDF</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onNavigatePrint(completedResult.docId)}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-[#337ab7] hover:bg-[#286090] text-white text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>View print page</span>
                    </button>
                  </div>

                  <div className="space-y-1.5 pt-1">
                    <div className="text-xs font-medium text-slate-700">
                      New QR scan link (print page):
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={completedResult.printUrl}
                        className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(completedResult.printUrl, "result-url")
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer shrink-0"
                      >
                        {copiedId === "result-url" ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-teal-700" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Saved Documents Section */}
        <section id="documents" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-lg font-semibold text-slate-900">
                Saved PDF and QR documents
              </h2>
              <p className="text-xs text-slate-500">
                A list of all your updated documents stored in Firebase
                Firestore
              </p>
            </div>

            {user && (
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search using a file or link..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
                />
              </div>
            )}
          </div>

          {!user ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-3">
              <p className="text-sm text-slate-600">
                Sign in with Google to view saved documents and save new
                documents to Firebase.
              </p>
              <button
                type="button"
                onClick={handleGoogleSignIn}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 transition-colors cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign in with Google</span>
              </button>
            </div>
          ) : docsLoading ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              {[1, 2, 3].map((row) => (
                <div
                  key={row}
                  className="h-10 bg-slate-100 rounded-md animate-pulse"
                />
              ))}
            </div>
          ) : filteredDocs.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
              <p className="text-sm text-slate-600">
                {searchQuery
                  ? "Not found—try using different words."
                  : "No updated PDF has been saved yet. Get started by uploading a PDF above."}
              </p>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                      <th className="py-3 px-4">Document</th>
                      <th className="py-3 px-4">QR Link</th>
                      <th className="py-3 px-4">Information</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {filteredDocs.map((item) => {
                      const itemPrintUrl = `${origin}/dakhila-print/${item.docId}`;
                      return (
                        <tr
                          key={item.docId}
                          className="hover:bg-slate-50/70 transition-colors"
                        >
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">
                              {item.fileName}
                            </div>
                            <div className="font-mono text-slate-500 mt-0.5">
                              {item.docId}
                            </div>
                          </td>
                          <td className="py-3 px-4 max-w-[260px]">
                            <div className="font-mono text-teal-800 truncate">
                              {item.targetUrl}
                            </div>
                            {item.originalQrText && (
                              <div className="text-slate-400 truncate mt-0.5">
                                Previous: {item.originalQrText}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-slate-600 tabular-nums whitespace-nowrap">
                            {item.pageCount} Page · {formatBytes(item.fileSize)}{" "}
                            · {formatDateBn(item.createdAt)}
                          </td>
                          <td className="py-3 px-4">
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => onNavigatePrint(item.docId)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#286090] bg-blue-50 rounded-md hover:bg-blue-100 whitespace-nowrap cursor-pointer"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>Print Page</span>
                              </button>

                              <button
                                type="button"
                                disabled={downloadingDocId === item.docId}
                                onClick={() => handleDownloadSaved(item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 whitespace-nowrap cursor-pointer disabled:opacity-50"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>
                                  {downloadingDocId === item.docId
                                    ? "..."
                                    : "PDF"}
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() =>
                                  handleCopy(itemPrintUrl, item.docId)
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 whitespace-nowrap cursor-pointer"
                              >
                                {copiedId === item.docId ? (
                                  <Check className="w-3.5 h-3.5 text-teal-700" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>

                              {confirmDeleteId === item.docId ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSaved(item)}
                                    className="px-2 py-1 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700 cursor-pointer"
                                  >
                                    Sure
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="px-2 py-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(item.docId)}
                                  className="p-1.5 text-slate-500 hover:text-red-600 rounded-md hover:bg-red-50 cursor-pointer"
                                  aria-label="delete"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        {/* GitHub & Vercel Deployment Guide */}
        <section
          id="deploy-guide"
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-900">
            Guide to deploying on GitHub and Vercel
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-xs text-slate-600 leading-relaxed">
            <div className="space-y-1">
              <div className="font-semibold text-slate-900">
                01. Push code to GitHub
              </div>
              <p>
                Push the project code to a GitHub repository. For routing, use
                direct printing.{" "}
                <span className="font-mono text-slate-800">vercel.json</span> It
                has already been added.
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-slate-900">
                02. Deploy using Vercel
              </div>
              <p>
                Import the GitHub repository from the Vercel dashboard. Build
                command:{" "}
                <span className="font-mono text-slate-800">npm run build</span>{" "}
                And Output:{" "}
                <span className="font-mono text-slate-800">dist</span>।
              </p>
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-slate-900">
                ০৩. Firebase Domain Approval
              </div>
              <p>
                Received after deployment{" "}
                <span className="font-mono text-slate-800">.vercel.app</span>{" "}
                Add the domain in Firebase Console → Authentication → Settings →
                Authorized domains.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};
