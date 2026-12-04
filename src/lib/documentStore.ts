import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { QrBoundingBox, QrDocumentRecord } from '../types/qrdoc';

const CHUNK_SIZE = 500_000; // <= 650,000 security rule limit

export function generateSecureDocToken(length = 22): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const array = new Uint8Array(length);
  crypto.getRandomValues(array);
  let result = '';
  for (let i = 0; i < length; i++) {
    result += alphabet[array[i] % alphabet.length];
  }
  return result;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const sliceSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const sub = bytes.subarray(i, i + sliceSize);
    chunks.push(String.fromCharCode(...sub));
  }
  return btoa(chunks.join(''));
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function ensureUserProfile(uid: string, displayName: string): Promise<void> {
  const userRef = doc(db, 'users', uid);
  const safeName = (displayName || 'User').trim().slice(0, 120) || 'User';
  try {
    const existingSnap = await getDoc(userRef);
    if (!existingSnap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName: safeName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export interface SaveDocumentInput {
  docId: string;
  ownerId: string;
  fileName: string;
  originalQrText: string;
  targetUrl: string;
  box: QrBoundingBox;
  pageCount: number;
  updatedPdfBytes: Uint8Array;
}

export async function saveProcessedDocument(input: SaveDocumentInput): Promise<void> {
  const base64Pdf = uint8ArrayToBase64(input.updatedPdfBytes);
  const chunks: string[] = [];
  for (let offset = 0; offset < base64Pdf.length; offset += CHUNK_SIZE) {
    chunks.push(base64Pdf.slice(offset, offset + CHUNK_SIZE));
  }
  if (chunks.length === 0 || chunks.length > 30) {
    throw new Error('PDF ফাইলের আকার নির্ধারিত সীমার বাইরে (সর্বোচ্চ ~১০ মেগাবাইট)।');
  }

  const sanitizedFileName =
    input.fileName.replace(/[\r\n]/g, '').trim().slice(0, 200) || 'document.pdf';
  const sanitizedOrigQr = input.originalQrText.slice(0, 2000);
  const sanitizedTargetUrl = input.targetUrl.trim().slice(0, 2048);

  const batch = writeBatch(db);
  const docRef = doc(db, 'documents', input.docId);

  batch.set(docRef, {
    docId: input.docId,
    ownerId: input.ownerId,
    fileName: sanitizedFileName,
    originalQrText: sanitizedOrigQr,
    targetUrl: sanitizedTargetUrl,
    qrPage: Math.max(1, Math.min(500, Math.round(input.box.pageNumber))),
    qrX: Number(input.box.pdfX.toFixed(2)),
    qrY: Number(input.box.pdfY.toFixed(2)),
    qrSize: Number(input.box.pdfSize.toFixed(2)),
    pageCount: Math.max(1, Math.min(500, Math.round(input.pageCount))),
    fileSize: input.updatedPdfBytes.byteLength,
    chunkCount: chunks.length,
    status: 'active',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  chunks.forEach((chunkData, index) => {
    const chunkRef = doc(db, 'documents', input.docId, 'chunks', String(index));
    batch.set(chunkRef, {
      index,
      ownerId: input.ownerId,
      data: chunkData,
      createdAt: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `documents/${input.docId}`);
  }
}

export async function fetchDocumentForPrint(
  docId: string
): Promise<{ metadata: QrDocumentRecord; pdfBytes: Uint8Array } | null> {
  if (!/^[a-zA-Z0-9_-]{12,64}$/.test(docId)) {
    return null;
  }

  const docRef = doc(db, 'documents', docId);
  let docSnap;
  try {
    docSnap = await getDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `documents/${docId}`);
  }

  if (!docSnap.exists()) {
    return null;
  }

  const raw = docSnap.data();
  const metadata: QrDocumentRecord = {
    docId: raw.docId,
    ownerId: raw.ownerId,
    fileName: raw.fileName,
    originalQrText: raw.originalQrText || '',
    targetUrl: raw.targetUrl,
    qrPage: raw.qrPage,
    qrX: raw.qrX,
    qrY: raw.qrY,
    qrSize: raw.qrSize,
    pageCount: raw.pageCount,
    fileSize: raw.fileSize,
    chunkCount: raw.chunkCount,
    status: raw.status,
    createdAt: raw.createdAt?.toDate ? raw.createdAt.toDate() : null,
    updatedAt: raw.updatedAt?.toDate ? raw.updatedAt.toDate() : null,
  };

  const chunkCount = Math.max(1, Number(raw.chunkCount || 1));
  const chunkPromises = Array.from({ length: chunkCount }, (_, i) =>
    getDoc(doc(db, 'documents', docId, 'chunks', String(i)))
  );

  let chunkSnaps;
  try {
    chunkSnaps = await Promise.all(chunkPromises);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `documents/${docId}/chunks`);
  }

  const combinedBase64 = chunkSnaps
    .map((snap) => {
      if (!snap.exists()) {
        throw new Error('ডকুমেন্টের অংশ খুঁজে পাওয়া যায়নি।');
      }
      return String(snap.data().data || '');
    })
    .join('');

  const pdfBytes = base64ToUint8Array(combinedBase64);
  return { metadata, pdfBytes };
}

export function subscribeUserDocuments(
  ownerId: string,
  onData: (docs: QrDocumentRecord[]) => void,
  onError: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'documents'), where('ownerId', '==', ownerId));
  return onSnapshot(
    q,
    (snapshot) => {
      const records: QrDocumentRecord[] = snapshot.docs.map((snap) => {
        const raw = snap.data();
        return {
          docId: raw.docId,
          ownerId: raw.ownerId,
          fileName: raw.fileName,
          originalQrText: raw.originalQrText || '',
          targetUrl: raw.targetUrl,
          qrPage: raw.qrPage,
          qrX: raw.qrX,
          qrY: raw.qrY,
          qrSize: raw.qrSize,
          pageCount: raw.pageCount,
          fileSize: raw.fileSize,
          chunkCount: raw.chunkCount,
          status: raw.status,
          createdAt: raw.createdAt?.toDate ? raw.createdAt.toDate() : null,
          updatedAt: raw.updatedAt?.toDate ? raw.updatedAt.toDate() : null,
        };
      });
      records.sort((a, b) => {
        const ta = a.createdAt ? a.createdAt.getTime() : 0;
        const tb = b.createdAt ? b.createdAt.getTime() : 0;
        return tb - ta;
      });
      onData(records);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'documents');
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function deleteProcessedDocument(
  docId: string,
  chunkCount: number
): Promise<void> {
  const batch = writeBatch(db);
  for (let i = 0; i < chunkCount; i++) {
    batch.delete(doc(db, 'documents', docId, 'chunks', String(i)));
  }
  batch.delete(doc(db, 'documents', docId));
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `documents/${docId}`);
  }
}
