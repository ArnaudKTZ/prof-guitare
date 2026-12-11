// ===================================================================================
// Prof v2 : "le morceau, c'est le jeu".
// - Jouer      : une séance guidée de ~15 min (échauffement tiré du morceau, section du jour,
//                récompense en jouant avec le groupe), sans rien à choisir.
// - Morceaux   : n'importe quel fichier Guitar Pro, découpé automatiquement en sections,
//                chaque section montée par paliers (écoute → lent → propre → à tempo → enchaîné).
// - Progrès    : niveau/XP, semaine, enregistrements avant/après.
// Les fichiers et enregistrements restent sur l'appareil (IndexedDB), rien n'est publié.
// Dépend de app.js (LS, AudioPlayer, Metro, toggleMetroExo, chargeAlphaLib, genererPlan, trouveBloc)
// et de data.js (ROUTINE).
// ===================================================================================

// ---------- Stockage local (IndexedDB) ----------
const DB = (() => {
  let dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('prof-guitare', 1);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains('morceaux')) db.createObjectStore('morceaux', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('enregistrements')) db.createObjectStore('enregistrements', { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function run(store, mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => res(req ? req.result : undefined);
      t.onerror = () => rej(t.error);
    });
  }
  return {
    put: (s, v) => run(s, 'readwrite', st => st.put(v)),
    get: (s, k) => run(s, 'readonly', st => st.get(k)),
    all: (s) => run(s, 'readonly', st => st.getAll()),
    del: (s, k) => run(s, 'readwrite', st => st.delete(k))
  };
})();

// ---------- État (progression) ----------
// prog[morceauId] = { piste, paliers: {idxSection: nbPaliersValidés} }
const Etat = {
  get() { return Object.assign({ actif: null, prog: {}, xp: 0, jours: [], seances: 0, derniereSeance: '',
      seancesJours: [], paliersJour: {}, concerts: [], bonusMissions: '', bonusRetour: '' }, LS.get('prof-etat', {})); },
  set(e) { LS.set('prof-etat', e); }
};
const jourIso = (d = new Date()) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
};

function marquerJour(e) {
  const j = jourIso();
  if (!e.jours.includes(j)) e.jours.push(j);
  e.jours = e.jours.slice(-120);
}

function gagnerXp(n) {
  const e = Etat.get();
  const double = e.bonusRetour === jourIso();
  if (double) n *= 2;
  e.xp += n; marquerJour(e); Etat.set(e);
  Seance.xp += n;
  toast(`+${n} XP${double ? ' (×2 bonus retour)' : ''}`);
}

const TITRES = ['Gratteur du dimanche', 'Apprenti riffeur', 'Riffeur', 'Bluesman en herbe', 'Bluesman',
  'Rocker', 'Rocker confirmé', 'Lead guitar', 'Guitar hero', 'Légende du manche'];
function niveauJoueur(xp) {
  const n = Math.min(TITRES.length, Math.floor(Math.sqrt(xp / 40)) + 1);
  const base = 40 * (n - 1) * (n - 1), suiv = 40 * n * n;
  return { n, titre: TITRES[n - 1], pct: n >= TITRES.length ? 100 : Math.round((xp - base) / (suiv - base) * 100), reste: suiv - xp };
}

// ---------- Paliers d'une section (découpage + vitesse, façon riff repeater) ----------
const PALIERS = [
  { nom: 'Écoute', vitesse: 1.0, son: 'guitare', ok: "C'est dans l'oreille",
    but: "Écoute la section 2 ou 3 fois en suivant le curseur sur la tab. Repère la position sur le manche, ne joue pas encore." },
  { nom: 'Décortiquer', vitesse: 0.5, vitesseSolo: 0.4, son: 'guitare', ok: 'Je sais la jouer lentement',
    but: "Joue avec la boucle au ralenti. Les bons doigts d'abord, la vitesse viendra toute seule. Aucune pression." },
  { nom: 'Propre', vitesse: 0.7, son: 'guitare', ok: '3 fois propre ✓',
    but: "3 boucles d'affilée sans faute. Si ça accroche, active l'accélérateur : il part un peu plus bas et monte tout seul." },
  { nom: 'Presque', vitesse: 0.85, son: 'groupe', ok: '3 fois propre ✓',
    but: "Avec le groupe, presque à la vitesse du disque. Reste collé au groove, c'est ton terrain de batteur." },
  { nom: 'À tempo', vitesse: 1.0, son: 'sans', ok: 'Je la tiens à tempo 🔥',
    but: "Vitesse du disque, ta guitare est coupée : c'est TOI le guitariste du groupe." },
  { nom: 'Enchaîné', vitesse: 1.0, son: 'sans', enchaine: true, ok: 'Enchaîné sans couture 🏆',
    but: "Enchaîne avec la section d'avant sans t'arrêter. C'est ce qui transforme des bouts en morceau." }
];
const NB_PALIERS = PALIERS.length;
const etoiles = p => p >= 6 ? '★★★' : p >= 5 ? '★★☆' : p >= 3 ? '★☆☆' : '☆☆☆';
const SON_LABEL = { guitare: 'Guitare seule', groupe: 'Tout le groupe', sans: 'Sans ta guitare' };

// ---------- Analyse d'un morceau ----------
// Plan = sections de genererPlan + détection des sections identiques (couplets/refrains qui
// reviennent) : on ne les apprend qu'une fois, la progression est partagée.
function signatureBar(bar) {
  const parts = [];
  (bar.voices || []).forEach(v => (v.beats || []).forEach(b => {
    parts.push(b.duration + ':' + (b.isRest ? 'r' : (b.notes || []).map(n => n.string + '/' + n.fret + (n.bendType ? 'b' : '')).join(',')));
  }));
  return parts.join(' ');
}

// Découpe en PHRASES musicales : une phrase = suite de mesures jouées, coupée par les silences de
// la piste, par les repères de section du fichier (Intro, Couplet…) et au plus tard toutes les
// 4 mesures (2 si le passage est très dense). Plus naturel qu'un découpage fixe, et moins de sections.
function decouperPhrases(score, piste) {
  const bars = score.tracks[piste].staves[0].bars;
  const mbs = score.masterBars;
  const nbNotes = bars.map(b => {
    let n = 0;
    (b.voices || []).forEach(v => (v.beats || []).forEach(be => { n += (be.notes || []).length; }));
    return n;
  });
  const phrases = [];
  let cur = null;
  const fermer = () => { if (cur) { phrases.push(cur); cur = null; } };
  for (let i = 0; i < bars.length; i++) {
    const marqueur = mbs[i] && mbs[i].section;
    if (marqueur) fermer();
    if (!nbNotes[i]) { fermer(); continue; }
    if (cur) {
      const dense = nbNotes.slice(cur.from, i).reduce((a, x) => a + x, 0) > 36;
      if (i - cur.from >= 4 || (dense && i - cur.from >= 2)) fermer();
    }
    if (!cur) cur = { from: i, to: i }; else cur.to = i;
  }
  fermer();
  return phrases;
}

function analyserMorceau(score, piste) {
  const plan = genererPlan(piste, score, decouperPhrases(score, piste));
  const bars = score.tracks[piste].staves[0].bars;
  const vus = new Map();
  const compteurNoms = {};
  let numPhrase = 0;
  plan.sections.forEach((s, i) => {
    let sig = '';
    for (let j = s.from; j <= s.to; j++) sig += '|' + signatureBar(bars[j]);
    if (vus.has(sig)) s.dupDe = vus.get(sig); else vus.set(sig, i);
    if (s.section) {
      compteurNoms[s.section] = (compteurNoms[s.section] || 0) + 1;
      s.nom = s.section + (compteurNoms[s.section] > 1 ? ' · ' + compteurNoms[s.section] : '');
    } else {
      s.nom = 'Phrase ' + (++numPhrase);
    }
  });
  plan.uniques = plan.sections.filter(s => s.dupDe === undefined).length;
  return plan;
}

function palierSection(prog, plan, idx) {
  const s = plan.sections[idx];
  const ref = s && s.dupDe !== undefined ? s.dupDe : idx;
  return (prog.paliers || {})[ref] || 0;
}

function pctMorceau(prog, plan) {
  const u = plan.sections.map((s, i) => i).filter(i => plan.sections[i].dupDe === undefined);
  if (!u.length) return 0;
  const tot = u.reduce((a, i) => a + Math.min(NB_PALIERS, (prog.paliers || {})[i] || 0), 0);
  return Math.round(tot / (u.length * NB_PALIERS) * 100);
}

// Prochaine section à travailler : la première section "originale" pas encore enchaînée.
// (respecte les chapitres : on ne passe au chapitre suivant qu'après son boss)
function sectionDuJour(prog, plan) {
  const et = prochaineEtape(prog, plan);
  return et.type === 'section' ? et.idx : null;
}

