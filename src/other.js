// Mode "Lainnya": kamera dan perekam suara
import { invoke } from '@tauri-apps/api/core';
import { RnnoiseWorkletNode, loadRnnoise } from '@sapphi-red/web-noise-suppressor';
import workletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import wasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import simdUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';

const img = name => '<img src="/Asset/' + name + '.svg" alt="">';

// ===== DAFTAR MENU "LAINNYA" =====
// Menambah menu baru = tambah satu entri di sini.
// icon: nama file di /Asset, html: isi panel, open/close: (opsional) saat panel dibuka/ditutup
const PAGES = {
  cam: {
    title: 'Kamera',
    icon: 'Camera',
    html: `

      <div data-sec="cam">
        <div class="oth-stage">
          <video id="camV" class="mirror" autoplay playsinline muted></video>
          <span id="camTime"></span>
        </div>
        <div class="oth-bar">
          <div class="oth-side">
            <button data-cam="foto" class="on">Foto</button>
            <button data-cam="video">Video</button>
          </div>
          <button id="camShot" class="shutter" title="Ambil foto" aria-label="Ambil foto"></button>
          <div class="oth-side end">
            <button id="camMirror" title="Cermin" aria-label="Cermin">${img('Mirror')}</button>
            <button id="camNext">Ganti</button>
          </div>
        </div>
      </div>

      <div data-sec="rec" hidden>
        <div class="oth-stage">
          <div id="recTime">00:00</div>
          <audio id="recPlay" controls hidden></audio>
        </div>
        <div class="oth-bar">
          <div class="oth-side"></div>
          <div class="oth-side">
            <button id="recDrop" title="Buang" aria-label="Buang" hidden>${img('Delete')}</button>
            <button id="recGo" class="shutter" title="Rekam" aria-label="Rekam"></button>
            <button id="recSave" title="Simpan" aria-label="Simpan" hidden>${img('Save')}</button>
          </div>
          <label class="oth-side end"><input type="checkbox" id="recNr" checked> Kurangi kebisingan</label>
        </div>
      </div>

      <div data-sec="scr" hidden>
        <div class="oth-stage">
          <div id="scrTime">00:00</div>
          <video id="scrPlay" controls hidden></video>
        </div>
        <div class="oth-bar">
          <div class="oth-side">
            <select id="scrSrc" title="Sumber suara" aria-label="Sumber suara">
              <option value="sys">Suara layar</option>
              <option value="mic">Mikrofon</option>
              <option value="both" selected>Keduanya</option>
            </select>
          </div>
          <div class="oth-side">
            <button id="scrDrop" title="Buang" aria-label="Buang" hidden>${img('Delete')}</button>
            <button id="scrGo" class="shutter" title="Rekam" aria-label="Rekam"></button>
            <button id="scrSave" title="Simpan" aria-label="Simpan" hidden>${img('Save')}</button>
          </div>
          <label class="oth-side end"><input type="checkbox" id="scrNr" checked> Kurangi kebisingan</label>
        </div>
      </div>`,
    open: () => { if (tab === 'cam') startCam(); },
    close: () => { stopCam(); stopRec(); }
  },
  clip: {
    title: 'Riwayat clipboard',
    icon: 'Clipboard',
    html: `
      <div class="cl-top">
        <span id="clNum"></span>
        <button id="clClear" title="Hapus semua" aria-label="Hapus semua">${img('Delete')}</button>
      </div>
      <div class="ls" id="clList"></div>`,
    open: () => drawClip()
  },
  note: {
    title: 'Catatan cepat',
    icon: 'Note',
    html: `
      <div class="nt">
        <div class="nt-side">
          <div id="ntList"></div>
          <button class="bt" id="ntAdd" title="Catatan baru">+</button>
        </div>
        <div class="nt-main">
          <div class="nt-fmt">
            <button class="bt" data-fmt="bold" title="Tebal"><b>B</b></button>
            <button class="bt" data-fmt="italic" title="Miring"><i>I</i></button>
            <button class="bt" data-fmt="underline" title="Garis bawah"><u>U</u></button>
          </div>
          <div id="ntText" contenteditable="true"></div>
        </div>
      </div>`,
    open: () => drawNote()
  },
  sys: {
    title: 'System',
    icon: 'System',
    html: `
      <div class="st"><span>CPU</span><b id="cpuT">-</b></div>
      <progress id="cpuP" max="100" value="0"></progress>
      <div class="st"><span>RAM</span><b id="ramT">-</b></div>
      <progress id="ramP" max="100" value="0"></progress>
      <div class="st"><span>Suhu</span><b id="tmpT">-</b></div>
      <div class="st"><span>WiFi</span><b id="netT">-</b></div>
      <div id="dskList"></div>`,
    open: () => startSys(),
    close: () => stopSys()
  },
  vault: {
    title: 'Vault',
    icon: 'Vault',
    html: `
      <div class="vt">
        <div id="vtLock">
          <input id="vtPw" type="password" placeholder="Password utama">
          <input id="vtPw2" type="password" placeholder="Ulangi password">
          <div class="vt-row vt-buka">
            <button class="bt on" id="vtOpen">Buka</button>
            <button class="bt" id="vtHello">Windows Hello</button>
          </div>
        </div>
        <div id="vtMain" hidden>
          <div class="vt-row">
            <input id="vtCari" type="search" placeholder="Cari akun">
            <button class="bt" id="vtAdd" title="Tambah">+</button>
          </div>
          <div class="ls" id="vtList"></div>
          <div class="vt-row">
            <button class="bt" id="vtAktif">Aktifkan Windows Hello</button>
            <button class="bt" id="vtGanti">Ganti password</button>
          </div>
          <div class="vt-row" id="vtBaruBox" hidden>
            <input id="vtBaru" type="password" placeholder="Password baru (min. 8)">
            <button class="bt on" id="vtBaruOk">Simpan</button>
          </div>          
        </div>
        <div id="vtForm" hidden>
          <input id="vtNama" placeholder="Nama layanan" autocomplete="off">
          <input id="vtUser" placeholder="Username / email" autocomplete="off">
          <div class="vt-row">
            <input id="vtSec" placeholder="Password atau kode" autocomplete="off">
            <button class="bt" id="vtGen">Acak</button>
          </div>
          <div class="vt-row">
            <button class="bt" id="vtBatal">Batal</button>
            <button class="bt on" id="vtSimpan">Simpan</button>
          </div>
        </div>
      </div>`,
    open: () => kunciVault(),
    close: () => kunciVault()
  },
  emoji: {
    title: 'Emoji & simbol',
    icon: 'Emoji',
    html: `
      <div class="em">
        <input id="emCari" type="search" placeholder="Cari: senyum, hati, panah">
        <div class="brs" id="emKat"></div>
        <div id="emGrid"></div>
      </div>`,
    open: () => drawEmoji()
  },
  color: {
    title: 'Color picker',
    icon: 'Color',
    html: `
      <div class="cp-hero">
        <div id="cpBox"></div>
        <b id="cpHex"></b>
        <button class="bt on" id="cpAmbil">Ambil</button>
        <button class="bt" id="cpSimpan" title="Simpan" aria-label="Simpan">${img('Save')}</button>
      </div>
      <div id="cpKode"></div>      
      <div id="cpRiwayat"></div>
      <div id="cpList"></div>`,
    open: () => drawColor()
  }  
};

