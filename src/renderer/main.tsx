import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { getApi } from './bridge';
import { init } from './store';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('#root를 찾을 수 없습니다.');
void init(getApi());
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
