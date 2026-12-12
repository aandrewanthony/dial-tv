import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './app/App';
import { hydrate } from './store/app';
import './style.css';
import { initTv } from './lib/tv';

// Fire TV / Android TV shell (or ?tv=1): D-pad navigation and the 10-foot layout.
initTv();

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

void hydrate();
