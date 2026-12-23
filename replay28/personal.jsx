import './index.css';
if (['#pripojit', '#prenos', '#astra'].includes(location.hash)) import('./desktop.jsx');
else import('./replay.jsx');
window.addEventListener('hashchange', () => location.reload());