export const isOther = v => Object.hasOwn(PAGES, v);
export const OTHER_ICONS = Object.fromEntries(
  Object.entries(PAGES).map(([mode, p]) => [mode, '/Asset/' + p.icon + '.svg'])
);

function addButton(mode, title, icon, cls) {
  const b = document.createElement('button');
  b.dataset.mode = mode;
  b.title = title;
  b.className = cls;
  b.innerHTML = img(icon);
  document.getElementById('picker').append(b);
}

addButton('other', 'Lainnya', 'More', '');
for (const [mode, p] of Object.entries(PAGES)) addButton(mode, p.title, p.icon, 'sub');

export const otherEl = document.createElement('div');
otherEl.className = 'remind';
otherEl.id = 'otherp';
otherEl.innerHTML = Object.entries(PAGES)
  .map(([mode, p]) => `<div data-page="${mode}" hidden>${p.html}</div>`)
  .join('') + '<div class="rem-head" id="othMsg"></div>';
document.getElementById('a').after(otherEl);
const othTabs = document.createElement('div');
othTabs.className = 'mtabs';
othTabs.id = 'othTabs';
othTabs.innerHTML = [['cam', 'Camera', 'Kamera'], ['rec', 'Microphone', 'Suara'], ['scr', 'Screen', 'Layar']]
  .map(([t, icon, title]) => `<button data-tab="${t}" title="${title}"${t === 'cam' ? ' class="on"' : ''}>${img(icon)}</button>`)
  .join('');
document.getElementById('stop').before(othTabs);

const $ = s => otherEl.querySelector(s);
const msg = t => { $('#othMsg').textContent = t; };
const stopTracks = s => s?.getTracks().forEach(t => t.stop());

async function save(blob, kind) {
  try {
    const path = await invoke('save_media', new Uint8Array(await blob.arrayBuffer()), { headers: { kind } });
    msg('Tersimpan: ' + path);
    return true;
  } catch (e) {
    msg('Gagal menyimpan: ' + e);
    return false;
  }
}

// ---------- KAMERA ----------
let cam = null, camIdx = 0, camReq = 0;

async function startCam() {
  const req = ++camReq;
  stopCam(false);
  msg('');
  try {
    const list = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
    const id = list[camIdx % (list.length || 1)]?.deviceId;
    const s = await navigator.mediaDevices.getUserMedia({ video: id ? { deviceId: { exact: id } } : true });
    if (req !== camReq) return stopTracks(s);       // panel sudah ditutup
    cam = s;
    $('#camV').srcObject = s;
  } catch (e) {
    msg('Kamera tidak bisa dibuka: ' + e.message);
  }
}

function stopCam(cancel = true) {
  vrec?.stop();               // simpan video dulu sebelum kamera dimatikan  
  if (cancel) camReq++;
  stopTracks(cam);
  cam = null;
  $('#camV').srcObject = null;
}

let camVideo = false, vrec = null, vbusy = false;

otherEl.querySelectorAll('[data-cam]').forEach(b => b.onclick = () => {
  camVideo = b.dataset.cam === 'video';
  otherEl.querySelectorAll('[data-cam]').forEach(x => x.classList.toggle('on', x === b));
  $('#camShot').title = camVideo ? 'Rekam video' : 'Ambil foto';
});

function takePhoto() {
  const v = $('#camV');
  if (!v.videoWidth) return;
  const c = document.createElement('canvas');
  c.width = v.videoWidth;
  c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  c.toBlob(b => save(b, 'photo'), 'image/jpeg', 0.92);
}

