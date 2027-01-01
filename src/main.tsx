import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import './visual-refresh.css';
import './design-upgrade.css';
import './design-upgrade-2.css';

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then(registration => registration.update())
      .catch(error => console.warn('PWA worker registration failed:', error));
  });
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);