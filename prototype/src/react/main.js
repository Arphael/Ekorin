import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '../shared/base.css';
import './style.css';
import { createElement as h, useState, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';

function App() {
  const [tick, setTick] = useState(0);
  const sq = useRef(null);
  const rnd = useRef(Math.random().toFixed(6));
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 700);
    const a = sq.current.animate(
      [{ transform: 'translateX(0) rotate(0deg)' }, { transform: 'translateX(330px) rotate(180deg)' }],
      { duration: 2000, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' },
    );
    return () => { clearInterval(id); a.cancel(); };
  }, []);
  return h('div', { className: 'wrap' },
    h('div', { className: 'row' }, h('span', { className: 'label' }, 'Tick'), h('span', { className: 'num' }, tick)),
    h('div', { className: 'track' }, h('div', { ref: sq, className: 'sq' })),
    h('div', { className: 'meta' }, `Clock ${new Date().toISOString().slice(11, 23)} · rnd ${rnd.current}`),
  );
}

createRoot(document.getElementById('app')).render(h(App));
