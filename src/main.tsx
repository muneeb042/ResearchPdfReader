import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import 'katex/dist/katex.min.css';
import './styles/app.css';
import './styles/themes.css';
import { App } from './App';
import { guardAgainstLoss, keepForOffline, start } from './startup';

guardAgainstLoss();
void start();
keepForOffline();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