// ---------- Lecteur de partition du prof (instance alphaTab dédiée) ----------
const ProfAT = (() => {
  let api = null, wrap = null, morceauId = null, piste = 0, score = null;
  let loops = 0, lastTick = 0, accel = null, onLoop = null, joue = false;
  const hooks = { boucle: null, fin: null }; // rappels externes (guidage, concert)

  function conteneur() {
    if (wrap) return wrap;
    wrap = document.createElement('div');
    wrap.id = 'prof-at-wrap';
    wrap.innerHTML = '<div id="prof-at-viewport"><div id="prof-at"></div></div>';
    document.getElementById('parking').appendChild(wrap);
    return wrap;
  }
  function garer() { if (wrap) document.getElementById('parking').appendChild(wrap); }
  function placer(el) { conteneur(); el.appendChild(wrap); }

  async function init() {
    if (api) return api;
    conteneur();
    await chargeAlphaLib();
    api = new alphaTab.AlphaTabApi(document.getElementById('prof-at'), {
      core: { fontDirectory: ALPHATAB_BASE + 'font/' },
      display: { scale: 0.85, staveProfile: alphaTab.StaveProfile.Tab },
      player: {
        enablePlayer: true, enableCursor: true, enableAnimatedBeatCursor: true,
        soundFont: ALPHATAB_BASE + 'soundfont/sonivox.sf2',
        scrollElement: document.getElementById('prof-at-viewport')
      }
    });
    // En-tête de partition masqué : on ne montre que les mesures de la section.
    const NE = alphaTab.NotationElement;
    if (NE && api.settings.notation.elements) {
      ['ScoreTitle', 'ScoreSubTitle', 'ScoreArtist', 'ScoreAlbum', 'ScoreWords', 'ScoreMusic', 'ScoreWordsAndMusic', 'ScoreCopyright', 'GuitarTuning']
        .forEach(k => { if (NE[k] !== undefined) api.settings.notation.elements.set(NE[k], false); });
      api.updateSettings();
    }
    api.playerStateChanged.on(e => { joue = e.state === 1; majBoutonsLecture(); });
    api.playerFinished.on(() => { if (hooks.fin) hooks.fin(); });
    api.playerPositionChanged.on(e => {
      if (e.currentTick + 50 < lastTick) { loops++; if (onLoop) onLoop(loops); }
      lastTick = e.currentTick;
    });
    return api;
  }

  async function charger(m) {
    await init();
    if (morceauId === m.id && piste === m.piste && score) return score;
    morceauId = m.id; piste = m.piste; score = null;
    return new Promise((res, rej) => {
      const h = sc => { score = sc; api.scoreLoaded.off(h); res(sc); };
      api.scoreLoaded.on(h);
      try { api.load(new Uint8Array(m.bytes), [m.piste]); } catch (err) { api.scoreLoaded.off(h); rej(err); }
    });
  }

  // Affiche seulement les mesures [from..to] de la piste du morceau.
  function afficher(from, to) {
    if (!api) return;
    api.settings.display.startBar = from + 1;
    api.settings.display.barCount = to - from + 1;
    api.updateSettings();
    api.renderTracks([score.tracks[piste]]);
  }

  function son(mode) {
    if (!api || !score) return;
    const tous = score.tracks, moi = score.tracks[piste];
    api.changeTrackSolo(tous, false);
    api.changeTrackMute(tous, false);
    if (mode === 'guitare') api.changeTrackSolo([moi], true);
    if (mode === 'sans') api.changeTrackMute([moi], true);
  }

  function attendrePret() {
    return new Promise(res => {
      const t0 = Date.now();
      (function poll() {
        if (api && api.tickCache && api.isReadyForPlayback) return res(true);
        if (Date.now() - t0 > 20000) return res(false);
        setTimeout(poll, 150);
      })();
    });
  }

  // Boucle sur [from..to] à la vitesse donnée. accelCible : si fourni, part de vitesse et
  // monte de 3 % toutes les 2 boucles jusqu'à accelCible (speed trainer).
  async function boucle(from, to, vitesse, opts = {}) {
    if (!(await attendrePret())) { toast('Le son met du temps à charger, réessaie dans un instant.'); return; }
    const tc = api.tickCache;
    const r = new alphaTab.synth.PlaybackRange();
    r.startTick = tc.masterBars[from].start;
    r.endTick = tc.masterBars[to].end;
    api.playbackRange = r;
    api.isLooping = opts.boucle !== false;
    api.countInVolume = opts.decompte === false ? 0 : 1;
    api.metronomeVolume = opts.clic ? 1 : 0;
    loops = 0; lastTick = 0;
    accel = opts.accelCible ? { cible: opts.accelCible } : null;
    api.playbackSpeed = vitesse;
    onLoop = n => {
      if (accel && n % 2 === 0 && api.playbackSpeed < accel.cible) {
        api.playbackSpeed = Math.min(accel.cible, Math.round((api.playbackSpeed + 0.03) * 100) / 100);
        majVitesseAffichee();
      }
      const c = document.getElementById('compteur-boucles');
      if (c) c.textContent = n;
      if (hooks.boucle) hooks.boucle(n);
    };
    majVitesseAffichee();
    api.stop();
    api.play();
  }

  function stop() { if (api) { api.stop(); } joue = false; majBoutonsLecture(); }
  function setClic(on) { if (api) api.metronomeVolume = on ? 1 : 0; }
  function setVitesse(v) { if (api) { api.playbackSpeed = v; accel = null; majVitesseAffichee(); } }

  return {
    placer, garer, charger, afficher, son, boucle, stop, setClic, setVitesse, hooks,
    get boucles() { return loops; },
    get joue() { return joue; }, get vitesse() { return api ? api.playbackSpeed : 1; },
    get score() { return score; }
  };
})();

function majVitesseAffichee() {
  const el = document.getElementById('vitesse-actuelle');
  if (el) el.textContent = Math.round(ProfAT.vitesse * 100) + ' %';
}
function majBoutonsLecture() {
  const b = document.getElementById('btn-boucle');
  if (b) { b.textContent = ProfAT.joue ? '⏸ Stop' : '▶ Lancer la boucle'; b.classList.toggle('joue', ProfAT.joue); }
}

// ---------- Petits utilitaires d'interface ----------
function toast(msg) {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2200);
}
function allerOnglet(vue) {
  const b = document.querySelector(`#tabs button[data-vue="${vue}"]`);
  if (b) b.click();
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pick = (arr, seed) => arr[Math.abs(seed) % arr.length];
const graine = () => { const d = new Date(); return d.getFullYear() * 400 + d.getMonth() * 31 + d.getDate(); };

// Garde l'écran allumé pendant la séance (iPhone : Safari 16.4+).
let wakeLock = null;
async function garderEcran(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen');
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (_) { /* pas grave */ }
}

// ---------- Mascotte "Médi" (un médiator), confettis, petit jingle ----------
function avatar(humeur) {
  const fete = humeur === 'fete';
  const yeux = fete
    ? `<path d="M29 40 Q36 32 43 40" stroke="#2b2150" stroke-width="4" fill="none" stroke-linecap="round"/>
       <path d="M57 40 Q64 32 71 40" stroke="#2b2150" stroke-width="4" fill="none" stroke-linecap="round"/>`
    : `<ellipse cx="36" cy="38" rx="9" ry="10" fill="#fff"/><ellipse cx="64" cy="38" rx="9" ry="10" fill="#fff"/>
       <circle cx="38" cy="40" r="5" fill="#2b2150"/><circle cx="66" cy="40" r="5" fill="#2b2150"/>
       <circle cx="40" cy="37.5" r="1.8" fill="#fff"/><circle cx="68" cy="37.5" r="1.8" fill="#fff"/>`;
  const bouche = fete
    ? `<path d="M37 55 Q50 74 63 55 Z" fill="#2b2150"/><path d="M43 63 Q50 68 57 63" fill="#ff4b8b"/>`
    : `<path d="M38 57 Q50 68 62 57" stroke="#2b2150" stroke-width="4" fill="none" stroke-linecap="round"/>`;
  return `<div class="prof-avatar ${fete ? 'fete' : ''}"><svg viewBox="0 0 100 100" aria-label="Médi, ton prof">
    <defs><linearGradient id="gm" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb347"/><stop offset="1" stop-color="#ff6a3d"/></linearGradient></defs>
    <path d="M50 96 C30 80 6 52 8 30 C10 10 30 4 50 4 C70 4 90 10 92 30 C94 52 70 80 50 96 Z" fill="url(#gm)" stroke="#e0561f" stroke-width="3"/>
    <path d="M22 20 C28 12 38 10 46 10" stroke="#fff" stroke-opacity=".55" stroke-width="5" fill="none" stroke-linecap="round"/>
    ${yeux}<ellipse cx="25" cy="52" rx="6" ry="4" fill="#ff4b8b" opacity=".45"/><ellipse cx="75" cy="52" rx="6" ry="4" fill="#ff4b8b" opacity=".45"/>
    ${bouche}</svg></div>`;
}

function confettis(nb = 90) {
  const c = document.createElement('canvas');
  c.id = 'confettis'; c.width = innerWidth; c.height = innerHeight;
  document.body.appendChild(c);
  const ctx = c.getContext('2d');
  const cols = ['#8b5cf6', '#ff4b8b', '#ffc800', '#58cc02', '#1cb0f6', '#ff9600'];
  const ps = Array.from({ length: nb }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 120, y: innerHeight * 0.45,
    vx: (Math.random() - 0.5) * 14, vy: -Math.random() * 16 - 6, r: Math.random() * 6 + 4,
    a: Math.random() * 6, va: (Math.random() - 0.5) * 0.4, col: cols[Math.floor(Math.random() * cols.length)]
  }));
  const t0 = performance.now();
  (function frame(t) {
    ctx.clearRect(0, 0, c.width, c.height);
    ps.forEach(p => {
      p.vy += 0.45; p.x += p.vx; p.y += p.vy; p.a += p.va; p.vx *= 0.99;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.col;
      ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore();
    });
    if (t - t0 < 2200) requestAnimationFrame(frame); else c.remove();
  })(t0);
}

let jingleCtx = null;
function jingle(grand) {
  try {
    jingleCtx = jingleCtx || new (window.AudioContext || window.webkitAudioContext)();
    const notes = grand ? [523, 659, 784, 1047, 784, 1047] : [659, 988];
    notes.forEach((f, i) => {
      const o = jingleCtx.createOscillator(), g = jingleCtx.createGain();
      const t = jingleCtx.currentTime + i * 0.09;
      o.type = 'square'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.08, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.connect(g); g.connect(jingleCtx.destination); o.start(t); o.stop(t + 0.2);
    });
  } catch (_) { /* pas de son, pas grave */ }
}
function fete(grand) { confettis(grand ? 160 : 70); jingle(grand); }

// Anneau de progression (accueil).
function anneau(pct) {
  const r = 54, c = 2 * Math.PI * r;
  return `<div class="anneau"><svg viewBox="0 0 130 130">
    <circle cx="65" cy="65" r="${r}" fill="none" stroke="#f1ecfb" stroke-width="14"/>
    <circle cx="65" cy="65" r="${r}" fill="none" stroke="url(#ga)" stroke-width="14" stroke-linecap="round"
      stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct / 100)}"/>
    <defs><linearGradient id="ga"><stop offset="0" stop-color="#58cc02"/><stop offset="1" stop-color="#9be15d"/></linearGradient></defs>
    </svg><div class="val"><div>${pct}%<small>du morceau</small></div></div></div>`;
}

