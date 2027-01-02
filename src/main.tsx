import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { ContextMenuProvider } from '@/context/ContextMenuContext';
import { applyBootAppearanceCache } from '@/lib/themes';
import App from './App';
import './styles/theme.css';

applyBootAppearanceCache();

const SanctuaryWindow = lazy(() =>
  import('@/components/windows/SanctuaryWindow').then((m) => ({ default: m.SanctuaryWindow }))
);
const QuickCaptureWindow = lazy(() =>
  import('@/components/windows/QuickCaptureWindow').then((m) => ({
    default: m.QuickCaptureWindow,
  }))
);
const DetachedSpaceWindow = lazy(() =>
  import('@/components/windows/DetachedSpaceWindow').then((m) => ({
    default: m.DetachedSpaceWindow,
  }))
);

function RootRouter() {
  const params = new URLSearchParams(window.location.search);
  const windowKind = params.get('window');

  if (windowKind === 'sanctuary') {
    return (
      <Suspense fallback={null}>
        <SanctuaryWindow />
      </Suspense>
    );
  }
  if (windowKind === 'quick-capture') {
    return (
      <Suspense fallback={null}>
        <QuickCaptureWindow />
      </Suspense>
    );
  }
  if (windowKind === 'space') {
    const id = params.get('spaceId') ?? params.get('id') ?? '';
    const mode = params.get('mode') ?? 'docs';
    return (
      <Suspense fallback={null}>
        <DetachedSpaceWindow spaceId={id} initialMode={mode} />
      </Suspense>
    );
  }

  return <App />;
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ContextMenuProvider>
      <RootRouter />
    </ContextMenuProvider>
  </React.StrictMode>
);
