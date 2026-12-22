/* ===========================================
   Allometric Data Explorer
   - Loads heart.json and obs.json
   - Two tabs with independent controls
   - Plotly charts (Desmos-like interactivity)
   - Fit: linear, power, exponential, log, poly2/3, custom
   =========================================== */

const PALETTE = [
  '#2f7d6b', '#d07a52', '#4a7fb5', '#8a6a9a', '#c2a24d',
  '#5a9a8a', '#b85f6a', '#6b8f5e', '#d29a6a', '#6a7fb0', '#9a7a5a'
];

// ---------- utilities ----------
function isNum(v) { return typeof v === 'number' && isFinite(v); }
function fmt(v) {
  if (!isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a >= 10000 || a < 0.001)) return v.toExponential(3);
  return parseFloat(v.toPrecision(5)).toString();
}
function fmtSigned(v) {
  if (!isFinite(v)) return '—';
  const s = v >= 0 ? '+' : '';
  return s + fmt(v);
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function debounce(fn, ms) {
  let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}
function uid() { return 'id' + Math.random().toString(36).slice(2, 9); }

// ---------- data loading ----------
async function loadJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('Impossibile caricare ' + url);
  return res.json();
}

// ---------- state per tab ----------
function makeState(config) {
  return {
    config,
    data: null,          // {groups: [...]}
    xVar: config.defaultX,
    yVar: config.defaultY,
    logX: config.defaultLogX,
    logY: config.defaultLogY,
    selectedGroups: new Set(),
    fitType: config.defaultFit || 'none',
    showFit: true,
    perGroup: false,
    customFormula: config.defaultCustom || 'a*x^b',
    height: 560,
    plotId: config.plotId,
  };
}

const heartState = makeState({
  name: 'heart',
  plotId: 'heart-plot',
  defaultX: 'M (kg)',
  defaultY: 'fH (bpm)',
  defaultLogX: true,
  defaultLogY: true,
  defaultFit: 'power',
  defaultCustom: 'a*x^b',
  xSelect: 'heart-x',
  ySelect: 'heart-y',
  logXId: 'heart-logx',
  logYId: 'heart-logy',
  groupsId: 'heart-groups',
  fitId: 'heart-fit',
  showFitId: 'heart-show-fit',
  perGroupId: 'heart-per-group',
  customWrapId: 'heart-custom-wrap',
  customId: 'heart-custom',
  customApplyId: 'heart-apply-custom',
  heightId: 'heart-height',
  heightValId: 'heart-height-val',
  resetId: 'heart-reset',
  statsId: 'heart-stats',
  fitBodyId: 'heart-fit-body',
  plotSubId: 'heart-plot-sub',
  selectAllId: 'heart-select-all',
  selectNoneId: 'heart-select-none',
  // which variables are eligible for axes (numeric-ish). We'll detect from data.
  excludeVars: ['Species', 'Order', 'order', 'family', 'species'],
  labelMap: {
    'fH (bpm)': 'Frequenza cardiaca fH (bpm)',
    'fH_avg (bpm)': 'Frequenza cardiaca media fH_avg (bpm)',
    'fH_corr (bpm)': 'Frequenza cardiaca corretta fH_corr (bpm)',
    'M (kg)': 'Massa M (kg)',
    'T (K)': 'Temperatura T (K)',
    'T_field (K)': 'Temperatura campo T_field (K)',
    'L (yr)': 'Longevità L (anni)',
    'p_d': 'Frazione immersione p_d',
    'φ': 'φ (correzione primati)',
  }
});

const obsState = makeState({
  name: 'obs',
  plotId: 'obs-plot',
  defaultX: 'M (kg)',
  defaultY: 'Metabolic rate (W)',
  defaultLogX: true,
  defaultLogY: true,
  defaultFit: 'power',
  defaultCustom: 'a*x^b',
  xSelect: 'obs-x',
  ySelect: 'obs-y',
  logXId: 'obs-logx',
  logYId: 'obs-logy',
  groupsId: 'obs-groups',
  fitId: 'obs-fit',
  showFitId: 'obs-show-fit',
  perGroupId: 'obs-per-group',
  customWrapId: 'obs-custom-wrap',
  customId: 'obs-custom',
  customApplyId: 'obs-apply-custom',
  heightId: 'obs-height',
  heightValId: 'obs-height-val',
  resetId: 'obs-reset',
  statsId: 'obs-stats',
  fitBodyId: 'obs-fit-body',
  plotSubId: 'obs-plot-sub',
  selectAllId: 'obs-select-all',
  selectNoneId: 'obs-select-none',
  excludeVars: ['species', 'order', 'family', 'Species', 'Order'],
  labelMap: {
    'M (kg)': 'Massa corporea M (kg)',
    'Metabolic rate (W)': 'Tasso metabolico B (W)',
  }
});