// Chemin de niveaux façon carte de jeu. debut/fin : fenêtre d'indices à afficher.
// Chemin de niveaux façon carte de jeu : sections, boss à la fin de chaque chapitre, puis le concert.
// debut/fin : fenêtre d'indices de sections à afficher.
function cheminHtml(plan, prog, debut = 0, fin = plan.sections.length - 1) {
  const et = prochaineEtape(prog, plan);
  const jour = et.type === 'section' ? et.idx : null;
  const battus = prog.boss || [];
  const decal = [0, 46, 66, 46, 0, -46, -66, -46];
  let html = '<div class="chemin">', k = 0, verrou = false;
  const x = () => `transform:translateX(${decal[k++ % decal.length]}px)`;
  for (const c of chapitres(plan)) {
    const visibles = c.idx.filter(i => i >= debut && i <= fin);
    if (visibles.length) {
      html += `<div class="chemin-chapitre"><span>${esc(c.nom)}</span></div>`;
      visibles.forEach(i => {
        const s = plan.sections[i];
        const dup = s.dupDe !== undefined;
        const p = palierSection(prog, plan, i);
        const etat = dup ? 'dup' : i === jour ? 'jour' : p >= NB_PALIERS ? 'acquis' : p > 0 ? 'encours' : verrou ? 'verrou' : '';
        const icone = dup ? '↺' : i === jour ? '▶' : p >= NB_PALIERS ? '★' : p > 0 ? '🎸' : verrou ? '🔒' : (i + 1);
        html += `<button class="noeud2 ${etat}" data-travail="${i}" style="${x()}">
          ${i === jour ? '<span class="bulle-go">C\'EST ICI !</span>' : ''}
          ${!dup && p > 0 && i !== jour ? `<span class="etoiles">${etoiles(p)}</span>` : ''}
          <span class="rond">${icone}</span>
          <span class="etiq">${esc(s.nom)}<small>${dup ? 'déjà appris' : p >= NB_PALIERS ? 'acquis' : (p > 0 || i === jour) ? PALIERS[Math.min(p, NB_PALIERS - 1)].nom : 'à venir'}</small></span>
        </button>`;
      });
      if (c.idx[c.idx.length - 1] <= fin) {
        const battu = battus.includes(c.num);
        const pret = !battu && et.type === 'boss' && et.chap.num === c.num;
        html += `<button class="noeud2 boss ${battu ? 'battu' : pret ? 'jour' : ''}" data-boss="${c.num}" style="${x()}">
          ${pret ? '<span class="bulle-go">LE BOSS !</span>' : ''}
          <span class="rond">${battu ? '🏆' : '👹'}</span>
          <span class="etiq">Boss · ${esc(c.nom)}<small>${battu ? 'battu' : pret ? 'prêt' : 'tout enchaîner'}</small></span>
        </button>`;
      }
    }
    if (!battus.includes(c.num)) verrou = true;
  }
  if (fin >= plan.sections.length - 1) {
    const etatC = prog.concert ? 'battu' : et.type === 'concert' ? 'jour' : '';
    html += `<button class="noeud2 concert ${etatC}" data-concert="1" style="transform:none">
      ${et.type === 'concert' ? '<span class="bulle-go">TON CONCERT !</span>' : ''}
      <span class="rond">🎤</span><span class="etiq">Le concert<small>le morceau en entier</small></span></button>`;
  }
  return html + '</div>';
}

// Branche les clics d'un chemin (section, boss, concert) pour le morceau id.
function brancherChemin(cont, id, plan) {
  const activer = async () => {
    const e = Etat.get();
    if (e.actif !== id) { e.actif = id; Etat.set(e); morceauCourant = null; planCourant = null; }
    await chargerMorceauActif();
  };
  const prog = () => Etat.get().prog[id] || { paliers: {} };
  cont.querySelectorAll('.chemin [data-travail]').forEach(b => b.addEventListener('click', async () => {
    await activer();
    const i = parseInt(b.dataset.travail, 10);
    const sec = plan.sections[i];
    const ref = sec.dupDe !== undefined ? sec.dupDe : i;
    lancerSeance(ref, ref !== sectionDuJour(prog(), plan), 2);
    allerOnglet('jouer');
  }));
  cont.querySelectorAll('.chemin [data-boss]').forEach(b => b.addEventListener('click', async () => {
    await activer();
    const num = parseInt(b.dataset.boss, 10);
    const c = chapitres(plan).find(x => x.num === num);
    if (c && c.orig.some(i => palierSection(prog(), plan, i) < NB_PALIERS)) {
      toast('👹 Le boss se débloque quand toutes les sections du chapitre sont acquises.'); return;
    }
    lancerBoss(num, true); allerOnglet('jouer');
  }));
  cont.querySelectorAll('.chemin [data-concert]').forEach(b => b.addEventListener('click', async () => {
    await activer();
    const et = prochaineEtape(prog(), plan);
    if (et.type !== 'concert' && et.type !== 'fini') { toast('🎤 Le concert se débloque quand tous les boss sont battus. En attendant : « Juste jouer ».'); return; }
    lancerScene('concert'); allerOnglet('jouer');
  }));
}

// ---------- La voix du prof ----------
function messageAccueil(e) {
  const auj = jourIso();
  const hier = jourIso(new Date(Date.now() - 864e5));
  const dernier = e.jours[e.jours.length - 1];
  if (!e.seances && !e.jours.length) return "Salut Arnaud ! Je suis ton prof. Le deal : 15 minutes par jour, et on apprend ton morceau EN ENTIER, section par section. Tu n'as rien à organiser, je m'occupe du programme.";
  if (dernier === auj) return pick(["Déjà passé aujourd'hui ? Une deuxième séance, c'est du bonus pur.", "Re ! Tant que t'es chaud, on continue."], graine());
  if (dernier === hier) return pick(["Hier tu as joué, aujourd'hui on enchaîne. C'est comme ça qu'on devient bon.", "La régularité, c'est ton super-pouvoir de batteur. On y va.", "Ton cerveau a bossé cette nuit sur ce que tu as joué hier. On vérifie ?"], graine());
  const jours = dernier ? Math.round((new Date(auj) - new Date(dernier)) / 864e5) : 0;
  if (jours >= 3) return `Content de te revoir ! ${jours} jours de pause, aucun souci : on reprend exactement là où tu t'étais arrêté, rien n'est perdu.`;
  return pick(["Prêt à faire sonner la Strat ?", "15 minutes, et tu seras un peu meilleur que ce matin.", "On attaque ?"], graine());
}

const MSG_OK = ["Propre ! 👌", "Ça sonne ! 🎸", "Voilà, ça rentre.", "Gibbons serait fier. 🤠", "Bien joué, palier validé."];
const MSG_PAS_ENCORE = [
  "Normal, c'est exactement là qu'on progresse. Je baisse un peu la vitesse : 3 boucles propres plus lentes valent mieux que 10 ratées.",
  "Pas de stress. Ton cerveau consolide pendant la nuit : souvent ça passe tout seul le lendemain.",
  "On ralentit de 10 %. Lent et propre, puis vite. Toujours dans cet ordre."
];

// Échauffement tiré du morceau : la technique dont la section du jour a besoin.
const PREREQ_VERS_BLOC = {
  'Bends & vibrato': 'bends', 'Legato': 'legato', 'Alternate picking': 'picking',
  'Pentatonique la mineur': 'pentatonique', 'Accords & changements': 'accords', 'Shuffle blues': 'shuffle'
};
function blocEchauffement(section) {
  const prereqs = [];
  if (section) {
    const t = section.tags.join(' ');
    if (/bend|vibrato/.test(t)) prereqs.push('Bends & vibrato');
    if (/hammer|slide/.test(t)) prereqs.push('Legato');
    if (/doubles-croches/.test(t)) prereqs.push('Alternate picking');
    if (section.type === 'Solo / lead') prereqs.push('Pentatonique la mineur');
    if (/accords/.test(t)) prereqs.push('Accords & changements');
    if (/palm/.test(t)) prereqs.push('Shuffle blues');
  }
  for (const p of prereqs) { const b = trouveBloc(PREREQ_VERS_BLOC[p]); if (b) return { bloc: b, pourquoi: p }; }
  return { bloc: trouveBloc('echauffement'), pourquoi: null };
}

// ---------- Séance guidée ----------
// mode : 'lecon' (séance complète), 'express' (2 min), 'boss', 'concert', 'libre' (juste jouer)
const Seance = { etape: 0, sectionIdx: null, libre: false, xp: 0, debut: 0, ratés: 0, palierFait: false, mode: 'lecon', bossNum: null };
let morceauCourant = null, planCourant = null; // morceau actif chargé + son plan
let chrono = null;

async function chargerMorceauActif() {
  const e = Etat.get();
  if (!e.actif) return null;
  if (morceauCourant && morceauCourant.id === e.actif && planCourant) return morceauCourant;
  const m = await DB.get('morceaux', e.actif);
  if (!m) return null;
  morceauCourant = m;
  const meta = LS.get('prof-meta-' + m.id + '-' + m.piste, null);
  planCourant = meta ? meta.plan : null;
  return m;
}