// kunci tombol lain selama merekam
function lockCam(on) {
  $('#camShot').classList.toggle('rec-on', on);
  otherEl.querySelectorAll('[data-cam], #camNext').forEach(x => { x.disabled = on; });
  $('#camTime').textContent = on ? '00:00' : '';
}

async function toggleVideo() {
  if (vrec) return vrec.stop();
  if (!cam || vbusy) return;
  vbusy = true;
  const s = cam;
  let audio = null;
  msg('');
  try {
    audio = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    msg('Mikrofon tidak tersedia, video tanpa suara');
  }
  vbusy = false;
  if (s !== cam) return stopTracks(audio);      // panel ditutup / kamera diganti

  const parts = [];
  const r = new MediaRecorder(new MediaStream([...s.getVideoTracks(), ...(audio?.getAudioTracks() ?? [])]));
  const t0 = Date.now();
  const tick = setInterval(() => {
    const d = Math.floor((Date.now() - t0) / 1000);
    $('#camTime').textContent = String(Math.floor(d / 60)).padStart(2, '0') + ':' + String(d % 60).padStart(2, '0');
  }, 250);
  r.ondataavailable = e => parts.push(e.data);
  r.onstop = () => {
    clearInterval(tick);
    stopTracks(audio);
    vrec = null;
    lockCam(false);
    save(new Blob(parts, { type: r.mimeType }), 'video');
  };
  r.start();
  vrec = r;
  lockCam(true);
}

$('#camShot').onclick = () => camVideo ? toggleVideo() : takePhoto();
$('#camMirror').onclick = () => $('#camV').classList.toggle('mirror');
$('#camNext').onclick = () => { camIdx++; startCam(); };

// ---------- PEREKAM ----------
let rec = null, mic = null, ctx = null, blob = null, timer = 0, starting = false, recReq = 0;

function setRecBtn(on) {
  const b = $('#recGo');
  b.title = on ? 'Berhenti' : 'Rekam';
  b.classList.toggle('rec-on', on);
}

function cleanupAudio() {
  clearInterval(timer);
  stopTracks(mic);
  ctx?.close();
  mic = ctx = null;
}

async function startRec() {
  if (starting) return;
  starting = true;
  const req = ++recReq;
  dropRec();
  const nr = $('#recNr').checked;
  try {
    mic = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true }
    });
    let stream = mic;
    if (nr) {
      ctx = new AudioContext({ sampleRate: 48000 });   // RNNoise butuh 48 kHz
      await ctx.audioWorklet.addModule(workletUrl);
      const wasmBinary = await loadRnnoise({ url: wasmUrl, simdUrl });
      const node = new RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary });
      const out = ctx.createMediaStreamDestination();
      ctx.createMediaStreamSource(mic).connect(node).connect(out);
      stream = out.stream;
    }
    if (req !== recReq) return cleanupAudio();
    const parts = [];
    rec = new MediaRecorder(stream);
    rec.ondataavailable = e => parts.push(e.data);
    rec.onstop = () => {
      blob = new Blob(parts, { type: rec.mimeType });
      cleanupAudio();
      $('#recPlay').src = URL.createObjectURL(blob);
      $('#recPlay').hidden = $('#recSave').hidden = $('#recDrop').hidden = false;
      setRecBtn(false);
      rec = null;
    };
    rec.start();
    const t0 = Date.now();
    timer = setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      $('#recTime').textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    }, 250);
    setRecBtn(true);
    msg('');
  } catch (e) {
    cleanupAudio();
    msg('Tidak bisa merekam: ' + e.message);
  } finally {
    starting = false;
  }
}

function dropRec() {
  if ($('#recPlay').src) URL.revokeObjectURL($('#recPlay').src);
  $('#recPlay').removeAttribute('src');
  $('#recPlay').hidden = $('#recSave').hidden = $('#recDrop').hidden = true;
  $('#recTime').textContent = '00:00';
  setRecBtn(false);
  blob = null;
  msg('');
}

$('#recGo').onclick = () => rec ? rec.stop() : startRec();
$('#recDrop').onclick = dropRec;
$('#recSave').onclick = async () => { if (blob) await save(blob, 'audio'); };

function stopRec() {
  recReq++;
  rec?.stop();
}

// ---------- REKAM LAYAR ----------
let scr = null, scrBlob = null, scrBusy = false;

function dropScr() {
  const v = $('#scrPlay');
  if (v.src) URL.revokeObjectURL(v.src);
  v.removeAttribute('src');
  v.hidden = $('#scrSave').hidden = $('#scrDrop').hidden = true;
  $('#scrTime').textContent = '00:00';
  scrBlob = null;
  msg('');
}

function lockScr(on) {
  const b = $('#scrGo');
  b.title = on ? 'Berhenti' : 'Rekam';
  b.classList.toggle('rec-on', on);
  $('#scrSrc').disabled = on;
  $('#scrNr').disabled = on || $('#scrSrc').value === 'sys';
}

