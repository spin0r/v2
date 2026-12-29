import './styles/app.css';
import { renderApp } from './appShell.ts';

const el = document.getElementById('app');
if (el) renderApp(el);
