/**
 * Security Rules Unit Test Suite (Dirty Dozen Adversarial Payloads)
 * Intended for execution against Firebase Firestore Emulator (@firebase/rules-unit-testing).
 */
export const dirtyDozenPayloads = [
  { name: 'Unauthenticated Document Creation', path: '/documents/abcd1234efgh5678', expected: 'PERMISSION_DENIED' },
  { name: 'Unverified Email Creation', path: '/documents/abcd1234efgh5678', expected: 'PERMISSION_DENIED' },
  { name: 'Identity Spoofing on Create', path: '/documents/abcd1234efgh5678', expected: 'PERMISSION_DENIED' },
  { name: 'Shadow Field Injection', path: '/documents/abcd1234efgh5678', expected: 'PERMISSION_DENIED' },
  { name: 'Path ID Poisoning', path: '/documents/invalid..id', expected: 'PERMISSION_DENIED' },
  { name: 'Temporal Forgery on createdAt', path: '/documents/abcd1234efgh5678', expected: 'PERMISSION_DENIED' },
  { name: 'Owner Reassignment Update', path: '/documents/abcd1234efgh5678', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized fileName Poisoning', path: '/documents/abcd1234efgh5678', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-Tenant List Scraping', path: '/documents', expected: 'PERMISSION_DENIED' },
  { name: 'Orphaned Chunk Injection', path: '/documents/abcd1234efgh5678/chunks/0', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized Chunk Exhaustion', path: '/documents/abcd1234efgh5678/chunks/0', expected: 'PERMISSION_DENIED' },
  { name: 'PII Cross-Read on Users', path: '/users/otherUser123', expected: 'PERMISSION_DENIED' }
];