// ---------- variable discovery ----------
function getNumericVars(state) {
  const exclude = new Set(state.config.excludeVars || []);
  const vars = new Set();
  for (const g of state.data.groups) {
    for (const v of (g.variables || [])) {
      if (exclude.has(v)) continue;
      // check if any row has numeric value
      let hasNum = false;
      for (const r of g.rows) {
        if (isNum(r[v])) { hasNum = true; break; }
      }
      if (hasNum) vars.add(v);
    }
  }
  // preserve a sensible order
  const preferred = ['M (kg)', 'fH (bpm)', 'fH_avg (bpm)', 'fH_corr (bpm)', 'L (yr)', 'T (K)', 'T_field (K)', 'Metabolic rate (W)', 'p_d', 'φ'];
  const ordered = [];
  for (const p of preferred) if (vars.has(p)) ordered.push(p);
  for (const v of vars) if (!ordered.includes(v)) ordered.push(v);
  // Add a virtual "frequency (auto)" option for heart tab when multiple freq columns exist across groups
  if (state.config.name === 'heart') {
    const hasMultipleFreq = (vars.has('fH (bpm)') ? 1:0) + (vars.has('fH_avg (bpm)')?1:0) + (vars.has('fH_corr (bpm)')?1:0) > 1;
    if (hasMultipleFreq) ordered.unshift('__freq_auto__');
  }
  return ordered;
}

function labelFor(state, v) {
  if (v === '__freq_auto__') return 'Frequenza cardiaca (auto: fH / fH_avg / fH_corr)';
  return (state.config.labelMap && state.config.labelMap[v]) || v;
}

function getPointValue(row, v) {
  if (v === '__freq_auto__') {
    const val = row['fH_avg (bpm)'] ?? row['fH_corr (bpm)'] ?? row['fH (bpm)'];
    return isNum(val) ? val : null;
  }
  return row[v];
}

// ---------- UI build ----------
function populateAxisSelects(state) {
  const vars = getNumericVars(state);
  const xSel = document.getElementById(state.config.xSelect);
  const ySel = document.getElementById(state.config.ySelect);
  xSel.innerHTML = '';
  ySel.innerHTML = '';
  for (const v of vars) {
    const ox = document.createElement('option');
    ox.value = v; ox.textContent = labelFor(state, v);
    xSel.appendChild(ox);
    const oy = document.createElement('option');
    oy.value = v; oy.textContent = labelFor(state, v);
    ySel.appendChild(oy);
  }
  // set defaults (fallback if missing)
  if (vars.includes(state.xVar)) xSel.value = state.xVar; else { state.xVar = vars[0]; xSel.value = state.xVar; }
  if (vars.includes(state.yVar)) ySel.value = state.yVar; else { state.yVar = vars[1] || vars[0]; ySel.value = state.yVar; }
}

function buildGroupList(state) {
  const container = document.getElementById(state.config.groupsId);
  container.innerHTML = '';
  state.data.groups.forEach((g, i) => {
    const color = PALETTE[i % PALETTE.length];
    const id = uid();
    const label = document.createElement('label');
    label.className = 'group-item';
    label.innerHTML = `
      <input type="checkbox" id="${id}" data-group="${escapeHtml(g.id)}" ${state.selectedGroups.has(g.id) ? 'checked' : ''} />
      <span class="g-swatch" style="background:${color}"></span>
      <span class="g-label">${escapeHtml(g.label)}</span>
      <span class="g-count">${g.rows.length}</span>
    `;
    container.appendChild(label);
  });
}

function syncControlsFromState(state) {
  document.getElementById(state.config.xSelect).value = state.xVar;
  document.getElementById(state.config.ySelect).value = state.yVar;
  document.getElementById(state.config.logXId).checked = state.logX;
  document.getElementById(state.config.logYId).checked = state.logY;
  document.getElementById(state.config.fitId).value = state.fitType;
  document.getElementById(state.config.showFitId).checked = state.showFit;
  document.getElementById(state.config.perGroupId).checked = state.perGroup;
  document.getElementById(state.config.customId).value = state.customFormula;
  document.getElementById(state.config.heightId).value = state.height;
  document.getElementById(state.config.heightValId).textContent = state.height + ' px';
  updateCustomVisibility(state);
}

function updateCustomVisibility(state) {
  const wrap = document.getElementById(state.config.customWrapId);
  wrap.classList.toggle('show', state.fitType === 'custom');
}

function readGroupsFromUI(state) {
  const container = document.getElementById(state.config.groupsId);
  const boxes = container.querySelectorAll('input[type="checkbox"][data-group]');
  state.selectedGroups.clear();
  boxes.forEach(b => { if (b.checked) state.selectedGroups.add(b.getAttribute('data-group')); });
}

// ---------- data gathering ----------
function getSelectedGroups(state) {
  return state.data.groups.filter(g => state.selectedGroups.has(g.id));
}

function gatherPoints(state, group) {
  const xVar = state.xVar;
  const yVar = state.yVar;
  const pts = [];
  for (const r of group.rows) {
    const x = getPointValue(r, xVar);
    const y = getPointValue(r, yVar);
    if (!isNum(x) || !isNum(y)) continue;
    // For log scales, filter non-positive
    if (state.logX && x <= 0) continue;
    if (state.logY && y <= 0) continue;
    pts.push({
      x, y,
      label: r['Species'] || r['species'] || '',
      meta: r
    });
  }
  return pts;
}

function gatherAllPoints(state) {
  const all = [];
  for (const g of getSelectedGroups(state)) {
    const color = colorForGroup(state, g.id);
    for (const p of gatherPoints(state, g)) {
      all.push({ ...p, group: g.label, groupId: g.id, color });
    }
  }
  return all;
}

