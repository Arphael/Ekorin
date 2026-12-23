import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sceneFromTemplate, sceneTexts, validateScene } from './scenes.ts';

const files = new Set(['assets/logo.svg', 'routes/route-a/evidence/verify.json']);
const exists = (p: string) => files.has(p);

test('templates fill the brief values, escaped, and only the text body is a claim', () => {
  const intro = sceneFromTemplate('intro', { title: 'Gear <Pro>', logo: 'assets/logo.svg', colors: ['#112233', '#fafafa'] });
  assert.match(intro, /<h1 data-text="title">Gear &lt;Pro&gt;<\/h1>/);
  assert.match(intro, /src="\/__ekorin\/assets\/logo\.svg"/);
  assert.match(intro, /background: #112233/);
  assert.deepEqual(validateScene('intro', intro, exists), []);
  const outro = sceneFromTemplate('outro', { cta: 'Rent now' });
  assert.match(outro, /data-text="cta">Rent now</);
  assert.doesNotMatch(outro, /<img/);
  assert.deepEqual(sceneTexts(outro), ['[data-text="title"]', '[data-text="cta"]']);
  assert.deepEqual(validateScene('outro', outro, exists), []);
  const text = sceneFromTemplate('text', { body: 'Saves your kit' });
  assert.deepEqual(validateScene('t', text, exists), ['composition/scenes/t.html: body claims functionality and has no data-evidence']);
  assert.deepEqual(validateScene('t', text.replace('data-evidence=""', 'data-evidence="routes/route-a/evidence/verify.json"'), exists), []);
  assert.match(validateScene('t', text.replace('data-evidence=""', 'data-evidence="routes/x/verify.json"'), exists)[0], /evidence routes\/x\/verify\.json does not exist/);
});

test('a template keeps its texts inside the insets it is given', () => {
  const html = sceneFromTemplate('intro', { inset: { top: 0.14, right: 0.111, bottom: 0.5625, left: 0.111 } });
  assert.match(html, /padding: 14vh 11\.1vw 56\.25vh 11\.1vw;/);
  assert.match(sceneFromTemplate('intro', {}), /padding: 0 10vw;/);
});

test('a free scene is self-contained and shows no product UI', () => {
  const bad = (html: string) => validateScene('s', `<html><body>${html}</body></html>`, exists);
  assert.match(bad('<script>1</script>')[0], /no scripts, iframes/);
  assert.match(bad('<iframe src="/"></iframe>')[0], /no scripts, iframes/);
  assert.match(bad('<div onclick="x()"></div>')[0], /inline event handlers/);
  assert.match(bad('<img src="https://cdn.example/x.png">')[0], /only \/__ekorin\/assets\//);
  assert.match(bad('<img src="/app/shot.png">')[0], /only \/__ekorin\/assets\//);
  assert.match(bad('<div style="background: url(//x.io/a.png)"></div>')[0], /only/);
  assert.match(bad('<img src="/__ekorin/assets/missing.png">')[0], /does not exist in assets/);
  assert.match(bad('<img src="/__ekorin/assets/../brief.md">')[0], /does not exist/);
  assert.deepEqual(bad('<img src="/__ekorin/assets/logo.svg"><img src="data:image/png;base64,AA"><a href="#x"></a>'), []);
});

test('external addresses are refused however they are written', () => {
  const bad = (html: string) => validateScene('s', `<html><body>${html}</body></html>`, exists);
  for (const html of ['<img src=https://cdn.example/x.png>', '<img src="&#104;ttps://cdn.example/x.png">', '<img src="ht\ntps://cdn.example/x.png">', '<img src="\\\\cdn.example/x.png">',
    '<img srcset="/__ekorin/assets/logo.svg 1x, https://cdn.example/x.png 2x">', '<video poster="https://cdn.example/x.png"></video>',
    '<a href="java&Tab;script:alert(1)">x</a>', '<style>a { background: image-set("https://cdn.example/x.png" 1x) }</style>'])
    assert.match(bad(html)[0] ?? '', /only \/__ekorin\/assets\//, html);
  assert.match(bad('<style>@import "https://cdn.example/x.css";</style>')[0], /no @import/);
  assert.match(bad('<meta content="0;url=https://cdn.example/" http-equiv=refresh>')[0], /no http-equiv/);
  assert.deepEqual(bad('<img src=/__ekorin/assets/logo.svg><img srcset="data:image/png;base64,AA 1x, /__ekorin/assets/logo.svg 2x">'), []);
});