function demarrerChrono(minutes) {
  clearInterval(chrono);
  const t0 = Date.now();
  chrono = setInterval(() => {
    const el = document.getElementById('chrono');
    if (!el) return clearInterval(chrono);
    const s = Math.floor((Date.now() - t0) / 1000);
    el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} / ${minutes}:00`;
    el.classList.toggle('fini', s >= minutes * 60);
  }, 1000);
}

function stepper() {
  const noms = ['Échauffement', 'Le morceau', 'Récompense'];
  const fait = i => Seance.etape > i + 1 && (i > 0 || Seance.echauffe);
  return `<div class="stepper">${noms.map((n, i) => `<span class="${Seance.etape === i + 1 ? 'actif' : (fait(i) ? 'fait' : '')}">${fait(i) ? '✓' : i + 1} ${n}</span>`).join('')}</div>`;
}

async function renderJouer() {
  ProfAT.garer();
  ProfAT.hooks.boucle = null; ProfAT.hooks.fin = null;
  const el = document.getElementById('vue-jouer');
  const m = await chargerMorceauActif();
  const e = Etat.get();
  if (Seance.etape === 0) return renderAccueil(el, m, e);
  if (Seance.etape === 1) return renderEchauffement(el);
  if (Seance.etape === 2) return Seance.mode === 'boss' ? renderBoss(el) : renderSection(el);
  if (Seance.etape === 3) return renderRecompense(el);
  if (Seance.etape === 5) return renderScene(el);
  return renderFin(el);
}

async function renderAccueil(el, m, e) {
  const retour = activerBonusRetour(e);
  e = Etat.get();
  const recs = await DB.all('enregistrements').catch(() => []);
  const st = await statsTournee();
  const ser = serie(e);
  let html = '';
  if (!m || !planCourant || !planCourant.sections.length) {
    el.innerHTML = `
      <div class="carte prof-bulle">${avatar()}<p>${messageAccueil(e)}</p></div>
      <div class="carte hero">
        <div class="boss-tete">🎸</div>
        <h3>Choisis ton morceau</h3>
        <p class="but">Le but : jouer un vrai morceau EN ENTIER. Importe le fichier Guitar Pro de celui qui te fait envie. Je le découpe en étapes et je te guide jusqu'au concert final.</p>
        <button class="btn valider gros" id="go-morceaux">Choisir mon morceau</button>
      </div>`;
    el.querySelector('#go-morceaux').addEventListener('click', () => allerOnglet('morceaux'));
    return;
  }
  const prog = e.prog[m.id] || { paliers: {} };
  const pct = pctMorceau(prog, planCourant);
  const et = prochaineEtape(prog, planCourant);
  const chaps = chapitres(planCourant);
  // Ce que Médi annonce + le programme de la leçon
  let annonce, etapes, bouton, action;
  if (et.type === 'section') {
    const s = planCourant.sections[et.idx];
    const p = palierSection(prog, planCourant, et.idx);
    const { pourquoi } = blocEchauffement(s);
    annonce = `Aujourd'hui on bosse <b>${esc(s.nom)}</b>, palier <b>${PALIERS[p].nom}</b>.` + (pourquoi ? ` Il y a du ${pourquoi.toLowerCase()} dedans : on chauffe ça d'abord.` : '');
    etapes = [['🔥', 'Échauffement' + (pourquoi ? ' ' + pourquoi.toLowerCase() : ''), '3 min'], ['🎸', `${s.nom} · ${PALIERS[p].nom}`, '8 min'], ['🎉', 'Récompense : joue avec le groupe', '4 min']];
    bouton = '▶ Commencer la leçon'; action = () => lancerSeance(et.idx, false, 1, 'lecon');
  } else if (et.type === 'boss') {
    annonce = `Tu as monté toutes les sections de <b>${esc(et.chap.nom)}</b>. Aujourd'hui : <b>le boss</b> ! Tout enchaîner sans t'arrêter.`;
    etapes = [['🔥', 'Échauffement', '3 min'], ['👹', `Boss · ${et.chap.nom}`, '8 min'], ['🎉', 'Récompense : joue avec le groupe', '4 min']];
    bouton = '▶ Affronter le boss'; action = () => lancerBoss(et.chap.num, false);
  } else if (et.type === 'concert') {
    annonce = `Toutes les étapes sont faites. <b>Ton concert est prêt</b> : ${esc(m.titre)} en entier, avec le groupe. C'est le moment.`;
    etapes = [['🎤', `Concert · ${m.titre} en entier`, '5 min']];
    bouton = '🎤 Monter sur scène'; action = () => lancerScene('concert');
  } else {
    annonce = `${esc(m.titre)} est dans ta poche, concert compris 🏆. Choisis ton prochain morceau, ou rejoue celui-ci pour le plaisir.`;
    etapes = [];
    bouton = 'Choisir mon prochain morceau'; action = () => allerOnglet('morceaux');
  }
  const ms = missionsDuJour(e, recs);
  html += `
    <div class="carte prof-bulle">${avatar()}<p>${messageAccueil(e)}<br>${annonce}</p></div>
    ${retour ? '<div class="bandeau-bonus">🎁 Bonus de retour : tes XP sont doublés aujourd\'hui !</div>' : ''}
    <div class="carte lecon">
      <div class="objectif">🎯 Objectif : jouer <b>${esc(m.titre)}</b> en entier</div>
      <div class="lecon-tete"><h3>Ta leçon du jour</h3>${etapes.length ? `<span class="chrono">${etapes.reduce((a, x) => a + parseInt(x[2], 10), 0)} min</span>` : ''}</div>
      ${etapes.map((x, i) => `<div class="lecon-etape"><span class="num-etape">${i + 1}</span><span class="em">${x[0]}</span><span class="txt">${esc(x[1])}</span><span class="duree">${x[2]}</span></div>`).join('')}
      <button class="btn valider gros guide" id="go-lecon">${bouton}</button>
      <button class="lien" id="go-autre">Pas le temps ou envie d'autre chose ?</button>
      <div class="autre" id="autre" hidden>
        ${et.type === 'section' ? '<button class="choix" data-choix="express"><b>⚡ J\'ai 2 minutes</b><small>Mission express : juste ta section. Ça compte comme un jour joué.</small></button>' : ''}
        <button class="choix" data-choix="libre"><b>🎸 Juste jouer</b><small>Le morceau en entier avec le groupe, pour le plaisir.</small></button>
        <button class="choix" data-choix="route"><b>🎯 Bosser une partie précise</b><small>Choisis n'importe quelle section sur ta route.</small></button>
        <button class="choix" data-choix="changer"><b>🔄 Changer de morceau</b><small>Ta progression est gardée.</small></button>
      </div>
    </div>
    <div class="carte hero morceau-actif">
      <div class="tournee-ligne"><span>${st.salle.emoji} <b>${st.salle.nom}</b></span>${ser.n >= 2 ? `<span class="serie">🔥 ${ser.n} jours</span>` : ''}</div>
      <h3>${esc(m.titre)}</h3><span class="artiste">${esc(m.artiste)}</span>
      ${anneau(pct)}
      <div class="astuce">${chaps.length} chapitre${chaps.length > 1 ? 's' : ''} · ${planCourant.uniques} sections · puis le concert 🎤</div>
    </div>
    ${missionsHtml(ms)}
    <div class="carte"><h3>Ta route jusqu'au concert</h3>${cheminAutour(planCourant, prog, et)}</div>`;
  el.innerHTML = html;
  el.querySelector('#go-lecon').addEventListener('click', action);
  el.querySelector('#go-autre').addEventListener('click', () => { const a = el.querySelector('#autre'); a.hidden = !a.hidden; });
  el.querySelectorAll('[data-choix]').forEach(b => b.addEventListener('click', () => {
    const c = b.dataset.choix;
    if (c === 'express') lancerSeance(et.idx, false, 2, 'express');
    if (c === 'libre') lancerScene('libre');
    if (c === 'route') { Seance.ouvert = m.id; allerOnglet('morceaux'); }
    if (c === 'changer') allerOnglet('morceaux');
  }));
  brancherChemin(el, m.id, planCourant);
  verifierBonusMissions(ms);
  verifierNouvelleSalle(st);
}

// Fenêtre de route autour de l'étape en cours.
function cheminAutour(plan, prog, et) {
  const n = plan.sections.length;
  let centre = et.type === 'section' ? et.idx : et.type === 'boss' ? et.chap.idx[et.chap.idx.length - 1] : n - 1;
  return cheminHtml(plan, prog, Math.max(0, centre - 1), Math.min(n - 1, centre + 4));
}

function lancerBoss(num, libre) {
  Object.assign(Seance, { etape: libre ? 2 : 1, sectionIdx: null, libre, xp: 0, debut: Date.now(), ratés: 0, palierFait: false, echauffe: false, mode: 'boss', bossNum: num });
  garderEcran(true); renderJouer(); window.scrollTo(0, 0);
}
function lancerScene(mode) {
  Object.assign(Seance, { etape: 5, mode, libre: true, xp: 0, debut: Date.now() });
  garderEcran(true); renderJouer(); window.scrollTo(0, 0);
}

function lancerSeance(idx, libre, etape, mode = 'lecon') {
  Object.assign(Seance, { etape, sectionIdx: idx, libre, xp: 0, debut: Date.now(), ratés: 0, palierFait: false, echauffe: false, mode, bossNum: null });
  garderEcran(true);
  renderJouer();
  window.scrollTo(0, 0);
}