async function startScr() {
  if (scrBusy) return;
  scrBusy = true;
  dropScr();
  const src = $('#scrSrc').value;
  let screen = null, voice = null, ac = null;
  const clean = () => {
    stopTracks(screen);
    stopTracks(voice);
    ac?.close();
  };

  try {
    await invoke('pick_mode', { on: true });
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: src !== 'mic' });
    } finally {
      await invoke('pick_mode', { on: false });
    }

    if (src !== 'sys') {
      voice = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: true }
      });
    }

    ac = new AudioContext({ sampleRate: 48000 });
    await ac.resume();
    const out = ac.createMediaStreamDestination();
    const hasSys = screen.getAudioTracks().length > 0;

    if (hasSys) ac.createMediaStreamSource(screen).connect(out);

    if (voice) {
      let node = ac.createMediaStreamSource(voice);
      if ($('#scrNr').checked) {                 // hanya untuk mikrofon
        await ac.audioWorklet.addModule(workletUrl);
        const wasmBinary = await loadRnnoise({ url: wasmUrl, simdUrl });
        node = node.connect(new RnnoiseWorkletNode(ac, { maxChannels: 1, wasmBinary }));
      }
      node.connect(out);
    }

    const tracks = [...screen.getVideoTracks()];
    if (hasSys || voice) tracks.push(...out.stream.getAudioTracks());

    const parts = [];
    const r = new MediaRecorder(new MediaStream(tracks));
    const t0 = Date.now();
    const tick = setInterval(() => {
      const d = Math.floor((Date.now() - t0) / 1000);
      $('#scrTime').textContent = String(Math.floor(d / 60)).padStart(2, '0') + ':' + String(d % 60).padStart(2, '0');
    }, 250);

    r.ondataavailable = e => parts.push(e.data);
    r.onstop = () => {
      clearInterval(tick);
      clean();
      scr = null;
      lockScr(false);
      scrBlob = new Blob(parts, { type: r.mimeType });
      $('#scrPlay').src = URL.createObjectURL(scrBlob);
      $('#scrPlay').hidden = $('#scrSave').hidden = $('#scrDrop').hidden = false;
    };
    // tombol "Berhenti berbagi" bawaan sistem
    screen.getVideoTracks()[0].onended = () => { if (r.state !== 'inactive') r.stop(); };

    r.start();
    scr = r;
    lockScr(true);
    if (src !== 'mic' && !hasSys) msg('Suara layar tidak ikut terekam');
  } catch (e) {
    clean();
    msg('Tidak bisa merekam layar: ' + e.message);
  } finally {
    scrBusy = false;
  }
}

$('#scrGo').onclick = () => scr ? scr.stop() : startScr();
$('#scrDrop').onclick = dropScr;
$('#scrSave').onclick = async () => { if (scrBlob) await save(scrBlob, 'video'); };
$('#scrSrc').onchange = () => lockScr(false);

// ---------- TAB ----------
let tab = 'cam';

othTabs.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => {
  const t = b.dataset.tab;
  if (t === tab) return;
  if (tab === 'cam') stopCam();
  if (tab === 'rec') stopRec();
  tab = t;
  msg('');
  othTabs.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('on', x === b));
  otherEl.querySelectorAll('[data-sec]').forEach(s => { s.hidden = s.dataset.sec !== t; });
  if (t === 'cam') startCam();
});

const tombol = (teks, aksi, cls = 'bt') => {
  const b = document.createElement('button');
  b.className = cls;
  b.textContent = teks;
  b.onclick = aksi;
  return b;
};

// ---------- RIWAYAT CLIPBOARD (hanya di memori) ----------
let clips = [], clipAkhir = '';

const CEK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>';

function drawClip() {
  $('#clList').replaceChildren(...clips.map(t => {
    const b = document.createElement('button');
    b.className = 'it';
    b.title = 'Klik untuk menyalin';
    const teks = document.createElement('span'), cek = document.createElement('i');
    teks.textContent = t.replace(/\s+/g, ' ').slice(0, 80);
    cek.innerHTML = CEK;
    b.append(teks, cek);
    b.onclick = async () => {
      await invoke('clip_set', { text: t });
      clipAkhir = t;
      b.classList.add('ok');
      clearTimeout(b.t);
      b.t = setTimeout(() => b.classList.remove('ok'), 1200);
    };
    return b;
  }));
  $('#clNum').textContent = clips.length ? clips.length + ' salinan' : 'Belum ada salinan';
  $('#clClear').hidden = !clips.length;
}

setInterval(async () => {
  const t = await invoke('clip_get').catch(() => null);
  if (!t?.trim() || t === clipAkhir) return;
  clipAkhir = t;
  clips = [t, ...clips.filter(x => x !== t)].slice(0, 20);
  if (shown === 'clip') drawClip();
}, 1000);

$('#clClear').onclick = () => { clips = []; drawClip(); };

// ---------- CATATAN CEPAT ----------
const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>');
let notes = JSON.parse(localStorage.getItem('notes') || '[]')
  .map(x => typeof x === 'string' ? { n: x.split('\n')[0].slice(0, 18) || 'Catatan', h: esc(x) } : x);
let aktif = 0;
const simpanNote = () => localStorage.setItem('notes', JSON.stringify(notes));

function pilihNote(i) {
  aktif = i;
  [...$('#ntList').children].forEach((r, k) => r.classList.toggle('on', k === i));
  $('#ntText').innerHTML = notes[i].h;
}

function ikonBtn(icon, title, aksi) {
  const b = document.createElement('button');
  b.title = title;
  b.innerHTML = img(icon);
  b.onclick = e => { e.stopPropagation(); aksi(); };
  return b;
}

function gantiNama(el, i) {
  el.contentEditable = 'true';
  el.focus();
  getSelection().selectAllChildren(el);
  el.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } };
  el.onblur = () => {
    el.contentEditable = 'false';
    notes[i].n = el.textContent.trim().slice(0, 30) || 'Catatan';
    el.textContent = notes[i].n;
    simpanNote();
  };
}

