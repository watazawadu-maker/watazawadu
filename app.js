'use strict';
const $ = id => document.getElementById(id);
const KEY = 'wz2';
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 4000);
}

/* ========== البيانات ========== */
const emptyState = () => ({ version: 1, settings: { wallet: '01036321003', updatedAt: 0 }, months: {}, records: [], deleted: {} });

// القيم الابتدائية من آخر رسائل الجروب
function firstState() {
  const s = emptyState();
  s.months['2026-11'] = { purpose: 'المساهمة في تأسيس مستوصف طبي في محافظة القليوبية - مركز طوخ - قرية ترسا', amount: '24600', updatedAt: 0 };
  s.months['2026-12'] = { purpose: 'المساهمة في شراء أدوية وعلاجات لغير المقتدرين من المترددين على مجمع أحمد بن حنبل', amount: '18400', updatedAt: 0 };
  return s;
}

// يقبل ملف النسخة الجديدة، أو النسخة الاحتياطية من الصفحة القديمة
function normalize(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('bad file');
  const s = emptyState();
  if (Array.isArray(raw.records)) {
    Object.assign(s.settings, raw.settings);
    s.months = { ...raw.months };
    s.records = raw.records.filter(r => r && r.id && r.name);
    s.deleted = { ...raw.deleted };
  } else if (Array.isArray(raw.rows)) {
    for (const [m, purpose] of Object.entries(raw.months || {})) s.months[m] = { purpose, amount: '', updatedAt: 0 };
    s.records = raw.rows.map(r => ({
      id: 'old-' + r.v.join('|'), name: r.v[0], specialty: r.v[1], contact: r.v[2],
      details: r.v[3], date: '', amount: '', image: '', updatedAt: 1
    }));
  } else throw new Error('bad file');
  return s;
}

// دمج نسختين: الأحدث يكسب، والمحذوف لا يرجع
function merge(a, b) {
  const out = emptyState();
  out.settings = (b.settings.updatedAt || 0) >= (a.settings.updatedAt || 0) ? b.settings : a.settings;
  out.months = { ...a.months };
  for (const [m, v] of Object.entries(b.months))
    if (!out.months[m] || (v.updatedAt || 0) >= (out.months[m].updatedAt || 0)) out.months[m] = v;
  out.deleted = { ...a.deleted };
  for (const [id, t] of Object.entries(b.deleted)) out.deleted[id] = Math.max(t, out.deleted[id] || 0);
  const map = new Map();
  for (const r of [...a.records, ...b.records]) {
    const old = map.get(r.id);
    if (!old || (r.updatedAt || 0) >= (old.updatedAt || 0)) map.set(r.id, r);
  }
  out.records = [...map.values()].filter(r => !(out.deleted[r.id] >= (r.updatedAt || 0)));
  return out;
}

let state = firstState();
let localOk = true;
try {
  const saved = localStorage.getItem(KEY);
  const old = localStorage.getItem('wz');
  if (saved) state = normalize(JSON.parse(saved));
  else if (old) state = merge(state, normalize(JSON.parse(old)));
} catch (e) {
  localOk = false;
  toast('تعذرت قراءة البيانات المحفوظة في المتصفح، ولن يتم الكتابة فوقها');
}

function saveLocal() {
  if (!localOk) return;
  try { localStorage.setItem(KEY, JSON.stringify(state)); }
  catch (e) { toast('تعذر الحفظ في المتصفح'); }
}
function commit() { saveLocal(); syncFile(); }

/* ========== ملف data.json ========== */
const canUseFiles = 'showOpenFilePicker' in window;
const fileTypes = [{ description: 'JSON', accept: { 'application/json': ['.json'] } }];
let handle = null;
let queue = Promise.resolve();
let timer;

function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('wz-file', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('h');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      try {
        const tx = open.result.transaction('h', mode);
        const req = fn(tx.objectStore('h'));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error);
      } catch (e) { reject(e); }
    };
  });
}
const status = text => { $('fileStatus').textContent = text; };