function renderEchauffement(el) {
  let s = planCourant && Seance.sectionIdx !== null ? planCourant.sections[Seance.sectionIdx] : null;
  if (!s && Seance.mode === 'boss' && planCourant) {
    const c = chapitres(planCourant).find(x => x.num === Seance.bossNum);
    if (c) s = planCourant.sections[c.orig[0] !== undefined ? c.orig[0] : c.idx[0]];
  }
  const { bloc, pourquoi } = blocEchauffement(s);
  const nb = bloc.niveaux.length;
  const lvl = Math.max(0, Math.min(LS.get('niveau-' + bloc.id, 0), nb - 1));
  const n = bloc.niveaux[lvl];
  el.innerHTML = `
    ${stepper()}
    <div class="carte prof-bulle">${avatar()}
      <p>${pourquoi ? `Aujourd'hui ta section contient du <b>${pourquoi.toLowerCase()}</b>. On chauffe exactement ça.` : "On réveille les doigts et on cale les deux mains sur le clic."} 3 minutes, pas plus.</p></div>
    <div class="carte">
      <div class="tete-etape"><h3>${bloc.titre}</h3><span id="chrono" class="chrono">0:00 / 3:00</span></div>
      <div class="niveau-nav"><span class="niv-label">Niveau ${lvl + 1}/${nb} · ${n.nom}</span></div>
      <p class="but">${n.but}</p>
      <pre class="tab">${n.tab.join('\n')}</pre>
      <div class="info-ligne"><span class="k">Tempo</span><span class="v"><span class="tempo-badge">${n.tempoDepart} ${n.unite}</span></span></div>
      <div class="info-ligne"><span class="k">Focus</span><span class="v">${n.focus}</span></div>
      <div class="actions-exo">
        ${n.audio ? `<button class="btn ecouter" id="ech-audio">▶ Écouter</button>` : ''}
        <button class="btn metro-exo" data-metro="${n.tempoDepart}">🥁 Métro ${n.tempoDepart}</button>
      </div>
      ${lvl < nb - 1 ? `<button class="btn ghost" id="ech-monter">Trop facile → niveau ${lvl + 2}</button>` : ''}
    </div>
    <button class="btn valider gros" id="ech-suivant">${Seance.mode === 'boss' ? "C'est chaud, place au boss →" : "C'est chaud, on passe au morceau →"}</button>`;
  demarrerChrono(3);
  const a = el.querySelector('#ech-audio');
  if (a) a.addEventListener('click', () => AudioPlayer.toggle(n.audio, a));
  el.querySelector('[data-metro]').addEventListener('click', ev => toggleMetroExo(parseInt(ev.currentTarget.dataset.metro, 10)));
  const up = el.querySelector('#ech-monter');
  if (up) up.addEventListener('click', () => { LS.set('niveau-' + bloc.id, lvl + 1); gagnerXp(5); renderJouer(); });
  el.querySelector('#ech-suivant').addEventListener('click', () => {
    Metro.stop(); AudioPlayer.stop(); gagnerXp(5); Seance.echauffe = true; Seance.etape = 2; renderJouer(); window.scrollTo(0, 0);
  });
}

async function renderSection(el) {
  const m = morceauCourant;
  if (!m || !planCourant || !planCourant.sections.length) { Seance.etape = 0; return renderJouer(); }
  const e = Etat.get();
  const prog = e.prog[m.id] || { paliers: {} };
  if (Seance.sectionIdx === null) Seance.sectionIdx = sectionDuJour(prog, planCourant);
  if (Seance.sectionIdx === null) { Seance.etape = 3; return renderJouer(); }
  const idx = Seance.sectionIdx;
  const s = planCourant.sections[idx];
  const ref = s.dupDe !== undefined ? s.dupDe : idx;
  const p = Math.min(palierSection(prog, planCourant, idx), NB_PALIERS - 1);
  const P = PALIERS[p];
  const solo = s.type === 'Solo / lead';
  let vitesse = (solo && P.vitesseSolo) ? P.vitesseSolo : P.vitesse;
  const prec = idx > 0 ? planCourant.sections[idx - 1] : null;
  const enchaine = P.enchaine && prec;
  const from = enchaine ? prec.from : s.from;
  const tempoDisque = Math.round(s.tempos[2]);
  const express = Seance.mode === 'express';
  el.innerHTML = `
    ${express ? '<div class="bandeau-express">⚡ Mission express · 2 minutes</div>' : (Seance.libre ? '' : stepper())}
    <div class="carte">
      <div class="tete-etape"><h3>${esc(s.nom)}</h3><span id="chrono" class="chrono">0:00 / ${express ? 2 : 8}:00</span></div>
      <div class="paliers">${PALIERS.map((x, i) => `<span class="${i < p ? 'fait' : i === p ? 'actif' : ''}" title="${x.nom}">${i < p ? '✓' : i + 1}</span>`).join('')}</div>
      <div class="palier-nom">Palier ${p + 1}/${NB_PALIERS} · <b>${P.nom}</b>${enchaine ? ` (avec « ${esc(prec.nom)} »)` : ''}</div>
      <p class="but">${P.but}</p>
    </div>
    <div class="carte lecteur">
      <div class="coach" id="coach"></div>
      <button class="btn ecouter gros" id="btn-boucle">▶ Lancer la boucle</button>
      <div class="lecteur-infos">
        <span>Vitesse <b id="vitesse-actuelle">${Math.round(vitesse * 100)} %</b> <small>(${Math.round(tempoDisque * vitesse)} bpm)</small></span>
        <span>Boucles <b id="compteur-boucles">0</b></span>
      </div>
      <button class="btn valider gros" id="btn-ok">${P.ok}</button>
      <button class="btn ghost" id="btn-pas-encore">Pas encore</button>
      <details class="reglages"><summary>⚙️ Réglages (son, vitesse, accélérateur, micro…)</summary>
        <div class="label">Ce que tu entends</div>
        <div class="seg" id="seg-son">${Object.keys(SON_LABEL).map(k => `<button data-son="${k}" class="${k === P.son ? 'actif' : ''}">${SON_LABEL[k]}</button>`).join('')}</div>
        <div class="label">Vitesse</div>
        <div class="seg" id="seg-vit">${[-0.1, -0.05, 0.05].map(d => `<button data-dv="${d}">${d > 0 ? '+' : '−'}${Math.abs(d * 100)} %</button>`).join('')}<button data-accel="1">🚀 Accélérateur</button></div>
        <label class="astuce"><input type="checkbox" id="chk-clic"> Clic du métronome pendant la lecture</label>
        <button class="btn ghost" id="btn-rec">🎙 M'enregistrer</button>
        <button class="btn ghost" id="btn-trop-facile">Trop facile, je saute 2 paliers ⏭</button>
        ${s.tags.length ? `<div class="label">Dans cette section</div><div>${s.tags.map(t => `<span class="pill duree">${esc(t)}</span>`).join(' ')}</div>` : ''}
        ${s.accords.length ? `<div class="accords-section">${s.accords.map(c => `<span class="accord-chip">${esc(c.nom)}<small>${c.dia}</small></span>`).join('')}</div>` : ''}
        <p class="astuce">Mesures ${s.from + 1}-${s.to + 1} · ${s.type}. ${esc(conseilSansTempo(s.coaching))}</p>
      </details>
    </div>
    <div id="place-partition" class="carte partition-carte"><div class="astuce" id="pt-etat">Chargement de la partition…</div></div>
    ${express ? `<button class="btn valider" id="btn-suite">Terminer ma mission ✓</button>`
      : Seance.libre ? `<button class="btn ghost" id="btn-retour">← Retour à la route</button>`
      : `<button class="btn ghost" id="btn-suite">${Seance.palierFait ? 'Passer à la récompense →' : 'Finir pour aujourd\'hui →'}</button>`}`;
  demarrerChrono(express ? 2 : 8);

  // Guidage : une consigne à la fois, le bouton concerné clignote.
  const cibleBoucles = p === 0 ? 2 : 3;
  const coach = (html, cible) => {
    const c = document.getElementById('coach'); if (c) c.innerHTML = html;
    el.querySelectorAll('.guide').forEach(x => x.classList.remove('guide'));
    const t = cible && document.getElementById(cible); if (t) t.classList.add('guide');
  };
  coach(p === 0 ? "👉 Appuie sur ▶ et <b>écoute</b> la section en suivant le curseur sur la tab." : "👉 Appuie sur ▶ et <b>joue avec la boucle</b>. Un décompte, puis c'est parti.", 'btn-boucle');
  ProfAT.hooks.boucle = n => {
    if (n < cibleBoucles) coach(p === 0 ? `👂 Encore une écoute… (${n}/${cibleBoucles})` : `🎸 Continue, vise ${cibleBoucles} boucles propres d'affilée (${n}/${cibleBoucles}).`);
    else coach(`✅ Si c'est bon, appuie sur <b>« ${P.ok} »</b>. Sinon <b>« Pas encore »</b>, je ralentis.`, 'btn-ok');
  };

  // Partition de la section
  ProfAT.placer(el.querySelector('#place-partition'));
  try {
    await ProfAT.charger(m);
    ProfAT.afficher(from, s.to);
    ProfAT.son(P.son);
    const etat = document.getElementById('pt-etat'); if (etat) etat.remove();
  } catch (err) {
    const etat = document.getElementById('pt-etat'); if (etat) etat.textContent = 'Erreur de chargement : ' + err.message;
  }

  let sonMode = P.son;
  const lancer = (opts = {}) => ProfAT.boucle(from, s.to, opts.depart || vitesse, { clic: document.getElementById('chk-clic').checked, accelCible: opts.accelCible });
  el.querySelector('#btn-boucle').addEventListener('click', () => {
    if (ProfAT.joue) return ProfAT.stop();
    lancer();
    coach(p === 0 ? '👂 Écoute en suivant le curseur rouge…' : `🎸 À toi ! Vise ${cibleBoucles} boucles propres d'affilée.`);
  });
  el.querySelectorAll('#seg-son button').forEach(b => b.addEventListener('click', () => {
    sonMode = b.dataset.son; ProfAT.son(sonMode);
    el.querySelectorAll('#seg-son button').forEach(x => x.classList.toggle('actif', x === b));
  }));
  el.querySelectorAll('#seg-vit button[data-dv]').forEach(b => b.addEventListener('click', () => {
    vitesse = Math.max(0.25, Math.min(1, Math.round((ProfAT.vitesse + parseFloat(b.dataset.dv)) * 100) / 100));
    ProfAT.setVitesse(vitesse);
    const sm = el.querySelector('.lecteur-infos small'); if (sm) sm.textContent = `(${Math.round(tempoDisque * vitesse)} bpm)`;
  }));
  el.querySelector('#seg-vit button[data-accel]').addEventListener('click', () => {
    const cible = (solo && P.vitesseSolo) ? P.vitesseSolo : P.vitesse;
    lancer({ depart: Math.max(0.3, cible - 0.15), accelCible: cible });
    toast(`Accélérateur : départ ${Math.round(Math.max(0.3, cible - 0.15) * 100)} %, +3 % toutes les 2 boucles jusqu'à ${Math.round(cible * 100)} %`);
  });
  el.querySelector('#chk-clic').addEventListener('change', ev => ProfAT.setClic(ev.target.checked));

  const valider = (nb) => {
    const e2 = Etat.get();
    const pr = e2.prog[m.id] || { piste: m.piste, paliers: {} };
    pr.paliers = pr.paliers || {};
    pr.paliers[ref] = Math.min(NB_PALIERS, (pr.paliers[ref] || 0) + nb);
    e2.prog[m.id] = pr;
    const auj = jourIso(); e2.paliersJour = e2.paliersJour || {}; e2.paliersJour[auj] = (e2.paliersJour[auj] || 0) + nb;
    Etat.set(e2);
    ProfAT.stop();
    gagnerXp(nb * 20 + (pr.paliers[ref] === NB_PALIERS ? 50 : 0));
    Seance.palierFait = true; Seance.ratés = 0;
    fete(pr.paliers[ref] === NB_PALIERS);
    if (pr.paliers[ref] === NB_PALIERS) {
      toast(`🏆 ${s.nom} : section acquise ! +50 XP bonus`);
      if (!Seance.libre) {
        Seance.sectionIdx = sectionDuJour(pr, planCourant);
        // Chapitre terminé : le boss arrive (en séance normale, après la récompense)
        if (Seance.sectionIdx === null && !express) { Seance.etape = 3; }
      }
    } else toast(pick(MSG_OK, Date.now()));
    if (express) { terminerExpress(); return; }
    renderJouer();
  };
  el.querySelector('#btn-ok').addEventListener('click', () => valider(1));
  el.querySelector('#btn-trop-facile').addEventListener('click', () => valider(Math.min(2, NB_PALIERS - p)));
  el.querySelector('#btn-pas-encore').addEventListener('click', () => {
    Seance.ratés++;
    vitesse = Math.max(0.25, Math.round((ProfAT.vitesse - 0.1) * 100) / 100);
    ProfAT.setVitesse(vitesse);
    const sm = el.querySelector('.lecteur-infos small'); if (sm) sm.textContent = `(${Math.round(tempoDisque * vitesse)} bpm)`;
    let msg = pick(MSG_PAS_ENCORE, Seance.ratés);
    if (Seance.ratés >= 3) msg = "Cette section résiste, et c'est OK. On la laisse reposer : demain elle passera mieux. Tu peux passer à la récompense.";
    bulleProf(el, msg);
  });
  el.querySelector('#btn-rec').addEventListener('click', ev => basculerEnregistrement(ev.currentTarget, m, idx, s, p));
  const suite = el.querySelector('#btn-suite');
  if (suite) suite.addEventListener('click', () => {
    ProfAT.stop();
    if (express) return terminerExpress();
    Seance.etape = 3; renderJouer(); window.scrollTo(0, 0);
  });
  const ret = el.querySelector('#btn-retour');
  if (ret) ret.addEventListener('click', () => { ProfAT.stop(); Seance.etape = 0; Seance.libre = false; garderEcran(false); renderJouer(); window.scrollTo(0, 0); });
}