async function simpanSebagai(i) {
  pilihNote(i);
  try {
    const ok = await invoke('note_save_as', { name: notes[i].n, text: $('#ntText').innerText });
    if (ok) msg('Tersimpan');
  } catch (e) {
    msg('Gagal menyimpan: ' + e);
  }
}

function drawNote() {
  if (!notes.length) notes = [{ n: 'Catatan', h: '' }];
  $('#ntList').replaceChildren(...notes.map((note, i) => {
    const row = document.createElement('div');
    row.className = 'nt-row';
    const nama = document.createElement('span');
    nama.textContent = note.n;
    nama.title = 'Klik 2x untuk ganti nama';
    nama.ondblclick = () => gantiNama(nama, i);
    row.onclick = () => { if (i !== aktif) pilihNote(i); };
    row.append(
      nama,
      ikonBtn('Save', 'Simpan sebagai', () => simpanSebagai(i)),
      ikonBtn('Delete', 'Hapus', () => { notes.splice(i, 1); aktif = 0; simpanNote(); drawNote(); })
    );
    return row;
  }));
  pilihNote(Math.min(aktif, notes.length - 1));
}

$('#ntAdd').onclick = () => {
  aktif = notes.push({ n: 'Catatan ' + (notes.length + 1), h: '' }) - 1;
  simpanNote();
  drawNote();
  $('#ntText').focus();
};

$('#ntText').oninput = () => { notes[aktif].h = $('#ntText').innerHTML; simpanNote(); };

// tempel sebagai teks polos
$('#ntText').onpaste = e => {
  e.preventDefault();
  document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
};

const fmtBtn = otherEl.querySelectorAll('[data-fmt]');
const tandaiFmt = () => fmtBtn.forEach(b => b.classList.toggle('on', document.queryCommandState(b.dataset.fmt)));
fmtBtn.forEach(b => {
  b.onmousedown = e => e.preventDefault();        // seleksi teks tidak hilang
  b.onclick = () => { document.execCommand(b.dataset.fmt); tandaiFmt(); };
});
$('#ntText').onkeyup = $('#ntText').onmouseup = tandaiFmt;

// ---------- SYSTEM ----------
let sysT = 0, tempT = 0;
const gb = n => (n / 1073741824).toFixed(1);
const laju = n => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB/s' : Math.round(n / 1024) + ' KB/s';

async function bacaSys() {
  const [cpu, used, total] = await invoke('sys_stats');
  $('#cpuT').textContent = Math.round(cpu) + '%';
  $('#cpuP').value = cpu;
  $('#ramT').textContent = gb(used) + ' / ' + gb(total) + ' GB';
  $('#ramP').value = used / total * 100;

  const [down, up, disks] = await invoke('sys_extra');
  $('#netT').textContent = '↓ ' + laju(down) + '   ↑ ' + laju(up);
  $('#dskList').innerHTML = disks.map(([nama, u, t]) =>
    `<div class="st"><span>${nama}</span><b>${Math.round(u / 1073741824)} / ${Math.round(t / 1073741824)} GB</b></div>
     <progress max="${t}" value="${u}"></progress>`).join('');
}

async function bacaSuhu() {
  const c = await invoke('cpu_temp');
  $('#tmpT').textContent = c ? Math.round(c) + ' °C' : 'Tidak tersedia';
  if (shown === 'sys') tempT = setTimeout(bacaSuhu, 5000);
}

function startSys() {
  stopSys();
  bacaSys();
  bacaSuhu();
  sysT = setInterval(bacaSys, 1000);
}

function stopSys() {
  clearInterval(sysT);
  clearTimeout(tempT);
}

// ---------- VAULT ----------
let vtKey = null, vtData = [], vtEdit = -1, vtHapus = 0;
const b64 = u => btoa(String.fromCharCode(...new Uint8Array(u)));
const un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const vtBaca = () => JSON.parse(localStorage.getItem('vault') || 'null');

async function buatKunci(pw, salt) {
  const dasar = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' },
    dasar, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function vtTulis(salt = un64(vtBaca().salt)) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, vtKey,
    new TextEncoder().encode(JSON.stringify(vtData)));
  localStorage.setItem('vault', JSON.stringify({ salt: b64(salt), iv: b64(iv), data: b64(data) }));
}

function vtTampil(id) {
  for (const x of ['vtLock', 'vtMain', 'vtForm']) $('#' + x).hidden = x !== id;
}

function kunciVault() {
  vtKey = null;
  vtData = [];
  $('#vtList').replaceChildren();
  for (const x of ['vtPw', 'vtPw2', 'vtCari', 'vtNama', 'vtUser', 'vtSec']) $('#' + x).value = '';
  const baru = !vtBaca();
  $('#vtPw2').hidden = !baru;
  $('#vtOpen').textContent = baru ? 'Buat vault' : 'Buka';
  vtPwAktif = '';
  $('#vtHello').hidden = !localStorage.getItem('vault.hello');
  $('#vtBaruBox').hidden = true;
  $('#vtBaru').value = '';  
  vtTampil('vtLock');
}

