'use strict';
const $ = id => document.getElementById(id);
const DATA_KEY = 'gymrec-data';
const UI_KEY = 'gymrec-ui'; // 選んでいる種目など、画面の状態
const HISTORY_PAGE = 10;

const today = () => Logic.dateStr(new Date());
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

// ---------- データの保存と読み込み ----------
function initialData() {
  const names = ['ベンチプレス', 'スクワット', 'デッドリフト', 'ラットプルダウン', 'ショルダープレス'];
  return { app: 'gymrec', version: 1, sets: [], exercises: names.map((name, i) => ({ id: 'default' + (i + 1), name, min: 8, max: 12, sets: 3 })) };
}

function loadData() {
  const raw = localStorage.getItem(DATA_KEY);
  if (raw === null) return initialData();
  try {
    return Logic.check(JSON.parse(raw));
  } catch {
    // 読めないデータは捨てずに別名で残す
    localStorage.setItem(DATA_KEY + '-broken-' + Date.now(), raw);
    alert('保存データを読み込めませんでした。「設定」から、書き出したファイルで復元してください。');
    return initialData();
  }
}

// 保存に成功したときだけ画面のデータを入れ替える
function commit(next) {
  try {
    localStorage.setItem(DATA_KEY, JSON.stringify(next));
  } catch {
    alert('保存できませんでした。iPhoneの空き容量を確認してください。');
    return false;
  }
  data = next;
  return true;
}

let data = loadData();
let ui = { ex: null, tab: 'record', metric: 'max', range: 3, plans: {} };
try { ui = { ...ui, ...JSON.parse(localStorage.getItem(UI_KEY)) }; } catch { /* 初期値のまま */ }
const saveUi = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* なくても困らない */ } };

const exById = id => data.exercises.find(e => e.id === id);
const currentEx = () => exById(ui.ex) || data.exercises[0];

// ---------- 小さな部品 ----------
function toast(text) {
  // 修正画面などが開いているときは、その手前に出す
  (document.querySelector('dialog[open]') || document.body).append($('toast'));
  $('toast').textContent = text;
  $('toast').classList.add('on');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $('toast').classList.remove('on'), 1800);
}

function fmtDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const year = y === new Date().getFullYear() ? '' : `${y}/`;
  return `${year}${m}/${d}(${'日月火水木金土'[dt.getDay()]})`;
}

// +/-ボタンつきの数字入力
function stepper(id, { label, unit, step, min, max, decimal }) {
  const input = el('input', { type: 'text', inputMode: decimal ? 'decimal' : 'numeric', autocomplete: 'off', enterKeyHint: 'done' });
  input.setAttribute('aria-label', label);
  const get = () => {
    const t = input.value.normalize('NFKC').replace(',', '.').trim();
    if (!(decimal ? /^\d+(\.\d{1,2})?$/ : /^\d+$/).test(t)) return null;
    const n = Number(t);
    return n >= min && n <= max ? n : null;
  };
  const set = n => { input.value = String(n); };
  const move = dir => {
    const n = get();
    set(n === null ? min : Logic.round(Math.min(max, Math.max(min, n + dir * step))));
  };
  const btn = (text, name, dir) => {
    const b = el('button', { type: 'button', textContent: text, onclick: () => move(dir) });
    b.setAttribute('aria-label', `${label}を${name}`);
    return b;
  };
  input.addEventListener('focus', () => setTimeout(() => { if (document.activeElement === input) input.select(); }));
  input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
  const box = $(id);
  box.className = 'stepper';
  if (box.closest('dialog')) box.append(el('span', { className: 'cap', textContent: label }));
  box.append(btn('−', '減らす', -1), el('label', {}, input, el('span', { className: 'unit', textContent: unit })), btn('＋', '増やす', 1));
  return {
    set,
    get() {
      const n = get();
      if (n === null) toast(`${label}は${min}〜${max}の${decimal ? '数字' : '整数'}で入力してください`);
      return n;
    },
  };
}