// يقرأ الملف، يدمجه مع البيانات الحالية، ثم يكتبه
function syncFile(delay = 400) {
  if (!handle) return;
  clearTimeout(timer);
  status('⏳ جارٍ الحفظ…');
  timer = setTimeout(() => {
    queue = queue.then(async () => {
      const text = await (await handle.getFile()).text();
      if (text.trim()) state = merge(normalize(JSON.parse(text)), state);
      saveLocal();
      const writer = await handle.createWritable();
      await writer.write(JSON.stringify(state, null, 2));
      await writer.close();
      status('✅ تم الحفظ في ' + handle.name);
      renderAll();
    }).catch(() => {
      status('⚠️ لم يتم الحفظ في الملف. بياناتك محفوظة في المتصفح، تأكد من الملف ثم اضغط «استئناف».');
      $('resume').hidden = false;
    });
  }, delay);
}

async function useHandle(h) {
  if (await h.requestPermission({ mode: 'readwrite' }) !== 'granted') return toast('لم يتم السماح بالكتابة في الملف');
  handle = h;
  $('resume').hidden = true;
  try { await idb('readwrite', s => s.put(h, 'data')); } catch (e) { /* سيطلب الملف مرة أخرى */ }
  syncFile(0);
}

async function initFile() {
  if (!canUseFiles) {
    $('openFile').hidden = $('newFile').hidden = true;
    return status('البيانات محفوظة في هذا المتصفح. الكتابة التلقائية في data.json تحتاج Chrome أو Edge على الكمبيوتر، وإلا استخدم «تنزيل نسخة JSON».');
  }
  status('البيانات محفوظة في المتصفح فقط. اربط ملف data.json ليتم الحفظ فيه تلقائيًا.');
  try {
    const h = await idb('readonly', s => s.get('data'));
    if (!h) return;
    if (await h.queryPermission({ mode: 'readwrite' }) === 'granted') { handle = h; return syncFile(0); }
    status('اضغط «استئناف الحفظ» للمتابعة في ' + h.name);
    $('resume').hidden = false;
    $('resume').onclick = () => useHandle(h);
  } catch (e) { /* لا يوجد ملف مربوط */ }
}

const pick = fn => async () => {
  try { await useHandle(await fn()); }
  catch (e) { if (e.name !== 'AbortError') toast('تعذر فتح الملف'); }
};
$('openFile').onclick = pick(async () => (await showOpenFilePicker({ types: fileTypes }))[0]);
$('newFile').onclick = pick(() => showSaveFilePicker({ suggestedName: 'data.json', types: fileTypes }));
$('resume').onclick = () => handle && useHandle(handle);

$('download').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
  a.download = 'data.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$('import').onchange = async e => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    state = merge(state, normalize(JSON.parse(await file.text())));
    commit();
    renderAll();
    toast('تم الاستيراد');
  } catch (err) { toast('ملف غير صالح'); }
  e.target.value = '';
};

/* ========== رسالة التذكير ========== */
const SALAM = 'السلام عليكم ورحمة الله وبركاته';
const DUA = '🌿 جزاكم الله خيرا وتقبل الله منا ومنكم صالح الأعمال 🌿';
const TEMPLATES = [
  ['المعتادة', c => [SALAM, 'كيف الحال يا أحباب ☺️', c.texts, `أذكركم أن مصرف الصدقة لهذا الشهر هو ${c.purpose}.`, `تم تجميع ${c.amount} جنيه حتى الآن.`, DUA]],
  ['بداية شهر جديد', c => [SALAM, 'كيف حالكم يا أحباب 🤍', c.prevAmount && `الحمد لله تم تجميع ${c.prevAmount} جنيه خلال الشهر الماضي.`, `وإن شاء الله نبدأ من اليوم التجميع لصدقة شهر ${c.month}، ومصرفها ${c.purpose}.`, c.texts, 'ولا حرج إن كان المبلغ صغيرًا، فالقليل مع القليل كثير.']],
  ['تذكير قصير', c => [c.texts, `📌 مصرف صدقة شهر ${c.month}: ${c.purpose}.`, `💰 المجموع حتى الآن: ${c.amount} جنيه.`, 'ساهم ولو بالقليل 🤍']],
  ['مؤثرة', c => [SALAM + ' 🌿', 'تخيّل... صدقة صغيرة منك اليوم قد تفرّج كربًا، وتُدخل سرورًا، وتجدها في صحيفتك يوم تكون أحوج ما تكون إليها.', c.texts, `صدقتنا هذا الشهر: ${c.purpose}.`, `جمعنا بفضل الله ${c.amount} جنيه، وبمساهمتك ومشاركتك الرسالة يزيد الخير.`, DUA]],
  ['آخر فرصة', c => [SALAM, '🔔 الفرصة الأخيرة للمساهمة', `أذكّركم وأذكّر نفسي أن مصرف الصدقة هذا الشهر هو ${c.purpose}.`, c.texts, `ما تم جمعه حتى الآن: ${c.amount} جنيه.`, 'فمن أراد أن يكون له نصيب في هذا الأجر فليغتنم ما تبقى من الوقت.', DUA]],
  ['رسالة الجمعة', c => [SALAM, 'جمعة مباركة عليكم يا أحباب 😊', c.texts, `ولا تنسوا صدقة هذا الشهر: ${c.purpose}.`, `تم تجميع ${c.amount} جنيه حتى الآن.`, DUA]],
  ['شكر وختام الشهر', c => [SALAM, `الحمد لله، تم تجميع ${c.amount} جنيه خلال شهر ${c.month}، وستكون بإذن الله في ${c.purpose}.`, 'نسأل الله أن يجعلها في ميزان حسناتكم، وأن يجزي كل من ساهم ودلّ على الخير خير الجزاء.', c.texts], true]
];