async function bukaVault() {
  const pw = $('#vtPw').value, v = vtBaca();
  if (!v) {
    if (pw.length < 8) return msg('Minimal 8 karakter');
    if (pw !== $('#vtPw2').value) return msg('Password tidak sama');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    vtKey = await buatKunci(pw, salt);
    vtData = [];
    await vtTulis(salt);
  } else {
    try {
      const k = await buatKunci(pw, un64(v.salt));
      const teks = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(v.iv) }, k, un64(v.data));
      vtData = JSON.parse(new TextDecoder().decode(teks));
      vtKey = k;
    } catch {
      return msg('Password salah');
    }
  }
  vtPwAktif = pw;
  $('#vtPw').value = $('#vtPw2').value = '';
  msg('');
  vtTampil('vtMain');
  drawVault();
  tandaiHello();
}

async function salinRahasia(text, label) {
  clipAkhir = text;                     // jangan masuk riwayat clipboard aplikasi
  await invoke('clip_set', { text });
  msg(label + ' disalin, dihapus dalam 30 detik');
  setTimeout(async () => {
    if (await invoke('clip_get') === text) await invoke('clip_set', { text: '' });
  }, 30000);
}

function formVault(i) {
  vtEdit = i;
  const a = vtData[i] || {};
  $('#vtNama').value = a.n || '';
  $('#vtUser').value = a.u || '';
  $('#vtSec').value = a.s || '';
  vtTampil('vtForm');
}

function drawVault() {
  const q = $('#vtCari').value.toLowerCase();
  const rows = vtData.map((a, i) => [a, i])
    .filter(([a]) => (a.n + ' ' + a.u).toLowerCase().includes(q))
    .map(([a, i]) => {
      const row = document.createElement('div');
      row.className = 'vt-item';
      const info = document.createElement('div');
      const nama = document.createElement('b'), user = document.createElement('small');
      nama.textContent = a.n;
      user.textContent = a.u;
      info.append(nama, user);
      info.title = 'Klik untuk ubah';
      info.onclick = () => formVault(i);

      const hapus = tombol('', async () => {
        if (vtHapus !== i + 1) {                    // klik 2x agar tidak salah hapus
          vtHapus = i + 1;
          hapus.textContent = 'Yakin?';
          setTimeout(() => { vtHapus = 0; hapus.innerHTML = img('Delete'); }, 2000);
          return;
        }
        vtHapus = 0;
        vtData.splice(i, 1);
        await vtTulis();
        drawVault();
      }, 'bt vt-del');
      hapus.innerHTML = img('Delete');
      hapus.title = 'Hapus';

      row.append(info, tombol('User', () => salinRahasia(a.u, 'Username')),
        tombol('Sandi', () => salinRahasia(a.s, 'Sandi'), 'bt on'), hapus);
      return row;
    });
  $('#vtList').replaceChildren(...rows);
  if (!rows.length) $('#vtList').textContent = 'Belum ada akun';
}

$('#vtOpen').onclick = bukaVault;
$('#vtPw').onkeydown = $('#vtPw2').onkeydown = e => { if (e.key === 'Enter') bukaVault(); };
$('#vtAdd').onclick = () => formVault(-1);
$('#vtCari').oninput = drawVault;
$('#vtBatal').onclick = () => vtTampil('vtMain');
$('#vtGen').onclick = () => {
  const huruf = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*';
  $('#vtSec').value = Array.from(crypto.getRandomValues(new Uint32Array(16)), n => huruf[n % huruf.length]).join('');
};
$('#vtSimpan').onclick = async () => {
  const a = { n: $('#vtNama').value.trim(), u: $('#vtUser').value.trim(), s: $('#vtSec').value };
  if (!a.n || !a.s || !vtKey) return msg('Nama dan sandi wajib diisi');
  if (vtEdit < 0) vtData.push(a); else vtData[vtEdit] = a;
  await vtTulis();
  msg('');
  vtTampil('vtMain');
  drawVault();
};

// ---------- WINDOWS HELLO ----------
let vtPwAktif = '';

async function kunciHello(buat) {
  const tanda = await invoke('hello_key', { buat });
  const h = await crypto.subtle.digest('SHA-256', un64(tanda));
  return crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function tandaiHello() {
  const aktif = !!localStorage.getItem('vault.hello');
  $('#vtAktif').textContent = aktif ? 'Windows Hello sudah aktif' : 'Aktifkan Windows Hello';
  $('#vtAktif').disabled = aktif;
}

$('#vtAktif').onclick = async () => {
  const pw = vtPwAktif;
  if (!pw) return;
  try {
    const k = await kunciHello(true);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(pw));
    localStorage.setItem('vault.hello', JSON.stringify({ iv: b64(iv), data: b64(data) }));
    msg('Windows Hello aktif');
    tandaiHello();
  } catch (e) {
    msg(String(e));
  }
};

$('#vtHello').onclick = async () => {
  const s = JSON.parse(localStorage.getItem('vault.hello') || 'null');
  if (!s) return;
  try {
    const k = await kunciHello(false);
    const pw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(s.iv) }, k, un64(s.data));
    $('#vtPw').value = new TextDecoder().decode(pw);
    await bukaVault();
  } catch (e) {
    msg('Gagal membuka: ' + (e.message || e));
  }
};

$('#vtGanti').onclick = () => { $('#vtBaruBox').hidden = !$('#vtBaruBox').hidden; };

$('#vtBaruOk').onclick = async () => {
  const pw = $('#vtBaru').value;
  if (!vtKey || pw.length < 8) return msg('Minimal 8 karakter');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  vtKey = await buatKunci(pw, salt);
  await vtTulis(salt);
  localStorage.removeItem('vault.hello');       // berisi password lama
  tandaiHello();
  vtPwAktif = pw;
  $('#vtBaru').value = '';
  $('#vtBaruBox').hidden = true;
  msg('Password diganti. Aktifkan Hello lagi.');
};

