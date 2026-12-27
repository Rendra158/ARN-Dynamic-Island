import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import './style.css';
import { otherEl, isOther, OTHER_ICONS } from './other.js';
import { answer, prepareIndex, resetPending, listReminders, addReminder, deleteReminder, patchReminders, ymd, openEntry, registerTool, geminiKey, tavilyKey, toggleWeb, getSecret, setSecret } from './AI.js';
import { enable, disable, isEnabled } from '@tauri-apps/plugin-autostart';
import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';

const island = document.getElementById('island');
const stack = document.querySelector('.stack');
const q = document.getElementById('q');
const a = document.getElementById('a');

let aiState = 'off';    // off | starting | on | stopping
let aiOp = 0;           // penanda operasi nyala/mati terakhir

const HINT = {
  off: 'Klik ikon untuk menyalakan AI',
  starting: 'Menyalakan AI...',
  on: 'Tanya sesuatu...',
  stopping: 'Mematikan AI...'
};

function setAI(s) {
  aiState = s;
  q.placeholder = HINT[s];
  q.disabled = s !== 'on';
  island.dataset.ai = s;
  if (s === 'on') {
    island.classList.add('ignite');
    setTimeout(() => island.classList.remove('ignite'), 700);
  }
}
setAI('off');
let closing = null;     // promise proses tutup yang sedang berjalan
let opening = false;
let reqId = 0;          // penanda permintaan aktif (jawaban lama diabaikan)
let busy = false;
let openedAt = 0;

const isOpen = () => island.classList.contains('open');

// ===== MODE (AI / Kalender) =====
const YEARS_BACK = 1, YEARS_AHEAD = 1;     // rentang kalender; naikkan untuk "dst" yang lebih jauh
const MON = ['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
const DAY = ['Min','Sen','Sel','Rab','Kam','Jum','Sab'];
const ICON_AI = '/Asset/AI.svg';
const ICON_CAL = '/Asset/Calendar.svg';
const ICON_NOTIF = '/Asset/Notification.svg';
const ICON_TR = '/Asset/Music.svg';
const ICON_WX = '/Asset/Weather.svg';
const ICON_TIME = '/Asset/Time.svg';
const ICON_IB = '/Asset/Ibadah.svg';
function svgIco(name) {
  return '<i class="svg-ico" style="--m:url(/Asset/' + name + '.svg)"></i>';
}
const ICON_SET = '/Asset/Settings.svg';
const ICON_CALC = '/Asset/Calculator.svg';
const calcEl = document.getElementById('calcp');
const ICONS = { ai: ICON_AI, cal: ICON_CAL, notif: ICON_NOTIF, tr: ICON_TR, wx: ICON_WX, time: ICON_TIME, ib: ICON_IB, set: ICON_SET, calc: ICON_CALC, ...OTHER_ICONS };

const iconEl = document.querySelector('.icon');
const ico = document.querySelector('.ico');

// ganti ikon utama dengan animasi (putar + membesar), hanya jika ikonnya memang berubah
function setIcon(src) {
  if (iconEl.getAttribute('src') === src) return;
  iconEl.classList.remove('swap');
  void iconEl.offsetWidth;
  iconEl.src = src;
  iconEl.classList.add('swap');
}
const pickDot = document.getElementById('pickDot');
const cal = document.getElementById('cal');
const picker = document.getElementById('picker');
const trSrcEl = document.getElementById('trsrc');
document.getElementById('pickTr').src = ICON_TR;
const remEl = document.getElementById('rem');
const remList = document.getElementById('remList');
const remHead = document.getElementById('remHead');
const remIn = document.getElementById('remIn');
let selDate = ymd(new Date());

const remAt = r => +new Date(r.date + 'T' + r.time);
const isLate = r => !r.done && (r.time ? Date.now() >= remAt(r) : r.date < ymd(new Date()));

function markCal() {
  const l = listReminders().filter(r => !r.done);
  const s = new Set(l.map(r => r.date));
  const al = new Set(l.filter(r => r.unseen).map(r => r.date));
  cal.querySelectorAll('.d').forEach(e => {
    e.classList.toggle('rem', s.has(e.dataset.date));
    e.classList.toggle('alert', al.has(e.dataset.date));
  });
}

// penanda mati setelah daftar tanggalnya benar-benar terlihat
function seeRem() {
  if (view !== 'cal' || !remEl.classList.contains('show')) return;
  patchReminders(r => r.date === selDate && r.unseen ? { ...r, unseen: false } : r);
}

const sameRem = (a, b) => b.id ? a.id === b.id : a.title === b.title && a.date === b.date && a.time === b.time;

function remBtn(cls, title, html, onClick) {
  const b = document.createElement('button');
  b.className = cls;
  b.title = title;
  b.innerHTML = html;
  b.addEventListener('click', onClick);
  return b;
}

function renderRem() {
  const d = new Date(selDate + 'T00:00:00');
  remHead.textContent = DAY[d.getDay()] + ', ' + d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear();
  remHead.classList.remove('flash'); void remHead.offsetWidth; remHead.classList.add('flash');
  remList.textContent = '';
  const items = listReminders().filter(r => r.date === selDate);
  if (!items.length) {
    const e = document.createElement('div');
    e.className = 'rem-empty';
    e.textContent = 'Belum ada pengingat';
    remList.appendChild(e);
  }
  for (const r of items) {
    const row = document.createElement('div');
    row.className = 'rem-item' + (r.done ? ' done' : '');
    const t = document.createElement('span');
    t.textContent = (r.time ? r.time + '  ' : '') + r.title;
    row.append(t);
    if (!r.done) row.append(remBtn('ck', 'Selesai', '✓',
      () => patchReminders(x => sameRem(x, r) ? { ...x, done: Date.now(), unseen: false } : x)));
    if (isLate(r)) row.append(remBtn('del', 'Hapus', '<img src="/Asset/Close.svg" alt="">',
      () => deleteReminder(r)));
    remList.appendChild(row);
  }
  cal.querySelectorAll('.d.sel').forEach(e => e.classList.remove('sel'));
  cal.querySelector('.d[data-date="' + selDate + '"]')?.classList.add('sel');
  seeRem();
}

window.addEventListener('akar:reminders', () => { markCal(); renderRem(); });

cal.addEventListener('click', e => {
  const d = e.target.closest('.d');
  if (!d) return;
  selDate = d.dataset.date;
  renderRem();
  cal.scrollTo({ left: d.offsetLeft - cal.clientWidth / 2 + d.offsetWidth / 2, behavior: 'smooth' });
  remIn.focus();
});

const remTime = document.getElementById('remTime');
for (const el of [remIn, remTime]) el.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const v = remIn.value.trim();
  if (!v) return remIn.focus();
  const jam = rapikanJam(remTime.value);
  if (remTime.value && !jam) return remTime.select();   // jam salah
  addReminder(v, selDate, jam || null);
  remIn.value = '';
  remTime.value = '';
});
let view = 'ai';        // ai | cal | pick
let mode = 'ai';        // fungsi aktif: ai | cal
let wide = false, wideOp = 0;

async function setWide(on) {
  if (on === wide) return;
  wide = on;
  const op = ++wideOp;
  if (on) {
    await invoke('set_window', { open: true, wide: true });
    if (op !== wideOp) return;
    stack.classList.add('wide');
  } else {
    stack.classList.remove('wide');
    await wait(dur('--dur'))
    if (op === wideOp && isOpen()) await invoke('set_window', { open: true, wide: false });
  }
}

function buildCal() {
  const now = new Date(), y = now.getFullYear();
  selDate = ymd(now);
  const d = new Date(y - YEARS_BACK, 0, 1), end = new Date(y + YEARS_AHEAD, 11, 31);
  const frag = document.createDocumentFragment();
  for (; d <= end; d.setDate(d.getDate() + 1)) {
    const el = document.createElement('div');
    el.className = 'd';
    el.dataset.date = ymd(d);
    if (d.getDay() === 0) el.classList.add('sun');
    if (d.toDateString() === now.toDateString()) el.classList.add('today');
    const first = d.getDate() === 1;
    if (first) el.classList.add('first');
    el.innerHTML = '<span class="m">' + (first ? MON[d.getMonth()] + ' ' + d.getFullYear() : '') +
      '</span><span class="w">' + DAY[d.getDay()] + '</span><span class="n">' + d.getDate() + '</span>';
    frag.appendChild(el);
  }
  cal.textContent = '';
  cal.appendChild(frag);
  markCal();
  renderRem();
}

// geser kalender: roda mouse & tarik, dengan gerakan halus
(() => {
  let target = 0, pos = 0, raf = 0, down = false, moved = false, startX = 0, startLeft = 0;

  const stop = () => { cancelAnimationFrame(raf); raf = 0; };
  const step = () => {
    pos += (target - pos) * (matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 0.25);
    if (Math.abs(target - pos) < 1) pos = target;
    cal.scrollLeft = pos;
    raf = pos === target ? 0 : requestAnimationFrame(step);
  };

  cal.addEventListener('wheel', e => {
    e.preventDefault();
    if (!raf) pos = target = cal.scrollLeft;
    const unit = e.deltaMode === 1 ? 33 : 1;          // sebagian mouse melapor per baris
    const delta = (e.deltaY ? -e.deltaY : e.deltaX) * unit;
    target = Math.max(0, Math.min(cal.scrollWidth - cal.clientWidth, target + delta));
    if (!raf) raf = requestAnimationFrame(step);
  }, { passive: false });

  cal.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    stop();
    down = true; moved = false;
    startX = e.clientX; startLeft = cal.scrollLeft;
    e.preventDefault();
  });
  window.addEventListener('mousemove', e => {
    if (!down) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 4) moved = true;
    if (moved) cal.scrollLeft = startLeft - dx;
  });
  window.addEventListener('mouseup', () => { down = false; });

  // setelah menarik, jangan anggap sebagai klik tanggal
  cal.addEventListener('click', e => {
    if (moved) { e.stopImmediatePropagation(); moved = false; }
  }, true);
})();

function scrollToday(smooth) {
  const t = cal.querySelector('.today');
  if (!t) return;
  cal.scrollTo({ left: t.offsetLeft - cal.clientWidth / 2 + t.offsetWidth / 2, behavior: smooth ? 'smooth' : 'instant' });
}

// kalender disembunyikan sampai posisinya pas, jadi tidak terlihat melompat dari awal tahun
function showCal(delay = 0) {
  cal.style.opacity = '0';
  buildCal();
  setTimeout(() => { scrollToday(false); cal.style.opacity = ''; }, delay);
}

let viewOp = 0;
async function setView(v) {
  if (closing || !isOpen()) return;
  const op = ++viewOp;                            // perintah lama batal jika ada yang baru
  stack.classList.toggle('ganti', v !== 'ai' && v !== 'pick' && !!stack.querySelector('.remind.show, .answer.show'));
  if (v !== 'pick' && !picking) resetPick();
  if (v !== 'ai') {          // chat hanya tampil di mode AI
    q.blur();
    await hideAnswer();
  }
  if (view === 'cal' && v !== 'cal') await hideRem();
  if (view === 'notif' && v !== 'notif') await hideNl();
  if (view === 'tr' && v !== 'tr') await hideTrSrc();
  if (view === 'wx' && v !== 'wx') await hideWx();
  if (view === 'time' && v !== 'time') await hidePanel(timeEl);
  if (view === 'set' && v !== 'set') await hidePanel(setEl);
  if (view === 'ib' && v !== 'ib') await hidePanel(ibEl);
  if (view === 'calc' && v !== 'calc') await hidePanel(calcEl);
  if (isOther(view) && v !== view) await hidePanel(otherEl);
  if (v === 'cal') await setWide(true);
  else if (v === 'notif' || v === 'tr' || v === 'wx' || v === 'time' || v === 'calc' || v === 'ib' || v === 'set' || isOther(v)) {
    const menyusut = setWide(false);
    if (view !== 'pick') await menyusut;    // dari mode pilih: jangan ditunggu
  }

  if (op !== viewOp) return;
  view = v;
  remEl.classList.toggle('show', v === 'cal');
  nlEl.classList.toggle('show', v === 'notif');
  wxEl.classList.toggle('show', v === 'wx');
  timeEl.classList.toggle('show', v === 'time');
  calcEl.classList.toggle('show', v === 'calc');
  ibEl.classList.toggle('show', v === 'ib');
  setEl.classList.toggle('show', v === 'set');
  otherEl.classList.toggle('show', isOther(v));
  stack.querySelectorAll('.remind.show').forEach(p => p.classList.remove('closing'));
  stack.classList.remove('ganti');
  qReading(v === 'ib' && ibTab === 'qr');
  if (v === 'wx') { wxEl.classList.remove('closing'); wxEl.style.removeProperty('--h'); }
  if (v !== 'pick') {
    mode = v;
    setIcon(ICONS[v]);
  }
  island.dataset.view = v;
  picker.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
  if (v === 'pick') enterPick();

  if (v === 'cal') {
    island.style.height = '';
    showCal();
    setTimeout(() => { if (view === 'cal') scrollToday(true); }, 300);   // posisikan ulang setelah melebar
} else if (v === 'pick' || v === 'notif' || v === 'tr' || v === 'wx' || v === 'time' || v === 'calc' || v === 'ib' || v === 'set' || isOther(v)) {
  island.style.height = '';
  if (v === 'notif') renderNl();
  if (v === 'tr') { trUi(); renderTrSrc(); refreshTrSrcs(); }
  if (v === 'wx') { renderWx(); wxRefresh(false); }
  if (v === 'time') drawTime();
  if (v === 'ib') drawIb();
  if (v === 'set') renderSet();
  } else {
    setWide(false);
    autosize();
    showChat();
    setTimeout(() => { if (aiState === 'on') q.focus(); }, 250);
  }
  placePlay();
  updateDot();
}

// klik 1x: fungsi ikon (tertunda 250ms untuk membedakan dari klik 2x)
// klik = aksi ikon; tahan atau klik kanan = pilih mode
let holdT = 0, held = false;
const openPicker = () => view === 'pick' ? cancelPick() : setView('pick');
ico.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  held = false;
  holdT = setTimeout(() => { held = true; openPicker(); }, 450);
});
for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) ico.addEventListener(ev, () => clearTimeout(holdT));
ico.addEventListener('click', () => { if (!held) onIconClick(); held = false; });
ico.addEventListener('contextmenu', e => { e.preventDefault(); clearTimeout(holdT); if (!held) openPicker(); });
function onIconClick() {
  if (view === 'pick') return cancelPick();         // batal memilih
  if (view === 'cal') return scrollToday(true);     // kembali ke hari ini
  if (view === 'wx') return wxRefresh(true);        // klik ikon = segarkan
  if (view === 'notif' || view === 'tr' || view === 'time' || view === 'calc' || view === 'ib' || view === 'set' || isOther(view)) return;
  toggleAI();                                       // mode AI: nyala/mati
}

let homeX = 0, picking = false;
const cx = el => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; };
const slotBtn = m => picker.querySelector('[data-mode="' + m + '"]');

// jeda animasi muncul dihitung dari tombol yang terlihat saja
function stagger() {
  [...picker.querySelectorAll('button')]
    .filter(b => b.offsetParent)
    .forEach((b, i) => b.style.setProperty('--i', i));
}

// pindah halaman menu utama <-> Lainnya
async function swapPage() {
  picking = true;
  picker.classList.remove('show');
  await wait(160);
  if (view === 'pick') {
    picker.classList.toggle('more');
    const slot = slotBtn(mode);
    const ada = !!slot.offsetParent;          // mode aktif ada di halaman ini?
    ico.classList.toggle('slot', ada);
    ico.style.transform = ada ? 'translateX(' + (cx(slot) - homeX) + 'px) scale(.72)' : '';
    stagger();
    void picker.offsetWidth;
    picker.classList.add('show');
  }
  picking = false;
}

// ikon utama bergeser ke slotnya, ikon lain fade in
function enterPick() {
	picker.classList.toggle('more', isOther(mode));
	picker.querySelectorAll('button').forEach(x => x.classList.toggle('cur', x.dataset.mode === mode));
	const lama = island.offsetWidth;
	island.style.transition = 'none';
	const dx = cx(slotBtn(mode)) - cx(ico);
	homeX = cx(ico);            // diukur pada lebar mode pilih (380px)
	island.style.width = lama + 'px';
	void island.offsetWidth;
	island.style.transition = '';
	island.style.width = '';
	ico.classList.add('slot');
	ico.style.transform = 'translateX(' + dx + 'px) scale(.72)';
	stagger();
	requestAnimationFrame(() => picker.classList.add('show'));
}

// batal: yang lain fade, ikon utama kembali ke kiri
async function cancelPick() {
  if (picking) return;
  picking = true;
  picker.classList.remove('show');
  ico.classList.remove('slot');
  ico.style.transform = '';
  await wait(140);
  await setView(mode);
  picking = false;
}

