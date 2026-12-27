'use strict';
// 計算だけを行う部分(画面には触らない)
const Logic = (() => {
  const STEP = 2.5; // 重量の1刻み(kg)
  const round = (n, d = 2) => Number(n.toFixed(d));

  // 記録を日ごとにまとめる(古い順)。同じ日の記録が「1回分」
  function sessions(sets, exId) {
    const days = new Map();
    for (const s of sets) {
      if (s.ex !== exId) continue;
      if (!days.has(s.date)) days.set(s.date, []);
      days.get(s.date).push(s);
    }
    return [...days].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, list]) => {
      const top = Math.max(...list.map(s => s.w));
      return {
        date, sets: list, top,
        topReps: list.filter(s => s.w === top).map(s => s.r), // 一番重い重量で行ったセットの回数
        orm: Math.max(...list.map(s => oneRm(s.w, s.r))),
      };
    });
  }

  const oneRm = (w, r) => w * (1 + r / 30);

  // 次回のおすすめ。記録がなければ null
  function recommend(ex, sets, today) {
    const all = sessions(sets, ex.id);
    if (!all.length) return null;
    const last = all[all.length - 1];
    // 今日のトレーニングの途中なら、前回までの記録で決める(1セットごとに変わらないように)
    const during = last.date === today && last.topReps.length < ex.sets;
    const base = during && all.length > 1 ? all.slice(0, -1) : all;
    return { during, ...decide(ex, base[base.length - 1], base[base.length - 2]) };
  }

  function decide(ex, last, prev) {
    const { min, max, sets } = ex;
    const w = last.top;
    const fill = r => Array(sets).fill(r);
    const missed = s => s.topReps.some(r => r < min);

    if (last.topReps.filter(r => r >= max).length >= sets) {
      return { rule: 'up', w: round(w + STEP), reps: fill(min), why: `全セット${max}回達成。重量を${STEP}kg上げます` };
    }
    if (missed(last)) {
      if (prev && prev.top === w && missed(prev) && w > 0) {
        const down = Math.min(Math.round(w * 0.9 / STEP) * STEP, Math.max(0, w - STEP));
        return { rule: 'down', w: round(down), reps: fill(min), why: `2回続けて${min}回未満。重量を約10%下げます` };
      }
      return { rule: 'keep', w, reps: fill(min), why: `${min}回未満のセットあり。同じ重量で${min}回が目標` };
    }
    // 足りないセットは下限回数で補う
    const reps = fill(min).map((r, i) => (i < last.topReps.length ? Math.min(last.topReps[i] + 1, max) : r));
    const why = last.topReps.length < sets
      ? `前回は${last.topReps.length}セット。同じ重量で${sets}セットが目標`
      : `同じ重量で各セット+1回が目標(上限${max}回)`;
    return { rule: 'plus', w, reps, why };
  }

  // グラフ用の点。months が 0 なら全期間
  function series(sets, exId, metric, months, today) {
    let from = '';
    if (months) {
      const [y, m, d] = today.split('-').map(Number);
      const lastDay = new Date(y, m - months, 0).getDate(); // 3/31の1か月前は2/28(29)にする
      from = dateStr(new Date(y, m - 1 - months, Math.min(d, lastDay)));
    }
    return sessions(sets, exId).filter(s => s.date >= from)
      .map(s => ({ date: s.date, v: round(metric === 'orm' ? s.orm : s.top, metric === 'orm' ? 1 : 2) }));
  }

  function dateStr(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // データの形が正しいか調べる。おかしければエラー
  function check(data) {
    const bad = () => { throw new Error('このアプリのデータではないか、壊れています'); };
    const int = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
    const okId = id => typeof id === 'string' && id !== '';
    if (!data || data.app !== 'gymrec' || data.version !== 1 || !Array.isArray(data.exercises) || !Array.isArray(data.sets)) bad();
    const exercises = data.exercises.map(e => {
      if (!e || !okId(e.id) || typeof e.name !== 'string' || !e.name.trim()
        || !int(e.min, 1, 100) || !int(e.max, e.min, 100) || !int(e.sets, 1, 20)) bad();
      return { id: e.id, name: e.name, min: e.min, max: e.max, sets: e.sets };
    });
    const exIds = new Set(exercises.map(e => e.id));
    const sets = data.sets.map(s => {
      if (!s || !okId(s.id) || !exIds.has(s.ex) || !validDate(s.date)
        || typeof s.w !== 'number' || !(s.w >= 0 && s.w <= 999) || !int(s.r, 1, 999)) bad();
      return { id: s.id, ex: s.ex, date: s.date, w: s.w, r: s.r };
    });
    if (exIds.size !== exercises.length || new Set(sets.map(s => s.id)).size !== sets.length) bad();
    return { app: 'gymrec', version: 1, exercises, sets };
  }

  function validDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number);
    return dateStr(new Date(y, m - 1, d)) === s;
  }

  return { STEP, round, sessions, oneRm, recommend, series, dateStr, check, validDate };
})();
if (typeof module !== 'undefined') module.exports = Logic;