// ---------- EMOJI & SIMBOL ----------
const EMOJI = {
  Wajah: '😀 senyum|😃 senyum lebar|😄 senang|😁 nyengir|😆 ketawa|😅 keringat|🤣 guling tertawa|😂 tertawa ngakak|🙂 senyum tipis|🙃 terbalik|😉 kedip|😊 senyum malu|😇 malaikat|🥰 sayang cinta|😍 cinta suka|🤩 kagum bintang|😘 cium|😗 mencium|😚 cium malu|😙 siul|🥲 haru|😋 enak lapar|😛 melet|😜 melet kedip|🤪 gila|😝 ejek|🤑 uang|🤗 peluk|🤭 tutup mulut|🤫 diam rahasia|🤔 mikir|🤐 resleting|🤨 curiga|😐 datar|😑 cuek|😶 bisu|😏 sinis|😒 kesal|🙄 bosan|😬 meringis|🤥 bohong|😌 lega|😔 murung|😪 ngantuk|🤤 ngiler|😴 tidur|😷 masker sakit|🤒 demam|🤕 terluka|🤢 mual|🤮 muntah|🤧 bersin flu|🥵 panas|🥶 dingin|🥴 mabuk|😵 pusing|🤯 meledak|🤠 koboi|🥳 pesta|😎 keren|🤓 kutu buku|🧐 teliti|😕 bingung|😟 khawatir|🙁 sedikit sedih|☹️ cemberut|😮 heran|😯 terkejut|😲 kaget|😳 tersipu|🥺 mohon|😦 cemas|😧 gelisah|😨 takut|😰 panik|😥 kecewa|😢 sedih nangis|😭 nangis keras|😱 teriak takut|😖 bingung berat|😣 tahan|😞 putus asa|😓 lelah keringat|😩 capek|😫 penat|🥱 menguap|😤 dongkol|😡 marah|😠 sebal|🤬 maki|😈 iblis senyum|👿 iblis marah|💀 tengkorak|💩 kotoran|🤡 badut|👻 hantu|👽 alien|🤖 robot|😺 kucing senyum|😹 kucing tertawa|😻 kucing cinta|🙈 monyet tutup mata|🙉 monyet tutup telinga|🙊 monyet tutup mulut',
  Tangan: '👍 jempol oke|👎 jelek|👏 tepuk tangan|🙏 terima kasih mohon|🤝 salaman|👌 oke|✌️ damai dua|🤞 semoga|👋 halo dadah|💪 kuat otot|☝️ satu tunjuk|🤙 telepon',
  Benda: '❤️ hati cinta|🔥 api|✨ kilau|⭐ bintang|🎉 pesta selamat|🎁 hadiah|📌 pin|📚 buku belajar|💻 laptop|📱 hp|⏰ alarm jam|⚽ bola|☕ kopi|🍚 nasi makan|🌧️ hujan|☀️ matahari|✅ centang benar|❌ salah silang|⚠️ peringatan|💯 seratus',
  Simbol: '→ panah kanan|← panah kiri|↑ panah atas|↓ panah bawah|⇒ maka|✓ centang|✗ silang|• titik poin|★ bintang|° derajat|± kurang lebih|× kali|÷ bagi|≠ tidak sama|≤ kurang sama|≥ lebih sama|≈ kira|√ akar|∞ tak hingga|π pi|Σ sigma jumlah|Δ delta|² pangkat dua|³ pangkat tiga|½ setengah|© hak cipta|® merek|™ dagang|€ euro|¥ yen|— garis panjang|… elipsis'
};
let emKat = 'Wajah';
const emList = s => s.split('|').map(x => [x.slice(0, x.indexOf(' ')), x.slice(x.indexOf(' ') + 1)]);

function drawEmoji() {
  const q = $('#emCari').value.trim().toLowerCase();
  const terakhir = JSON.parse(localStorage.getItem('emoji.last') || '[]');
  const semua = Object.values(EMOJI).flatMap(emList);
  const isi = q ? semua.filter(([, k]) => k.includes(q))
    : emKat === 'Terakhir' ? terakhir.map(c => semua.find(x => x[0] === c)).filter(Boolean)
    : emList(EMOJI[emKat]);

  $('#emKat').replaceChildren(...['Terakhir', ...Object.keys(EMOJI)].map(k =>
    tombol(k, () => { emKat = k; $('#emCari').value = ''; drawEmoji(); }, !q && k === emKat ? 'bt on' : 'bt')));

  $('#emGrid').replaceChildren(...isi.map(([c, k]) => {
    const b = tombol(c, async () => {
      await invoke('clip_set', { text: c });
      localStorage.setItem('emoji.last', JSON.stringify([c, ...terakhir.filter(x => x !== c)].slice(0, 24)));
      msg(c + ' disalin');
    }, 'em-b');
    b.title = k;
    return b;
  }));
  if (!isi.length) $('#emGrid').textContent = 'Tidak ditemukan';
}

$('#emCari').oninput = drawEmoji;

// ---------- COLOR PICKER ----------
let warnaList = JSON.parse(localStorage.getItem('color.list') || '[]');
let warnaAktif = warnaList[0] || '#3558c8';