// terpilih: yang lain fade, ikon terpilih bergeser ke kiri jadi tombol utama
async function choose(b, m) {
	picking = true;
	const dari = cx(b);
	iconEl.classList.remove('swap');
	iconEl.src = ICONS[m];
	await iconEl.decode().catch(() => {});

	// taruh ikon utama tepat di tombol yang dipilih, lalu luncurkan pulang
	ico.style.transition = 'none';
	ico.style.transform = '';
	ico.style.transform = 'translateX(' + (dari - cx(ico)) + 'px) scale(.72)';
	b.style.visibility = 'hidden';
	void ico.offsetWidth;
	ico.style.transition = '';
	ico.style.transform = '';
	ico.classList.remove('slot');
	picker.classList.remove('show');

	await wait(140);            // tombol lain memudar, ikon masih meluncur
	await setView(m);           // island menyusut bersamaan dengan ikon
	b.style.visibility = '';
	if (!isOpen()) setIcon(ICONS[mode]);
	picking = false;
}

function resetPick() {
  picker.classList.remove('show');
  picker.style.visibility = '';
  ico.classList.remove('slot');
  ico.style.transform = '';
  ico.style.opacity = '';
}

picker.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b || picking) return;
  const m = b.dataset.mode;
  if (m === 'other') return swapPage();
  if (m === 'ai' && kurang('ai')) {
    await choose(picker.querySelector('[data-mode="set"]'), 'set');
    return keKoneksi(kurang('ai'));
  }
  if (m in ICONS) return choose(b, m);
  island.classList.add('shake');                    // tombol X: belum tersedia
  setTimeout(() => island.classList.remove('shake'), 350);
});

// tahan selama animasi pembuka masih berjalan
async function tungguBoot() {
  while (document.body.classList.contains('booting')) {
    await new Promise(r => setTimeout(r, 100));
  }
}

async function openIsland() {
  await tungguBoot();
  if (opening) return;
  opening = true;
  if (closing) await closing;
  await invoke('set_window', { open: true, wide: view === 'cal' });
  wide = view === 'cal';
  stack.classList.toggle('wide', wide);
  if (view === 'cal') showCal(380);                 // kalender muncul setelah island melebar
  if (view === 'ai') setTimeout(() => { if (isOpen() && view === 'ai') showChat(); }, 300);  
  if (view === 'wx') setTimeout(() => { if (isOpen() && view === 'wx') { renderWx(); wxEl.classList.add('show'); } }, 300);
  if (view === 'time') setTimeout(() => { if (isOpen() && view === 'time') timeEl.classList.add('show'); }, 300);
  if (view === 'calc') setTimeout(() => { if (isOpen() && view === 'calc') calcEl.classList.add('show'); }, 300);
  if (view === 'ib') setTimeout(() => { if (isOpen() && view === 'ib') { ibEl.classList.add('show'); drawIb(); } }, 300);
  if (view === 'set') setTimeout(() => { if (isOpen() && view === 'set') setEl.classList.add('show'); }, 300);
  if (isOther(view)) setTimeout(() => { if (isOpen() && isOther(view)) otherEl.classList.add('show'); }, 300);
  await new Promise(r => setTimeout(r, 40));
  island.classList.add('open');
  openedAt = Date.now();
  placePlay();
  opening = false;
  if (view === 'cal') setTimeout(() => { if (isOpen() && view === 'cal') remEl.classList.add('show'); }, 300);
  if (view === 'notif') setTimeout(() => { if (isOpen() && view === 'notif') { renderNl(); nlEl.classList.add('show'); } }, 300);
  setTimeout(() => { if (aiState === 'on') q.focus(); }, 250);
}

async function bukaKe(v) {
  if (!isOpen()) {
    view = mode = v;
    island.dataset.view = v;
    setIcon(ICONS[v]);
    await openIsland();
  }
  await setView(v);
}

function closeIsland() {
  if (!isOpen() || closing) return;

  if (popShown) { popMode = 'stop'; popVer++; }
  viewOp++;
  stack.classList.remove('ganti');
  reqId++;
  resetPending();
  busy = false;
  island.classList.remove('busy');
  q.blur();
  wide = false;
  wideOp++;

  closing = (async () => {
    try {
      // semua panel selesai menutup dulu, baru island menyusut
      await Promise.all([a, remEl, nlEl, trSrcEl, wxEl, timeEl, calcEl, ibEl, setEl, otherEl].map(x => hidePanel(x)));

      island.classList.remove('open');
      island.style.height = '';
      island.style.width = '';

      await new Promise(r => setTimeout(r, 330));

      stack.classList.remove('wide');

      for (const x of [a, remEl, nlEl, trSrcEl, wxEl, timeEl, calcEl, ibEl, setEl, otherEl]) {
        x.classList.remove('show', 'closing');
        x.style.removeProperty('--h');
      }

      if (view === 'pick') {
        view = mode;
        island.dataset.view = mode;
        resetPick();
      }
      qReading(view === 'ib' && ibTab === 'qr');

      updateDot();
      await invoke('set_window', { open: false });
    } catch (err) {
      console.error('closeIsland:', err);
    } finally {
      closing = null;
    }
  })();
}

document.getElementById('close').addEventListener('click', e => {
  e.stopPropagation();   // supaya klik tidak tembus ke island dan membukanya lagi
  closeIsland();
});

async function toggleAI() {
  const op = ++aiOp;

  // klik saat "menyalakan" = batalkan, klik saat "menyala" = matikan
  if (aiState === 'on' || aiState === 'starting') {
    reqId++; busy = false; island.classList.remove('busy');
    resetPending();
    setAI('stopping');
      if (op === aiOp) setAI('off');
    return;
  }
  if (aiState === 'stopping') return;   // tunggu sampai benar-benar mati

  setAI('starting');
  try {
    if (!geminiKey()) throw new Error('API key Gemini belum diisi (buka Pengaturan).');
    if (op !== aiOp) return;
    setAI('on');
    prepareIndex().catch(console.error);
    q.focus();
  } catch (err) {
    if (op !== aiOp) return;
    setAI('off');
    addMsg('msg-ai', '<p class="err"></p>').querySelector('p').textContent = String(err);
    if (isOpen() && view === 'ai') showChat();
  }
}