const weightOpt = { label: '重量', unit: 'kg', step: Logic.STEP, min: 0, max: 999, decimal: true };
const repsOpt = { label: '回数', unit: '回', step: 1, min: 1, max: 999 };
const inW = stepper('in-w', weightOpt), inR = stepper('in-r', repsOpt);
const edW = stepper('ed-w', weightOpt), edR = stepper('ed-r', repsOpt);
const exMin = stepper('ex-min', { label: '目標回数の下限', unit: '回', step: 1, min: 1, max: 100 });
const exMax = stepper('ex-max', { label: '目標回数の上限', unit: '回', step: 1, min: 1, max: 100 });
const exSets = stepper('ex-sets', { label: '目標セット数', unit: 'セット', step: 1, min: 1, max: 20 });

function fillPicker(select) {
  const ex = currentEx();
  select.replaceChildren(...data.exercises.map(e => el('option', { value: e.id, textContent: e.name })));
  select.value = ex ? ex.id : '';
  select.hidden = !ex;
}

// ---------- 記録画面 ----------
let historyShown = HISTORY_PAGE;
let shownDay = today();

const repsText = reps => (new Set(reps).size === 1 ? `${reps[0]}回` : `${reps.join('・')}回`);

function setButtons(sets) {
  return el('div', { className: 'sets' }, ...sets.map(s =>
    el('button', { textContent: `${s.w}kg × ${s.r}`, onclick: () => openSet(s.id) })));
}

function renderRecord() {
  const ex = currentEx();
  fillPicker($('rec-ex'));
  $('rec-none').hidden = !!ex;
  $('rec-body').hidden = !ex;
  if (!ex) return;

  const rec = Logic.recommend(ex, data.sets, today());
  $('tip-label').textContent = rec && rec.during ? '今日のおすすめ(目安)' : '次回のおすすめ(目安)';
  $('tip-use').hidden = !rec;
  $('tip-main').textContent = rec ? `${rec.w}kg × ${repsText(rec.reps)} × ${rec.reps.length}セット` : 'まず記録しましょう';
  $('tip-why').textContent = rec ? rec.why : '';

  const days = Logic.sessions(data.sets, ex.id).reverse();
  const now = days.find(d => d.date === today());
  $('today-count').textContent = now ? `${now.sets.length}セット` : '';
  $('today-list').replaceChildren(now ? setButtons(now.sets) : el('p', { className: 'muted', textContent: 'まだ記録がありません' }));

  const past = days.filter(d => d !== now);
  $('history').replaceChildren(...past.slice(0, historyShown).map(d =>
    el('div', { className: 'day' }, el('p', { textContent: fmtDate(d.date) }), setButtons(d.sets))));
  if (!past.length) $('history').append(el('p', { className: 'muted', textContent: 'まだ記録がありません' }));
  $('more').hidden = past.length <= historyShown;
}

// 入力欄の最初の値:おすすめ使用中 → その続き、今日の記録あり → 直前のセット、なければ前回の一番重いセット
function resetInputs() {
  const ex = currentEx();
  if (!ex) return;
  const plan = ui.plans[ex.id];
  if (plan && plan.date === today()) {
    inW.set(plan.w);
    inR.set(plan.reps[plan.i]);
    return;
  }
  const days = Logic.sessions(data.sets, ex.id);
  const last = days[days.length - 1];
  if (!last) { inW.set(20); inR.set(ex.min); return; }
  const s = last.date === today() ? last.sets[last.sets.length - 1] : last.sets.find(x => x.w === last.top);
  inW.set(s.w);
  inR.set(s.r);
}

function usePlan() {
  const ex = currentEx();
  const rec = Logic.recommend(ex, data.sets, today());
  if (!rec) return;
  // 途中で押したときは、その重量で済ませたセットの続きから
  const done = rec.during ? data.sets.filter(s => s.ex === ex.id && s.date === today() && s.w === rec.w).length : 0;
  for (const id in ui.plans) if (ui.plans[id].date !== today()) delete ui.plans[id];
  ui.plans[ex.id] = { date: today(), w: rec.w, reps: rec.reps, i: Math.min(done, rec.reps.length - 1) };
  saveUi();
  resetInputs();
  toast('入力欄に入れました');
}

