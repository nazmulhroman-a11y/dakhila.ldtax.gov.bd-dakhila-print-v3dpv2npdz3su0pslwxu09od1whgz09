import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, Printer } from 'lucide-react';
import { fetchDocumentForPrint } from '../lib/documentStore';
import { renderPdfPages, type RenderedPageInfo } from '../lib/pdfQrEngine';
import type { QrDocumentRecord } from '../types/qrdoc';

interface PublicPrintPageProps {
  docId: string;
}

function downloadPdfFile(bytes: Uint8Array, fileName: string) {
  const safeCopy = new Uint8Array(bytes);
  const blob = new Blob([safeCopy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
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
          setError('দুঃখিত, এই লিংকের বিপরীতে কোনো ডকুমেন্ট খুঁজে পাওয়া যায়নি।');
          setLoading(false);
          return;
        }
        setMetadata(result.metadata);
        setPdfBytes(result.pdfBytes);
        const rendered = await renderPdfPages(result.pdfBytes, 2.4);
        if (cancelled) return;
        setPages(rendered);
        document.title = result.metadata.fileName.replace(/\.pdf$/i, '') || 'দস্তাবেজ প্রিন্ট';

        const params = new URLSearchParams(window.location.search);
        if (params.get('autoprint') === '1') {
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
          setError('ডকুমেন্ট লোড করতে সমস্যা হয়েছে। অনুগ্রহ করে পুনরায় চেষ্টা করুন।');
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
    if (!metadata) return 'document-updated.pdf';
    return metadata.fileName.toLowerCase().endsWith('.pdf')
      ? metadata.fileName.replace(/\.pdf$/i, '-updated.pdf')
      : `${metadata.fileName}-updated.pdf`;
  };

  const getNewTabPrintUrl = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('autoprint', '1');
    return url.toString();
  };

  const handlePrint = () => {
    let printDialogTriggered = false;
    const onBeforePrint = () => {
      printDialogTriggered = true;
      setIframePrintNotice(false);
    };

    window.addEventListener('beforeprint', onBeforePrint, { once: true });

    try {
      window.print();
    } catch {
      // Blocked in restricted context
    }

    window.setTimeout(() => {
      window.removeEventListener('beforeprint', onBeforePrint);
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
      <div className="min-h-screen bg-[#eef4e2] flex items-center justify-center p-6">
        <div className="text-sm text-slate-700 font-medium">
          ডকুমেন্ট লোড হচ্ছে...
        </div>
      </div>
    );
  }

  if (error || !metadata) {
    return (
      <div className="min-h-screen bg-[#eef4e2] flex items-center justify-center p-6">
        <div className="bg-white border border-[#cdd5c0] rounded-md p-6 max-w-md w-full text-center space-y-3">
          <p className="text-sm text-slate-800">{error || 'ডকুমেন্ট পাওয়া যায়নি।'}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="print-sheet-wrapper min-h-screen bg-[#eef4e2] py-5 px-3 sm:px-6">
      {/* Centered Single Print Button matching the reference layout */}
      <div className="no-print flex flex-col items-center gap-2.5 mb-4">
        <button
          type="button"
          onClick={handlePrint}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#337ab7] hover:bg-[#286090] text-white text-[13px] font-medium rounded-[4px] shadow-xs transition-colors cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5" />
          <span>প্রিন্ট</span>
        </button>

        {iframePrintNotice && (
          <div className="max-w-[820px] w-full bg-white border border-[#cfd8c3] rounded-[4px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-700">
            <span>
              প্রিভিউ ফ্রেমে ব্রাউজারের সরাসরি প্রিন্ট সীমিত থাকায় PDF ডাউনলোড করা হয়েছে। সরাসরি প্রিন্ট করতে নতুন ট্যাবে খুলুন।
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {pdfBytes && (
                <button
                  type="button"
                  onClick={() => downloadPdfFile(pdfBytes, getDownloadFileName())}
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-[4px] font-medium cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>পুনরায় ডাউনলোড</span>
                </button>
              )}
              <a
                href={getNewTabPrintUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#337ab7] hover:bg-[#286090] text-white rounded-[4px] font-medium"
              >
                <ExternalLink className="w-3 h-3" />
                <span>নতুন ট্যাবে প্রিন্ট</span>
              </a>
            </div>
          </div>
        )}
      </div>

      {/* Document Sheet Frame */}
      <div className="print-paper-card max-w-[820px] mx-auto bg-white border border-[#cfd8c3] p-4 sm:p-7">
        <div className="space-y-6">
          {pages.map((page) => (
            <div
              key={page.pageNumber}
              className="print-page-break w-full"
            >
              <img
                src={page.dataUrl}
                alt={`${metadata.fileName} - পৃষ্ঠা ${page.pageNumber}`}
                className="w-full h-auto block"
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