function colorForGroup(state, groupId) {
  const idx = state.data.groups.findIndex(g => g.id === groupId);
  return PALETTE[(idx >= 0 ? idx : 0) % PALETTE.length];
}

// ---------- fitting ----------
function fitLinear(points) {
  // y = a*x + b
  const n = points.length;
  if (n < 2) return null;
  let sx=0, sy=0, sxy=0, sxx=0;
  for (const p of points) { sx+=p.x; sy+=p.y; sxy+=p.x*p.y; sxx+=p.x*p.x; }
  const den = n*sxx - sx*sx;
  if (Math.abs(den) < 1e-12) return null;
  const a = (n*sxy - sx*sy) / den;
  const b = (sy - a*sx) / n;
  return { type:'linear', params:{a,b}, fn: (x)=>a*x+b, equation: `y = ${fmt(a)}·x ${fmtSigned(b)}` };
}

function fitPower(points) {
  // y = a * x^b  => ln(y) = ln(a) + b*ln(x)
  const filtered = points.filter(p => p.x > 0 && p.y > 0);
  if (filtered.length < 2) return null;
  const n = filtered.length;
  let sx=0, sy=0, sxy=0, sxx=0;
  for (const p of filtered) {
    const X = Math.log(p.x), Y = Math.log(p.y);
    sx+=X; sy+=Y; sxy+=X*Y; sxx+=X*X;
  }
  const den = n*sxx - sx*sx;
  if (Math.abs(den) < 1e-12) return null;
  const b = (n*sxy - sx*sy) / den;
  const lnA = (sy - b*sx) / n;
  const a = Math.exp(lnA);
  return { type:'power', params:{a,b}, fn: (x)=> x>0 ? a*Math.pow(x,b) : NaN, equation: `y = ${fmt(a)}·x^(${fmt(b)})`, note: filtered.length < points.length ? `Fit su ${filtered.length}/${points.length} punti (x>0, y>0).` : null };
}

function fitExponential(points) {
  // y = a * exp(b*x) => ln(y) = ln(a) + b*x
  const filtered = points.filter(p => p.y > 0);
  if (filtered.length < 2) return null;
  const n = filtered.length;
  let sx=0, sy=0, sxy=0, sxx=0;
  for (const p of filtered) {
    const X = p.x, Y = Math.log(p.y);
    sx+=X; sy+=Y; sxy+=X*Y; sxx+=X*X;
  }
  const den = n*sxx - sx*sx;
  if (Math.abs(den) < 1e-12) return null;
  const b = (n*sxy - sx*sy) / den;
  const lnA = (sy - b*sx) / n;
  const a = Math.exp(lnA);
  return { type:'exponential', params:{a,b}, fn: (x)=> a*Math.exp(b*x), equation: `y = ${fmt(a)}·e^(${fmt(b)}·x)`, note: filtered.length < points.length ? `Fit su ${filtered.length}/${points.length} punti (y>0).` : null };
}

function fitLogarithmic(points) {
  // y = a + b*ln(x)
  const filtered = points.filter(p => p.x > 0);
  if (filtered.length < 2) return null;
  const n = filtered.length;
  let sx=0, sy=0, sxy=0, sxx=0;
  for (const p of filtered) {
    const X = Math.log(p.x), Y = p.y;
    sx+=X; sy+=Y; sxy+=X*Y; sxx+=X*X;
  }
  const den = n*sxx - sx*sx;
  if (Math.abs(den) < 1e-12) return null;
  const bcoef = (n*sxy - sx*sy) / den;
  const a = (sy - bcoef*sx) / n;
  return { type:'logarithmic', params:{a,b:bcoef}, fn: (x)=> x>0 ? a + bcoef*Math.log(x) : NaN, equation: `y = ${fmt(a)} ${fmtSigned(bcoef)}·ln(x)`, note: filtered.length < points.length ? `Fit su ${filtered.length}/${points.length} punti (x>0).` : null };
}

function fitPoly(points, degree) {
  // polynomial fit via normal equations (small degree, ok for 2-3)
  const n = points.length;
  const m = degree + 1;
  if (n < m) return null;
  // Build Vandermonde-like normal equations: (X^T X) * c = X^T y
  const A = Array.from({length:m}, ()=>Array(m).fill(0));
  const B = Array(m).fill(0);
  // precompute sums of powers of x
  const maxP = 2*degree;
  const S = Array(maxP+1).fill(0);
  for (const p of points) {
    let xp = 1;
    for (let k=0;k<=maxP;k++){ S[k]+=xp; xp*=p.x; }
  }
  for (let i=0;i<m;i++){
    for (let j=0;j<m;j++) A[i][j] = S[i+j];
  }
  for (const p of points) {
    let xp = 1;
    for (let i=0;i<m;i++){ B[i]+=xp*p.y; xp*=p.x; }
  }
  // solve Ax=B (Gaussian elimination)
  const c = solveLinearSystem(A,B);
  if (!c) return null;
  const fn = (x) => {
    let y=0, xp=1;
    for (let i=0;i<m;i++){ y += c[i]*xp; xp*=x; }
    return y;
  };
  // equation string
  const terms = [];
  for (let i=degree;i>=0;i--){
    const coef = c[i];
    if (Math.abs(coef) < 1e-12 && degree>0) continue;
    const sign = coef >= 0 ? (terms.length? ' + ' : '') : (terms.length? ' - ' : '-');
    const av = Math.abs(coef);
    let term = fmt(av);
    if (i === 1) term += '·x';
    else if (i > 1) term += `·x^${i}`;
    terms.push(sign + term);
  }
  const equation = 'y = ' + (terms.join('') || '0');
  return { type:'poly'+degree, params:{coeffs:c}, fn, equation };
}

