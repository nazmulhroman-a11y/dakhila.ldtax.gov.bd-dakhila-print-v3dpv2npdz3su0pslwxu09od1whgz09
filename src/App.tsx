import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, testFirestoreConnection } from './lib/firebase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { WorkspacePage } from './components/WorkspacePage';
import { PublicPrintPage } from './components/PublicPrintPage';

function extractPrintDocId(pathname: string, search: string): string | null {
  const match = pathname.match(/^\/(?:dakhila-print|print)\/([a-zA-Z0-9_-]{12,64})\/?$/);
  if (match && match[1]) {
    return match[1];
  }
  const params = new URLSearchParams(search);
  const queryId = params.get('printId');
  if (queryId && /^[a-zA-Z0-9_-]{12,64}$/.test(queryId)) {
    return queryId;
  }
  return null;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [locationPath, setLocationPath] = useState(
    () => window.location.pathname + window.location.search
  );

  useEffect(() => {
    void testFirestoreConnection();

    const unsubAuth = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });

    const handlePopState = () => {
      setLocationPath(window.location.pathname + window.location.search);
    };
    window.addEventListener('popstate', handlePopState);

    return () => {
      unsubAuth();
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const navigateToPrint = (docId: string) => {
    const nextPath = `/dakhila-print/${docId}`;
    window.history.pushState({}, '', nextPath);
    setLocationPath(nextPath);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const printDocId = extractPrintDocId(
    window.location.pathname,
    window.location.search
  );

  // Keep locationPath dependency reactive
  void locationPath;

  return (
    <ErrorBoundary>
      {printDocId ? (
        <PublicPrintPage docId={printDocId} />
      ) : (
        <WorkspacePage
          user={user}
          authReady={authReady}
          onNavigatePrint={navigateToPrint}
        />
      )}
    </ErrorBoundary>
  );
}