const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const monthName = m => m ? new Intl.DateTimeFormat('ar-EG', { month: 'long' }).format(new Date(m + '-15')) : '.....';
function prevMonth(m) {
  const [y, mo] = m.split('-').map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
}
const selected = () => [...document.querySelectorAll('#texts input:checked')].map(i => TEXTS[i.value]);

let dirty = false;
function generate() {
  if (dirty) return;
  const m = $('month').value;
  const [, build, closing] = TEMPLATES[$('template').value];
  const parts = build({
    texts: selected().map(t => `${t.text}\n[${t.source}]`).join('\n\n'),
    purpose: $('purpose').value.trim().replace(/\.+$/, '') || '.....',
    amount: $('amount').value.trim() || '.....',
    prevAmount: m && state.months[prevMonth(m)]?.amount,
    month: monthName(m)
  });
  // رسالة الختام لا تطلب تحويلات جديدة
  if (!closing) parts.push('رقم التحويل (محفظة): ' + $('wallet').value.trim() +
    ($('instapay').checked ? '\nلو التحويل من خلال إنستا باي لا ننسى اختيار التحويل لمحفظة.' : ''));
  $('output').value = parts.filter(Boolean).join('\n\n');
}
function setDirty(v) { dirty = v; $('edited').hidden = !v; }

function loadMonth() {
  const data = state.months[$('month').value] || {};
  for (const id of ['purpose', 'amount'])
    if (document.activeElement !== $(id)) $(id).value = data[id] || '';
  if (document.activeElement !== $('wallet')) $('wallet').value = state.settings.wallet;
  generate();
}
function saveMonth() {
  const m = $('month').value;
  if (!m) return generate();
  state.months[m] = { purpose: $('purpose').value, amount: $('amount').value, updatedAt: Date.now() };
  commit();
  generate();
}

TEMPLATES.forEach((t, i) => $('template').add(new Option(t[0], i)));
TEXTS.forEach((t, i) => {
  const label = document.createElement('label');
  label.className = 'check';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.value = i;
  box.checked = i === 0;
  box.onchange = generate;
  const span = document.createElement('span');
  const small = document.createElement('small');
  small.textContent = t.text;
  span.append(`${t.type}: ${t.label}`, small);
  label.append(box, span);
  $('texts').append(label);
});

$('month').value = thisMonth();
$('month').onchange = () => { setDirty(false); loadMonth(); };
$('purpose').oninput = $('amount').oninput = saveMonth;
$('wallet').oninput = () => { state.settings = { wallet: $('wallet').value, updatedAt: Date.now() }; commit(); generate(); };
$('template').onchange = $('instapay').onchange = generate;
$('output').oninput = () => setDirty(true);
$('regen').onclick = () => { setDirty(false); generate(); };
$('copy').onclick = async () => {
  const text = $('output').value;
  if (text.includes('.....')) return toast('اكتب المصرف والمبلغ أولًا (مكان النقاط)');
  try { await navigator.clipboard.writeText(text); toast('تم نسخ الرسالة'); }
  catch (e) {
    $('output').select();
    toast(document.execCommand('copy') ? 'تم نسخ الرسالة' : 'النص محدد، اختر «نسخ»');
  }
};