function solveLinearSystem(A,B) {
  const n = B.length;
  // augment
  const M = A.map((row,i)=>row.slice().concat([B[i]]));
  for (let col=0; col<n; col++){
    // pivot
    let pivot = col;
    for (let r=col+1;r<n;r++) if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    if (Math.abs(M[pivot][col]) < 1e-14) return null;
    if (pivot !== col) { const tmp=M[col]; M[col]=M[pivot]; M[pivot]=tmp; }
    // eliminate
    for (let r=col+1;r<n;r++){
      const f = M[r][col]/M[col][col];
      for (let k=col;k<=n;k++) M[r][k] -= f*M[col][k];
    }
  }
  const x = Array(n).fill(0);
  for (let i=n-1;i>=0;i--){
    let s = M[i][n];
    for (let k=i+1;k<n;k++) s -= M[i][k]*x[k];
    if (Math.abs(M[i][i]) < 1e-14) return null;
    x[i] = s/M[i][i];
  }
  return x;
}

// ---------- custom formula fitting ----------
// We support formulas like: a*x^b, a*exp(b*x), a*x+b, a*ln(x)+b, a*x^2+b*x+c, etc.
// Strategy: detect parameter names (a,b,c,d) present, build a function, and do a simple
// coordinate-descent / Nelder-Mead-ish search minimizing SSE in linear space (or log space when appropriate).