function addSet() {
  const ex = currentEx();
  if (!ex) return;
  const w = inW.get(); if (w === null) return;
  const r = inR.get(); if (r === null) return;
  if (!commit({ ...data, sets: [...data.sets, { id: newId(), ex: ex.id, date: today(), w, r }] })) return;
  $('save').disabled = true; // 二度押しで2件入るのを防ぐ
  setTimeout(() => { $('save').disabled = false; }, 600);

  const plan = ui.plans[ex.id];
  if (plan) {
    plan.i++;
    if (plan.w !== w || plan.i >= plan.reps.length) delete ui.plans[ex.id];
    saveUi();
  }
  if (document.activeElement) document.activeElement.blur();
  resetInputs();
  renderRecord();
  const n = data.sets.filter(s => s.ex === ex.id && s.date === today()).length;
  toast(`${n}セット目を記録:${w}kg × ${r}回`);
}

// ---------- 記録の修正 ----------
let editId = null;
function openSet(id) {
  const s = data.sets.find(x => x.id === id);
  if (!s) return;
  editId = id;
  edW.set(s.w); edR.set(s.r); $('ed-date').value = s.date;
  $('set-dlg').showModal();
}

function saveSet() {
  const w = edW.get(); if (w === null) return;
  const r = edR.get(); if (r === null) return;
  const date = $('ed-date').value;
  if (!Logic.validDate(date) || date > today()) { toast('日付は今日までの日を選んでください'); return; }
  if (!commit({ ...data, sets: data.sets.map(s => (s.id === editId ? { ...s, w, r, date } : s)) })) return;
  afterEdit('修正しました');
}

function deleteSet() {
  if (!confirm('この記録を削除しますか?')) return;
  if (!commit({ ...data, sets: data.sets.filter(s => s.id !== editId) })) return;
  afterEdit('削除しました');
}

function afterEdit(msg) {
  $('set-dlg').close();
  resetInputs();
  renderRecord();
  toast(msg);
}

// ---------- グラフ画面 ----------
function renderChart() {
  const ex = currentEx();
  fillPicker($('ch-ex'));
  for (const b of $('ch-metric').children) b.setAttribute('aria-pressed', b.dataset.v === ui.metric);
  for (const b of $('ch-range').children) b.setAttribute('aria-pressed', Number(b.dataset.v) === ui.range);
  const pts = ex ? Logic.series(data.sets, ex.id, ui.metric, ui.range, today()) : [];
  $('ch-empty').hidden = pts.length > 0;
  $('ch-body').hidden = $('ch-details').hidden = !pts.length;
  if (!pts.length) {
    $('ch-empty').textContent = !ex ? '種目がありません。「設定」から追加してください。'
      : data.sets.some(s => s.ex === ex.id) ? 'この期間の記録はありません' : 'まず記録しましょう';
    return;
  }
  drawChart(pts);
  const th = t => el('th', { textContent: t, scope: 'col' });
  $('ch-table').replaceChildren(el('tr', {}, th('日付'), th(ui.metric === 'orm' ? '推定1RM' : '最大重量')),
    ...[...pts].reverse().map(p => el('tr', {}, el('td', { textContent: fmtDate(p.date) }), el('td', { textContent: `${p.v}kg` }))));
}