// Le coaching d'origine (onglet Partition) donne ses propres tempos : ici c'est le palier qui
// fixe la vitesse, on ne garde que la description de la section.
function conseilSansTempo(txt) {
  return String(txt || '').replace(/(Boucle à|Pose les accords|Mémorise le motif)[\s\S]*?(?=Échauffe-toi|$)/, '').trim();
}

function terminerExpress() {
  ProfAT.stop();
  const e = Etat.get();
  e.seancesJours = [...new Set([...(e.seancesJours || []), jourIso()])];
  marquerJour(e); Etat.set(e);
  gagnerXp(10);
  Seance.etape = 4; renderJouer(); window.scrollTo(0, 0);
}

function bulleProf(el, msg) {
  let b = el.querySelector('.bulle-inline');
  if (!b) { b = document.createElement('div'); b.className = 'carte prof-bulle bulle-inline'; el.querySelector('#coach').after(b); }
  b.innerHTML = `${avatar()}<p>${msg}</p>`;
}

// Récompense : jouer tout ce qu'on connaît déjà, d'une traite, avec le groupe.
async function renderRecompense(el) {
  const m = morceauCourant;
  const e = Etat.get();
  const prog = e.prog[m.id] || { paliers: {} };
  const secs = planCourant.sections;
  // Jusqu'où on sait jouer d'une traite : dernière section d'une suite continue depuis le début,
  // chacune au moins au palier "Propre" (3 paliers validés).
  let jusqua = -1;
  for (let i = 0; i < secs.length; i++) { if (palierSection(prog, planCourant, i) >= 3) jusqua = i; else break; }
  const premiereFois = jusqua < 0;
  const to = premiereFois ? secs[Math.min(secs.length - 1, Math.max(0, Seance.sectionIdx || 0))].to : secs[jusqua].to;
  const vitesse = premiereFois ? 1 : 0.9;
  const son = premiereFois ? 'groupe' : 'sans';
  el.innerHTML = `
    ${stepper()}
    <div class="carte prof-bulle">${avatar()}
      <p>${premiereFois
        ? "La récompense : écoute le début du morceau avec tout le groupe, à la vitesse du disque, et joue par-dessus ce que tu peux (la tonique, le riff, même faux). Juste pour le plaisir."
        : `La récompense : tu joues tout ce que tu sais déjà, <b>du début jusqu'à « ${esc(secs[jusqua].nom)} »</b>, d'une traite, avec le groupe et sans la guitare du disque. Tu es le guitariste.`}</p></div>
    <div id="place-partition" class="carte partition-carte"></div>
    <div class="carte lecteur">
      <button class="btn ecouter gros" id="btn-boucle">▶ Jouer avec le groupe</button>
      <div class="lecteur-infos"><span>Vitesse <b id="vitesse-actuelle">${Math.round(vitesse * 100)} %</b></span><span>Mesures 1-${to + 1}</span></div>
    </div>
    <button class="btn valider gros" id="btn-fin">Terminer la séance 🎉</button>`;
  demarrerChrono(4);
  ProfAT.placer(el.querySelector('#place-partition'));
  await ProfAT.charger(m);
  ProfAT.afficher(0, to);
  ProfAT.son(son);
  el.querySelector('#btn-boucle').addEventListener('click', () => { ProfAT.joue ? ProfAT.stop() : ProfAT.boucle(0, to, vitesse, {}); });
  el.querySelector('#btn-fin').addEventListener('click', () => {
    ProfAT.stop();
    const e2 = Etat.get(); e2.seances++; e2.derniereSeance = jourIso();
    e2.seancesJours = [...new Set([...(e2.seancesJours || []), jourIso()])];
    Etat.set(e2);
    gagnerXp(30);
    Seance.etape = 4; renderJouer(); window.scrollTo(0, 0);
  });
}

async function renderFin(el) {
  garderEcran(false);
  clearInterval(chrono);
  const e = Etat.get();
  const niv = niveauJoueur(e.xp);
  const mins = Math.max(1, Math.round((Date.now() - Seance.debut) / 60000));
  const recs = await DB.all('enregistrements').catch(() => []);
  const semaineRec = recs.some(r => Date.now() - r.date < 7 * 864e5);
  const express = Seance.mode === 'express';
  const ms = missionsDuJour(e, recs);
  const ser = serie(e);
  el.innerHTML = `
    <div class="carte fin-seance">
      ${avatar('fete')}
      <h3>${express ? 'Mission express validée !' : 'Séance terminée !'}</h3>
      ${ser.n >= 2 ? `<div class="serie gros-serie">🔥 ${ser.n} jours de série</div>` : ''}
      <div class="xp-gros">+${Seance.xp} XP</div>
      <p class="but">${mins} min de guitare</p>
      <div class="niveau-joueur"><b>Niveau ${niv.n} · ${niv.titre}</b>
        <div class="barre"><span style="width:${niv.pct}%"></span></div>
        <div class="astuce">${niv.n >= TITRES.length ? 'Niveau max !' : `Encore ${niv.reste} XP pour le niveau ${niv.n + 1}`}</div></div>
      ${semaine(e)}
    </div>
    ${missionsHtml(ms)}
    <div class="carte prof-bulle">${avatar()}
      <p>${express ? "2 minutes, et la journée compte. C'est comme ça qu'on ne lâche pas. Demain, une vraie leçon ?" : pick(["Ce que tu viens de faire compte plus qu'une séance de 2 h une fois par mois. À demain !", "Chaque séance, même courte, grave un peu plus le morceau dans tes doigts. À demain !", "Tu viens de faire ce que 90 % des gens qui se mettent à la guitare ne font pas : revenir. À demain !"], graine())}
      ${express || semaineRec ? '' : "<br><br>💡 Pas encore d'enregistrement cette semaine : la prochaine fois, appuie sur « M'enregistrer » pendant ta section. Dans un mois, tu compareras, et tu verras le chemin parcouru."}</p></div>
    <button class="btn ghost" id="btn-accueil">Retour à l'accueil</button>`;
  el.querySelector('#btn-accueil').addEventListener('click', () => { Seance.etape = 0; Seance.mode = 'lecon'; renderJouer(); });
  fete(true);
  setTimeout(() => verifierBonusMissions(ms), 1500);
  renderProgres();
}

// ---------- Enregistrement (preuve de progrès) ----------
let recorder = null, recChunks = [];
async function basculerEnregistrement(btn, m, idx, s, p) {
  if (recorder && recorder.state === 'recording') { recorder.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    recChunks = [];
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = ev => { if (ev.data.size) recChunks.push(ev.data); };
    const t0 = Date.now();
    recorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(recChunks, { type: recorder.mimeType || 'audio/webm' });
      await DB.put('enregistrements', { id: 'r' + Date.now(), date: Date.now(), duree: Math.round((Date.now() - t0) / 1000),
        morceauId: m.id, morceau: m.titre, sectionIdx: s.dupDe !== undefined ? s.dupDe : idx, section: s.nom, palier: PALIERS[p].nom, blob });
      btn.textContent = "🎙 M'enregistrer"; btn.classList.remove('rec');
      gagnerXp(15);
      toast('Enregistrement gardé dans Progrès');
      renderProgres();
    };
    recorder.start();
    btn.textContent = '⏹ Arrêter l\'enregistrement'; btn.classList.add('rec');
    if (!ProfAT.joue) document.getElementById('btn-boucle').click();
  } catch (err) {
    toast('Micro indisponible : ' + err.message);
  }
}

