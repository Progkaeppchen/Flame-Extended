// Layout regression fixture using the production card/grid styles. This tests
// geometry, not the live React/HA integration (covered by server tests and UI QA).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const src = p => fs.readFileSync(path.join(__dirname, '..', 'src', p), 'utf8');
const css = src('index.css').replace(/@font-face\s*\{[^}]*\}/g, '') +
  src('components/Apps/AppCard/AppCard.module.css') +
  src('components/Apps/AppGrid/AppGrid.module.css');
const card = (name, description, control = '') => '<div class="CardRow"><a class="AppCard" href="#app">' +
  '<div class="AppCardIcon"></div><div class="AppCardDetails"><h5>' + name + '</h5><span>' +
  description + '</span></div></a>' + control + '</div>';
const button = (state, glyph, disabled = false) => '<button type="button" class="ControlButton ' +
  state + '" aria-label="Test control"' + (disabled ? ' disabled' : '') +
  '><span class="ControlFace" aria-hidden="true">' + glyph + '</span></button>';
const frame = '<!doctype html><meta charset="utf-8"><style>' + css +
  'body{padding:20px}</style><main class="AppGrid" style="--apps-cols-lg:3">' +
  card('HOME ASSISTANT', 'SMARTHOME') +
  card('JELLYFIN','FILME, SERIEN &amp; KONZERTVIDEOS',button('ControlStart','▶')) +
  card('VERY LONG APPLICATION TITLE FOR OVERFLOW','LONG DESCRIPTION '.repeat(15),button('ControlStop','■')) +
  card('IMMICH','PHOTOS',button('ControlWaiting','<span class="ControlSpinner"></span>',true)) +
  '</main>';

const widths = [320,390,500,768,1000,1920];
const fixture = '<!doctype html><meta charset="utf-8"><pre id="result">PENDING</pre><script>' +
  'const frame = ' + JSON.stringify(frame) + '; const widths=' + JSON.stringify(widths) + ';' +
  `
  const result = document.getElementById('result');
  const near = (a,b) => Math.abs(a-b) < .1;
  Promise.all(widths.map(width => new Promise((resolve,reject) => {
    const iframe=document.createElement('iframe');
    iframe.style.width=width+'px';
    iframe.style.height='650px';
    iframe.onload = () => {
      try {
        const d=iframe.contentDocument;
        const rows=[...d.querySelectorAll('.CardRow')];
        if(rows.length!==4) throw Error('missing cards '+width);
        const metrics=rows.map(row=>{
          const r=row.getBoundingClientRect();
          const title=row.querySelector('h5').getBoundingClientRect();
          const desc=row.querySelector('.AppCardDetails span').getBoundingClientRect();
          const face=row.querySelector('.ControlFace');
          const btn=row.querySelector('.ControlButton');
          return {row:r,title,desc,face:face?.getBoundingClientRect(),btn:btn?.getBoundingClientRect(),
            radius:face&&d.defaultView.getComputedStyle(face).borderRadius, overflow:row.scrollWidth-row.clientWidth};
        });
        for (const [i,m] of metrics.entries()) {
          if (!near(m.title.top-m.row.top,metrics[0].title.top-metrics[0].row.top) ||
              !near(m.desc.top-m.row.top,metrics[0].desc.top-metrics[0].row.top) ||
              !near(m.desc.top-m.title.bottom,3) || !near(m.row.height,44) || m.overflow>1)
            throw Error('text/row alignment '+width+' card '+i);
          if(i>0 && (!near(m.face.width,30)||!near(m.face.height,30)||
              !near(m.btn.width,44)||!near(m.btn.height,44)||
              !near(m.row.right-m.face.right,15)||m.radius!=='6px'))
            throw Error('button geometry '+width+' card '+i);
        }
        if(d.querySelectorAll('a button').length) throw Error('nested button');
        resolve(width);
      } catch(e) { reject(e); }
    };
    iframe.srcdoc=frame;
    document.body.appendChild(iframe);
  }))).then(values=>{result.textContent='PASS '+values.join(',');},
    error=>{result.textContent='FAIL '+error.message;});
  ` + '</script>';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flame-card-layout-'));
try {
  const file=path.join(dir, 'fixture.html');
  fs.writeFileSync(file, fixture);
  const chrome=process.env.CHROME_BIN || 'google-chrome';
  const r=spawnSync(chrome, ['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-gpu',
    '--disable-background-networking','--virtual-time-budget=5000','--dump-dom',
    '--user-data-dir='+path.join(dir,'profile'), 'file://'+file], {encoding:'utf8',timeout:45000,maxBuffer:4*1024*1024});
  assert.equal(r.status,0,r.error?.message || r.stderr);
  assert.match(r.stdout, /<pre id="result">PASS 320,390,500,768,1000,1920<\/pre>/,r.stdout.slice(0,2000));
  console.log('Card geometry passes at 320, 390, 500, 768, 1000 and 1920 CSS px.');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