island.addEventListener('click', () => { if (!isOpen()) openIsland(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeIsland(); });

function autosize() {
  q.style.height = '22px';
  q.style.height = Math.min(q.scrollHeight, 54) + 'px';
  island.style.height = (q.offsetHeight + 12) + 'px';
}
q.addEventListener('input', autosize);

function esc(s) {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML.replace(/\*\*(.+?)\*\*/gs, '<strong>$1</strong>');
}

function md(src) {
  return String(src).split(/```/).map((part, i) => {
    if (i % 2) {                                   // blok kode
      const d = document.createElement('div');
      d.textContent = part.replace(/^[\w+-]*\n/, '').trimEnd();
      return '<pre><code>' + d.innerHTML + '</code></pre>';
    }
    let out = '', list = '';
    const close = () => { if (list) out += '</' + list + '>'; list = ''; };
    for (const line of part.split('\n')) {
      const h = line.match(/^#{1,4}\s+(.*)/), li = line.match(/^\s*([-*]|\d+\.)\s+(.*)/);
      const t = s => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
      if (li) {
        const tag = /\d/.test(li[1]) ? 'ol' : 'ul';
        if (list !== tag) { close(); out += '<' + tag + '>'; list = tag; }
        out += '<li>' + t(li[2]) + '</li>';
        continue;
      }
      close();
      if (h) out += '<h4>' + t(h[1]) + '</h4>';
      else if (line.trim()) out += '<p>' + t(line) + '</p>';
    }
    close();
    return out;
  }).join('');
}

function addMsg(cls, html = '') {
  const d = document.createElement('div');
  d.className = cls;
  d.innerHTML = html;
  a.appendChild(d);
  return d;
}

const scrollChat = () => { a.scrollTop = a.scrollHeight; };

// tampilkan lagi riwayat chat (bila ada)
function showChat() {
  if (!a.childElementCount) return;
  a.classList.remove('closing');
  a.style.removeProperty('--h');
  a.classList.add('show');
  scrollChat();
}

// tombol pilihan: klik langsung membuka
function renderChoices(list, target) {
  const box = document.createElement('div');
  box.className = 'choices';
  for (const e of list) {
    const b = document.createElement('button');
    b.textContent = e.name;
    const s = document.createElement('small');
    s.textContent = e.label;
    b.appendChild(s);
    b.addEventListener('click', async () => {
      box.querySelectorAll('button').forEach(x => x.disabled = true);
      const p = document.createElement('p');
      try { p.textContent = await openEntry(e); } catch (err) { p.className = 'err'; p.textContent = String(err); }
      box.replaceWith(p);
    });
    box.appendChild(b);
  }
  target.appendChild(box);
}

q.addEventListener('keydown', async e => {
  if (e.key === 'Enter' && !e.shiftKey && kurang('ai')) {
    e.preventDefault();
    return keKoneksi(kurang('ai'));
  }  
  if (e.key !== 'Enter' || e.shiftKey) return;
  e.preventDefault();
  const text = q.value.trim();
  if (!text || aiState !== 'on') return;
  if (busy) {   // goyang halus, teks tetap ada
    island.classList.add('shake');
    setTimeout(() => island.classList.remove('shake'), dur('--slow'));
    return;
  }

  q.value = ''; autosize();
  busy = true;
  island.classList.add('busy');
  island.classList.remove('sent'); void island.offsetWidth; island.classList.add('sent');
  const my = ++reqId;

  addMsg('msg-user').textContent = text;
  const reply = addMsg('msg-ai', '<span class="dots"><i></i><i></i><i></i></span>');
  if (!a.classList.contains('show')) a.classList.add('show');
  scrollChat();

  try {
    const ans = await answer(text);
    if (my !== reqId) return reply.remove();
    reply.innerHTML = md(typeof ans === 'string' ? ans : ans.text);
    if (ans.choices) renderChoices(ans.choices, reply);
  } catch (err) {
    if (my !== reqId) return reply.remove();
    reply.innerHTML = '<p class="err">' + esc(String(err)) + '</p>';
  } finally {                       // baru
    if (my === reqId) {
      busy = false;
      island.classList.remove('busy');
    }
  }
  scrollChat();
});

function stopAnswer() {
  reqId++; busy = false;
  island.classList.remove('busy');
  resetPending();
  a.querySelector('.msg-ai:has(.dots)')?.remove();
}
document.getElementById('stop').addEventListener('click', () => { stopAnswer(); q.focus(); });
document.getElementById('newChat').addEventListener('click', async () => {
  stopAnswer();
  await hideAnswer();
  a.textContent = '';
  q.focus();
});

const webBtn = document.getElementById('web');
webBtn?.addEventListener('click', e => {
  e.stopPropagation();
  if (kurang('web')) return keKoneksi(kurang('web'));  
  const on = toggleWeb();
  webBtn.classList.toggle('on', on);
  webBtn.setAttribute('aria-pressed', on);
  q.focus();
});

// ===== NOTIFIKASI WHATSAPP =====
const nlEl = document.getElementById('nl');
const nlList = document.getElementById('nlList');
const popEl = document.getElementById('pop');
const popT = document.getElementById('popT');
const unread = new Map();                 // id -> {id, title, body, group}
const waCount = new Map();   // judul chat -> jumlah pesan belum dibaca
const waGone = new Map();    // judul -> kapan notifikasinya hilang
const POP_LIMIT = 20, POP_MAX = 528;
function wait(ms) { return new Promise(r => setTimeout(r, ms)); }
function dur(name) {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return parseFloat(v) * (v.endsWith('ms') ? 1 : 1000);
}
// tunggu animasi/transisi elemen benar-benar selesai
function selesai(el) { return Promise.allSettled(el.getAnimations().map(x => x.finished)); }
const openWA = () => invoke('open_target', { kind: 'wa', target: '' }).catch(console.error);

const dotEl = document.getElementById('dot');
const srcDot = { wa: document.getElementById('dotWa'), yt: document.getElementById('dotYt'), gm: document.getElementById('dotGm'), pt: document.getElementById('dotPt') };
const feed = { yt: new Map(), gm: new Map(), pt: new Map() };
let ytUnseen = false, ptUnseen = false, nlTab = 'wa';
let ytOn = true, ytChans = [], ytManage = false;

let gm = { configured: false, connected: false, email: '', enabled: true, busy: false, msg: '' };
const GM_TTL = 10 * 60 * 1000;
const gmUrl = t => 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(gm.email) + '#inbox/' + t;
invoke('gmail_status').then(s => { Object.assign(gm, JSON.parse(s)); if (view === 'notif' && nlTab === 'gm') renderNl(); }).catch(console.error);

async function gmConnect() {
  if (gm.busy) return;
  gm.busy = true; gm.msg = '';
  renderNl();
  try { gm.email = await invoke('gmail_connect'); gm.connected = true; gm.enabled = true; }
  catch (err) { gm.msg = String(err); }
  gm.busy = false;
  renderNl();
}
async function gmDisconnect() {
  await invoke('gmail_disconnect').catch(console.error);
  gm.connected = false; gm.email = ''; gm.msg = '';
  feed.gm.clear();
  updateDot();
  renderNl();
}

invoke('yt_state').then(s => { const d = JSON.parse(s); ytOn = d.enabled !== false; ytChans = d.channels || []; }).catch(console.error);

function updateDot() {
  const s = {
    wa: unread.size - (unread.has(-1) ? 1 : 0) > 0,
    yt: ytUnseen,
    gm: feed.gm.size > 0,
    pt: ptUnseen
  };
  const on = s.wa || s.yt || s.gm || s.pt;
  const rem = listReminders().some(r => r.unseen && !r.done);
  dotEl.classList.toggle('show',
    (on && !(view === 'pick' && mode !== 'notif')) || (rem && !(view === 'pick' && mode !== 'cal')));
  pickDot.classList.toggle('show', on);
  for (const k in srcDot) srcDot[k].classList.toggle('show', s[k]);
}

function renderWa() {
  nlList.textContent = '';
  const chats = new Map();                         // judul -> {title, body, count}
  for (const n of unread.values()) {
    const c = chats.get(n.title);
    chats.delete(n.title);                         // pindah ke belakang = paling baru
    chats.set(n.title, { title: n.title, body: n.body, count: (c?.count || 0) + 1 });
  }
  const items = [...chats.values()].reverse();     // terbaru di atas
  if (!items.length) {
    const e = document.createElement('div');
    e.className = 'rem-empty';
    e.textContent = 'Tidak ada notifikasi WhatsApp';
    nlList.appendChild(e);
  }
  for (const n of items) {
    const row = document.createElement('div');
    row.className = 'nl-item';
    const b = document.createElement('b');
    b.textContent = n.title;
    const s = document.createElement('span');
    s.textContent = n.body;
    const copy = document.createElement('div');
    copy.className = 'nl-copy';

    copy.append(b, s);
    row.append(copy);
    const total = waCount.get(n.title) || n.count;
    if (total > 1) {
      const k = document.createElement('i');
      k.className = 'nl-count';
      k.textContent = '+' + (total - 1);
      row.append(k);
    }
    row.addEventListener('click', openWA);
    nlList.appendChild(row);
  }
}

// hover: teks panjang bergeser, dilepas: balik lagi
nlList.addEventListener('mouseover', e => {
  const row = e.target.closest('.nl-item');
  if (!row || row.contains(e.relatedTarget)) return;
  for (const el of row.querySelectorAll('b, span')) {
    let t = el.querySelector('em');
    if (!t) {
      t = document.createElement('em');
      t.textContent = el.textContent;
      el.textContent = '';
      el.append(t);
    }
    const jarak = t.offsetWidth - el.clientWidth;
    if (jarak <= 0) continue;
    el.classList.add('scrolling');
    t.style.transition = 'transform ' + Math.max(0.6, jarak / 45) + 's linear .3s';
    t.style.transform = 'translateX(' + -jarak + 'px)';
  }
});

nlList.addEventListener('mouseout', e => {
  const row = e.target.closest('.nl-item');
  if (!row || row.contains(e.relatedTarget)) return;
  for (const t of row.querySelectorAll('em')) {
    t.style.transition = 'transform .3s ease';
    t.style.transform = '';
    t.parentElement.classList.remove('scrolling');
  }
});

function renderFeed(src) {
  nlList.textContent = '';
  if (src === 'yt' && ytManage) {                    // mode kelola channel
    if (!ytChans.length) {
      const e = document.createElement('div');
      e.className = 'rem-empty';
      e.textContent = 'Belum ada channel';
      nlList.appendChild(e);
    }
    for (const c of ytChans) {
      const row = document.createElement('div');
      row.className = 'rem-item';
      const s = document.createElement('span');
      s.textContent = c.name;
      const x = document.createElement('button');
      x.innerHTML = svgIco('Close');
      x.title = 'Hapus channel';
      x.addEventListener('click', async () => {
        await invoke('yt_remove', { id: c.id }).catch(console.error);
        ytChans = ytChans.filter(k => k.id !== c.id);
        renderNl();
      });
      row.append(s, x);
      nlList.appendChild(row);
    }
    return;
  }  
  const items = [...feed[src].values()].reverse();
  if (!items.length) {
    const e = document.createElement('div');
    e.className = 'rem-empty';
    e.textContent = src === 'yt' ? 'Belum ada upload baru'
      : src === 'pt' ? 'Tidak ada informasi penting'
      : !gm.configured ? 'File gmail_client.json belum ada di folder config'
      : !gm.connected ? 'Klik Hubungkan untuk login Google'
      : 'Tidak ada email baru';
    nlList.appendChild(e);
  }
  for (const n of items) {
    const row = document.createElement('div');
    row.className = 'nl-item';
    const b = document.createElement('b');
    b.textContent = n.title;
    const s = document.createElement('span');
    s.textContent = n.body || '';
    const copy = document.createElement('div');
    copy.className = 'nl-copy';

    copy.append(b, s);
    row.append(copy);

    row.addEventListener('click', () => n.url && invoke('open_target', { kind: 'web', target: n.url }).catch(console.error)); 
    nlList.appendChild(row);
  }
}

function renderHead() {
  const head = document.getElementById('nlHead'), inp = document.getElementById('ytIn');
  const isYt = nlTab === 'yt', isGm = nlTab === 'gm';
  head.textContent = '';
  head.style.display = isYt || isGm ? '' : 'none';
  inp.style.display = isYt && ytManage ? '' : 'none';
  if (!isYt && !isGm) return;
  const mk = (symbol, title, fn) => {
    const b = document.createElement('button');
    b.className = 'nl-action';
    b.innerHTML = svgIco(symbol);
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', fn);
    return b;
  };
  const l = document.createElement('span');
  l.className = 'nl-account';

  if (isYt) {
    l.textContent = 'YouTube · ' + ytChans.length + ' channel';
    head.append(
      l,
      mk(ytOn ? 'On' : 'Off', 'Nyalakan/matikan notifikasi YouTube', async () => {
        ytOn = !ytOn;
        await invoke('yt_enable', { on: ytOn }).catch(console.error);
        if (!ytOn) { ytGroups = []; ytSave(); }
        renderNl();
      }),
      mk(ytManage ? 'Check' : 'Settings', 'Tambah/hapus channel', () => { ytManage = !ytManage; renderNl(); })
    );
    return;
  }

  if (!gm.connected) {                               // Gmail belum terhubung
    l.textContent = gm.msg || 'Gmail · belum terhubung';
    head.append(l);
    if (gm.configured) head.append(mk(gm.busy ? 'Loading' : 'Login', 'Login Google di browser', gmConnect));
    else head.append(mk('Pengaturan', 'Isi Client ID Gmail', () => keKoneksi('Gmail belum siap: isi Client ID dan Secret.')));
    return;
  }
  l.textContent = 'Gmail · ' + gm.email;
  head.append(
    l,
    mk(gm.enabled ? 'On' : 'Off', 'Nyalakan/matikan notifikasi Gmail', async () => {
      gm.enabled = !gm.enabled;
      await invoke('gmail_enable', { on: gm.enabled }).catch(console.error);
      renderNl();
    }),
    mk('Logout', 'Hapus koneksi akun Google', gmDisconnect)
  );
}

function renderNl() {
  document.querySelectorAll('#ntabs button').forEach(b => b.classList.toggle('on', b.dataset.src === nlTab));
  if (nlTab === 'yt' && ytUnseen && !ytManage) { ytUnseen = false; updateDot(); }
  renderHead();
  if (nlTab === 'pt' && ptUnseen) { ptUnseen = false; updateDot(); }
  if (nlTab === 'wa') return renderWa();
  renderFeed(nlTab);
}

const ytIn = document.getElementById('ytIn');
const YT_HINT = 'Tambah channel (URL atau ID), lalu Enter';
ytIn.addEventListener('keydown', async e => {
  if (e.key !== 'Enter' || !ytIn.value.trim()) return;
  ytIn.disabled = true;
  try {
    ytChans.push(JSON.parse(await invoke('yt_add', { input: ytIn.value.trim() })));
    ytIn.value = ''; ytIn.placeholder = YT_HINT;
  } catch (err) {
    ytIn.value = ''; ytIn.placeholder = String(err);     // pesan galat tampil di kolom
  }
  ytIn.disabled = false; ytIn.focus();
  renderNl();
});

document.getElementById('ntabs').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  nlTab = b.dataset.src;
  renderNl();
});

// tambah entri YouTube/Gmail; ttl (ms) opsional untuk hapus otomatis (Gmail: 10 menit)
function addFeed(src, item, ttl) {
  feed[src].delete(item.id);  
  feed[src].set(item.id, item);
  if (src === 'yt') ytUnseen = true;
  if (src === 'pt') { ptUnseen = true; while (feed.pt.size > 20) feed.pt.delete(feed.pt.keys().next().value); }
  if (ttl) setTimeout(() => {
    feed[src].delete(item.id);
    updateDot();
    if (view === 'notif' && nlTab === src) renderNl();
  }, ttl);
  updateDot();
  if (view === 'notif' && nlTab === src) renderNl();
}
window.addFeed = addFeed;     // sementara, untuk uji lewat konsol


// --- pengaturan ---
const MAX_WORDS = 20;
const MAX_UPDATES = 40, COOLDOWN = 4000;
const SPAM_N = 10, SPAM_MS = 15000, SPAM_MUTE = 60000; // 2: >10 pesan / 15 dtk -> diam 60 dtk

// --- antrean: orang dulu, grup menyusul, tidak pernah bertabrakan ---
const qPerson = [], qGroup = [];                    // isi: {text, key}
let pending = [], flushT = 0, playing = false;
let popBatch = [], popDirty = false, popApplying = null;
let popVer = 0, popUpdates = 0, popShown = false;
let popMode = '';                                   // '' | 'keep' (buka island) | 'stop' (tutup)
let popItem = null;                                 // item popup yang sedang tampil

// --- anti-spam (per orang/grup) ---
const hist = new Map(), mutedUntil = new Map();
function isSpam(title) {
  const t = Date.now();
  if ((mutedUntil.get(title) || 0) > t) return true;
  const h = (hist.get(title) || []).filter(x => t - x < SPAM_MS);
  h.push(t);
  hist.set(title, h);
  if (h.length > SPAM_N) {
    mutedUntil.set(title, t + SPAM_MUTE);
    hist.delete(title);
    pending = pending.filter(x => x.title !== title);
    return true;
  }
  return false;
}

listen('wa:notif', e => {
  const n = e.payload;
  if (!unread.has(n.id)) waCount.set(n.title, (waCount.get(n.title) || 0) + 1);
  unread.set(n.id, n);                              // tetap masuk daftar walau spam
  updateDot()
  if (view === 'notif') renderNl();
  if (n.initial) return;
  if (isSpam(n.title)) return;                      // 2: tidak memunculkan pop
  waToast(n);
});
listen('wa:removed', e => { unread.delete(e.payload); updateDot();if (view === 'notif') renderNl(); });
listen('wa:sync', e => {
  const ids = new Set(e.payload);
  let ch = false;
  for (const id of [...unread.keys()]) if (id !== -1 && !ids.has(id)) { unread.delete(id); ch = true; }
  if (ch) { updateDot(); if (view === 'notif') renderNl(); }
  const aktif = new Set([...unread.values()].map(n => n.title));
  for (const t of waCount.keys()) {
    if (aktif.has(t)) { waGone.delete(t); continue; }
    if (!waGone.has(t)) waGone.set(t, Date.now());
    else if (Date.now() - waGone.get(t) > 6000) { waCount.delete(t); waGone.delete(t); }
  }
});
listen('wa:error', e => { console.warn(e.payload); unread.set(-1, { id: -1, title: 'Error', body: String(e.payload), group: false }); if (view === 'notif') renderNl(); });

// 3: potong teks panjang
function clip(s) {
  const w = s.replace(/\s+/g, ' ').trim().split(' ');
  return w.length > MAX_WORDS ? w.slice(0, MAX_WORDS).join(' ') + '…' : w.join(' ');
}

// 1: dua orang atau lebih -> "A, B mengirim pesan"
function batchText(batch) {
  const names = [...new Set(batch.map(n => n.title))];
  if (names.length >= 2) {
    const more = names.length > 2 ? ' +' + (names.length - 2) : '';
    return names.slice(0, 2).join(', ') + more + ' mengirim pesan';
  }
  return names[0] + ': ' + clip(batch[batch.length - 1].body);
}
const keyOf = b => [...new Set(b.map(n => n.title))].join('|');

function flush() {
  const batch = pending;
  pending = [];
  if (!batch.length) return;

  // pop sedang tampil: ubah teks langsung, island tidak ditutup
  if (popShown && !popMode && !popItem?.src && popUpdates < MAX_UPDATES) {
    popBatch.push(...batch);
    if (popBatch.length > 40) popBatch.splice(0, popBatch.length - 40);
    updatePop();
    return;
  }

  const people = batch.filter(n => !n.group), groups = batch.filter(n => n.group);
  if (unread.size > POP_LIMIT) {
    qPerson.length = qGroup.length = 0;
    qPerson.push({ text: 'Ren, ada ' + unread.size + ' pesan belum terbaca', batch: [] });
  } else {
    if (people.length) qPerson.push({ text: batchText(people), batch: people });
    if (groups.length) qGroup.push({ text: batchText(groups), batch: groups });
  }
  pump();
}

async function pump() {
  if (localStorage.getItem('notif.on') === '0') { qPerson.length = 0; qGroup.length = 0; return; }  
  if (playing) return;
  playing = true;
  try {
    while (qPerson.length || qGroup.length) {
      if (isOpen()) { qPerson.length = qGroup.length = 0; break; }
      const it = (qPerson.length ? qPerson : qGroup).shift();
      await showPop(it);
      await wait(700);
    }
  } finally { playing = false; }
}

const REMIND_MS = 5 * 60 * 1000;
setInterval(() => {
  const n = unread.size - (unread.has(-1) ? 1 : 0);
  if (!n || isOpen() || playing) return;
  qPerson.push({ text: 'Ren, ada ' + n + ' pesan belum dibaca', batch: [] });
  pump();
}, REMIND_MS);

// ===== YOUTUBE: popup 3x (sekarang, +10 mnt, +20 mnt) =====
const YT_GAP = 10 * 60 * 1000, YT_SHOWS = 3;
let ytGroups = [], ytTimer = 0;                     // {chans:[{id,name}], shown, next}
const ytSave = () => { try { localStorage.setItem('ytGroups', JSON.stringify(ytGroups)); } catch {} };
const ytUrl = id => 'https://www.youtube.com/channel/' + id + '/videos';

function ytText(names) {
  if (names.length === 1) return names[0] + ' telah mengupload video.';
  if (names.length === 2) return names[0] + ' dan ' + names[1] + ' telah mengupload video.';
  return names.slice(0, -1).join(', ') + ', dan ' + names[names.length - 1] + ' telah mengupload video.';
}

function ytTick() {
  clearTimeout(ytTimer);
  const now = Date.now();
  const due = ytGroups.filter(g => g.next <= now);
  if (due.length) {
    if (isOpen() || playing) { ytTimer = setTimeout(ytTick, 15000); return; }   // tunggu island senggang
    const chans = new Map();                        // kelompok yang jatuh tempo bersamaan digabung
    for (const g of due) { g.chans.forEach(c => chans.set(c.id, c)); g.shown++; g.next = now + YT_GAP; }
    ytGroups = ytGroups.filter(g => g.shown < YT_SHOWS);
    ytSave();
    const list = [...chans.values()];
    qPerson.push({
      text: ytText(list.map(c => c.name)), batch: [],
      src: 'yt', tab: 'yt',
      url: list.length === 1 ? ytUrl(list[0].id) : 'https://www.youtube.com/',
    });
    pump();
  }
  if (ytGroups.length) {
    ytTimer = setTimeout(ytTick, Math.max(1000, Math.min(...ytGroups.map(g => g.next)) - Date.now()));
  }
}

listen('yt:upload', e => {
  const chans = e.payload.channels;
  for (const c of chans) addFeed('yt', { id: 'yt-' + c.id, title: c.name, body: 'telah mengupload video', url: ytUrl(c.id) });
  ytGroups.push({ chans, shown: 0, next: Date.now() });
  ytSave();
  ytTick();
});

// ===== GMAIL: tanpa popup, langsung ke daftar, entri hilang setelah 10 menit =====
listen('gmail:new', e => {
  for (const m of e.payload.items) {
    addFeed('gm', { id: 'gm-' + m.id, title: m.from, body: m.subject, url: gmUrl(m.threadId) }, GM_TTL);
  }
});
listen('gmail:auth', () => {                         // sesi Google berakhir
  gm.connected = false; gm.email = ''; gm.msg = 'Sesi Google berakhir, hubungkan ulang';
  feed.gm.clear();
  updateDot();
  if (view === 'notif' && nlTab === 'gm') renderNl();
});

try { ytGroups = JSON.parse(localStorage.getItem('ytGroups') || '[]'); } catch {}
for (const g of ytGroups) for (const c of g.chans) addFeed('yt', { id: 'yt-' + c.id, title: c.name, body: 'telah mengupload video', url: ytUrl(c.id) });
ytTick();

// tunggu yang bisa dipotong kalau isi pop berubah / diklik
const waitV = async ms => {
  const v = popVer, end = Date.now() + ms;
  while (Date.now() < end && v === popVer) await wait(50);
};
const lyW = () => lyExtra ? (parseFloat(stack.style.getPropertyValue('--lw')) || 0) : 0;
const popWidth = () => Math.max(Math.min(POP_MAX, popT.offsetWidth + 70), lyW());

function setPopText(text) {
  popT.textContent = text;
  popT.style.transition = 'none';
  popT.style.transform = 'none';
  popT.classList.remove('ping'); void popT.offsetWidth; popT.classList.add('ping');
}

function updatePop() {
  popUpdates++;
  popVer++;                                  // hentikan tunggu/animasi jalan yang sedang berlangsung
  popDirty = true;
  if (popApplying) return;
  popApplying = (async () => {
    while (popDirty) {                       // beberapa pesan beruntun digabung jadi satu perubahan
      popDirty = false;
      popT.style.transition = 'none';
      popT.style.transform = getComputedStyle(popT).transform;   // bekukan posisi geser saat ini
      void popT.offsetWidth;
      popT.style.transition = 'opacity .12s';
      popT.style.opacity = '0';
      await wait(120);
      setPopText(batchText(popBatch));
      island.style.width = popWidth() + 'px';
      void popT.offsetWidth;
      popT.style.transition = 'opacity .12s';
      popT.style.opacity = '1';
      await wait(330);                       // tunggu island selesai melebar
    }
    popApplying = null;
  })();
}

async function showPop(it) {
  await tungguBoot();
  if (closing) await closing;
  popItem = it;  
  popBatch = [...it.batch]; popUpdates = 0; popMode = ''; popShown = true;
  setPopText(it.text);
  popT.style.opacity = '1';
  island.dataset.pop = '1';
  island.dataset.view = 'ai';
  setIcon(ICON_NOTIF);
  bunyiNotif();  

  await invoke('fit_window', { w: 560, h: 40 });   // ukuran jendela tetap selama pop
  wide = true;
  stack.classList.add('wide');
  await wait(40);
  island.style.width = popWidth() + 'px';
  island.classList.add('open');           // lebar & tinggi beranimasi bersamaan
  await wait(350);

  while (!popMode) {
    if (popApplying) await popApplying;    
    const v = popVer;
    const over = popT.offsetWidth - popEl.clientWidth;
    if (over > 0) {                                 // teks kepanjangan: jalan
      await waitV(1200);
      if (v === popVer) {
        const d = over / 45;
        popT.style.transition = 'transform ' + d + 's linear';
        popT.style.transform = 'translateX(-' + over + 'px)';
        await waitV(d * 1000 + 800);
      }
    } else {
      await waitV(2500);
    }
    if (v === popVer) break;                        // tidak ada perubahan -> selesai
  }

  popShown = false;
  const how = popMode;
  popMode = '';

  if (how === 'keep') {
    const toWx = it.src === 'wx';
    island.dataset.view = toWx ? 'wx' : 'notif';
    setIcon(toWx ? ICON_WX : ICON_NOTIF);
    delete island.dataset.pop;
    qPerson.length = qGroup.length = 0;
    nlTab = it.tab || 'wa';
    await setView(toWx ? 'wx' : 'notif');
    lyDrawn = '';
    island.style.width = '';
    return;
  }

  if (isOpen()) closeIsland();
  if (closing) await closing;
  delete island.dataset.pop;
  lyDrawn = '';
  island.dataset.view = view;
  setIcon(ICONS[mode]);
  if (how !== 'stop' && popUpdates >= MAX_UPDATES) await wait(COOLDOWN);   // 4: jeda
}

// 5: klik 1x = buka island, klik 2x = buka WhatsApp
let popClickT = 0;
popEl.addEventListener('click', () => {
  if (popClickT) {
    clearTimeout(popClickT); popClickT = 0;
    popItem?.url ? invoke('open_target', { kind: 'web', target: popItem.url }).catch(console.error) : openWA();
    popMode = 'stop'; popVer++;
    return;
  }
  popClickT = setTimeout(() => { popClickT = 0; popMode = 'keep'; popVer++; }, 250);
});

// ===== MUSIK (Spotify/YouTube/pemutar lain) + LIRIK LRCLIB =====
const TR_H = 48;                                    // = tinggi #tr (46) - 1 (menempel) + 3; harus cocok dengan style.css
const trEl = document.getElementById('tr'), trBody = document.getElementById('trBody');
const trSel = document.getElementById('trSel');
const mLy = document.getElementById('mLy'), mPrev = document.getElementById('mPrev'), mPlay = document.getElementById('mPlay'), mNext = document.getElementById('mNext');
const trPlay = document.getElementById('trPlay');

const ic = n => '<i style="--m:url(/Asset/' + n + '.svg)"></i>';
const IC_PREV = ic('Prev'), IC_NEXT = ic('Next'), IC_PLAY = ic('Play'), IC_PAUSE = ic('Pause'), IC_LY = ic('Lyrics');
mPrev.innerHTML = IC_PREV; mNext.innerHTML = IC_NEXT; mPlay.innerHTML = IC_PLAY; trPlay.innerHTML = IC_PLAY; mLy.innerHTML = IC_LY;
let lastPlayIc = IC_PLAY;                           // ikon play/pause terakhir (animasi hanya saat berganti)

let ms = { has: false };                            // state terakhir dari Rust
let msAt = 0;                                       // performance.now() saat state diterima
let lyOn = localStorage.getItem('lyOn') !== '0';    // ON: lirik tampil di semua mode; OFF: hanya di mode musik
let lyKey = '', lyReq = 0, lyDone = false, lyRetry = 0, ly = null, lyDrawn = '', lyExtra = false;   // ly: {synced:[{t,text}]} | null
const lyCache = new Map();
const lyWanted = () => lyOn || mode === 'tr';

const curPos = () => !ms.has ? 0 : Math.min(ms.dur || Infinity, ms.pos + (ms.playing ? performance.now() - msAt : 0));

function parseLrc(s) {
  const out = [];
  for (const line of s.split(/\r?\n/)) {
    const m = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (!m.length) continue;
    const text = line.replace(/\[[^\]]*\]/g, '').trim();
    for (const x of m) out.push({ t: (+x[1]) * 60000 + Math.round(parseFloat(x[2]) * 1000), text });
  }
  return out.sort((a, b) => a.t - b.t);
}

// ---- kontrol ----
const mc = (action, extra) => invoke('media_cmd', { action, ...extra }).catch(e => console.warn(e));
function togglePlay() {
  if (!ms.has) return;
  ms.pos = curPos(); msAt = performance.now();     // kunci posisi sebelum jeda/putar
  ms.playing = !ms.playing; mpUi(); mc('toggle');
}
mPlay.addEventListener('click', togglePlay);
trPlay.addEventListener('click', e => { e.stopPropagation(); togglePlay(); });
// mode notifikasi terbuka: tombol play lirik naik ke baris atas island
const rowEl = island.querySelector('.row'), closeBtn = document.getElementById('close');
const trbar = document.getElementById('trbar');

// tombol play selalu di samping lirik, hanya pindah saat mode musik
function placePlay() {
  const toBar = island.classList.contains('open') && island.dataset.view === 'tr';
  const dest = toBar ? trbar : trEl;
  if (trPlay.parentElement === dest) return;
  const a = trPlay.getBoundingClientRect();
  if (toBar) trbar.insertBefore(trPlay, mNext);
  else trEl.append(trPlay);
  const b = trPlay.getBoundingClientRect();
  if (!a.width || !b.width) return;
  trPlay.style.transition = 'none';
  trPlay.style.transform = 'translate(' + (a.left - b.left) + 'px,' + (a.top - b.top) + 'px)';
  void trPlay.offsetWidth;
  trPlay.style.transition = 'transform var(--slow) var(--spring), background .2s, opacity .2s';
  trPlay.style.transform = '';
  selesai(trPlay).then(() => { trPlay.style.transition = ''; });
}

new MutationObserver(placePlay).observe(island, { attributes: true, attributeFilter: ['class', 'data-view'] });
mPrev.addEventListener('click', () => mc('prev'));
mNext.addEventListener('click', () => mc('next'));
mLy.addEventListener('click', () => {               // on/off lirik di semua mode
  lyOn = !lyOn;
  try { localStorage.setItem('lyOn', lyOn ? '1' : '0'); } catch {}
  mpUi(); loadLyrics();
});
trEl.addEventListener('click', () => { if (!isOpen()) openIsland(); });   // klik panel lirik = buka island

// ---- lebar panel & panel lain selalu = lebar island (animasi ikut) ----
new ResizeObserver(es => {
  const w = es[0].borderBoxSize?.[0]?.inlineSize ?? island.offsetWidth;
  stack.style.setProperty('--cw', w + 'px');
  if (island.dataset.pop && popShown) island.style.width = popWidth() + 'px';
}).observe(island);

// laporkan ukuran island + panel ke Rust, supaya area di luarnya tembus klik
const reportBox = () => invoke('island_box', {
  w: Math.max(island.offsetWidth, ...[...stack.children].map(x => x.offsetWidth)),
  h: stack.offsetHeight
}).catch(() => {});
const boxRO = new ResizeObserver(reportBox);
boxRO.observe(island);
boxRO.observe(stack);
reportBox();

// ---- baris di island ----
function mpUi() {
  island.classList.toggle('mplay', !!(ms.has && ms.playing));
  trSel.querySelector('.tr-title').textContent =
      ms.has ? (ms.title || 'Sedang diputar') : 'Tidak ada musik';

  trSel.querySelector('.tr-artist').textContent =
      ms.has ? (ms.artist || '') : '';
  const ic = ms.playing ? IC_PAUSE : IC_PLAY;
  if (ic !== lastPlayIc) {
    lastPlayIc = ic;
    mPlay.innerHTML = ic; trPlay.innerHTML = ic;
    for (const b of [mPlay, trPlay]) { b.classList.remove('flip'); void b.offsetWidth; b.classList.add('flip'); }
    setTimeout(() => { mPlay.classList.remove('flip'); trPlay.classList.remove('flip'); }, 340);
  }
  mPlay.disabled = !ms.has;
  mPrev.disabled = !ms.has || !ms.can_prev;
  mNext.disabled = !ms.has || !ms.can_next;
  mLy.classList.toggle('on', lyOn);
  mLy.title = lyOn ? 'Lirik di semua mode: ON' : 'Lirik di semua mode: OFF';
}
const trUi = mpUi;
function renderTrSrc() {}                           // kartu dihapus; dibiarkan kosong agar pemanggil lama tidak error
async function refreshTrSrcs() { loadLyrics(); }     // dipanggil setView saat masuk mode musik

// ---- lirik (hanya yang bertimestamp) ----
async function loadLyrics() {
  const key = ms.has ? ms.title + '|' + ms.artist : '';
  if (key !== lyKey) { lyKey = key; ly = null; lyDone = false; lyReq++; }   // lagu berganti: buang lirik lama
  if (!key || lyDone || !lyWanted() || Date.now() < lyRetry) return;
  lyDone = true;
  const my = lyReq;
  if (lyCache.has(key)) { ly = lyCache.get(key); return; }
  let r = null, ok = true;
  try {
    const raw = await invoke('lyrics_get', { title: ms.title, artist: ms.artist, album: ms.album || '', duration: (ms.dur || 0) / 1000 });
    if (raw) {
      const synced = JSON.parse(raw).synced;
      const L = synced ? parseLrc(synced) : [];
      r = L.length ? { synced: L } : null;
    }
  } catch (e) { console.warn(e); ok = false; }
  if (my !== lyReq) return;                         // lagu sudah berganti saat menunggu
  if (ok) {
    lyCache.set(key, r);
    if (lyCache.size > 50) lyCache.delete(lyCache.keys().next().value);
    ly = r;
  } else {
    lyDone = false; lyRetry = Date.now() + 15000;   // galat jaringan: coba lagi 15 detik lagi
  }
}

async function lyPanel(on) {                        // panel muncul hanya jika ada lirik
  if (on === lyExtra) return;
  lyExtra = on;
  if (on) {
    await syncExtra();                              // jendela diperpanjang dulu
    if (!lyExtra) return;
    stack.classList.add('ly');
    trEl.classList.remove('closing');
    trEl.classList.add('show');
  } else {
    await hidePanel(trEl);
    if (lyExtra) return;
    stack.classList.remove('ly');
    lyDrawn = '';
    trBody.textContent = '';
    syncExtra();
  }
}

// lebar island = baris terpanjang antara lirik sekarang & berikutnya
const cv = document.createElement('canvas').getContext('2d');
const textW = (t, font) => { cv.font = font; return cv.measureText(t).width; };
function lyWidth(cur, nxt) {
  const w = Math.max(textW(cur, '600 13px "Segoe UI", system-ui, sans-serif'), textW(nxt, '11px "Segoe UI", system-ui, sans-serif'));
  return Math.min(528, Math.max(200, Math.ceil((w + 58) / 8) * 8));
}

function lyRender(pos) {                            // Ethereal Rise: baris lama pudar, baris baru naik dari bawah
  const L = ly.synced;
  let i = -1;
  while (i + 1 < L.length && L[i + 1].t <= pos + 200) i++;
  const sig = lyKey + ':' + i;
  if (sig === lyDrawn) return;
  lyDrawn = sig;
  const cur = i >= 0 ? (L[i].text || '♪') : '♪';
  const nxt = L[i + 1]?.text || '';
  stack.style.setProperty('--lw', lyWidth(cur, nxt) + 'px');
  for (const old of [...trBody.children]) {
    if (old.classList.contains('out')) { old.remove(); continue; }
    old.classList.add('out');
    setTimeout(() => old.remove(), 700);
  }
  for (const [cls, text] of [['c', cur], ['n', nxt]]) {
    const d = document.createElement('div');
    d.className = cls;
    d.textContent = text;
    trBody.append(d);
  }
}

function tick() {
  const show = !!(ms.has && ly && lyWanted());
  lyPanel(show);
  if (show) lyRender(curPos());
}
setInterval(tick, 200);

listen('media:state', e => {
  ms = e.payload && e.payload.has ? e.payload : { has: false };
  msAt = performance.now();
  mpUi();
  loadLyrics();
});
mpUi();

// ===== CUACA & GEMPA (BMKG) =====
const BMKG = {
  fc: 'https://api.bmkg.go.id/publik/prakiraan-cuaca?adm4=',
  eq1: 'https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json',
  eq2: 'https://data.bmkg.go.id/DataMKG/TEWS/gempaterkini.json',
  eq3: 'https://data.bmkg.go.id/DataMKG/TEWS/gempadirasakan.json',
  nc: 'https://www.bmkg.go.id/alerts/nowcast/id',
  eqPage: 'https://www.bmkg.go.id/gempabumi/gempabumi-terkini',
};
const WX_TTL = 30 * 60e3, EQ_NEAR_KM = 75, WIND_KMH = 40;   // ambang angin kencang = asumsi saya
const RAIN = /hujan|petir/i, HEAVY = /lebat|petir/i;
const wxEl = document.getElementById('wx'), wxHead = document.getElementById('wxHead');
const wxList = document.getElementById('wxList'), wxIn = document.getElementById('wxIn');
const lsJ = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const hm = t => pad2(new Date(t).getHours()) + ':' + pad2(new Date(t).getMinutes());
const pad2 = n => String(n).padStart(2, '0');

let loc = lsJ('wx.loc', {});                       // {adm4, lat, lon}
const wx = { data: lsJ('wx.data', null), at: lsJ('wx.at', 0), err: '' };
const eq = { list: lsJ('eq.list', []), at: 0, err: '' };

const distKm = (a, b, c, d) => {
  const r = x => x * Math.PI / 180;
  const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};

// lokasi: hanya saat start & tiap 30 menit (bukan GPS terus-menerus)
const NOISE = /\b(kabupaten|kab|kota|adm|administrasi|kecamatan|kec|kelurahan|kel|desa|provinsi|prov|daerah|khusus|ibukota|istimewa)\b/g;
const norm = s => String(s || '').toLowerCase().replace(NOISE, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
const same = (a, b) => a && b && a === b;
const near = (a, b) => a && b && (a.includes(b) || b.includes(a));

function matchAdm4(A, csv) {
  const rows = csv.split(/\r?\n/).map(l => { const i = l.indexOf(','); return i > 0 ? [l.slice(0, i), l.slice(i + 1)] : null; }).filter(Boolean);
  // semua nama di alamat OSM dipakai sebagai cadangan untuk tingkat provinsi s.d. kecamatan
  const extra = Object.entries(A).filter(([k, v]) => typeof v === 'string' && !/^(country|country_code|postcode|ISO|road|house|amenity|shop|building)/i.test(k)).map(([, v]) => v);
  const find = (list, cands, ok = () => true, more = true) => {
    const cs = (more ? [...cands, ...extra] : cands).map(norm).filter(Boolean);
    for (const fn of [same, near]) for (const c of cs) { const h = list.find(r => ok(r) && fn(norm(r[1]), c)); if (h) return h; }
    return null;
  };
  const prov = find(rows.filter(r => r[0].length === 2), [A.state, A.region]);
  const allKabs = rows.filter(r => r[0].length === 5);
  const isCity = !!A.city && !A.county;
  const kc = [A.city, A.county, A.state_district, A.regency];
  const kabs = prov ? allKabs.filter(r => r[0].startsWith(prov[0] + '.')) : allKabs;
  const kab = find(kabs, kc, r => /^KOTA/i.test(r[1]) === isCity) || find(kabs, kc);
  if (!kab) return { fail: 'kabupaten/kota' };
  const kecs = rows.filter(r => r[0].length === 8 && r[0].startsWith(kab[0] + '.'));
  const kcs = [A.city_district, A.municipality, A.suburb, A.district];
  const kec = find(kecs, kcs);
  const desas = rows.filter(r => r[0].length === 13 && r[0].startsWith((kec ? kec[0] : kab[0]) + '.'));
  const vc = [A.village, A.neighbourhood, A.quarter, A.hamlet, A.suburb];
  let d = null;
  if (kec) d = find(desas, vc, () => true, false);
  else {
    const names = new Map(kecs.map(r => [r[0], norm(r[1])]));
    const cs = kcs.map(norm);
    const hits = desas.filter(r => vc.map(norm).includes(norm(r[1])));
    d = hits.find(r => cs.includes(names.get(r[0].slice(0, 8)))) || (hits.length === 1 ? hits[0] : null);
  }
  if (d) return { adm4: d[0], label: [d[1], kec && kec[1], kab[1]].filter(Boolean).join(', '), approx: false };
  if (kec && desas[0]) return { adm4: desas[0][0], label: kec[1] + ', ' + kab[1], approx: true };
  return { fail: 'kecamatan/kelurahan' };
}

async function resolveAdm4(p) {
  try {
    const get = url => invoke('bmkg_get', { url });
    const nm = JSON.parse(await get('https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&addressdetails=1&accept-language=id&lat=' + p.lat + '&lon=' + p.lon));
    console.warn('Alamat OSM:', JSON.stringify(nm.address || nm));
    if (!nm.address) throw new Error('OpenStreetMap tidak mengembalikan alamat (' + (nm.error || 'kosong') + ')');
    const r = matchAdm4(nm.address, await get('https://raw.githubusercontent.com/kodewilayah/permendagri-72-2019/main/dist/base.csv'));
    if (r.fail) throw new Error('Tidak cocok di tingkat ' + r.fail + '. Isi kode adm4 manual.');
    if (r.adm4 !== loc.adm4) wx.data = null;
    loc = { ...loc, adm4: r.adm4, label: r.label, approx: r.approx, rlat: p.lat, rlon: p.lon, moved: false, autoErr: '' };
  } catch (e) { loc.autoErr = String(e.message || e); console.warn('resolveAdm4:', e); }
}

// lokasi: hanya saat start & tiap 30 menit; wilayah dicari ulang bila pindah > 5 km
async function updatePos() {
  if (!navigator.geolocation) { loc.autoErr = 'Layanan lokasi tidak tersedia'; return; }
  const p = await new Promise(res => navigator.geolocation.getCurrentPosition(
    x => res({ lat: x.coords.latitude, lon: x.coords.longitude }),
    err => { loc.autoErr = 'Lokasi ditolak/tidak tersedia: ' + err.message; res(null); },
    { timeout: 10000, maximumAge: 600000 }));
  if (!p) return;
  loc = { ...loc, ...p };
  const far = loc.rlat == null || distKm(loc.rlat, loc.rlon, p.lat, p.lon) > 5;
  if (!loc.manual && (!loc.adm4 || far)) await resolveAdm4(p);
  else loc.moved = !!loc.manual && far;
  lsS('wx.loc', loc);
}

// ---- cuaca ----
async function wxRefresh(force) {
  if (!loc.adm4) return;
  if (!force && wx.data && Date.now() - wx.at < WX_TTL) return;
  try {
    const j = JSON.parse(await invoke('bmkg_get', { url: BMKG.fc + encodeURIComponent(loc.adm4) }));
    const d = j.data?.[0], L = j.lokasi || d?.lokasi || {};
    const slots = (d?.cuaca || []).flat().map(s => ({
      t: new Date(String(s.local_datetime).replace(' ', 'T')).getTime(),
      temp: +s.t, hu: +s.hu, desc: String(s.weather_desc || ''), ws: +s.ws, wd: s.wd,
    })).filter(s => !isNaN(s.t)).sort((a, b) => a.t - b.t);
    if (!slots.length) throw new Error('Data cuaca kosong');
    wx.data = { place: [L.desa, L.kecamatan, L.kotkab].filter(Boolean).join(', '), city: L.kotkab || '', prov: L.provinsi || '', slots };
    wx.at = Date.now(); wx.err = '';
    lsS('wx.data', wx.data); lsS('wx.at', wx.at);
    wxNotify();
    ncCheck();
  } catch (e) { wx.err = String(e.message || e); }
  if (view === 'wx') renderWx();
}

function wxNow() {
  const sl = wx.data?.slots || [], now = Date.now();
  let i = -1;
  while (i + 1 < sl.length && sl[i + 1].t <= now) i++;
  return { cur: sl[Math.max(i, 0)], next: sl[i + 1], stale: !wx.at || now - wx.at > WX_TTL * 2 };
}

function wxNotify() {
  if (!wx.data) return;
  const { cur, next } = wxNow();
  const ahead = next && next.t - Date.now() <= 2 * 3600e3 ? next : null;
  if (!ahead) return;
  let msg = '';
  if (RAIN.test(ahead.desc) && !RAIN.test(cur.desc))
    msg = HEAVY.test(ahead.desc) ? 'Dalam 1–2 jam ke depan kemungkinan ' + ahead.desc.toLowerCase() : 'Dalam 1–2 jam ke depan kemungkinan hujan';
  else if (ahead.ws >= WIND_KMH && !(cur.ws >= WIND_KMH))
    msg = 'Dalam 1–2 jam ke depan angin kencang (' + Math.round(ahead.ws) + ' km/jam)';
  if (!msg || lsJ('wx.seen', 0) === ahead.t) return;       // tidak mengulang untuk slot yang sama
  lsS('wx.seen', ahead.t);
  qPerson.push({ text: msg, batch: [], src: 'wx', tab: 'wx', url: 'https://www.bmkg.go.id/' });
  pump();
}

// peringatan dini (nowcast): difilter per provinsi, karena RSS-nya tingkat provinsi
const ncLama = lsJ('nc.seen', []);
const ncSeen = new Set(Array.isArray(ncLama) ? ncLama : []);
async function ncCheck() {
  try {
    const xml = new DOMParser().parseFromString(await invoke('bmkg_get', { url: BMKG.nc }), 'text/xml');
    const prov = (wx.data?.prov || '').toLowerCase();
    if (!prov) return;
    for (const it of xml.querySelectorAll('item')) {
      const g = n => it.querySelector(n)?.textContent || '';
      const title = g('title'), link = g('link');
      if (!(title + ' ' + g('description')).toLowerCase().includes(prov)) continue;
      const id = 'nc-' + (link || title);
      if (ncSeen.has(id)) continue;
      ncSeen.add(id);
      lsS('nc.seen', [...ncSeen].slice(-50));      // agar tidak muncul lagi setelah restart      
      addFeed('pt', { id, title: 'Peringatan dini cuaca', body: title, url: link || BMKG.nc }, 6 * 3600e3);
      qPerson.push({ text: 'Peringatan dini BMKG: ' + title, batch: [], src: 'pt', tab: 'pt', url: link || BMKG.nc });
      pump();
    }
  } catch (e) { console.warn('Nowcast:', e); }
}

// ---- gempa ----
const tsunami = p => /tsunami/i.test(p || '') && !/tidak\s+berpotensi/i.test(p || '');
function parseEq(g) {
  const [la, lo] = String(g.Coordinates).split(',').map(Number);
  return { id: g.DateTime + '|' + g.Magnitude + '|' + g.Coordinates, t: Date.parse(g.DateTime), mag: +g.Magnitude,
    depth: g.Kedalaman, place: g.Wilayah, lat: la, lon: lo, tsu: g.Potensi || '', felt: g.Dirasakan || '' };
}
// relevan hanya jika dekat pengguna, atau BMKG mencatat dirasakan di kota/kabupaten pengguna
const eqRel = x => {
  if (x.km != null && x.km <= EQ_NEAR_KM) return true;
  const city = norm(wx.data?.city);                 // "Kota Bekasi" -> "bekasi"
  return !!city && norm(x.felt).includes(city);
};

async function eqCheck() {
  const get = u => invoke('bmkg_get', { url: u }).then(t => JSON.parse(t).Infogempa?.gempa).catch(() => null);
  const res = await Promise.all([get(BMKG.eq1), get(BMKG.eq2), get(BMKG.eq3)]);
  if (res.every(r => !r)) { eq.err = 'Data gempa BMKG tidak tersedia'; if (view === 'wx') renderWx(); return; }
  eq.err = ''; eq.at = Date.now();
  const all = res.flat().filter(Boolean).map(parseEq).filter(x => !isNaN(x.t));
  const list = [...new Map(all.map(x => [x.id, x])).values()].sort((a, b) => b.t - a.t).slice(0, 30);
  for (const x of list) x.km = loc.lat != null ? Math.round(distKm(loc.lat, loc.lon, x.lat, x.lon)) : null;
  eq.list = list; lsS('eq.list', list);

  const seen = new Set(lsJ('eq.seen', []));
  for (const x of list) {
    if (!eqRel(x) || Date.now() - x.t > 24 * 3600e3) continue;
    const id = 'eq-' + x.id;
    const km = x.km != null ? ' · ±' + x.km + ' km dari Anda' : '';
    const body = hm(x.t) + ' · kedalaman ' + x.depth + km + ' · ' + x.tsu;
    if (!feed.pt.has(id)) addFeed('pt', { id, title: 'M' + x.mag + ' ' + x.place, body, url: BMKG.eqPage });
    if (seen.has(x.id) || Date.now() - x.t > 3 * 3600e3) { seen.add(x.id); continue; }
    seen.add(x.id);
    qPerson.push({
      text: (tsunami(x.tsu) ? 'Berpotensi tsunami! ' : '') + 'Gempa M' + x.mag + ' ' + x.place + (x.km != null ? ', ±' + x.km + ' km dari Anda' : ''),
      batch: [], src: 'pt', tab: 'pt', url: BMKG.eqPage,
    });
    pump();
  }
  lsS('eq.seen', [...seen].slice(-200));
}

// ---- tampilan panel Cuaca ----

function wxText(tag, cls, value = '') {
    const el = document.createElement(tag);
    el.className = cls;
    el.textContent = value;
    return el;
}

function wxGlyph(desc = '') {
    const s = String(desc).toLowerCase();

    if (/petir|thunder/.test(s)) return 'Storm';
    if (/hujan|rain/.test(s)) return 'Rain';
    if (/kabut|asap|fog/.test(s)) return 'Fog';
    if (/cerah.*berawan|berawan.*cerah/.test(s)) return 'PartlyCloudy';
    if (/berawan|awan|cloud/.test(s)) return 'Cloud';

    return 'Sun';
}

function wxIco(tag, cls, name) {
  const el = wxText(tag, cls);
  el.innerHTML = svgIco(name);
  return el;
}

function renderWx() {
    wxList.textContent = '';
    wxHead.className = 'rem-head wx-head';

    const setHead = (place, meta) => {
        const edit = wxText('button', 'wx-edit', '✎');
        edit.title = 'Ubah lokasi';
        edit.onclick = () => {
            wxIn.hidden = !wxIn.hidden;
            if (!wxIn.hidden) wxIn.focus();
        };
        wxHead.replaceChildren(
            wxText('span', 'wx-place', place),
            wxText('span', 'wx-updated', meta),
            edit
        );
    };

    // Lokasi belum ditemukan
    if (!loc.adm4) {
        setHead('Lokasi otomatis', '');

        const state = wxText('div', 'wx-state');
        const symbol = wxIco('span', 'wx-state-icon', 'Location');
        const copy = wxText('div', 'wx-state-copy');

        const detail = loc.autoErr ||
            (loc.lat == null
                ? 'Menunggu izin lokasi Windows...'
                : 'Mencocokkan wilayah...');

        copy.append(
            wxText('b', 'wx-state-title',
                loc.autoErr ? 'Lokasi belum tersedia' : 'Mencari lokasi'
            ),
            wxText('span', 'wx-state-detail', detail)
        );

        state.append(symbol, copy);
        wxList.append(state);
        return;
    }

    // Data cuaca belum tersedia
    if (!wx.data) {
        setHead(loc.label || 'Lokasi otomatis', 'BMKG');

        const state = wxText('div', 'wx-state');
        const symbol = wxIco('span', 'wx-state-icon', 'Refresh');
        const copy = wxText('div', 'wx-state-copy');

        copy.append(
            wxText('b', 'wx-state-title', 'Cuaca belum tersedia'),
            wxText('span', 'wx-state-detail',
                wx.err || 'Sedang mengambil data BMKG...'
            )
        );

        state.append(symbol, copy);
        wxList.append(state);
        return;
    }

    const { cur, next, stale } = wxNow();

    // Header lokasi dan waktu pembaruan
    const place = wx.data.place || loc.label || 'Lokasi otomatis';

    const status = wx.err ? 'Update gagal'
        : stale ? 'Data lama'
        : loc.moved ? 'Lokasi berubah'
        : loc.approx ? 'Perkiraan wilayah'
        : 'BMKG';

    setHead(place, status + ' · ' + hm(wx.at));

    // Cuaca saat ini: kiri ikon + kondisi, kanan angka
    const main = wxText('div', 'wx-main');
    const left = wxText('div', 'wx-left');
    left.append(
        wxIco('span', 'wx-big', wxGlyph(cur.desc)),
        wxText('span', 'wx-desc', cur.desc)
    );

    const right = wxText('div', 'wx-right');
    const info = (icon, value, label) => {
        const el = wxText('div', 'wx-item');
        el.append(wxIco('i', 'wx-stat-icon', icon), wxText('b', '', value), wxText('small', '', label));
        return el;
    };
    right.append(
        wxText('strong', 'wx-temp', Math.round(cur.temp) + '°C'),
        info('Wind', Math.round(cur.ws) + ' km/j', 'angin'),
        info('Humidity', Math.round(cur.hu) + '%', 'lembap')
    );

    main.append(left, right);
    wxList.append(main);

    // Prakiraan berikutnya (digulir)
    for (const s of wx.data.slots.filter(s => next && s.t >= next.t)) {
        const row = wxText('div', 'wx-row');
        const hari = new Date(s.t).toLocaleDateString('id-ID', { weekday: 'short' });
        row.append(
            wxText('span', 'wx-row-time', hari + ' ' + hm(s.t)),
            wxIco('span', 'wx-row-icon', wxGlyph(s.desc)),
            wxText('span', 'wx-row-desc', s.desc),
            wxText('b', '', Math.round(s.temp) + '°')
        );
        wxList.append(row);
    }
}

async function hidePanel(el, tetap = () => false) {
  if (!el.classList.contains('show')) return;
  el.style.setProperty('--h', el.offsetHeight + 'px');
  el.classList.add('closing');
  await selesai(el);
  if (!el.classList.contains('closing')) return;  // sudah dibuka lagi
  el.classList.remove('closing');
  if (!tetap()) el.classList.remove('show');
  el.style.removeProperty('--h');
}
function hideAnswer() { return hidePanel(a); }
function hideRem() { return hidePanel(remEl); }
function hideNl() { return hidePanel(nlEl); }
function hideTrSrc() { return hidePanel(trSrcEl); }
function hideWx() { return hidePanel(wxEl, () => view === 'wx'); }

wxIn.addEventListener('keydown', async e => {
  if (e.key !== 'Enter' || !wxIn.value.trim()) return;
  const v = wxIn.value.trim();
  wxIn.value = ''; wx.data = null;  wxIn.hidden = true;
  if (v.toLowerCase() === 'auto') {            // kembali ke otomatis
    loc = { ...loc, manual: false, adm4: '', rlat: null };
    renderWx();
    await updatePos();
  } else {
    loc = { ...loc, adm4: v, manual: true, moved: false, label: '', approx: false };
  }
  lsS('wx.loc', loc);
  renderWx(); wxRefresh(true);
});

// ---- tool AI: jawaban dari data BMKG, bukan pengetahuan model ----
function wxSummary() {
  if (!loc.adm4) return 'Kode wilayah belum diatur. Isi di mode Cuaca.';
  if (!wx.data) return 'Data cuaca BMKG tidak tersedia' + (wx.err ? ' (' + wx.err + ')' : '') + '.';
  const { cur, next, stale } = wxNow();
  let s = 'Lokasi: ' + wx.data.place + '. Sekarang: ' + cur.desc + ', ' + cur.temp + '°C, kelembapan ' + cur.hu + '%, angin ' + Math.round(cur.ws) + ' km/jam dari ' + cur.wd + '.';
  if (next) s += ' Prakiraan pukul ' + hm(next.t) + ': ' + next.desc + ', ' + next.temp + '°C.';
  return s + ' Sumber: BMKG, diperbarui ' + hm(wx.at) + (stale ? ' (data sudah lama, mungkin tidak terbaru)' : '') + '.';
}
function eqSummary() {
  if (!eq.list.length) return 'Data gempa BMKG tidak tersedia' + (eq.err ? ' (' + eq.err + ')' : '') + '.';
  const pick = eq.list.filter(eqRel).slice(0, 3);
  const use = pick.length ? pick : eq.list.slice(0, 1);
  const lines = use.map(x => 'M' + x.mag + ', ' + x.place + ', ' + new Date(x.t).toLocaleString('id-ID') + ', kedalaman ' + x.depth +
    (x.km != null ? ', jarak ±' + x.km + ' km dari laptop' : '') + '. Status BMKG: ' + x.tsu);
  return lines.join('\n') + '\nSumber: BMKG. Jarak tidak dipakai untuk menyimpulkan aman dari tsunami; ikuti informasi resmi BMKG.';
}
registerTool({
  id: 'wx.now',
  text: 'Cek cuaca: kondisi cuaca, suhu, kelembapan, kemungkinan hujan, angin, dan prakiraan beberapa jam ke depan di lokasi pengguna.',
  examples: ['bagaimana cuaca 2 jam ke depan', 'berapa suhu sekarang', 'apakah akan hujan', 'cuaca hari ini bagaimana', 'apakah angin kencang sekarang'],
  params: '',
  run: async () => { await wxRefresh(false); return wxSummary(); },
  narrate: true,
});
registerTool({
  id: 'eq.now',
  text: 'Cek gempa bumi terbaru dari BMKG: magnitudo, lokasi, kedalaman, jarak dari pengguna, potensi dan peringatan tsunami.',
  examples: ['apakah ada gempa di sekitar saya', 'berapa jarak gempa terbaru', 'apakah BMKG mengeluarkan peringatan tsunami', 'gempa terakhir di mana', 'ada gempa barusan?'],
  params: '',
  run: async () => { await eqCheck(); return eqSummary(); },
  narrate: true,
});

// ---- jadwal ----
updatePos().then(() => wxRefresh(true));
eqCheck();
setInterval(() => { wxRefresh(false); wxNotify(); }, 10 * 60e3);   // cache 30 menit, notifikasi dicek tiap 10 menit
setInterval(eqCheck, 5 * 60e3);
setInterval(() => updatePos().then(() => wxRefresh(false)), 30 * 60e3);

// ===== PENGATURAN =====
const setEl = document.getElementById('setp');
const keyIn = document.getElementById('keyIn'), setMsg = document.getElementById('setMsg');

function renderSet(msg) {
  keyIn.value = geminiKey();
  document.getElementById('tavIn').value = tavilyKey();  
  setMsg.textContent = msg || (geminiKey() ? 'API key tersimpan.' : 'Isi API key dulu.');
}

keyIn.addEventListener('keydown', async e => {
  if (e.key !== 'Enter') return;
  await setSecret('gemini', keyIn.value.trim());
  renderSet();
});

document.getElementById('tavIn').addEventListener('keydown', async e => {
  if (e.key !== 'Enter') return;
  await setSecret('tavily', e.target.value.trim());
  renderSet('API key Tavily tersimpan.');
});

const GUIDES = {
  gemini: ['Gemini', 'https://aistudio.google.com/apikey', [
    'Login akun Google', 'Klik Create API key', 'Salin, tempel di sini, Enter']],
  tavily: ['Tavily', 'https://app.tavily.com', [
    'Daftar atau login', 'Salin key di bagian API Keys (awalan tvly-)', 'Tempel di sini, Enter']],
  gmail: ['Gmail', 'https://console.cloud.google.com/projectcreate', [
    'Buat project baru, lalu pilih project itu',
    'APIs & Services > Library > Gmail API > Enable',
    'Google Auth Platform > Get started > Audience: External',
    'Audience > Test users > tambahkan email kamu',
    'Clients > Create client > Desktop app',
    'Salin Client ID dan Secret ke sini, Enter',
    'Di panel Notifikasi > Gmail, klik Login',
    'Mode Testing: login habis tiap 7 hari']]
};
let guideUrl = '';
const showGuide = on => { $t('guide').hidden = !on; $t('konForm').hidden = on; };

for (const b of setEl.querySelectorAll('[data-guide]')) b.onclick = () => {
  const [judul, url, langkah] = GUIDES[b.dataset.guide];
  guideUrl = url;
  $t('guideHead').textContent = 'Langkah ' + judul;
  $t('guideList').replaceChildren(...langkah.map(t => Object.assign(document.createElement('li'), { textContent: t })));
  showGuide(true);
};
$t('guideBack').onclick = () => showGuide(false);
$t('guideOpen').onclick = () => invoke('open_target', { kind: 'web', target: guideUrl }).catch(console.error);

$t('gmSec').addEventListener('keydown', async e => {
  if (e.key !== 'Enter') return;
  try {
    await invoke('gmail_set_client', { id: $t('gmId').value, secret: $t('gmSec').value });
    Object.assign(gm, JSON.parse(await invoke('gmail_status')));
    $t('gmId').value = $t('gmSec').value = '';
    $t('gmMsg').textContent = 'Tersimpan.';
  } catch (err) { $t('gmMsg').textContent = String(err); }
});

// ===== WAKTU: timer & stopwatch =====
var miniOn = false;
var toastOn = false, toastT = 0;
var qH = 0;
var ansH = 0;
var alH = 0;
function miniH() { return (miniOn ? 34 : 0) + (toastOn ? 36 : 0) + qH + ansH + alH; }
var extraNow = 0, extraT = 0;
function syncExtra() {
  const h = (lyExtra ? TR_H : 0) + miniH();
  clearTimeout(extraT);
  const go = () => { extraNow = h; return invoke('set_extra', { h }).catch(console.error); };
  if (h >= extraNow) return go();
  extraT = setTimeout(go, 250);
}

var toastAct = null, alarm = null, lastNotif = 0, antre = null;
const NOTIF_SRC = '/sound/Notifikasi.mp3';

// suara notifikasi: 1x, diam jika toggle Off, musik aktif, atau alarm berbunyi
function bunyiNotif() {
  if (localStorage.getItem('rem.sound') === '0' || (ms.has && ms.playing) || alarm) return;
  if (Date.now() - lastNotif < 2000) return;
  lastNotif = Date.now();
  new Audio(NOTIF_SRC).play().catch(e => console.warn(e));
}

function tutupToast() {
  clearTimeout(toastT);
  toastOn = false;
  hidePanel(document.getElementById('wtoast')).then(syncExtra);
}

function stopAlarm() {
  if (!alarm) return;
  alarm.pause();
  alarm = null;
  invoke('duck_audio', { on: false }).catch(console.error);
  tutupToast();
  if (antre) {
    const x = antre; antre = null;
    setTimeout(() => waToast(...x), dur('--dur') + 100);
  }
}

async function mulaiAlarm() {
  stopAlarm();
  const a = alarm = new Audio(ALARM_SRC);
  const selesai = () => { if (alarm === a) stopAlarm(); };
  a.addEventListener('ended', selesai);
  await invoke('duck_audio', { on: true }).catch(console.error);
  if (alarm !== a) return invoke('duck_audio', { on: false }).catch(console.error);  // dihentikan saat menunggu
  a.play().catch(() => { beep(); setTimeout(selesai, 5000); });
}

function waToast(n, icon, act, isAlarm, penting) {
  if (!isAlarm && !penting && localStorage.getItem('notif.on') === '0') return;
  if (alarm && !isAlarm) { antre = [n, icon, act, false, penting]; return; }
  const el = document.getElementById('wtoast');
  el.querySelector('span').textContent = n.title + ': ' + n.body;
  el.querySelector('img').src = icon || '/Asset/WhatsApp.svg';
  toastAct = act || null;
  toastOn = true;
  syncExtra();
  el.classList.remove('closing');
  el.classList.add('show');
  clearTimeout(toastT);
  if (isAlarm) return;                    // ditutup oleh stopAlarm
  toastT = setTimeout(tutupToast, 5000);
  bunyiNotif();
}
document.getElementById('wtoast').addEventListener('click', () => toastAct ? toastAct() : openWA());

const timeEl = document.getElementById('timep'), mini = document.getElementById('tmini');
function $t(id) { return document.getElementById(id); }
const clock = { tm: { run: false, acc: 0, total: 0 }, sw: { run: false, acc: 0, laps: [] } };
let tab = 'tm', timeTick = 0;

const passed = c => c.acc + (c.run ? Date.now() - c.at : 0);
const left = () => Math.max(0, clock.tm.total - passed(clock.tm));
const value = k => k === 'tm' ? left() : passed(clock.sw);
const active = k => clock[k].run || clock[k].acc > 0;
const hms = ms => [ms / 3600e3, ms / 60e3 % 60, ms / 1e3 % 60].map(n => String(Math.floor(n)).padStart(2, '0')).join(':');
const full = ms => hms(ms) + '<small>.' + String(Math.floor(ms % 1000)).padStart(3, '0') + '</small>';

function drawTime() {
  const c = clock[tab], al = tab === 'al';
  for (const b of $t('tTabs').children) b.classList.toggle('on', b.dataset.t === tab);
  $t('alBox').hidden = !al;
  for (const x of [$t('tBig'), $t('tLaps'), $t('tGo').parentElement]) x.style.display = al ? 'none' : '';
  $t('tIn').style.display = tab === 'tm' && !active('tm') ? '' : 'none';
  if (al) return;
  $t('tLap').style.display = tab === 'sw' ? '' : 'none';
  $t('tGo').innerHTML = '<img src="/Asset/' + (c.run ? 'Pause' : 'Play') + '.svg" alt="">';
  $t('tBig').innerHTML = full(value(tab));
  $t('tLaps').innerHTML = tab === 'sw'
    ? clock.sw.laps.map((ms, i) => '<div>#' + (i + 1) + ' <b>' + full(ms) + '</b></div>').reverse().join('') : '';
}

function beep() {
  const ac = new AudioContext();
  for (let i = 0; i < 4; i++) {
    const o = ac.createOscillator();
    o.connect(ac.destination);
    o.frequency.value = 880;
    o.start(ac.currentTime + i * .4);
    o.stop(ac.currentTime + i * .4 + .2);
  }
  setTimeout(() => ac.close(), 2000);
}

function frame() {
  const t = clock.tm;
  if (t.run && left() === 0) { t.run = false; t.acc = t.total; beep(); syncTime(); return; }
  if (view === 'time' && tab !== 'al') $t('tBig').innerHTML = full(value(tab));
  mini.innerHTML = ['tm', 'sw'].filter(active)
    .map(k => '<span>' + (k === 'tm' ? 'Timer ' : 'Stopwatch ') + full(value(k)) + '</span>').join('');
}

function syncTime() {
  clearInterval(timeTick);
  if (clock.tm.run || clock.sw.run) timeTick = setInterval(frame, 47);
  const on = active('tm') || active('sw');
  mini.classList.toggle('show', on);
  if (on !== miniOn) {
    miniOn = on;
    syncExtra();
  }
  drawTime();
  frame();
}

$t('tTabs').addEventListener('click', e => {
  const b = e.target.closest('[data-t]');
  if (b) { tab = b.dataset.t; drawTime(); }
});
$t('tGo').addEventListener('click', () => {
  const c = clock[tab];
  if (c.run) { c.acc = passed(c); c.run = false; }
  else {
    if (tab === 'tm') {
      if (!active('tm')) {
        const p = $t('tIn').firstElementChild.value.split(/[:.]/).map(n => Math.max(0, parseInt(n) || 0));
        const [h, m, s] = p.length === 1 ? [0, p[0], 0] : p.length === 2 ? [0, ...p] : p;
        c.total = (h * 3600 + m * 60 + s) * 1000;
      }
      if (!c.total) return;
      if (left() === 0) c.acc = 0;
    }
    c.at = Date.now(); c.run = true;
  }
  syncTime();
});
$t('tLap').addEventListener('click', () => {
  if (active('sw')) { clock.sw.laps.push(passed(clock.sw)); drawTime(); }
});
$t('tReset').innerHTML = '<img src="/Asset/Refresh.svg" alt="">';
$t('tReset').addEventListener('click', () => {
  Object.assign(clock[tab], { run: false, acc: 0 });
  if (tab === 'tm') {
    clock.tm.total = 0;
    for (const i of $t('tIn').children) i.value = '';
  } else clock.sw.laps = [];
  syncTime();
});
mini.addEventListener('click', async () => {
  bukaKe('time');
});

// ===== IBADAH: jadwal sholat (metode Kemenag) =====
const pad = pad2;
const ibEl = document.getElementById('ibp');
const PRAYERS = [['fajr', 'Subuh'], ['sun', 'Terbit'], ['dhuhr', 'Zuhur'], ['asr', 'Ashar'], ['mag', 'Maghrib'], ['isha', 'Isya']];
const rad = x => x * Math.PI / 180, deg = x => x * 180 / Math.PI;
let ib = lsJ('ib.state', { month: null, lat: 0, lon: 0, days: [], rem: true, fired: {} });
let ibFull = false;

function prayerTimes(date, lat, lon) {
  const D = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12) / 864e5 - 10957.5;
  const g = rad(357.529 + 0.98560028 * D), q = 280.459 + 0.98564736 * D;
  const L = rad(q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)), e = rad(23.439 - 3.6e-7 * D);
  const decl = Math.asin(Math.sin(e) * Math.sin(L));
  let eqt = q / 15 - deg(Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L))) / 15;
  eqt = ((eqt + 12) % 24 + 24) % 24 - 12;
  const tz = -date.getTimezoneOffset() / 60, noon = 12 + tz - lon / 15 - eqt;
  const ha = alt => deg(Math.acos((Math.sin(rad(alt)) - Math.sin(rad(lat)) * Math.sin(decl)) / (Math.cos(rad(lat)) * Math.cos(decl)))) / 15;
  const asrAlt = deg(Math.atan(1 / (1 + Math.tan(Math.abs(rad(lat) - decl)))));
  const fmt = (h, add = 0) => { const m = Math.round(h * 60 + add); return pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60); };   // +2 menit ihtiyat Kemenag
  return {
    fajr: fmt(noon - ha(-20), 2), sun: fmt(noon - ha(-0.833), -2), dhuhr: fmt(noon, 2),
    asr: fmt(noon + ha(asrAlt), 2), mag: fmt(noon + ha(-0.833), 2), isha: fmt(noon + ha(-18), 2)
  };
}

// hitung ulang hanya bila: ganti bulan, pindah > 15 km, atau diminta manual
function ibEnsure(force) {
  if (loc.lat == null) return false;
  const now = new Date(), key = now.getFullYear() + '-' + pad(now.getMonth() + 1);
  if (!force && ib.month === key && ib.days.length && distKm(ib.lat, ib.lon, loc.lat, loc.lon) < 15) return true;
  const n = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  ib.days = Array.from({ length: n }, (_, i) => prayerTimes(new Date(now.getFullYear(), now.getMonth(), i + 1), loc.lat, loc.lon));
  Object.assign(ib, { month: key, lat: loc.lat, lon: loc.lon, fired: {} });
  lsS('ib.state', ib);
  return true;
}

function ibNext() {
  const now = new Date(), today = ib.days[now.getDate() - 1];
  if (!today) return null;
  const list = PRAYERS.filter(p => p[0] !== 'sun').map(([k, name]) => {
    const [h, m] = today[k].split(':');
    return { k, name, at: new Date(now.getFullYear(), now.getMonth(), now.getDate(), +h, +m) };
  });
  const nx = list.find(p => p.at > now);
  if (nx) return nx;
  const t = ib.days[now.getDate()] || today, [h, m] = t.fajr.split(':');      // lewat Isya: Subuh besok
  return { k: 'fajr', name: 'Subuh', at: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, +h, +m) };
}

function drawIb() {
  const ok = ibEnsure(false);
  $t_ib('ibLoc').textContent = ok ? (loc.label || loc.lat.toFixed(2) + ', ' + loc.lon.toFixed(2)) : 'Lokasi belum tersedia. Izinkan lokasi lalu tekan Perbarui.';
  $t_ib('ibRem').classList.toggle('on', ib.rem);
  $t_ib('ibMonth').classList.toggle('on', ibFull);
  if (!ok) { $t_ib('ibTable').innerHTML = ''; $t_ib('ibNext').textContent = ''; return; }
  const day = new Date().getDate();
  const nx = ibNext(), s = Math.max(0, Math.round((nx.at - Date.now()) / 1000));
  const head = '<tr><th>Tgl</th>' + PRAYERS.map(p => '<th>' + p[1] + '</th>').join('') + '</tr>';
  const row = (t, i) => '<tr' + (i + 1 === day ? ' class="today"' : '') + '><td>' + (i + 1) + '</td>' +
    PRAYERS.map(p => '<td>' + t[p[0]] + '</td>').join('') + '</tr>';
  const hari = ib.days[day - 1];
  $t_ib('ibTable').innerHTML = ibFull
    ? '<table class="ibt">' + head + ib.days.map(row).join('') + '</table>'
    : '<div class="ib-grid">' + PRAYERS.map(p =>
        '<div class="' + (p[1] === nx.name ? 'next' : '') + '"><small>' + p[1] + '</small><b>' + hari[p[0]] + '</b></div>').join('') + '</div>';
  $t_ib('ibNext').innerHTML = '<span>Menuju <b>' + nx.name + '</b></span><strong>' +
    pad(Math.floor(s / 3600)) + ':' + pad(Math.floor(s / 60) % 60) + ':' + pad(s % 60) + '</strong>';
}
const $t_ib = id => document.getElementById(id);

// pengingat: cek tiap 20 detik terhadap jadwal lokal
setInterval(() => { if (view === 'ib' && isOpen() && ibTab === 'jd') drawIb(); }, 1000);
setInterval(() => {
  if (!ib.rem || !ibEnsure(false)) return;
  const now = new Date(), t = ib.days[now.getDate() - 1], hm = pad(now.getHours()) + ':' + pad(now.getMinutes());
  for (const [k, name] of PRAYERS) {
    const id = now.getDate() + k;
    if (k === 'sun' || t[k] !== hm || ib.fired[id]) continue;
    ib.fired = { [id]: 1, ...Object.fromEntries(Object.entries(ib.fired).filter(([x]) => x.startsWith(now.getDate() + ''))) };
    lsS('ib.state', ib);
    waToast({ title: 'Waktu ' + name, body: hm + (loc.label ? ' · ' + loc.label : '') }, '/Asset/Ibadah.svg', () => bukaKe('ib'), false, true);
  }
}, 20000);

$t_ib('ibMonth').addEventListener('click', () => { ibFull = !ibFull; drawIb(); });
$t_ib('ibRem').addEventListener('click', () => { ib.rem = !ib.rem; lsS('ib.state', ib); drawIb(); });
$t_ib('ibRefresh').addEventListener('click', async e => {
  const b = e.currentTarget;
  b.classList.add('putar');
  await updatePos();
  ibEnsure(true);
  b.classList.remove('putar');
  drawIb();
  $t_ib('ibLoc').textContent += ' · diperbarui ' + pad(new Date().getHours()) + ':' + pad(new Date().getMinutes());
});

// ===== AL-QUR'AN =====
let quran = null, ibTab = 'jd', qPos = lsJ('qr.pos', { s: 1, a: 1 });
const qstrip = document.getElementById('qstrip');

const qtxt = v => typeof v === 'string' ? v :
  (v && (v.text ?? v.teks ?? v.ar ?? v.arab ?? v.id ?? v.indonesia ?? v.translation ?? v.terjemahan)) || '';

function qVerses(data, n) {
  const s = Array.isArray(data) ? data[n - 1]
    : (data[n] ?? data.data?.surahs?.[n - 1] ?? data.surahs?.[n - 1] ?? data.quran?.[n]);
  const arr = Array.isArray(s) ? s : (s?.ayahs || s?.verses || s?.ayat || s?.text ||
    (s && typeof s === 'object' ? Object.values(s) : []));
  return arr.map(qtxt);
}

// ayat 1 tiap surah (kecuali Al-Fatihah & At-Taubah) diawali Bismillah dalam satu teks: buang awalannya
function qPair(q, s) {
  const av = qVerses(q.ar, s).map(t => t.replace(/^\uFEFF/, '')), iv = qVerses(q.id, s);
  if (s !== 1 && s !== 9 && av.length) {
    const bis = qVerses(q.ar, 1)[0].replace(/^\uFEFF/, '').trim();
    if (av[0].startsWith(bis)) av[0] = av[0].slice(bis.length).trim();
  }
  return { av, iv };
}

async function qLoad() {
  if (quran) return quran;
  const [ar, id, su] = await Promise.all(['arabic', 'indonesia', 'surah'].map(n => fetch('/quran/' + n + '.json').then(r => r.json())));
  const list = (Array.isArray(su) ? su : Object.values(su.data || su)).map((x, i) => ({
    n: x.number ?? x.nomor ?? x.id ?? i + 1,
    name: x.name_latin ?? x.nama_latin ?? x.latin ?? x.englishName ?? x.name_translations?.id ?? x.name ?? 'Surah ' + (i + 1)
  }));
  quran = { ar, id, list };
  return quran;
}

async function qDraw() {
  const tag = (el, ar, idn) => { el.querySelector('.qa').textContent = ar; el.querySelector('.qi').textContent = idn; };
  try {
    const q = await qLoad(), { av, iv } = qPair(q, qPos.s);
    if (!av.length) throw new Error('Format file Qur\'an belum dikenali (surah ' + qPos.s + ')');
    qPos.a = Math.min(Math.max(1, qPos.a), av.length);
    $t_ib('qName').textContent = qPos.s + '. ' + (q.list[qPos.s - 1]?.name || '') + ' · ' + qPos.a + '/' + av.length;
    for (const el of [$t_ib('qRead'), qstrip]) tag(el, av[qPos.a - 1], iv[qPos.a - 1] || '');
    lsS('qr.pos', qPos);
  } catch (e) { console.warn('Qur\'an:', e); $t_ib('qRead').querySelector('.qa').textContent = String(e.message || e); }
}

async function qStep(d) {
  const q = await qLoad(), n = qPair(q, qPos.s).av.length;
  let a = qPos.a + d, s = qPos.s;
  if (a > n && s < 114) { s++; a = 1; }
  else if (a < 1 && s > 1) { s--; a = qPair(q, s).av.length; }
  qPos = { s, a };
  qDraw();
}

function qReading(on) {
  if (!on) return void hidePanel(qstrip);
  qstrip.classList.remove('closing');
  qstrip.classList.add('show');
  qDraw();
}

function setIbTab(t) {
  ibTab = t;
  for (const b of $t_ib('ibTabs').children) b.classList.toggle('on', b.dataset.ib === t);
  $t_ib('ibJd').style.display = t === 'jd' ? '' : 'none';
  $t_ib('ibQr').style.display = t === 'qr' ? '' : 'none';
  qReading(t === 'qr');
  if (t === 'jd') drawIb();
}

$t_ib('ibTabs').addEventListener('click', e => { const b = e.target.closest('[data-ib]'); if (b) setIbTab(b.dataset.ib); });
$t_ib('qNext').addEventListener('click', () => qStep(1));
$t_ib('qPrev').addEventListener('click', () => qStep(-1));
$t_ib('qName').addEventListener('click', async () => {
  const L = $t_ib('qList');
  if (L.classList.toggle('show')) {
    const q = await qLoad();
    L.innerHTML = q.list.map(x => '<button data-s="' + x.n + '">' + x.n + '. ' + x.name + '</button>').join('');
  }
});
$t_ib('qList').addEventListener('click', e => {
  const b = e.target.closest('[data-s]');
  if (!b) return;
  qPos = { s: +b.dataset.s, a: 1 };
  $t_ib('qList').classList.remove('show');
  qDraw();
});
document.addEventListener('keydown', e => {
  if (!isOpen() || view !== 'ib' || ibTab !== 'qr' || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === 'ArrowRight') qStep(1);
  if (e.key === 'ArrowLeft') qStep(-1);
});

// tinggi jendela mengikuti tinggi tampilan ayat saat island tertutup
new ResizeObserver(() => { qH = qstrip.offsetHeight ? Math.min(120, qstrip.scrollHeight) + 4 : 0; syncExtra(); }).observe(qstrip);

// ===== ALARM PENGINGAT =====
const ALARM_SRC = '/sound/Pengingat1.mp3';
const PRE_MS = 10 * 60e3, NAG_MS = 20 * 60e3, DONE_MS = 5 * 60e3;
const dotCal = document.getElementById('dotCal');
const remSnd = document.getElementById('remSnd');
let sndOn = localStorage.getItem('rem.sound') !== '0';

function drawSnd() {
  remSnd.textContent = sndOn ? 'On' : 'Off';
  remSnd.classList.toggle('on', sndOn);
}
remSnd.addEventListener('click', () => {
  sndOn = !sndOn;
  localStorage.setItem('rem.sound', sndOn ? '1' : '0');
  drawSnd();
});

async function openRem(date) {
  await bukaKe('cal');
  selDate = date;
  renderRem();
  const d = cal.querySelector('.d[data-date="' + date + '"]');
  if (d) cal.scrollTo({ left: d.offsetLeft - cal.clientWidth / 2 + d.offsetWidth / 2 });
}

function cekPengingat() {
  const now = Date.now(), today = ymd(new Date());
  const due = [], nag = [], pre = [];
  patchReminders(r => {
    if (r.done) return now - r.done >= DONE_MS ? null : r;
    if (r.time) {
      const at = remAt(r);
      if (now >= at) {
        if (r.fired) return r;
        due.push(r);
        return { ...r, fired: true, unseen: true };
      }
      if (now >= at - PRE_MS && !r.pre) {
        pre.push(r);
        return { ...r, pre: true };
      }
      return r;
    }
    if (r.date !== today || now - (r.nag || 0) < NAG_MS) return r;
    nag.push(r);
    return { ...r, nag: now, unseen: true };
  });

  const all = [...due, ...nag, ...pre];
  if (!all.length) return;
  const label = r => due.includes(r) ? r.title + ' (sekarang)'
    : pre.includes(r) ? r.title + ' (' + Math.ceil((remAt(r) - now) / 60e3) + ' menit lagi)'
    : r.title;
  const keras = due.length > 0 && sndOn;
  if (keras) mulaiAlarm();
  waToast({ title: 'Pengingat', body: all.map(label).join(', ') }, ICON_CAL,
    () => { stopAlarm(); openRem(all[0].date); }, keras);
}

function dotRem() {
  const on = listReminders().some(r => r.unseen && !r.done);
  dotCal.classList.toggle('show', on);
  updateDot();
}

window.addEventListener('akar:reminders', dotRem);
new MutationObserver(seeRem).observe(remEl, { attributes: true, attributeFilter: ['class'] });
drawSnd();
cekPengingat();
dotRem();
setInterval(cekPengingat, 10e3);

let wasOpen = isOpen();
new MutationObserver(() => {
  const now = isOpen();
  if (now && !wasOpen && !island.dataset.pop) stopAlarm();
  wasOpen = now;
}).observe(island, { attributes: true, attributeFilter: ['class'] });

// ===== JAWAB SOAL DARI LAYAR (Alt+Q) =====
const qans = document.getElementById('qans'), qansT = document.getElementById('qansT');
let soalSibuk = false, ansT = 0;

function tutupJawab(akhir = true) {
  clearTimeout(ansT);
  hidePanel(qans).then(() => {
    if (qans.classList.contains('show')) return;
    ansH = 0;
    syncExtra();
    if (akhir && document.body.classList.contains('hanya-jawab')) invoke('sembunyikan');
  });
}

listen('island:tampil', () => document.body.classList.remove('hanya-jawab'));

function tampilJawab(text, lama) {
  clearTimeout(ansT);
  qansT.textContent = text;
  qans.classList.remove('closing');
  qans.classList.add('show');
  qans.scrollTop = 0;
  ansH = Math.min(220, qans.scrollHeight);
  syncExtra();
  if (lama) ansT = setTimeout(tutupJawab, lama);
}

async function tanyaGambar(image) {
  let last;
  for (const model of ['gemini-flash-latest', 'gemini-flash-lite-latest']) {
    try {
      return await invoke('ask_gemini', {
        key: geminiKey(), model, image, temp: 0.2,
        system: 'Jawab dalam bahasa soal, teks polos tanpa markdown. Untuk pilihan ganda, tulis huruf dan isi jawabannya, lalu alasan singkat.',
        prompt: 'Periksa screenshot ini. Jika ada soal atau pertanyaan, jawab semuanya secara ringkas dan bernomor. Jika tidak ada, balas hanya: Tidak ada soal di layar.'
      });
    } catch (e) {
      last = e;
      if (!/error (429|500|503)|timed out/.test(String(e))) break;
    }
  }
  throw last;
}

listen('soal:shot', async e => {
  if (soalSibuk) return;
  if (e.payload) document.body.classList.add('hanya-jawab');
  if (!geminiKey()) return tampilJawab('Isi API key Gemini di Pengaturan dulu.', 6000);
  soalSibuk = true;
  try {
    tutupJawab(false);
    await wait(dur('--dur') + 100);                   // kartu lama jangan ikut ter-screenshot
    const isi = await invoke('screenshot');
    tampilJawab('Membaca layar...');
    const jawab = await tanyaGambar(isi);
    tampilJawab(jawab, Math.min(60000, 8000 + jawab.length * 60));
    bunyiNotif();
  } catch (err) {
    tampilJawab('Gagal: ' + err, 8000);
  } finally {
    soalSibuk = false;
  }
});

document.getElementById('qansX').addEventListener('click', tutupJawab);
qans.addEventListener('mouseenter', () => clearTimeout(ansT));   // tidak tertutup saat sedang dibaca
qans.addEventListener('mouseleave', () => {
  if (!soalSibuk && qans.classList.contains('show')) ansT = setTimeout(tutupJawab, 8000);
});

// ===== TOGGLE NOTIFIKASI =====
const notifBtn = document.getElementById('notifOn');
const autoBtn = document.getElementById('autoStart');

function kurang(apa) {
  if (apa === 'ai') {
    return geminiKey() ? '' : 'AI belum siap: isi API key Gemini.';
  }
  if (apa === 'web') return tavilyKey() ? '' : 'Cari di web belum siap: isi API key Tavily.';
  return '';
}

async function keKoneksi(teks) {
  await setView('set');
  document.querySelector('#sTabs [data-s="kon"]').click();
  $t('belum').textContent = teks;
  setTimeout(() => $t('belum').textContent = '', 8000);
}

const renderAuto = async () => {
  const on = await isEnabled();
  autoBtn.textContent = on ? 'On' : 'Off';
  autoBtn.classList.toggle('on', on);
};

autoBtn.onclick = async () => {
  await (await isEnabled() ? disable() : enable());
  await renderAuto();
};

renderAuto().catch(console.error);
function drawNotif() {
  const on = localStorage.getItem('notif.on') !== '0';
  notifBtn.textContent = on ? 'On' : 'Off';
  notifBtn.classList.toggle('on', on);
}

notifBtn.addEventListener('click', () => {
  localStorage.setItem('notif.on', localStorage.getItem('notif.on') === '0' ? '1' : '0');
  drawNotif();
});
drawNotif();

// ===== SHORTCUT =====
const SC_DEF = ['Alt+KeyQ', 'Alt+KeyA', 'Alt+KeyX'];
// shortcut umum yang akan "dirampas" kalau dijadikan global
const SC_UMUM = [...'ACFNPSTVWXYZ'].map(c => 'Ctrl+Key' + c).concat('Alt+F4', 'Alt+Tab', 'Alt+Escape', 'Alt+Space');
const scBtns = [...document.querySelectorAll('[data-sc]')], scMsg = document.getElementById('scMsg');
let scKeys = [...SC_DEF], scRekam = -1;
try { const s = JSON.parse(localStorage.getItem('sc.keys')); if (s?.length === 3) scKeys = s; } catch {}

function drawSc() {
  scBtns.forEach((b, i) => {
    b.textContent = i === scRekam ? 'Tekan tombol...' : scKeys[i].replace(/Key|Digit/, '').replaceAll('+', ' + ');
    b.classList.toggle('on', i === scRekam);
  });
}

async function selesaiRekam(msg) {
  if (scRekam < 0) return;
  scRekam = -1;
  await invoke('shortcut_pause', { on: false });
  scMsg.textContent = msg || '';
  drawSc();
}

scBtns.forEach((b, i) => b.addEventListener('click', async () => {
  if (scRekam < 0) await invoke('shortcut_pause', { on: true });
  scRekam = i;
  scMsg.textContent = 'Esc untuk batal';
  drawSc();
}));

window.addEventListener('keydown', async e => {
  if (scRekam < 0) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape' && !e.altKey) return selesaiRekam();
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
  if (!e.ctrlKey && !e.altKey) return void (scMsg.textContent = 'Harus memakai Ctrl atau Alt');

  const combo = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.code].filter(Boolean).join('+');
  if (SC_UMUM.includes(combo)) return void (scMsg.textContent = 'Bentrok dengan shortcut umum, pilih yang lain');
  if (scKeys.some((k, i) => k === combo && i !== scRekam)) return void (scMsg.textContent = 'Sudah dipakai fitur lain');

  const baru = scKeys.map((k, i) => i === scRekam ? combo : k);
  scRekam = -1;
  try {
    await invoke('set_shortcuts', { keys: baru });     // sekaligus cek bentrok dengan aplikasi lain
    scKeys = baru;
    localStorage.setItem('sc.keys', JSON.stringify(baru));
    scMsg.textContent = 'Tersimpan';
  } catch (err) {
    scMsg.textContent = String(err);                   // Rust sudah mengembalikan yang lama
  }
  drawSc();
}, true);

window.addEventListener('blur', () => selesaiRekam());

drawSc();
invoke('set_shortcuts', { keys: scKeys }).catch(async err => {
  scMsg.textContent = String(err);
  scKeys = [...SC_DEF];
  drawSc();
  await invoke('set_shortcuts', { keys: scKeys }).catch(e => scMsg.textContent = String(e));
});

// ===== KALKULATOR =====
const CALC_KEYS = ['C','⌫','(',')','÷', '7','8','9','×','√', '4','5','6','-','x²', '1','2','3','+','xʸ', '0','.','%','mod','=', 'π','e','1/x','n!','Ans'];
const CALC_ADD = { 'x²': '^2', 'xʸ': '^', '1/x': '^(-1)', 'n!': '!' };
const calcExp = document.getElementById('calcExp'), calcRes = document.getElementById('calcRes');
let cExp = '', cAns = '0', cDone = false;

function fact(n) {
  if (!Number.isInteger(n) || n < 0 || n > 170) return NaN;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function calcEval(s) {
  const t = s.match(/\d+(\.\d*)?|\.\d+|mod|[-+×÷^√()%!πe]/g) || [];
  if (t.join('') !== s) throw 0;
  let i = 0;
  const eat = x => t[i] === x && ++i > 0;
  function expr() {
    let v = term().v;
    while (t[i] === '+' || t[i] === '-') {
      const op = t[i++], r = term();
      const n = r.p ? v * r.v : r.v;          // 200+10% = 220
      v = op === '+' ? v + n : v - n;
    }
    return v;
  }
  function term() {
    let r = unary();
    for (;;) {
      if (eat('×')) r = { v: r.v * unary().v };
      else if (eat('÷')) r = { v: r.v / unary().v };
      else if (eat('mod')) r = { v: r.v % unary().v };
      else if (/^[\d.πe(√]/.test(t[i] || '')) r = { v: r.v * unary().v };   // 2π, 2(3)
      else return r;
    }
  }
  function unary() {
    if (eat('-')) { const r = unary(); return { v: -r.v, p: r.p }; }
    if (eat('+')) return unary();
    if (eat('√')) return { v: Math.sqrt(unary().v) };
    const r = postfix();
    return eat('^') ? { v: r.v ** unary().v } : r;
  }
  function postfix() {
    let v = primary(), p = false;
    for (;;) {
      if (eat('!')) v = fact(v);
      else if (eat('%')) { v /= 100; p = true; }
      else return { v, p };
    }
  }
  function primary() {
    if (eat('(')) { const v = expr(); eat(')'); return v; }
    if (eat('π')) return Math.PI;
    if (eat('e')) return Math.E;
    const n = Number(t[i++]);
    if (Number.isNaN(n)) throw 0;
    return n;
  }
  const v = expr();
  if (i < t.length || !Number.isFinite(v)) throw 0;
  const out = String(Number(v.toPrecision(12))).replace('e', '×10^');
  return /^-|×/.test(out) ? '(' + out + ')' : out;
}

function calcPress(k) {
  if (k === 'C') cExp = '';
  else if (k === '⌫') cExp = cExp.replace(/(mod|.)$/, '');
  else if (k === '=') {
    if (!cExp) return;
    try {
      const out = calcEval(cExp);
      calcExp.textContent = cExp + ' =';
      calcRes.textContent = out;
      cExp = cAns = out;
      cDone = true;
    } catch { calcRes.textContent = 'Tidak valid'; }
    return;
  } else {
    if (cDone && /^([\d.πe(√]|Ans)/.test(k)) cExp = '';   // angka baru setelah hasil
    cExp += k === 'Ans' ? cAns : CALC_ADD[k] || k;
  }
  cDone = false;
  calcExp.textContent = cExp;
  try { calcRes.textContent = cExp ? calcEval(cExp) : '0'; } catch { }
}

const calcKeys = document.getElementById('calcKeys');
for (const k of CALC_KEYS) {
  const b = document.createElement('button');
  b.textContent = k;
  if (k === '=') b.className = 'eq';
  else if (!/^[\d.]$/.test(k)) b.className = 'op';
  b.addEventListener('click', () => calcPress(k));
  calcKeys.append(b);
}

document.addEventListener('keydown', e => {
  if (!isOpen() || view !== 'calc' || e.ctrlKey || e.metaKey) return;
  const map = { '*': '×', '/': '÷', ',': '.', Enter: '=', Backspace: '⌫', Delete: 'C' };
  const k = map[e.key] || e.key;
  if (!/^([\d.+\-×÷^()%!=⌫C]|c)$/.test(k)) return;
  e.preventDefault();
  calcPress(k === 'c' ? 'C' : k);
});

// ===== ANIMASI PEMBUKA =====
async function showIsland() {
  const island = document.getElementById('island');
  const wait = ms => new Promise(r => setTimeout(r, ms));

  await invoke('fit_window', { w: 560, h: 120 });     // lebar tetap, hanya tinggi yang berubah
  await wait(700);                                    // jeda render

  island.style.transformOrigin = 'top center';
  const muncul = island.animate([
    { translate: '0 -20px', scale: '0', easing: 'cubic-bezier(.22, 1, .36, 1)' },
    { translate: '0 0', scale: '1.6 2.6', offset: .45, easing: 'ease-in-out' },
    { scale: '.92 .85', offset: .7, easing: 'ease-in-out' },
    { scale: '1.04 1.08', offset: .87, easing: 'ease-in-out' },
    { translate: '0 0', scale: '1' }
  ], { duration: 1000, fill: 'backwards' });

  document.body.classList.add('ready');
  await muncul.finished;
  await wait(150);                                    // biarkan frame terakhir selesai digambar
  island.style.transformOrigin = '';
  await invoke('set_window', { open: false });
  document.body.classList.remove('booting');          // lirik dll. baru muncul
}

showIsland();

// ===== ALARM =====
const HARI = [[1, 'Sn'], [2, 'Sl'], [3, 'Rb'], [4, 'Km'], [5, 'Jm'], [6, 'Sb'], [0, 'Mg']];
let alarms = JSON.parse(localStorage.getItem('al.list') || '[]');
let ringing = null, ringAudio = null, ringStop = 0;
const pilih = new Set();

const simpanAl = () => { localStorage.setItem('al.list', JSON.stringify(alarms)); drawAl(); };

for (const [n, nama] of HARI) {
  const b = document.createElement('button');
  b.textContent = nama;
  b.onclick = () => {
    pilih.has(n) ? pilih.delete(n) : pilih.add(n);
    b.classList.toggle('on', pilih.has(n));
  };
  $t('alDays').append(b);
}

function drawAl() {
  $t('alList').replaceChildren(...alarms.map(a => {
    const row = document.createElement('div');
    row.className = 'al-item' + (a.on ? '' : ' off');
    const info = document.createElement('span');
    const jam = document.createElement('b'), ket = document.createElement('small');
    const hari = a.days.length ? HARI.filter(h => a.days.includes(h[0])).map(h => h[1]).join(' ') : 'Tiap hari';
    jam.textContent = a.time;
    ket.textContent = [a.label, hari, a.max ? a.count + '/' + a.max : ''].filter(Boolean).join(' · ');
    info.append(jam, ket);

    const tog = document.createElement('button');
    tog.className = 'al-tog';
    tog.title = a.on ? 'Matikan' : 'Aktifkan';
    tog.onclick = () => { a.on = !a.on; a.count = 0; a.snooze = 0; simpanAl(); };

    const del = document.createElement('button');
    del.className = 'al-del';
    del.textContent = 'Hapus';
    del.title = 'Hapus';
    del.onclick = () => { alarms = alarms.filter(x => x !== a); simpanAl(); };
    row.append(info, tog, del);
    return row;
  }));
}

function bukaForm(on) {
  $t('alForm').hidden = !on;
  $t('alNew').hidden = $t('alList').hidden = on;
}
$t('alNew').onclick = () => bukaForm(true);
$t('alCancel').onclick = () => bukaForm(false);

$t('alAdd').onclick = () => {
  const time = rapikanJam($t('alTime').value);
  if (!time) return $t('alTime').select();
  const rep = $t('alRep').value;
  if (rep === 'x' && !pilih.size) return;       // belum ada hari yang dipilih  
  alarms.push({
    time, label: $t('alName').value.trim(), days: rep === 'x' ? [...pilih] : [...rep].map(Number),
    max: parseInt($t('alMax').value) || 0, count: 0, on: true
  });
  $t('alName').value = $t('alMax').value = '';
  simpanAl();
  bukaForm(false);  
};

function tampilAlarm(on) {
  const el = $t('alRing');
  const atur = () => { alH = el.classList.contains('show') ? el.offsetHeight + 8 : 0; syncExtra(); };
  if (!on) return void hidePanel(el).then(atur);
  el.classList.remove('closing');
  el.classList.add('show');
  atur();
}

function matikanAlarm() {
  if (!ringing) return;
  clearTimeout(ringStop);
  ringAudio.pause();
  ringing = ringAudio = null;
  invoke('duck_audio', { on: false }).catch(console.error);
  tampilAlarm(false);
}

async function bunyikan(a) {
  matikanAlarm();
  ringing = a;
  const au = ringAudio = new Audio(ALARM_SRC);
  au.loop = true;
  $t('alClock').textContent = a.time;
  $t('alText').textContent = a.label || 'Alarm';
  $t('alKnob').style.translate = '0';
  tampilAlarm(true);
  ringStop = setTimeout(matikanAlarm, 2 * 60e3);      // berhenti sendiri setelah 2 menit
  await invoke('duck_audio', { on: true }).catch(console.error);
  if (ringAudio !== au) return invoke('duck_audio', { on: false }).catch(console.error);
  au.play().catch(beep);
}

$t('alSnooze').onclick = () => {
  const a = ringing;
  if (!a) return;
  a.snooze = Date.now() + 5 * 60e3;
  matikanAlarm();
  simpanAl();
};

// geser lingkaran ke kanan untuk mematikan
$t('alKnob').onpointerdown = e => {
  const knob = e.currentTarget, x0 = e.clientX;
  const max = $t('alSlide').clientWidth - knob.offsetWidth - 8;
  let dx = 0;
  knob.setPointerCapture(e.pointerId);
  knob.onpointermove = ev => {
    dx = Math.min(max, Math.max(0, ev.clientX - x0));
    knob.style.translate = dx + 'px';
  };
  knob.onpointerup = knob.onpointercancel = () => {
    knob.onpointermove = null;
    if (dx >= max * .85) matikanAlarm();
    else knob.style.translate = '0';
  };
};

setInterval(() => {
  const d = new Date(), now = d.getTime();
  const jam = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const cap = d.toDateString() + jam;

  for (const a of alarms) {
    if (a.snooze && now >= a.snooze) {
      a.snooze = 0;
      bunyikan(a);
      simpanAl();
    } else if (a.on && a.time === jam && a.last !== cap && (!a.days.length || a.days.includes(d.getDay()))) {
      a.last = cap;
      a.count++;
      if (a.max && a.count >= a.max) a.on = false;
      bunyikan(a);
      simpanAl();
    }
  }
}, 5000);

drawAl();

$t('tIn').firstElementChild.onkeydown = e => { if (e.key === 'Enter') $t('tGo').click(); };
$t('alRep').onchange = () => { $t('alDays').hidden = $t('alRep').value !== 'x'; };

// ===== TAB PENGATURAN & PASSWORD KONEKSI =====
const hash = async t => Array.from(
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))),
  b => b.toString(16).padStart(2, '0')
).join('');

function kunciKoneksi(teks) {
  $t('konBox').hidden = true;
  $t('pwBox').hidden = false;
  $t('pwIn').value = '';
  $t('pwMsg').textContent = teks || (getSecret('password') ? 'Masukkan password' : 'Buat password baru (min. 4 karakter)');
}

for (const b of $t('sTabs').children) b.onclick = () => {
  for (const x of $t('sTabs').children) x.classList.toggle('on', x === b);
  for (const s of document.querySelectorAll('[data-set]')) s.hidden = s.dataset.set !== b.dataset.s;
  kunciKoneksi();
};

$t('pwIn').onkeydown = async e => {
  if (e.key !== 'Enter') return;
  const v = $t('pwIn').value, lama = getSecret('password');
  if (!lama && v.length < 4) return kunciKoneksi('Minimal 4 karakter');
  const h = await hash(v);
  if (lama && h !== lama) return kunciKoneksi('Password salah');
  await setSecret('password', h);
  $t('pwBox').hidden = true;
  $t('konBox').hidden = false;
};

$t('pwGanti').onclick = () => {
  setSecret('password', '').catch(console.error);
  kunciKoneksi();
};

// terkunci lagi setiap panel pengaturan ditutup
new MutationObserver(() => {
  if (!$t('setp').classList.contains('show')) { kunciKoneksi(); selesaiRekam(); }
}).observe($t('setp'), { attributes: true, attributeFilter: ['class'] });

kunciKoneksi();

// jam 24 jam: "7" -> 07:00, "730" -> 07:30, "1945" -> 19:45 ('' jika tidak valid)
function rapikanJam(v) {
  const d = v.replace(/\D/g, '').slice(0, 4);
  if (!d) return '';
  const h = d.length < 3 ? d : d.slice(0, -2);
  const m = d.length < 3 ? '0' : d.slice(-2);
  return h > 23 || m > 59 ? '' : h.padStart(2, '0') + ':' + m.padStart(2, '0');
}

for (const el of document.querySelectorAll('input.jam')) {
  el.addEventListener('change', () => { el.value = rapikanJam(el.value) || el.value; });
}

// ===== WARNA ISLAND =====
const WARNA = {
  Biru: '#3558c8', Ungu: '#6d45c4', Hijau: '#1f7a5a', Merah: '#b23b52', Oranye: '#b5611c',
  Toska: '#127a86', Pink: '#b83a86', Nila: '#463fa8', Cokelat: '#85573b', Abu: '#536176'
};

function pakaiWarna(nama) {
  if (!WARNA[nama]) nama = 'Biru';
  document.documentElement.style.setProperty('--biru', WARNA[nama]);
  localStorage.setItem('ui.warna', nama);
  for (const b of $t('warna').children) b.classList.toggle('on', b.title === nama);
}

for (const [nama, kode] of Object.entries(WARNA)) {
  const b = document.createElement('button');
  b.title = nama;
  b.style.background = kode;
  b.onclick = () => pakaiWarna(nama);
  $t('warna').append(b);
}

pakaiWarna(localStorage.getItem('ui.warna'));

// ===== SUSUNAN MENU MODE (drag and drop) =====
const zU = $t('mzUtama'), zL = $t('mzLain');
const tblOther = picker.querySelector('[data-mode="other"]');

function terapkanMenu() {
  const urut = z => [...z.children].map(c => c.dataset.m);
  for (const m of urut(zU)) {
    const b = slotBtn(m);
    b.classList.remove('sub');
    picker.append(b);
  }
  picker.append(tblOther);
  for (const m of urut(zL)) {
    const b = slotBtn(m);
    b.classList.add('sub');
    picker.append(b);
  }
  tblOther.style.display = zL.children.length ? '' : 'none';
  localStorage.setItem('ui.menu', JSON.stringify({ utama: urut(zU), lain: urut(zL) }));
}

function seret(chip, e) {
  const x0 = e.clientX, y0 = e.clientY;
  chip.setPointerCapture(e.pointerId);
  chip.classList.add('drag');
  chip.onpointermove = ev => { chip.style.translate = (ev.clientX - x0) + 'px ' + (ev.clientY - y0) + 'px'; };
  chip.onpointerup = chip.onpointercancel = ev => {
    chip.onpointermove = chip.onpointerup = chip.onpointercancel = null;
    const target = document.elementFromPoint(ev.clientX, ev.clientY);   // chip diabaikan (CSS .drag)
    chip.classList.remove('drag');
    chip.style.translate = '';
    const zona = target?.closest('.mz');
    if (!zona) return;
    if (zona === zU && chip.parentElement !== zU && zU.children.length >= 9) return;   // baris utama penuh
    const sebelum = target.closest('.mz button');
    zona.insertBefore(chip, sebelum);
    terapkanMenu();
  };
}

(() => {
  const simpan = JSON.parse(localStorage.getItem('ui.menu') || 'null');
  const semua = [...picker.querySelectorAll('button[data-mode]')].filter(b => b !== tblOther);
  const ada = new Map(semua.map(b => [b.dataset.mode, b]));

  const tambah = (m, zona) => {
    const b = ada.get(m);
    if (!b) return;
    ada.delete(m);
    const chip = document.createElement('button');
    chip.dataset.m = m;
    chip.title = b.title;
    const ikon = document.createElement('img');
    ikon.src = ICONS[m];
    ikon.draggable = false;
    chip.append(ikon);
    chip.onpointerdown = e => seret(chip, e);
    zona.append(chip);
  };

  simpan?.utama.forEach(m => tambah(m, zU));
  simpan?.lain.forEach(m => tambah(m, zL));
  for (const [m, b] of [...ada]) tambah(m, b.classList.contains('sub') ? zL : zU);   // mode baru
  terapkanMenu();
})();

// ===== PROGRESS BAR MUSIK =====
let skSeret = false;
const waktu = t => Math.floor(t / 60000) + ':' + String(Math.floor(t / 1000) % 60).padStart(2, '0');

function gambarSeek(t) {
  const dur = ms.has ? ms.dur || 0 : 0;
  $t('skBar').max = dur || 1;
  $t('skBar').value = t;
  $t('skBar').disabled = !dur;
  $t('skBar').style.setProperty('--p', (dur ? t / dur * 100 : 0) + '%');
  $t('skNow').textContent = waktu(t);
  $t('skEnd').textContent = waktu(dur);
}

setInterval(() => { if (view === 'tr' && !skSeret) gambarSeek(curPos()); }, 250);

$t('skBar').oninput = e => { skSeret = true; gambarSeek(+e.target.value); };
$t('skBar').onchange = e => {
  const t = Math.round(+e.target.value);
  ms.pos = t;
  msAt = performance.now();
  skSeret = false;
  mc('seek', { ms: t });
};

// ===== TOMBOL LIHAT PASSWORD =====
for (const inp of document.querySelectorAll('input[type="password"]')) {
  const bungkus = document.createElement('span');
  const mata = document.createElement('button');
  bungkus.className = 'pw';
  mata.type = 'button';
  mata.className = 'pw-mata';

  const atur = lihat => {
    inp.type = lihat ? 'text' : 'password';
    mata.title = lihat ? 'Sembunyikan' : 'Perlihatkan';
    mata.innerHTML = '<img src="/Asset/' + (lihat ? 'EyeOff' : 'Eye') + '.svg" alt="">';
  };

  mata.onmousedown = e => e.preventDefault();      // fokus tetap di kotak
  mata.onclick = () => { atur(inp.type === 'password'); inp.focus(); };
  inp.addEventListener('blur', () => atur(false)); // otomatis tersembunyi lagi

  inp.before(bungkus);
  bungkus.append(inp, mata);
  atur(false);
}
// ===== TINGGI PANEL MULUS SAAT GANTI TAB =====
for (const [tabs, panel] of [['tTabs', timeEl], ['ibTabs', ibEl], ['ntabs', nlEl], ['sTabs', setEl]]) {
  $t(tabs).addEventListener('click', () => {
    const dari = panel.offsetHeight;
    requestAnimationFrame(() => {
      const ke = panel.offsetHeight;
      if (!dari || !ke || dari === ke) return;
      panel.animate([{ height: dari + 'px', overflow: 'hidden' }, { height: ke + 'px', overflow: 'hidden' }],
        { duration: dur('--dur'), easing: 'cubic-bezier(.22, 1, .36, 1)' });
    });
  }, true);                                        // capture: ukur sebelum isi berganti
}

let update = null;
$t('updBtn').onclick = async () => {
  const btn = $t('updBtn'), txt = $t('updTxt');
  btn.disabled = true;
  try {
    if (!update) {
      txt.textContent = 'Memeriksa...';
      update = await check();
      txt.textContent = update ? 'Versi ' + update.version + ' tersedia' : 'Sudah versi terbaru';
      btn.textContent = update ? 'Update' : 'Cek';
    } else {
      txt.textContent = 'Mengunduh...';
      await update.downloadAndInstall();
      await relaunch();
    }
  } catch (e) {
    console.error(e);
    txt.textContent = 'Gagal memeriksa/mengunduh';
  }
  btn.disabled = false;
};