function drawChart(pts) {
  const W = 340, H = 240, L = 42, R = 14, T = 14, B = 28;
  const svg = (tag, attrs, text) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    return e;
  };
  // 縦軸:切りのよい目盛り
  const lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v));
  const step = [2.5, 5, 10, 20, 25, 50, 100, 200, 500].find(s => (hi - lo) / s <= 4) || 1000;
  let y0 = Math.floor(lo / step) * step, y1 = Math.ceil(hi / step) * step;
  if (y0 === y1) { y0 = Math.max(0, y0 - step); y1 += step; }
  // 横軸:日付の間隔どおりに置く
  const time = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const t0 = time(pts[0].date), t1 = time(pts[pts.length - 1].date);
  const x = p => (t0 === t1 ? (L + W - R) / 2 : L + 6 + (time(p.date) - t0) / (t1 - t0) * (W - L - R - 6));
  const y = v => H - B - (v - y0) / (y1 - y0) * (H - T - B);

  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${currentEx().name}の${ui.metric === 'orm' ? '推定1RM' : '最大重量'}の推移` });
  for (let v = y0; v <= y1 + 1e-9; v += step) {
    root.append(svg('line', { class: 'grid', x1: L, x2: W - R, y1: y(v), y2: y(v) }),
      svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, String(v)));
  }
  const short = s => (s.slice(0, 4) === today().slice(0, 4) ? '' : s.slice(2, 4) + '/') + `${+s.slice(5, 7)}/${+s.slice(8)}`;
  if (t0 === t1) root.append(svg('text', { x: x(pts[0]), y: H - 6, 'text-anchor': 'middle' }, short(pts[0].date)));
  else root.append(svg('text', { x: L, y: H - 6 }, short(pts[0].date)),
    svg('text', { x: W - R, y: H - 6, 'text-anchor': 'end' }, short(pts[pts.length - 1].date)));

  const cross = svg('line', { class: 'cross', y1: T, y2: H - B });
  root.append(cross, svg('polyline', { class: 'line', points: pts.map(p => `${x(p)},${y(p.v)}`).join(' ') }));
  // 点どうしが近すぎるときは線だけにする
  if (pts.every((p, i) => !i || x(p) - x(pts[i - 1]) >= 12)) for (const p of pts) root.append(svg('circle', { class: 'dot', cx: x(p), cy: y(p.v), r: 4 }));
  const mark = svg('circle', { class: 'dot', r: 7 });
  root.append(mark);

  const pick = p => {
    $('ch-date').textContent = fmtDate(p.date) + (ui.metric === 'orm' ? ' の推定1RM' : ' の最大重量');
    $('ch-value').textContent = `${p.v}kg`;
    cross.setAttribute('x1', x(p)); cross.setAttribute('x2', x(p));
    mark.setAttribute('cx', x(p)); mark.setAttribute('cy', y(p.v));
  };
  const follow = e => {
    const box = root.getBoundingClientRect();
    const px = (e.clientX - box.left) / box.width * W;
    pick(pts.reduce((a, b) => (Math.abs(x(b) - px) < Math.abs(x(a) - px) ? b : a)));
  };
  root.addEventListener('pointerdown', follow);
  root.addEventListener('pointermove', follow);
  pick(pts[pts.length - 1]);
  $('ch-svg').replaceChildren(root);
}

// ---------- 設定画面 ----------
function renderSettings() {
  $('ex-list').replaceChildren(...data.exercises.map(e =>
    el('button', { onclick: () => openEx(e.id) }, e.name,
      el('span', { className: 'muted', textContent: `${e.min}〜${e.max}回 × ${e.sets}セット` }))));
}

let exId = null;
function openEx(id) {
  exId = id;
  const e = exById(id) || { name: '', min: 8, max: 12, sets: 3 };
  $('ex-title').textContent = id ? '種目を編集' : '種目を追加';
  $('ex-name').value = e.name;
  exMin.set(e.min); exMax.set(e.max); exSets.set(e.sets);
  $('ex-del').hidden = !id;
  $('ex-dlg').showModal();
}

function saveEx() {
  const name = $('ex-name').value.trim();
  if (!name) { toast('種目名を入力してください'); return; }
  if (data.exercises.some(e => e.name === name && e.id !== exId)) { toast('同じ名前の種目があります'); return; }
  const min = exMin.get(); if (min === null) return;
  const max = exMax.get(); if (max === null) return;
  const sets = exSets.get(); if (sets === null) return;
  if (min > max) { toast('下限は上限以下にしてください'); return; }
  const ex = { id: exId || newId(), name, min, max, sets };
  const exercises = exId ? data.exercises.map(e => (e.id === exId ? ex : e)) : [...data.exercises, ex];
  if (!commit({ ...data, exercises })) return;
  if (!exId) ui.ex = ex.id; // 追加した種目をすぐ記録できるように選んでおく
  delete ui.plans[ex.id];
  saveUi();
  $('ex-dlg').close();
  renderSettings();
  toast(exId ? '保存しました' : '追加しました');
}

function deleteEx() {
  const n = data.sets.filter(s => s.ex === exId).length;
  const more = n ? `\nこの種目の記録${n}件も消えます。元に戻せません。` : '';
  if (!confirm(`「${exById(exId).name}」を削除しますか?${more}`)) return;
  if (!commit({ ...data, exercises: data.exercises.filter(e => e.id !== exId), sets: data.sets.filter(s => s.ex !== exId) })) return;
  delete ui.plans[exId];
  saveUi();
  $('ex-dlg').close();
  renderSettings();
  toast('削除しました');
}

// ---------- 書き出しと復元 ----------
async function exportData() {
  const file = new File([JSON.stringify(data, null, 1)], `gym-kiroku-${today()}.json`, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return; // 自分で閉じた
    }
  }
  const url = URL.createObjectURL(file);
  const a = el('a', { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function importData() {
  const file = $('import-file').files[0];
  $('import-file').value = '';
  if (!file) return;
  let next;
  try {
    next = Logic.check(JSON.parse(await file.text()));
  } catch {
    alert('このファイルは読み込めません。このアプリで書き出したファイルを選んでください。今のデータは変わっていません。');
    return;
  }
  if (!confirm(`ファイルの内容(種目${next.exercises.length}個、記録${next.sets.length}件)に置き換えますか?\n今の記録${data.sets.length}件は消えます。`)) return;
  if (!commit(next)) return;
  ui.ex = null; ui.plans = {};
  saveUi();
  renderSettings();
  toast('復元しました');
}

// ---------- 画面の切り替え ----------
function show(tab) {
  if (!['record', 'chart', 'settings'].includes(tab)) tab = 'record';
  ui.tab = tab;
  saveUi();
  for (const t of ['record', 'chart', 'settings']) $('view-' + t).hidden = t !== tab;
  for (const b of document.querySelectorAll('nav button')) {
    if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  $('save').hidden = tab !== 'record';
  if (tab === 'record') { historyShown = HISTORY_PAGE; resetInputs(); renderRecord(); }
  if (tab === 'chart') renderChart();
  if (tab === 'settings') renderSettings();
  scrollTo(0, 0);
}

for (const b of document.querySelectorAll('nav button')) b.onclick = () => show(b.dataset.tab);
$('rec-ex').onchange = e => { ui.ex = e.target.value; show('record'); };
$('ch-ex').onchange = e => { ui.ex = e.target.value; saveUi(); renderChart(); };
$('ch-metric').onclick = e => { if (e.target.dataset.v) { ui.metric = e.target.dataset.v; saveUi(); renderChart(); } };
$('ch-range').onclick = e => { if (e.target.dataset.v) { ui.range = Number(e.target.dataset.v); saveUi(); renderChart(); } };
$('tip-use').onclick = usePlan;
$('save').onclick = addSet;
$('more').onclick = () => { historyShown += HISTORY_PAGE; renderRecord(); };
$('ed-save').onclick = saveSet;
$('ed-del').onclick = deleteSet;
$('ex-add').onclick = () => openEx(null);
$('ex-save').onclick = saveEx;
$('ex-del').onclick = deleteEx;
$('export').onclick = exportData;
$('import').onclick = () => $('import-file').click();
$('import-file').onchange = importData;
for (const b of document.querySelectorAll('.cancel')) b.onclick = () => b.closest('dialog').close();

// 日付が変わってから開き直したら表示を更新する
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || shownDay === today()) return;
  shownDay = today();
  if (!document.querySelector('dialog[open]')) show(ui.tab);
});
// 別のタブで変更されたら読み直す(古い内容で上書きしないように)
addEventListener('storage', e => { if (e.key === DATA_KEY) { data = loadData(); show(ui.tab); } });

show('record');
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