// ---------- Vue Morceaux ----------
const CONSEILLES = [
  { t: 'ZZ Top · I Need You Tonight', c: 'Blues lent, bends, feeling', n: 'Niv. 3' },
  { t: 'ZZ Top · La Grange', c: 'Boogie shuffle, ton atout batteur', n: 'Niv. 3' },
  { t: 'AC/DC · Highway to Hell', c: 'Accords ouverts, mise en place', n: 'Niv. 2' },
  { t: 'AC/DC · Back in Black', c: 'Riff + accords étouffés', n: 'Niv. 4' },
  { t: 'Deep Purple · Smoke on the Water', c: 'Riff en quartes, tout le solo ensuite', n: 'Niv. 2' },
  { t: 'Cream · Sunshine of Your Love', c: 'Riff penta, groove', n: 'Niv. 2' },
  { t: 'Lynyrd Skynyrd · Sweet Home Alabama', c: 'Arpèges + licks, solo célèbre', n: 'Niv. 4' },
  { t: 'Chuck Berry · Johnny B. Goode', c: 'Double stops, solo rock\'n\'roll', n: 'Niv. 5' },
  { t: 'Stevie Ray Vaughan · Pride and Joy', c: 'Shuffle texan, défi long terme', n: 'Niv. 7' }
];

async function renderMorceaux() {
  const el = document.getElementById('vue-morceaux');
  const liste = await DB.all('morceaux').catch(() => []);
  const e = Etat.get();
  liste.sort((a, b) => (b.id === e.actif) - (a.id === e.actif) || b.ajouteLe - a.ajouteLe);
  let html = `
    <div class="carte">
      <h3>Mes morceaux</h3>
      <p class="astuce">Importe n'importe quel fichier Guitar Pro (.gp, .gpx, .gp5, .gp4, .gp3…). Il reste sur ton appareil, rien n'est publié. Je le découpe en sections et les couplets/refrains qui reviennent ne sont appris qu'une fois.</p>
      <label class="btn valider" style="display:block;text-align:center;cursor:pointer;">＋ Ajouter un morceau
        <input id="mx-fichier" type="file" style="display:none"></label>
      <p class="astuce">Sur iPhone : mets tes fichiers dans l'app Fichiers (iCloud Drive), puis choisis-les ici.</p>
      <div id="mx-import"></div>
    </div>`;
  for (const m of liste) {
    const meta = LS.get('prof-meta-' + m.id + '-' + m.piste, null);
    const prog = e.prog[m.id] || { paliers: {} };
    const pct = meta ? pctMorceau(prog, meta.plan) : 0;
    const actif = m.id === e.actif;
    html += `
      <div class="carte morceau ${actif ? 'actif' : ''}">
        <div class="tete-etape"><h3>${esc(m.titre)} <span class="artiste">${esc(m.artiste)}</span></h3>${actif ? '<span class="pill strat">En cours</span>' : ''}</div>
        <div class="meta">Piste : ${esc(m.pisteNom)} · ${meta ? `${meta.plan.uniques} sections à apprendre (${meta.plan.sections.length} au total)` : ''} · ${meta ? meta.plan.tempoLabel + ' bpm' : ''}</div>
        <div class="barre"><span style="width:${pct}%"></span></div>
        <div class="pct">${pct} %</div>
        <div class="actions-exo">
          ${actif ? '' : `<button class="btn valider" data-actif="${m.id}">Apprendre celui-ci</button>`}
          <button class="btn ghost" data-parcours="${m.id}">${actif && Seance.ouvert === m.id ? 'Masquer le parcours' : 'Voir le parcours'}</button>
        </div>
        <div class="parcours" id="parcours-${m.id}"></div>
        <button class="btn ghost petit" data-suppr="${m.id}">Supprimer</button>
      </div>`;
  }
  html += `
    <div class="section-titre">Idées de morceaux (rock / blues)</div>
    <div class="carte"><p class="astuce">Pas de tablature ici : tu importes ton propre fichier (ta clé Transcend en contient déjà beaucoup). Classés du plus accessible au plus dur.</p>
      ${CONSEILLES.map(c => `<div class="conseil"><b>${c.t}</b><span>${c.c}</span><span class="pill duree">${c.n}</span></div>`).join('')}
    </div>`;
  el.innerHTML = html;

  el.querySelector('#mx-fichier').addEventListener('change', importerMorceau);
  el.querySelectorAll('[data-actif]').forEach(b => b.addEventListener('click', () => {
    const e2 = Etat.get(); e2.actif = b.dataset.actif; Etat.set(e2);
    morceauCourant = null; planCourant = null; Seance.etape = 0;
    toast("C'est parti, c'est ton morceau !");
    renderMorceaux(); renderJouer();
  }));
  el.querySelectorAll('[data-parcours]').forEach(b => b.addEventListener('click', () => afficherParcours(b.dataset.parcours, b)));
  el.querySelectorAll('[data-suppr]').forEach(b => b.addEventListener('click', async () => {
    const m = liste.find(x => x.id === b.dataset.suppr);
    if (!confirm(`Supprimer « ${m.titre} » et sa progression ?`)) return;
    await DB.del('morceaux', m.id);
    const e2 = Etat.get(); delete e2.prog[m.id]; if (e2.actif === m.id) e2.actif = null; Etat.set(e2);
    morceauCourant = null; planCourant = null;
    renderMorceaux(); renderJouer();
  }));
  if (Seance.ouvert) { const b = el.querySelector(`[data-parcours="${Seance.ouvert}"]`); if (b) afficherParcours(Seance.ouvert, b, true); }
}

function afficherParcours(id, btn, forcer) {
  const cont = document.getElementById('parcours-' + id);
  if (!cont) return;
  if (cont.innerHTML && !forcer) { cont.innerHTML = ''; btn.textContent = 'Voir le parcours'; Seance.ouvert = null; return; }
  DB.get('morceaux', id).then(m => {
    const meta = LS.get('prof-meta-' + m.id + '-' + m.piste, null);
    if (!meta) { cont.innerHTML = '<p class="astuce">Analyse manquante, réimporte le fichier.</p>'; return; }
    const prog = Etat.get().prog[m.id] || { paliers: {} };
    Seance.ouvert = id; btn.textContent = 'Masquer le parcours';
    cont.innerHTML = cheminHtml(meta.plan, prog);
    brancherChemin(cont, id, meta.plan);
  });
}

async function lireScore(bytes) {
  await chargeAlphaLib();
  return alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, new alphaTab.Settings());
}

function pisteGuitareParDefaut(score) {
  let i = score.tracks.findIndex(t => /guit|git|lead|rhythm/i.test(t.name || '') && !/bass|basse/i.test(t.name || ''));
  if (i < 0) i = score.tracks.findIndex(t => !(t.staves[0] && t.staves[0].isPercussion));
  return Math.max(0, i);
}

async function importerMorceau(ev) {
  const file = ev.target.files[0];
  if (!file) return;
  const zone = document.getElementById('mx-import');
  zone.innerHTML = '<p class="astuce">Analyse du fichier…</p>';
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const score = await lireScore(bytes);
    const def = pisteGuitareParDefaut(score);
    const titreDef = score.title || file.name.replace(/\.[^.]+$/, '').replace(/^.*? - /, '');
    const artisteDef = score.artist || (file.name.includes(' - ') ? file.name.split(' - ')[0] : '');
    zone.innerHTML = `
      <div class="import-form">
        <label>Titre <input id="imp-titre" value="${esc(titreDef)}"></label>
        <label>Artiste <input id="imp-artiste" value="${esc(artisteDef)}"></label>
        <label>Piste à apprendre <select id="imp-piste">${score.tracks.map((t, i) => `<option value="${i}" ${i === def ? 'selected' : ''}>${esc(t.name || 'Piste ' + (i + 1))}</option>`).join('')}</select></label>
        <p class="astuce" id="imp-apercu"></p>
        <button class="btn valider" id="imp-ok">Ajouter et commencer</button>
      </div>`;
    const apercu = () => {
      const pi = parseInt(document.getElementById('imp-piste').value, 10);
      const plan = analyserMorceau(score, pi);
      document.getElementById('imp-apercu').textContent = plan.sections.length
        ? `${plan.sections.length} sections dont ${plan.uniques} différentes à apprendre · tempo ${plan.tempoLabel} bpm${plan.capo ? ' · capo ' + plan.capo : ''}.`
        : 'Cette piste est vide, choisis-en une autre.';
      return plan;
    };
    apercu();
    document.getElementById('imp-piste').addEventListener('change', apercu);
    document.getElementById('imp-ok').addEventListener('click', async () => {
      const pi = parseInt(document.getElementById('imp-piste').value, 10);
      const plan = apercu();
      if (!plan.sections.length) return;
      const id = 'm' + Date.now();
      const m = { id, titre: document.getElementById('imp-titre').value.trim() || titreDef, artiste: document.getElementById('imp-artiste').value.trim(),
        fichier: file.name, piste: pi, pisteNom: score.tracks[pi].name || 'Piste ' + (pi + 1), bytes: bytes.buffer, ajouteLe: Date.now() };
      await DB.put('morceaux', m);
      LS.set('prof-meta-' + id + '-' + pi, { plan: allegerPlan(plan) });
      const e = Etat.get(); e.actif = id; e.prog[id] = { piste: pi, paliers: {} }; Etat.set(e);
      morceauCourant = null; planCourant = null; Seance.etape = 0; Seance.ouvert = id;
      toast('Morceau ajouté. Ton prof a préparé le parcours !');
      renderMorceaux(); renderJouer();
    });
  } catch (err) {
    zone.innerHTML = `<p class="astuce">Impossible de lire ce fichier : ${esc(err.message)}</p>`;
  }
  ev.target.value = '';
}

