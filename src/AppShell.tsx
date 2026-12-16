import { Suspense, lazy, useEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { Header } from './components/Header';
import { ThemeToggle } from './components/ThemeToggle';
import { pageMeta } from './data/seo';
import CVPage from './pages/CVPage';
import DeskPage from './pages/DeskPage';

const SmokePage = lazy(() => import('./pages/SmokePage'));

const PageTitle = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    document.title = pageMeta(pathname).title;
  }, [pathname]);

  return null;
};

const DeskShell = () => {
  useEffect(() => {
    document.documentElement.classList.remove('dark', 'theme-text-adaptive');
    document.documentElement.style.removeProperty('--adaptive-text-color');
  }, []);
  return <DeskPage />;
};

const Site = ({ children }: { children: ReactNode }) => (
  <ThemeProvider>
    <div className="relative flex min-h-screen flex-col">
      <Header />
      <ThemeToggle className="fixed right-5 top-1/2 z-30 h-10 w-10 -translate-y-1/2" />
      <Suspense fallback={null}>{children}</Suspense>
    </div>
  </ThemeProvider>
);

// The desk is the homepage: / is its main page and /publications its research page, one desk that turns between them.
// It is always the light paper desk, without the site header, theme toggle, or theme shader canvas.
const deskPaths = ['/', '/publications'];
const sitePages: Record<string, () => ReactNode> = { '/resume': () => <CVPage />, '/smoke': () => <SmokePage /> };

export const AppShell = () => {
  const pathname = useLocation().pathname.replace(/(.)\/+$/, '$1');
  const page = sitePages[pathname];

  return (
    <>
      <PageTitle />
      {deskPaths.includes(pathname) ? <DeskShell /> : page ? <Site>{page()}</Site> : <Navigate to="/" replace />}
    </>
  );
};
