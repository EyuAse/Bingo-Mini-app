import React, { createContext, useContext, useState, ReactNode } from 'react';

export type PageId =
  | 'landing'
  | 'login'
  | 'signup'
  | 'games'
  | 'wallet'
  | 'deposit'
  | 'withdraw'
  | 'history'
  | 'profile'
  | 'bingo'
  | 'keno'
  | 'aviator'
  | 'affiliate'
  | 'account-info'
  | 'help'
  | 'about'
  | 'admin'
  | 'affiliate-register'
  | 'affiliate-portal';

interface AppContextType {
  currentPage: PageId;
  switchPage: (page: PageId) => void;
  toastMessage: string | null;
  showToast: (msg: string) => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [currentPage, setCurrentPage] = useState<PageId>(() => {
    if (typeof window !== 'undefined') {
      const hash = (window.location.hash || '').toLowerCase();
      const path = (window.location.pathname || '').toLowerCase();
      if (hash.startsWith('#/affiliate-portal') || path.startsWith('/affiliate-portal')) {
        return 'affiliate-portal';
      }
      if (hash.startsWith('#/affiliate-register') || path.startsWith('/affiliate-register')) {
        return 'affiliate-register';
      }
      if (hash.includes('lomibingo-admin-vbingo') || path.includes('lomibingo-admin-vbingo') || hash.includes('admin')) {
        return 'admin';
      }
    }
    return 'landing';
  });
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastTimeout, setToastTimeout] = useState<number | null>(null);

  // URL Hash routing listener for private route
  React.useEffect(() => {
    const handleHashChange = () => {
      const hash = (window.location.hash || '').toLowerCase();
      const path = (window.location.pathname || '').toLowerCase();
      if (hash.startsWith('#tgwebappdata')) return;
      if (hash.startsWith('#/affiliate-portal') || path.startsWith('/affiliate-portal')) {
        setCurrentPage('affiliate-portal');
      } else if (hash.startsWith('#/affiliate-register') || path.startsWith('/affiliate-register')) {
        setCurrentPage('affiliate-register');
      } else if (hash.includes('lomibingo-admin-vbingo') || path.includes('lomibingo-admin-vbingo') || hash.includes('admin')) {
        setCurrentPage('admin');
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const switchPage = (page: PageId) => {
    setCurrentPage(page);
    if (page === 'admin') {
      window.location.hash = '/lomibingo-Admin-vBingo';
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const showToast = (msg: string) => {
    if (toastTimeout) {
      clearTimeout(toastTimeout);
    }
    setToastMessage(msg);
    const timeout = window.setTimeout(() => {
      setToastMessage(null);
    }, 2500);
    setToastTimeout(timeout);
  };

  return (
    <AppContext.Provider value={{ currentPage, switchPage, toastMessage, showToast }}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = (): AppContextType => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