function formatWarna(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const [x, y, z] = [r, g, b].map(v => v / 255);
  const max = Math.max(x, y, z), min = Math.min(x, y, z), d = max - min, l = (max + min) / 2;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  let h = !d ? 0 : max === x ? (y - z) / d % 6 : max === y ? (z - x) / d + 2 : (x - y) / d + 4;
  h = (Math.round(h * 60) + 360) % 360;
  const v = max, sv = max ? d / max : 0;
  const k = 1 - max;
  const cmy = [x, y, z].map(n => k === 1 ? 0 : Math.round((1 - n - k) / (1 - k) * 100));
  const pct = n => Math.round(n * 100) + '%';
  return [
    ['HEX', hex.toUpperCase()],
    ['RGB', `rgb(${r}, ${g}, ${b})`],
    ['HSL', `hsl(${h}, ${pct(s)}, ${pct(l)})`],
    ['HSV', `hsv(${h}, ${pct(sv)}, ${pct(v)})`],
    ['CMYK', `cmyk(${cmy[0]}%, ${cmy[1]}%, ${cmy[2]}%, ${pct(k)})`]
  ];
}

let warnaSimpan = JSON.parse(localStorage.getItem('color.saved') || '[]');
const tulisWarna = () => localStorage.setItem('color.saved', JSON.stringify(warnaSimpan));

async function salinWarna(label, nilai) {
  await invoke('clip_set', { text: nilai });
  msg(label + ' disalin');
}

function barisWarna(w, i) {
  const row = document.createElement('div');
  row.className = 'cp-row';
  row.innerHTML = '<div class="cp-head"><i></i><span></span></div><div class="cp-aksi"></div>';
  row.querySelector('i').style.background = w.hex;
  row.querySelector('.cp-head').onclick = () => { warnaAktif = w.hex; drawColor(false); };

  const nama = row.querySelector('span');
  nama.textContent = w.nama || w.hex.toUpperCase();
  nama.title = 'Klik 2x untuk ganti nama';
  nama.ondblclick = () => {
    nama.contentEditable = 'true';
    nama.focus();
    getSelection().selectAllChildren(nama);
  };
  nama.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); nama.blur(); } };
  nama.onblur = () => {
    nama.contentEditable = 'false';
    w.nama = nama.textContent.trim().slice(0, 30);      // kosong = kembali ke HEX
    nama.textContent = w.nama || w.hex.toUpperCase();
    tulisWarna();
  };

  const hapus = tombol('', () => { warnaSimpan.splice(i, 1); tulisWarna(); drawColor(); }, 'cp-chip hapus');
  hapus.innerHTML = img('Delete');
  hapus.title = 'Hapus';
  row.querySelector('.cp-aksi').append(
    ...formatWarna(w.hex).map(([label, nilai]) => {
      const b = tombol(label, () => salinWarna(label, nilai), 'cp-chip');
      b.title = nilai;
      return b;
    }),
    hapus
  );
  return row;
}

function drawColor(semua = true) {
  const hex = warnaAktif.toUpperCase();
  $('#cpBox').style.background = warnaAktif;
  $('#cpHex').textContent = hex;
  $('#cpKode').replaceChildren(...formatWarna(warnaAktif).map(([label, nilai]) => {
    const b = tombol(label, () => salinWarna(label, nilai), 'cp-chip');
    b.title = nilai;
    return b;
  }));  

  $('#cpRiwayat').replaceChildren(...warnaList.map(c => {
    const b = tombol('', () => { warnaAktif = c; drawColor(false); }, 'cp-dot');
    b.style.background = c;
    b.title = c.toUpperCase();
    return b;
  }));

  if (!semua) return;
  $('#cpList').replaceChildren(...warnaSimpan.map(barisWarna));
  if (!warnaSimpan.length) $('#cpList').textContent = 'Belum ada warna tersimpan';
}

$('#cpHex').onclick = () => salinWarna('HEX', warnaAktif.toUpperCase());

$('#cpSimpan').onclick = () => {
  if (warnaSimpan.some(w => w.hex === warnaAktif)) return msg('Warna sudah tersimpan');
  warnaSimpan.unshift({ hex: warnaAktif, nama: '' });
  tulisWarna();
  msg('');
  drawColor();
};

$('#cpAmbil').onclick = async () => {
  try {
    const { sRGBHex } = await new EyeDropper().open();
    warnaAktif = sRGBHex;
    warnaList = [sRGBHex, ...warnaList.filter(c => c !== sRGBHex)].slice(0, 10);   // maks. 10
    localStorage.setItem('color.list', JSON.stringify(warnaList));
    drawColor();
  } catch (e) {
    if (e.name !== 'AbortError') msg('Gagal mengambil warna: ' + e.message);
  }
};

// ---------- BUKA/TUTUP ----------
// kamera & mikrofon mati otomatis saat panel disembunyikan
const island = document.getElementById('island');

// tandai island saat berada di salah satu menu "Lainnya" (dipakai CSS)
new MutationObserver(() => {
  island.toggleAttribute('data-sub', isOther(island.dataset.view));
}).observe(island, { attributes: true, attributeFilter: ['data-view'] });

let shown = null;
new MutationObserver(() => {
  const open = otherEl.classList.contains('show') && !otherEl.classList.contains('closing');
  const now = open ? island.dataset.view : null;
  if (now === shown) return;
  PAGES[shown]?.close?.();
  shown = now;
  msg('');
  if (!now) return;
  otherEl.querySelectorAll('[data-page]').forEach(p => { p.hidden = p.dataset.page !== now; });
  PAGES[now]?.open?.();
}).observe(otherEl, { attributes: true, attributeFilter: ['class'] });