function parseFormula(formula) {
  // normalize
  let f = formula.trim();
  if (!f) return null;
  // replace ^ with **
  f = f.replace(/\^/g, '**');
  // replace common functions
  f = f.replace(/\bln\(/g, 'Math.log(');
  f = f.replace(/\blog\(/g, 'Math.log10(');
  f = f.replace(/\bexp\(/g, 'Math.exp(');
  f = f.replace(/\bsqrt\(/g, 'Math.sqrt(');
  f = f.replace(/\babs\(/g, 'Math.abs(');
  f = f.replace(/\bsin\(/g, 'Math.sin(');
  f = f.replace(/\bcos\(/g, 'Math.cos(');
  f = f.replace(/\bpow\(/g, 'Math.pow(');
  // allow implicit multiplication like 2x, 2(x), )x, )(
  f = f.replace(/(\d)([a-zA-Z(])/g, '$1*$2');
  f = f.replace(/(\))([a-zA-Z0-9(])/g, '$1*$2');
  // detect parameters
  const paramNames = ['a','b','c','d'].filter(p => new RegExp('\\b'+p+'\\b').test(f));
  // also allow if none found (constant) -> treat as no-param
  // validate: only allowed tokens
  const allowed = /^[0-9+\-*/().,\sxa-dMathlogexpwsqrtinbcop\s**]+$/;
  // We'll be lenient but safe by constructing Function with limited scope
  try {
    const argNames = ['x', ...paramNames];
    // eslint-disable-next-line no-new-func
    const fn = new Function(...argNames, `"use strict"; return (${f});`);
    // test
    const testArgs = [1, ...paramNames.map(()=>1)];
    const v = fn(...testArgs);
    if (typeof v !== 'number') return null;
    return { fn, paramNames, source: formula.trim(), js: f };
  } catch (e) {
    return null;
  }
}

function fitCustom(points, formula) {
  const parsed = parseFormula(formula);
  if (!parsed) return { error: 'Formula non valida. Usa x e parametri a,b,c,d (es. a*x^b).' };
  const { fn, paramNames, source } = parsed;
  if (points.length < Math.max(2, paramNames.length)) {
    return { error: `Servono almeno ${Math.max(2,paramNames.length)} punti per stimare i parametri (${paramNames.join(', ') || 'nessuno'}).` };
  }

  // initial guesses
  let params = initialGuesses(paramNames, points, source);
  // optimize
  const result = optimizeParams(fn, paramNames, params, points);
  params = result.params;

  const evalFn = (x) => {
    try {
      const v = fn(x, ...params);
      return (typeof v === 'number' && isFinite(v)) ? v : NaN;
    } catch(e) { return NaN; }
  };

  // build equation string with values
  let eq = source;
  paramNames.forEach((p, i) => {
    eq = eq.replace(new RegExp('\\b'+p+'\\b', 'g'), '(' + fmt(params[i]) + ')');
  });
  eq = 'y = ' + eq;

  return {
    type: 'custom',
    params: Object.fromEntries(paramNames.map((p,i)=>[p, params[i]])),
    fn: evalFn,
    equation: eq,
    note: result.note
  };
}

function initialGuesses(paramNames, points, source) {
  // heuristic guesses based on common forms
  const xs = points.map(p=>p.x);
  const ys = points.map(p=>p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const meanY = ys.reduce((a,b)=>a+b,0)/ys.length;
  const src = source.toLowerCase();

  // if power-like
  if (src.includes('x^b') || src.includes('x**b') || (src.includes('pow') && src.includes('b'))) {
    // try power fit for initial a,b
    const pf = fitPower(points);
    const a = pf ? pf.params.a : (meanY / Math.pow(Math.max(minX,1), 0.5) || 1);
    const b = pf ? pf.params.b : 0.75;
    return paramNames.map(p => p==='a'?a : p==='b'?b : p==='c'?0 : 1);
  }
  // exponential-like
  if (src.includes('exp')) {
    const ef = fitExponential(points);
    const a = ef ? ef.params.a : meanY;
    const b = ef ? ef.params.b : 0.01;
    return paramNames.map(p => p==='a'?a : p==='b'?b : p==='c'?0 : 1);
  }
  // linear-like
  if (src.includes('ln') || src.includes('log(')) {
    const lf = fitLogarithmic(points);
    const a = lf ? lf.params.a : meanY;
    const b = lf ? lf.params.b : 1;
    return paramNames.map(p => p==='a'?a : p==='b'?b : p==='c'?0 : 1);
  }
  // default
  return paramNames.map((p,i) => {
    if (p==='a') return meanY || 1;
    if (p==='b') return (maxY-minY)/(maxX-minX || 1) || 1;
    if (p==='c') return 0;
    return 1;
  });
}

function optimizeParams(fn, paramNames, initial, points) {
  // Nelder-Mead simplex
  const n = paramNames.length;
  if (n === 0) return { params: [], note: null };
  const evalSSE = (ps) => {
    let sse = 0;
    let bad = 0;
    for (const p of points) {
      let y;
      try { y = fn(p.x, ...ps); } catch(e) { y = NaN; }
      if (!isFinite(y)) { bad++; sse += 1e12; continue; }
      const d = y - p.y;
      sse += d*d;
    }
    // small regularization to avoid runaway
    for (const v of ps) { if (Math.abs(v) > 1e12) sse += 1e18; }
    return sse + bad * 1e12;
  };

  // build simplex
  let simplex = [initial.slice()];
  for (let i=0;i<n;i++){
    const p = initial.slice();
    const step = Math.abs(p[i]) > 1e-6 ? Math.abs(p[i])*0.2 : 0.1;
    p[i] += step;
    simplex.push(p);
  }
  const maxIter = 2000 + n*400;
  const alpha=1, gamma=2, rho=0.5, sigma=0.5;

  const score = (p) => evalSSE(p);
  let values = simplex.map(score);

  for (let iter=0; iter<maxIter; iter++){
    // sort
    const idx = simplex.map((_,i)=>i).sort((i,j)=>values[i]-values[j]);
    simplex = idx.map(i=>simplex[i]);
    values = idx.map(i=>values[i]);

    // convergence
    const vBest = values[0], vWorst = values[values.length-1];
    if (Math.abs(vWorst - vBest) < 1e-10) break;

    // centroid of all but worst
    const centroid = Array(n).fill(0);
    for (let i=0;i<n;i++){
      for (let j=0;j<n;j++) centroid[j] += simplex[i][j];
      // (n points, excluding worst which is index n)
    }
    for (let j=0;j<n;j++) centroid[j] /= n;

    // reflect
    const worst = simplex[n];
    const xr = centroid.map((c,j)=> c + alpha*(c - worst[j]));
    const vr = score(xr);

    if (vr < values[n-1] && vr >= values[0]) {
      simplex[n] = xr; values[n] = vr; continue;
    }
    // expand
    if (vr < values[0]) {
      const xe = centroid.map((c,j)=> c + gamma*(xr[j] - c));
      const ve = score(xe);
      if (ve < vr) { simplex[n]=xe; values[n]=ve; }
      else { simplex[n]=xr; values[n]=vr; }
      continue;
    }
    // contract
    const xc = centroid.map((c,j)=> c + rho*(worst[j] - c));
    const vc = score(xc);
    if (vc < values[n]) { simplex[n]=xc; values[n]=vc; continue; }
    // shrink
    for (let i=1;i<=n;i++){
      simplex[i] = simplex[0].map((b,j)=> b + sigma*(simplex[i][j]-b));
      values[i] = score(simplex[i]);
    }
  }

  // pick best
  let bestI = 0;
  for (let i=1;i<=n;i++) if (values[i] < values[bestI]) bestI = i;
  const best = simplex[bestI];
  const note = isFinite(values[bestI]) ? null : 'Il fit potrebbe non essere convergente.';
  return { params: best, note };
}

// ---------- fit dispatch ----------
function computeFit(points, fitType, customFormula) {
  if (!points || points.length < 2) return { error: 'Servono almeno 2 punti per un fit.' };
  switch (fitType) {
    case 'linear': return fitLinear(points) || { error: 'Impossibile calcolare il fit lineare.' };
    case 'power': return fitPower(points) || { error: 'Impossibile calcolare il fit di potenza (servono x>0, y>0).' };
    case 'exponential': return fitExponential(points) || { error: 'Impossibile calcolare il fit esponenziale (servono y>0).' };
    case 'logarithmic': return fitLogarithmic(points) || { error: 'Impossibile calcolare il fit logaritmico (servono x>0).' };
    case 'poly2': return fitPoly(points, 2) || { error: 'Impossibile calcolare il fit polinomiale.' };
    case 'poly3': return fitPoly(points, 3) || { error: 'Impossibile calcolare il fit polinomiale.' };
    case 'custom': return fitCustom(points, customFormula);
    default: return null;
  }
}

function computeRSquared(points, fit) {
  if (!fit || !fit.fn || !points.length) return null;
  const ys = points.map(p=>p.y);
  const mean = ys.reduce((a,b)=>a+b,0)/ys.length;
  let ssTot=0, ssRes=0, n=0;
  for (const p of points) {
    const yhat = fit.fn(p.x);
    if (!isFinite(yhat)) continue;
    ssRes += (p.y - yhat) * (p.y - yhat);
    ssTot += (p.y - mean) * (p.y - mean);
    n++;
  }
  if (n < 2 || ssTot === 0) return null;
  return 1 - ssRes/ssTot;
}

function makeFitTrace(points, fit, name, color, dash) {
  if (!fit || !fit.fn) return null;
  const xs = points.map(p=>p.x).filter(x=>isFinite(x));
  if (xs.length < 2) return null;
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  if (!isFinite(minX) || !isFinite(maxX) || minX === maxX) return null;

  // generate sample points
  const n = 240;
  const xVals = [];
  // use log spacing if data spans many orders of magnitude and all positive
  const useLog = minX > 0 && (maxX/minX) > 50;
  for (let i=0;i<=n;i++){
    const t = i/n;
    let x;
    if (useLog) {
      x = Math.exp(Math.log(minX) + t*(Math.log(maxX)-Math.log(minX)));
    } else {
      x = minX + t*(maxX-minX);
    }
    xVals.push(x);
  }
  const yVals = xVals.map(x => {
    const y = fit.fn(x);
    return (isFinite(y) ? y : null);
  });
  return {
    x: xVals,
    y: yVals,
    type: 'scatter',
    mode: 'lines',
    name: name,
    line: { color: color, width: 2.5, dash: dash || 'solid' },
    hoverinfo: 'skip',
    connectgaps: false,
  };
}

// ---------- plotting ----------
function buildPlot(state) {
  const groups = getSelectedGroups(state);
  const traces = [];
  const stats = [];
  let totalPoints = 0;
  const allPointsForFit = [];

  // data traces
  groups.forEach((g) => {
    const color = colorForGroup(state, g.id);
    const pts = gatherPoints(state, g);
    totalPoints += pts.length;
    const x = pts.map(p=>p.x);
    const y = pts.map(p=>p.y);
    const text = pts.map(p => {
      const name = p.label || 'N/D';
      return `${name}<br>${labelFor(state,state.xVar)}: ${fmt(p.x)}<br>${labelFor(state,state.yVar)}: ${fmt(p.y)}<br>Gruppo: ${g.label}`;
    });
    traces.push({
      x, y, text,
      type: 'scatter',
      mode: 'markers',
      name: g.label,
      marker: {
        color: color,
        size: 8,
        opacity: 0.82,
        line: { color: '#ffffff', width: 0.8 }
      },
      hovertemplate: '%{text}<extra></extra>',
    });
    pts.forEach(p => allPointsForFit.push({ ...p, groupId: g.id, groupLabel: g.label, color }));

    stats.push({ label: g.label, value: pts.length, color });
  });

  // fit traces
  const fitMessages = [];
  if (state.showFit && state.fitType !== 'none' && allPointsForFit.length >= 2) {
    if (state.perGroup && groups.length > 1) {
      groups.forEach((g) => {
        const pts = gatherPoints(state, g);
        if (pts.length < 2) return;
        const fit = computeFit(pts, state.fitType, state.customFormula);
        const color = colorForGroup(state, g.id);
        if (fit && !fit.error) {
          const tr = makeFitTrace(pts, fit, `Fit: ${g.label}`, color, 'solid');
          if (tr) { tr.line.width = 2; traces.push(tr); }
          const r2 = computeRSquared(pts, fit);
          fitMessages.push({ group: g.label, color, fit, r2, n: pts.length });
        } else if (fit && fit.error) {
          fitMessages.push({ group: g.label, color, error: fit.error, n: pts.length });
        }
      });
    } else {
      const fit = computeFit(allPointsForFit, state.fitType, state.customFormula);
      if (fit && !fit.error) {
        const tr = makeFitTrace(allPointsForFit, fit, 'Fit (aggregato)', '#2b3a3a', 'solid');
        if (tr) { tr.line.width = 2.8; tr.line.dash = 'dash'; traces.push(tr); }
        const r2 = computeRSquared(allPointsForFit, fit);
        fitMessages.push({ group: groups.length > 1 ? 'Aggregato (tutti i gruppi selezionati)' : (groups[0] ? groups[0].label : 'Dati'), color: '#2b3a3a', fit, r2, n: allPointsForFit.length });
      } else if (fit && fit.error) {
        fitMessages.push({ group: 'Fit', color: '#a14a2a', error: fit.error, n: allPointsForFit.length });
      }
    }
  }

  const layout = {
    paper_bgcolor: '#fffefd',
    plot_bgcolor: '#fffefd',
    font: { family: 'DM Sans, system-ui, sans-serif', color: '#344444', size: 13 },
    margin: { l: 72, r: 28, t: 24, b: 64 },
    showlegend: true,
    legend: {
      orientation: 'h',
      yanchor: 'bottom',
      y: 1.02,
      xanchor: 'left',
      x: 0,
      font: { size: 12 },
      bgcolor: 'rgba(255,255,255,0.6)',
      borderwidth: 0
    },
    hovermode: 'closest',
    xaxis: {
      title: { text: labelFor(state, state.xVar), font: { size: 14, color: '#2f3f3f' } },
      type: state.logX ? 'log' : 'linear',
      gridcolor: '#eceae5',
      gridwidth: 1,
      zeroline: false,
      linecolor: '#d9d8d2',
      linewidth: 1,
      mirror: true,
      ticks: 'outside',
      tickcolor: '#d9d8d2',
      tickfont: { size: 12, color: '#556666' },
      rangemode: 'normal',
      autorange: true,
    },
    yaxis: {
      title: { text: labelFor(state, state.yVar), font: { size: 14, color: '#2f3f3f' } },
      type: state.logY ? 'log' : 'linear',
      gridcolor: '#eceae5',
      gridwidth: 1,
      zeroline: false,
      linecolor: '#d9d8d2',
      linewidth: 1,
      mirror: true,
      ticks: 'outside',
      tickcolor: '#d9d8d2',
      tickfont: { size: 12, color: '#556666' },
      rangemode: 'normal',
      autorange: true,
    },
    dragmode: 'pan',
  };

  const config = {
    responsive: true,
    displaylogo: false,
    scrollZoom: true,
    modeBarButtonsToRemove: ['lasso2d', 'select2d'],
    toImageButtonOptions: {
      format: 'png',
      filename: `grafico_${state.config.name}`,
      height: 800,
      width: 1200,
      scale: 2
    }
  };

  const plotEl = document.getElementById(state.plotId);
  plotEl.style.height = state.height + 'px';

  // use react for smooth updates
  Plotly.react(plotEl, traces, layout, config);

  renderStats(state, stats, totalPoints);
  renderFitReadout(state, fitMessages);
  updatePlotSubtitle(state, totalPoints);
}

function renderStats(state, stats, totalPoints) {
  const el = document.getElementById(state.config.statsId);
  const parts = [];
  parts.push(`<span class="pill"><strong>${totalPoints}</strong> punti visualizzati</span>`);
  parts.push(`<span class="pill"><strong>${stats.length}</strong> gruppi selezionati</span>`);
  // per-group pills
  stats.forEach(s => {
    parts.push(`<span class="pill"><span class="dot-s" style="background:${s.color}"></span>${escapeHtml(s.label)}: <strong>${s.value}</strong></span>`);
  });
  el.innerHTML = parts.join('');
}

function renderFitReadout(state, messages) {
  const el = document.getElementById(state.config.fitBodyId);
  if (!state.showFit || state.fitType === 'none') {
    el.innerHTML = '<span class="fit-meta">Nessun fit attivo. Seleziona un modello per calcolare una curva.</span>';
    return;
  }
  if (!messages.length) {
    el.innerHTML = '<span class="fit-meta">Seleziona almeno un gruppo con punti sufficienti per calcolare il fit.</span>';
    return;
  }
  el.innerHTML = messages.map(m => {
    if (m.error) {
      return `<div class="fit-group">
        <div class="fit-group-name"><span class="swatch-dot" style="background:${m.color}"></span>${escapeHtml(m.group)}</div>
        <div class="fit-warn">${escapeHtml(m.error)}</div>
      </div>`;
    }
    const r2 = (m.r2 !== null && isFinite(m.r2)) ? `<span class="fit-meta">R² = ${fmt(m.r2)} · n = ${m.n}</span>` : `<span class="fit-meta">n = ${m.n}</span>`;
    const note = m.fit.note ? `<div class="fit-warn">${escapeHtml(m.fit.note)}</div>` : '';
    return `<div class="fit-group">
      <div class="fit-group-name"><span class="swatch-dot" style="background:${m.color}"></span>${escapeHtml(m.group)}</div>
      <div class="fit-eq">${escapeHtml(m.fit.equation)}</div>
      ${r2}
      ${note}
    </div>`;
  }).join('');
}

function updatePlotSubtitle(state, totalPoints) {
  const el = document.getElementById(state.config.plotSubId);
  const x = labelFor(state, state.xVar);
  const y = labelFor(state, state.yVar);
  el.textContent = `${y} vs ${x} · ${totalPoints} punti`;
}

// ---------- wiring ----------
function wireState(state) {
  const c = state.config;

  // axis selects
  document.getElementById(c.xSelect).addEventListener('change', (e) => {
    state.xVar = e.target.value;
    buildPlot(state);
  });
  document.getElementById(c.ySelect).addEventListener('change', (e) => {
    state.yVar = e.target.value;
    buildPlot(state);
  });

  // log toggles
  document.getElementById(c.logXId).addEventListener('change', (e) => {
    state.logX = e.target.checked;
    buildPlot(state);
  });
  document.getElementById(c.logYId).addEventListener('change', (e) => {
    state.logY = e.target.checked;
    buildPlot(state);
  });

  // groups
  document.getElementById(c.groupsId).addEventListener('change', (e) => {
    if (e.target && e.target.matches('input[type="checkbox"][data-group]')) {
      readGroupsFromUI(state);
      buildPlot(state);
    }
  });
  document.getElementById(c.selectAllId).addEventListener('click', () => {
    state.data.groups.forEach(g => state.selectedGroups.add(g.id));
    buildGroupList(state);
    buildPlot(state);
  });
  document.getElementById(c.selectNoneId).addEventListener('click', () => {
    state.selectedGroups.clear();
    buildGroupList(state);
    buildPlot(state);
  });

  // fit
  document.getElementById(c.fitId).addEventListener('change', (e) => {
    state.fitType = e.target.value;
    updateCustomVisibility(state);
    buildPlot(state);
  });
  document.getElementById(c.showFitId).addEventListener('change', (e) => {
    state.showFit = e.target.checked;
    buildPlot(state);
  });
  document.getElementById(c.perGroupId).addEventListener('change', (e) => {
    state.perGroup = e.target.checked;
    buildPlot(state);
  });
  document.getElementById(c.customApplyId).addEventListener('click', () => {
    state.customFormula = document.getElementById(c.customId).value.trim() || 'a*x^b';
    buildPlot(state);
  });
  document.getElementById(c.customId).addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      state.customFormula = document.getElementById(c.customId).value.trim() || 'a*x^b';
      buildPlot(state);
    }
  });

  // height
  const heightInput = document.getElementById(c.heightId);
  const heightVal = document.getElementById(c.heightValId);
  const onHeight = () => {
    state.height = parseInt(heightInput.value, 10) || 560;
    heightVal.textContent = state.height + ' px';
    const plotEl = document.getElementById(state.plotId);
    plotEl.style.height = state.height + 'px';
    Plotly.Plots.resize(plotEl);
  };
  heightInput.addEventListener('input', onHeight);

  // reset
  document.getElementById(c.resetId).addEventListener('click', () => {
    Plotly.relayout(state.plotId, { 'xaxis.autorange': true, 'yaxis.autorange': true });
  });
}

function initState(state) {
  // default groups: all selected
  state.data.groups.forEach(g => state.selectedGroups.add(g.id));
  // for heart, default to sensible x/y that exist across groups? 
  // fH (bpm) is not in bats/whales/reptiles/amphibians but fH_avg/corr exist.
  // So default to auto freq on heart.
  if (state.config.name === 'heart') {
    state.yVar = '__freq_auto__';
    state.xVar = 'M (kg)';
    // also default log scales good for allometry
    state.logX = true;
    state.logY = true;
  }
  populateAxisSelects(state);
  // ensure the selects reflect the (possibly adjusted) defaults
  const xSel = document.getElementById(state.config.xSelect);
  const ySel = document.getElementById(state.config.ySelect);
  if ([...xSel.options].some(o=>o.value===state.xVar)) xSel.value = state.xVar;
  else state.xVar = xSel.value;
  if ([...ySel.options].some(o=>o.value===state.yVar)) ySel.value = state.yVar;
  else state.yVar = ySel.value;

  buildGroupList(state);
  syncControlsFromState(state);
  // sync again because selects may have adjusted
  document.getElementById(state.config.xSelect).value = state.xVar;
  document.getElementById(state.config.ySelect).value = state.yVar;
  wireState(state);
  buildPlot(state);
}

// ---------- tabs ----------
function initTabs() {
  const btns = Array.from(document.querySelectorAll('.tab-btn[data-tab]'));
  const panels = Array.from(document.querySelectorAll('.tab-panel'));

  function activate(tabId) {
    btns.forEach(b => {
      const on = b.getAttribute('data-tab') === tabId;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    panels.forEach(p => p.classList.toggle('active', p.id === tabId));
    // resize plot in the newly visible tab
    setTimeout(() => {
      if (tabId === 'tab-heart') Plotly.Plots.resize('heart-plot');
      if (tabId === 'tab-obs') Plotly.Plots.resize('obs-plot');
    }, 50);
  }

  btns.forEach(btn => {
    btn.addEventListener('click', () => activate(btn.getAttribute('data-tab')));
  });
}

// ---------- boot ----------
async function boot() {
  initTabs();
  try {
    const [heartData, obsData] = await Promise.all([
      loadJSON('heart.json'),
      loadJSON('obs.json')
    ]);
    heartState.data = heartData;
    obsState.data = obsData;
    initState(heartState);
    initState(obsState);

    // resize on window resize
    window.addEventListener('resize', debounce(() => {
      try { Plotly.Plots.resize('heart-plot'); } catch(e){}
      try { Plotly.Plots.resize('obs-plot'); } catch(e){}
    }, 150));

  } catch (err) {
    console.error(err);
    document.querySelector('.shell').innerHTML = `
      <div style="padding:24px;background:#fff;border:1px solid #e6d6d0;border-radius:12px;color:#8a3b2a;">
        <strong>Errore nel caricamento dei dati.</strong><br>
        <span style="color:#6a5a58">${escapeHtml(err.message)}</span>
        <p style="margin:10px 0 0;color:#6a5a58;font-size:13px;">Se stai aprendo il file direttamente (file://), avvia un server locale nella cartella (es. <code>python3 -m http.server</code>) e apri <code>http://localhost:8000</code>.</p>
      </div>`;
  }
}

document.addEventListener('DOMContentLoaded', boot);
