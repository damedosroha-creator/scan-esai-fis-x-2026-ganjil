import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Register Service Worker for offline PWA caching and Background Sync
registerSW({
  immediate: true,
  onOfflineReady() {
    window.dispatchEvent(new CustomEvent('pwa-offline-ready'));
  },
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data?.type === 'SYNC_QUEUE_TRIGGER') {
      window.dispatchEvent(new CustomEvent('scan-esai-sync-trigger'));
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);