/* ========== سجل الجهات ========== */
let editing = null;
const FIELDS = { name: 'name', specialty: 'specialty', contact: 'contact', date: 'date', amount: 'recAmount', details: 'details', image: 'image' };

// توحيد الحروف العربية للبحث
const plain = s => String(s).toLowerCase().replace(/[\u064B-\u065F\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim();
const toNumber = s => Number(String(s).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[,٬\s]/g, '')) || 0;
const isWebLink = s => { try { return ['http:', 'https:'].includes(new URL(s).protocol); } catch (e) { return false; } };

function cell(tr, label, content) {
  const td = tr.insertCell();
  td.dataset.label = label;
  td.append(content);
}
function button(text, fn, cls = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.className = cls;
  b.onclick = fn;
  return b;
}
function resetForm() {
  editing = null;
  $('form').reset();
  $('save').textContent = 'حفظ';
}

function renderTable() {
  const name = plain($('fName').value);
  const month = $('fMonth').value;
  const list = state.records
    .filter(r => plain(r.name).includes(name) && (!month || (r.date || '').startsWith(month)))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  $('rows').replaceChildren();
  for (const r of list) {
    const tr = $('rows').insertRow();
    cell(tr, 'اسم الجهة', r.name);
    cell(tr, 'التخصص', r.specialty || '—');
    cell(tr, 'طريقة التواصل', r.contact || '—');
    cell(tr, 'تاريخ التواصل', r.date || '—');
    cell(tr, 'المبلغ', r.amount || '—');
    cell(tr, 'التفاصيل', r.details || '—');
    let link = '—';
    if (isWebLink(r.image)) {
      link = document.createElement('a');
      link.href = r.image;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'فتح الصورة';
      link.title = r.image;
    }
    cell(tr, 'رابط الصورة', link);
    const actions = document.createElement('span');
    actions.append(
      button('تعديل', () => {
        editing = r.id;
        for (const [key, id] of Object.entries(FIELDS)) $(id).value = r[key] || '';
        $('save').textContent = 'حفظ التعديل';
        $('form').scrollIntoView({ behavior: 'smooth' });
      }, 'ghost'),
      button('حذف', () => {
        if (!confirm('حذف سجل «' + r.name + '»؟')) return;
        state.deleted[r.id] = Date.now();
        state.records = state.records.filter(x => x.id !== r.id);
        if (editing === r.id) resetForm();
        commit();
        renderTable();
      }, 'ghost'));
    cell(tr, 'إجراءات', actions);
  }

  const total = list.reduce((sum, r) => sum + toNumber(r.amount), 0);
  $('summary').textContent = list.length
    ? `عدد السجلات: ${list.length} — إجمالي المبالغ المسجلة: ${total.toLocaleString('en-US')} جنيه`
    : 'لا توجد سجلات مطابقة.';
  $('names').replaceChildren(...[...new Set(state.records.map(r => r.name))].map(n => new Option(n)));
}

$('form').onsubmit = e => {
  e.preventDefault();
  const record = { id: editing || Date.now().toString(36) + Math.random().toString(36).slice(2, 7), updatedAt: Date.now() };
  for (const [key, id] of Object.entries(FIELDS)) record[key] = $(id).value.trim();
  if (!record.name) return toast('اكتب اسم الجهة');
  if (record.image && !isWebLink(record.image)) return toast('رابط الصورة يجب أن يبدأ بـ http أو https');
  state.records = [...state.records.filter(r => r.id !== record.id), record];
  delete state.deleted[record.id];
  resetForm();
  commit();
  renderTable();
  toast('تم الحفظ');
};
$('cancel').onclick = resetForm;
$('fName').oninput = $('fMonth').oninput = renderTable;
$('clearFilters').onclick = () => { $('fName').value = $('fMonth').value = ''; renderTable(); };

/* ========== التبويب والتشغيل ========== */
for (const page of ['msg', 'log']) {
  $('tab-' + page).onclick = () => {
    for (const p of ['msg', 'log']) {
      $('page-' + p).hidden = p !== page;
      $('tab-' + p).classList.toggle('on', p === page);
    }
  };
}
function renderAll() { loadMonth(); renderTable(); }
renderAll();
initFile();
