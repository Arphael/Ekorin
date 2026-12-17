import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '../shared/base.css';
import './style.css';
import { createApp, h, ref, onMounted } from 'vue';
import { vectorize, showShapes } from '../shared/vectorize.js';

const ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1F3A8A" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v5M21 12h-5"/></svg>';

const App = {
  setup() {
    const count = ref(0);
    onMounted(() => setInterval(() => { count.value++; }, 500));
    return () => h('div', { class: 'wrap' }, [
      h('div', { class: 'counter' }, [
        h('span', { class: 'label' }, 'Items'),
        h('span', { class: 'num', key: count.value }, String(count.value)),
      ]),
      h('div', { class: 'bar' }, [h('div', { class: 'fill', style: { width: (count.value % 10) * 10 + '%' } })]),
      h('div', { class: 'card', 'data-testid': 'card' }, [
        h('div', { class: 'row' }, [
          h('img', { class: 'photo', src: '/lens.png', alt: '' }),
          h('div', { class: 'meta' }, [
            h('div', { class: 'title' }, [h('span', { class: 'icon', innerHTML: ICON }), 'Otterlens 35mm f/1.4']),
            h('div', { class: 'price' }, '45 / day'),
            h('span', { class: 'badge' }, 'Available'),
          ]),
        ]),
        h('p', { class: 'desc' }, 'Fast prime for low light and street work. Weather sealed, quiet autofocus, ships with hood and both caps.'),
      ]),
    ]);
  },
};

createApp(App).mount('#app');
window.__ek.vectorize = vectorize;
window.__ek.showShapes = showShapes;