// Le plan stocké ne garde que ce qui sert à l'affichage (pas d'objets alphaTab).
const PLAN_V = 2; // à incrémenter quand l'algorithme de découpe change
function allegerPlan(plan) {
  return {
    v: PLAN_V, tempo: plan.tempo, tempoLabel: plan.tempoLabel, capo: plan.capo, uniques: plan.uniques,
    sections: plan.sections.map(s => ({ from: s.from, to: s.to, type: s.type, tempos: s.tempos, tags: s.tags,
      coaching: s.coaching, section: s.section, accords: s.accords, nom: s.nom, dupDe: s.dupDe }))
  };
}

// Reprise de l'ancienne partition importée (onglet Partition) comme premier morceau.
async function migrerAnciennePartition() {
  if (LS.get('prof-migre', false)) return;
  const b64 = LS.get('partition-b64', null);
  const deja = await DB.all('morceaux').catch(() => []);
  if (!b64 || deja.length) { LS.set('prof-migre', true); return; }
  try {
    const bytes = b64VersBytes(b64);
    const score = await lireScore(bytes);
    const pi = pisteGuitareParDefaut(score);
    const plan = analyserMorceau(score, pi);
    const nom = LS.get('partition-nom', 'Ma partition');
    const id = 'm' + Date.now();
    await DB.put('morceaux', { id, titre: score.title || nom.replace(/\.[^.]+$/, ''), artiste: score.artist || '', fichier: nom,
      piste: pi, pisteNom: score.tracks[pi].name || 'Piste ' + (pi + 1), bytes: bytes.buffer, ajouteLe: Date.now() });
    LS.set('prof-meta-' + id + '-' + pi, { plan: allegerPlan(plan) });
    const e = Etat.get(); if (!e.actif) e.actif = id; e.prog[id] = { piste: pi, paliers: {} }; Etat.set(e);
    LS.set('prof-migre', true);
    renderMorceaux(); renderJouer();
  } catch (_) { LS.set('prof-migre', true); }
}

// ---------- Vue Progrès ----------
function semaineJouee(e) {
  const lundi = new Date(); lundi.setHours(0, 0, 0, 0);
  lundi.setDate(lundi.getDate() - ((lundi.getDay() + 6) % 7));
  return e.jours.filter(j => new Date(j + 'T00:00:00') >= lundi).length;
}
function semaine(e) {
  const lundi = new Date(); lundi.setHours(0, 0, 0, 0);
  lundi.setDate(lundi.getDate() - ((lundi.getDay() + 6) % 7));
  const noms = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
  const auj = jourIso();
  const cases = noms.map((n, i) => {
    const d = new Date(lundi.getTime() + i * 864e5);
    const j = jourIso(d);
    return `<span class="jour ${e.jours.includes(j) ? 'joue' : ''} ${j === auj ? 'auj' : ''}">${n}</span>`;
  }).join('');
  const nb = semaineJouee(e);
  return `<div class="semaine">${cases}</div><div class="astuce" style="text-align:center">${nb}/5 jours cette semaine${nb >= 5 ? ' · objectif atteint 🔥' : ''}. Un jour raté ne casse rien : on vise 5 jours sur 7, pas la perfection.</div>`;
}

async function renderProgres() {
  const el = document.getElementById('vue-progres');
  const e = Etat.get();
  const niv = niveauJoueur(e.xp);
  const liste = await DB.all('morceaux').catch(() => []);
  const recs = (await DB.all('enregistrements').catch(() => [])).sort((a, b) => a.date - b.date);
  const st = await statsTournee();
  const ser = serie(e);
  let html = `
    <div class="carte tournee">
      <h3>🎤 Ma tournée</h3>
      <div class="salles">${SALLES.map((x, i) => `<div class="salle-etape ${i < st.idx ? 'faite' : i === st.idx ? 'ici' : ''}">
        <span class="salle-emoji">${i <= st.idx ? x.emoji : '🔒'}</span><b>${x.nom}</b><small>${i === st.idx ? 'tu joues ici' : i < st.idx ? 'fait' : x.objectif}</small></div>`).join('')}</div>
      ${st.suivante ? `<div class="astuce">Prochaine salle : ${st.suivante.emoji} ${st.suivante.nom}, objectif « ${st.suivante.objectif} ».</div>` : ''}
    </div>
    ${(e.concerts || []).length ? `<div class="carte"><h3>🖼️ Mes affiches</h3><div class="affiches">${e.concerts.map((c, i) => `<button class="affiche-mini" data-affiche="${i}">${afficheImg(c)}</button>`).join('')}</div><p class="astuce">Touche une affiche pour l'enregistrer.</p></div>` : ''}
    <div class="carte">
      <h3>Niveau ${niv.n} · ${niv.titre}</h3>
      ${ser.n >= 2 ? `<div class="serie">🔥 Série : ${ser.n} jours${ser.jokers ? ` · ${ser.jokers} joker${ser.jokers > 1 ? 's' : ''} utilisé${ser.jokers > 1 ? 's' : ''} cette semaine` : ''}</div>` : ''}
      <div class="barre"><span style="width:${niv.pct}%"></span></div>
      <div class="pct">${e.xp} XP</div>
      ${semaine(e)}
      <div class="mini-stats"><div><b>${e.seances}</b><span>séances</span></div><div><b>${e.jours.length}</b><span>jours joués</span></div><div><b>${recs.length}</b><span>enregistrements</span></div></div>
    </div>`;
  if (liste.length) {
    html += `<div class="carte"><h3>Mes morceaux</h3>${liste.map(m => {
      const meta = LS.get('prof-meta-' + m.id + '-' + m.piste, null);
      const prog = e.prog[m.id] || { paliers: {} };
      const pct = meta ? pctMorceau(prog, meta.plan) : 0;
      const acquises = meta ? meta.plan.sections.filter((s, i) => s.dupDe === undefined && palierSection(prog, meta.plan, i) >= NB_PALIERS).length : 0;
      return `<div class="info-ligne"><span class="k">${esc(m.titre)}</span><span class="v">${acquises}/${meta ? meta.plan.uniques : '?'} sections · <b>${pct} %</b></span></div>`;
    }).join('')}</div>`;
  }
  html += `<div class="carte"><h3>Mes enregistrements 🎙</h3>`;
  if (!recs.length) html += `<p class="astuce">Aucun pour l'instant. Pendant une section, appuie sur « M'enregistrer ». Réécouter ta 1re prise dans un mois, c'est la meilleure preuve que tu progresses.</p>`;
  const parSection = {};
  recs.forEach(r => { const k = r.morceauId + '#' + r.sectionIdx; (parSection[k] = parSection[k] || []).push(r); });
  Object.values(parSection).forEach(g => {
    const premier = g[0], dernier = g[g.length - 1];
    html += `<div class="rec-groupe"><b>${esc(premier.morceau)} · ${esc(premier.section)}</b>
      ${g.length > 1 ? `<div class="astuce">Avant / après : compare ta 1re prise et la dernière.</div>` : ''}
      ${(g.length > 1 ? [premier, dernier] : [premier]).map((r, i) => `<div class="rec-ligne"><span>${g.length > 1 ? (i ? 'Après' : 'Avant') + ' · ' : ''}${new Date(r.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} · ${esc(r.palier)} · ${r.duree}s</span>
        <button class="btn ghost petit" data-rec="${r.id}">▶</button></div>`).join('')}
      ${g.length > 2 ? `<div class="astuce">+ ${g.length - 2} autre(s) prise(s)</div>` : ''}
    </div>`;
  });
  html += `</div>
    <button class="btn ghost" id="revoir-visite">Revoir la visite guidée avec Médi</button>`;
  el.innerHTML = html;
  el.querySelector('#revoir-visite').addEventListener('click', () => lancerVisite(true));
  el.querySelectorAll('[data-affiche]').forEach(b => b.addEventListener('click', () => telechargerAffiche(e.concerts[parseInt(b.dataset.affiche, 10)])));
  el.querySelectorAll('[data-rec]').forEach(b => b.addEventListener('click', () => {
    const r = recs.find(x => x.id === b.dataset.rec);
    if (!r) return;
    if (renderProgres.audio) { renderProgres.audio.pause(); }
    const a = new Audio(URL.createObjectURL(r.blob));
    renderProgres.audio = a; a.play();
  }));
}

// ---------- Branchement ----------
document.querySelectorAll('#tabs button').forEach(b => b.addEventListener('click', () => {
  if (b.dataset.vue !== 'jouer') { ProfAT.stop(); }
  document.body.classList.remove('avec-metro');
  const r = document.getElementById('retour-outils'); if (r) r.style.display = 'none';
  if (b.dataset.vue === 'progres') renderProgres();
  if (b.dataset.vue === 'outils') renderOutils();
  if (b.dataset.vue === 'jouer' && Seance.etape === 0) renderJouer();
  window.scrollTo(0, 0);
}));

// Re-découpe les morceaux analysés avec une ancienne version de l'algorithme.
// Les numéros de section changent : la progression de ce morceau repart de zéro.
async function majPlans() {
  const liste = await DB.all('morceaux').catch(() => []);
  for (const m of liste) {
    const k = 'prof-meta-' + m.id + '-' + m.piste;
    const meta = LS.get(k, null);
    // Plan vide = analyse ratée (ex. ancien app.js en cache le jour de la mise à jour) : on refait.
    if (meta && meta.plan && meta.plan.v === PLAN_V && meta.plan.sections.length) continue;
    try {
      const score = await lireScore(new Uint8Array(m.bytes));
      LS.set(k, { plan: allegerPlan(analyserMorceau(score, m.piste)) });
      const e = Etat.get(); e.prog[m.id] = { piste: m.piste, paliers: {} }; Etat.set(e);
    } catch (_) { /* fichier illisible : on laisse tel quel */ }
  }
}

// Demande au navigateur de ne pas effacer les morceaux/enregistrements quand il manque de place.
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

(async () => {
  await majPlans();
  renderOutils();
  lancerVisite();
  renderJouer();
  renderMorceaux();
  renderProgres();
  migrerAnciennePartition();
})();
