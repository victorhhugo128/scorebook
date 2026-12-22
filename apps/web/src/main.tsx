import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { practiceStore } from './practice-store';
import { ThemeProvider } from './theme';
import './styles/global.css';

const root = ReactDOM.createRoot(document.getElementById('root')!);

// The first study opens with the settings kept in the file, unless the server takes too long
const timeout = new Promise((resolve) => setTimeout(resolve, 1500));
void Promise.race([practiceStore().sync(), timeout]).then(() =>
  root.render(
    <React.StrictMode>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </React.StrictMode>,
  ),
);
