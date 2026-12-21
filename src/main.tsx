import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { connectPageToUrl, createApp } from './app';
import { App } from './ui/App';
import { AppProvider } from './ui/AppContext';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element in index.html.');

const app = createApp();
connectPageToUrl(app);

createRoot(root).render(
  <StrictMode>
    <AppProvider value={app}>
      <App />
    </AppProvider>
  </StrictMode>,
);
