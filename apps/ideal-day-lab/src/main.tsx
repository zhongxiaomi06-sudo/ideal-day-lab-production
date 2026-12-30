import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App';
import { LocaleProvider } from './i18n';
import { PreviewInspector } from './components/eazo/preview-inspector';
import { AnnotationMode } from './components/eazo/annotation-mode';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LocaleProvider>
      <App />
      <PreviewInspector />
      <AnnotationMode />
    </LocaleProvider>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => {
      // The editor and IndexedDB still work when the browser blocks service workers.
      document.documentElement.dataset.offlineShell = 'unavailable';
    });
  });
}
