// ===================================================================================
// Lot 2 "La Tournée" + visite guidée + boîte à outils.
// Chargé AVANT prof.js : ce fichier ne fait que définir des fonctions, qui utilisent au moment
// de l'appel les outils de prof.js (Etat, DB, ProfAT, PALIERS, avatar, fete, toast...).
// ===================================================================================

// ---------- Chapitres et boss ----------
// Un chapitre = un repère du fichier (Intro, Couplet…) ou, sans repères, 6 sections à apprendre.
// Le boss d'un chapitre : l'enchaîner en entier à tempo, guitare du disque coupée.
function chapitres(plan) {
  const avecReperes = plan.sections.some(s => s.section);
  const chaps = [];
  let cur = null, marq;
  plan.sections.forEach((s, i) => {
    const orig = s.dupDe === undefined;
    const coupe = !cur || (avecReperes ? s.section !== marq : (orig && cur.orig.length >= 6));
    if (coupe) {
      cur = { num: chaps.length, nom: s.section || 'Chapitre ' + (chaps.length + 1), idx: [], orig: [], from: s.from, to: s.to };
      chaps.push(cur);
    }
    marq = s.section;
    cur.idx.push(i);
    if (orig) cur.orig.push(i);
    cur.to = s.to;
  });
  return chaps;
}

// Prochaine chose à faire sur le morceau : une section, un boss, le concert, ou rien (fini).
function prochaineEtape(prog, plan) {
  if (!plan || !plan.sections.length) return { type: 'vide' };
  const battus = prog.boss || [];
  for (const c of chapitres(plan)) {
    const enCours = c.orig.find(i => palierSection(prog, plan, i) < NB_PALIERS);
    if (enCours !== undefined) return { type: 'section', idx: enCours, chap: c };
    if (!battus.includes(c.num)) return { type: 'boss', chap: c };
  }
  return prog.concert ? { type: 'fini' } : { type: 'concert' };
}

// ---------- Les salles de la tournée ----------
const SALLES = [
  { id: 'garage', nom: 'Le garage', emoji: '🏠', cond: () => true, objectif: 'Départ' },
  { id: 'bar', nom: 'Le bar du coin', emoji: '🍺', cond: st => st.maxPct >= 50, objectif: 'Un morceau à 50 %' },
  { id: 'salle', nom: 'La salle de concert', emoji: '🎤', cond: st => st.complets >= 1, objectif: 'Un morceau à 100 %' },
  { id: 'festival', nom: 'Le festival', emoji: '🎪', cond: st => st.complets >= 3, objectif: '3 morceaux à 100 %' },
  { id: 'stade', nom: 'Le stade', emoji: '🏟️', cond: st => st.complets >= 5 && st.jours >= 100, objectif: '5 morceaux + 100 jours joués' }
];

async function statsTournee() {
  const e = Etat.get();
  const liste = await DB.all('morceaux').catch(() => []);
  let maxPct = 0, complets = 0;
  liste.forEach(m => {
    const meta = LS.get('prof-meta-' + m.id + '-' + m.piste, null);
    if (!meta) return;
    const pct = pctMorceau(e.prog[m.id] || { paliers: {} }, meta.plan);
    maxPct = Math.max(maxPct, pct);
    if (pct >= 100) complets++;
  });
  const st = { maxPct, complets, jours: e.jours.length };
  let idx = 0;
  SALLES.forEach((s, i) => { if (s.cond(st)) idx = i; });
  return { ...st, idx, salle: SALLES[idx], suivante: SALLES[idx + 1] || null };
}

// Fête une nouvelle salle débloquée (une seule fois par salle).
function verifierNouvelleSalle(st) {
  const vue = LS.get('prof-salle-vue', 0);
  if (st.idx > vue) {
    LS.set('prof-salle-vue', st.idx);
    setTimeout(() => {
      fete(true);
      modale(`${avatar('fete')}<h3>Nouvelle salle débloquée !</h3>
        <div class="salle-geante">${st.salle.emoji}</div><p class="but"><b>${st.salle.nom}</b></p>
        <p class="astuce">${st.suivante ? `Prochaine étape de la tournée : ${st.suivante.emoji} ${st.suivante.nom} (${st.suivante.objectif}).` : 'Tu as joué partout. Légende.'}</p>`, 'Trop bien !');
    }, 400);
  }
}

// ---------- Série (avec jokers), missions du jour, bonus de retour ----------
function lundiDe(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return jourIso(x); }

// Série = jours d'affilée joués, en tolérant 2 jours ratés par semaine (jokers).
function serie(e) {
  const joues = new Set(e.jours);
  if (!joues.size) return { n: 0, jokers: 0 };
  const premier = [...joues].sort()[0];
  const jokers = {};
  let d = new Date(); d.setHours(12, 0, 0, 0);
  if (!joues.has(jourIso(d))) d = new Date(d.getTime() - 864e5); // aujourd'hui pas encore joué : ne casse rien
  let n = 0;
  for (let k = 0; k < 400; k++) {
    const j = jourIso(d);
    if (j < premier) break;
    if (joues.has(j)) n++;
    else {
      const sem = lundiDe(d);
      if ((jokers[sem] || 0) < 2) jokers[sem] = (jokers[sem] || 0) + 1; else break;
    }
    d = new Date(d.getTime() - 864e5);
  }
  return { n, jokers: jokers[lundiDe(new Date())] || 0 };
}

function missionsDuJour(e, recs) {
  const auj = jourIso();
  const lundi = lundiDe(new Date());
  return [
    { id: 'lecon', txt: 'Faire ta leçon (ou la mission express)', ok: (e.seancesJours || []).includes(auj) },
    { id: 'palier', txt: 'Valider un palier', ok: ((e.paliersJour || {})[auj] || 0) >= 1 },
    { id: 'rec', txt: "T'enregistrer une fois cette semaine", ok: recs.some(r => jourIso(new Date(r.date)) >= lundi) }
  ];
}

function missionsHtml(ms) {
  const nb = ms.filter(m => m.ok).length;
  return `<div class="carte missions"><div class="tete-etape"><h3>🎯 Missions du jour</h3><span class="chrono">${nb}/3</span></div>
    ${ms.map(m => `<div class="mission ${m.ok ? 'ok' : ''}"><span class="coche">${m.ok ? '✓' : ''}</span>${m.txt}</div>`).join('')}
    <div class="astuce">Les 3 remplies : +50 XP bonus.</div></div>`;
}

// Bonus des 3 missions (une fois par jour).
function verifierBonusMissions(ms) {
  const e = Etat.get();
  if (ms.every(m => m.ok) && e.bonusMissions !== jourIso()) {
    e.bonusMissions = jourIso(); Etat.set(e);
    gagnerXp(50);
    fete(true);
    toast('🎯 Les 3 missions du jour : +50 XP !');
  }
}

// Après 3 jours sans jouer : XP doublés le jour du retour.
function activerBonusRetour(e) {
  const auj = jourIso();
  const dernier = e.jours[e.jours.length - 1];
  if (!dernier || dernier === auj || e.bonusRetour === auj) return e.bonusRetour === auj;
  const jours = Math.round((new Date(auj) - new Date(dernier)) / 864e5);
  if (jours >= 3) { e.bonusRetour = auj; Etat.set(e); return true; }
  return false;
}

// ---------- Fenêtre modale simple ----------
function modale(html, bouton = 'OK', onOk) {
  const fond = document.createElement('div');
  fond.className = 'modale-fond';
  fond.innerHTML = `<div class="modale">${html}<button class="btn valider gros" id="modale-ok">${bouton}</button></div>`;
  document.body.appendChild(fond);
  fond.querySelector('#modale-ok').addEventListener('click', () => { fond.remove(); if (onOk) onOk(); });
  return fond;
}

// ---------- Visite guidée (première ouverture) ----------
const VISITE = [
  { t: 'Salut, moi c\'est Médi !', p: "Je suis ton prof de guitare. Chaque jour, je te prépare <b>une leçon de 15 minutes</b> sur le morceau que TU as choisi. Tu n'as rien à organiser : tu appuies sur « Commencer », je te guide." },
  { t: 'Ton morceau, bout par bout', p: "Je découpe le morceau en petites sections. Chacune se monte en <b>6 paliers</b> : écouter, jouer lentement, propre, presque, à tempo, enchaîné. À la fin de chaque chapitre, un <b>boss</b> : tout enchaîner sans t'arrêter." },
  { t: 'La Tournée 🎤', p: "Plus tu avances, plus tu joues dans de grandes salles : garage, bar, salle de concert, festival, stade. Un morceau terminé, c'est un <b>vrai concert</b> avec ton affiche." },
  { t: 'Les règles d\'or', p: "⚡ Pas le temps ? La <b>mission express de 2 min</b> compte comme un jour joué.<br>🃏 2 jokers par semaine : un jour raté ne casse rien.<br>🤝 C'est toi qui valides : sois honnête, sinon le jeu ne vaut rien." }
];
function lancerVisite(force) {
  if (!force && LS.get('prof-visite-vue', false)) return;
  let i = 0;
  const fond = document.createElement('div');
  fond.className = 'modale-fond';
  const rendu = () => {
    const v = VISITE[i];
    fond.innerHTML = `<div class="modale visite">${avatar(i === VISITE.length - 1 ? 'fete' : '')}
      <h3>${v.t}</h3><p class="but">${v.p}</p>
      <div class="points">${VISITE.map((_, k) => `<span class="${k === i ? 'on' : ''}"></span>`).join('')}</div>
      <button class="btn valider gros" id="vis-ok">${i < VISITE.length - 1 ? 'Suivant →' : "C'est parti ! 🎸"}</button>
      ${i < VISITE.length - 1 ? '<button class="btn ghost petit" id="vis-passer">Passer</button>' : ''}</div>`;
    fond.querySelector('#vis-ok').addEventListener('click', () => { if (i < VISITE.length - 1) { i++; rendu(); } else fermer(); });
    const p = fond.querySelector('#vis-passer'); if (p) p.addEventListener('click', fermer);
  };
  const fermer = () => { LS.set('prof-visite-vue', true); fond.remove(); };
  document.body.appendChild(fond);
  rendu();
}

// ---------- Boîte à outils ----------
const OUTILS = [
  { vue: 'aujourdhui', nom: 'Exercices', emoji: '💪', d: 'La routine technique : bends, picking, pentatonique, accords…' },
  { vue: 'apprendre', nom: 'Méthode', emoji: '📚', d: '120 exercices du niveau 1 au niveau 10, à ton rythme.' },
  { vue: 'partition', nom: 'Partition', emoji: '🎼', d: 'Lecteur complet : toutes les pistes, mixer, vitesse.' },
  { vue: 'metronome', nom: 'Métronome', emoji: '🥁', d: 'Le clic, pour bosser en place.' }
];
function renderOutils() {
  const el = document.getElementById('vue-outils');
  el.innerHTML = `<div class="carte prof-bulle">${avatar()}<p>Ta boîte à outils, pour bosser en dehors des leçons. Pas obligatoire : la leçon du jour suffit pour progresser.</p></div>
    <div class="grille-outils">${OUTILS.map(o => `<button class="outil" data-outil="${o.vue}"><span class="outil-emoji">${o.emoji}</span><b>${o.nom}</b><small>${o.d}</small></button>`).join('')}</div>`;
  el.querySelectorAll('[data-outil]').forEach(b => b.addEventListener('click', () => ouvrirOutil(b.dataset.outil)));
}
function ouvrirOutil(vue) {
  AudioPlayer.stop();
  document.querySelectorAll('.vue').forEach(x => x.classList.remove('actif'));
  document.getElementById('vue-' + vue).classList.add('actif');
  document.body.classList.add('avec-metro');
  let r = document.getElementById('retour-outils');
  if (!r) {
    r = document.createElement('button');
    r.id = 'retour-outils'; r.className = 'btn ghost';
    r.addEventListener('click', () => allerOnglet('outils'));
    document.querySelector('main').prepend(r);
  }
  const o = OUTILS.find(x => x.vue === vue);
  r.textContent = `← Boîte à outils · ${o ? o.emoji + ' ' + o.nom : ''}`;
  r.style.display = 'block';
  if (vue === 'partition') ouvrirPartition();
  window.scrollTo(0, 0);
}

// ---------- Applaudissements (bruit filtré, synthétisé) ----------
function applaudir(duree = 4) {
  try {
    const ctx = jingleCtx || (jingleCtx = new (window.AudioContext || window.webkitAudioContext)());
    const sr = ctx.sampleRate, n = Math.floor(sr * duree);
    const buf = ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let c = 0; c < 260; c++) { // des centaines de claquements courts, denses au début
        const t0 = Math.floor(Math.pow(Math.random(), 1.6) * (n - sr * 0.05));
        const amp = 0.25 + Math.random() * 0.35;
        for (let k = 0; k < sr * 0.03; k++) d[t0 + k] += (Math.random() * 2 - 1) * amp * Math.exp(-k / (sr * 0.006));
      }
    }
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1600; f.Q.value = 0.6;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.9, ctx.currentTime); g.gain.linearRampToValueAtTime(0, ctx.currentTime + duree);
    src.connect(f); f.connect(g); g.connect(ctx.destination); src.start();
  } catch (_) { /* pas de son */ }
}

// ---------- Affiche de concert ----------
function afficheSvg(c) {
  const date = new Date(c.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const x = s => esc(s).toUpperCase();
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 850" width="600" height="850">
    <defs><linearGradient id="fa" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b5cf6"/><stop offset=".55" stop-color="#ff4b8b"/><stop offset="1" stop-color="#ff9600"/></linearGradient>
    <radialGradient id="spot" cx=".5" cy="0" r=".9"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>
    <rect width="600" height="850" fill="url(#fa)"/><rect width="600" height="850" fill="url(#spot)"/>
    <rect x="24" y="24" width="552" height="802" fill="none" stroke="#fff" stroke-width="4" stroke-dasharray="14 10" rx="18"/>
    <text x="300" y="120" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-size="34" fill="#fff" letter-spacing="8">EN CONCERT</text>
    <text x="300" y="250" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-size="96" fill="#ffc800" stroke="#2b2150" stroke-width="4">${x(c.joueur || 'ARNAUD')}</text>
    <text x="300" y="330" text-anchor="middle" font-family="Arial, sans-serif" font-size="26" fill="#fff" font-style="italic">joue</text>
    <text x="300" y="410" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-size="${Math.min(46, Math.floor(720 / Math.max(1, c.titre.length)))}" fill="#fff">${x(c.titre)}</text>
    <text x="300" y="460" text-anchor="middle" font-family="Arial, sans-serif" font-size="24" fill="#fff" opacity=".9">reprise de ${esc(c.artiste || '?')}</text>
    <text x="300" y="610" text-anchor="middle" font-size="110">${c.salleEmoji}</text>
    <text x="300" y="690" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-size="38" fill="#fff">${x(c.salle)}</text>
    <text x="300" y="750" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" fill="#2b2150" font-weight="bold">${esc(date)}</text>
    <text x="300" y="800" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" fill="#fff" opacity=".8">Prof de guitare · avec Médi 🎸</text>
  </svg>`;
}

// En <img> : évite les conflits d'id de dégradés entre plusieurs SVG dans la page.
function afficheImg(c) {
  return `<img alt="Affiche" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(afficheSvg(c))}">`;
}

// Convertit l'affiche en PNG et propose de l'enregistrer.
function telechargerAffiche(c) {
  const img = new Image();
  const url = URL.createObjectURL(new Blob([afficheSvg(c)], { type: 'image/svg+xml' }));
  img.onload = () => {
    const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 1700;
    cv.getContext('2d').drawImage(img, 0, 0, 1200, 1700);
    URL.revokeObjectURL(url);
    const a = document.createElement('a');
    a.href = cv.toDataURL('image/png');
    a.download = `affiche-${c.titre.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`;
    document.body.appendChild(a); a.click(); a.remove();
  };
  img.src = url;
}

// ---------- Écran Boss ----------
async function renderBoss(el) {
  const m = morceauCourant;
  const e = Etat.get();
  const prog = e.prog[m.id] || { paliers: {} };
  const c = chapitres(planCourant).find(x => x.num === Seance.bossNum);
  if (!c) { Seance.etape = 0; return renderJouer(); }
  const premier = planCourant.sections[c.idx[0]], dernier = planCourant.sections[c.idx[c.idx.length - 1]];
  let vitesse = 1;
  el.innerHTML = `
    ${Seance.libre ? '' : stepper()}
    <div class="carte boss-carte">
      <div class="boss-tete">👹</div>
      <h3>Boss · ${esc(c.nom)}</h3>
      <p class="but">Enchaîne <b>tout le chapitre</b>, de « ${esc(premier.nom)} » à « ${esc(dernier.nom)} », à la vitesse du disque, sans t'arrêter. La guitare du disque est coupée : c'est toi qui joues.</p>
      <div class="meta">Mesures ${c.from + 1}-${c.to + 1}</div>
    </div>
    <div class="carte lecteur">
      <div class="coach" id="coach">👉 Appuie sur ▶. Un décompte, puis c'est parti.</div>
      <button class="btn ecouter gros guide" id="btn-boucle">▶ Affronter le boss</button>
      <div class="lecteur-infos"><span>Vitesse <b id="vitesse-actuelle">100 %</b></span><span>Tentatives <b id="compteur-boucles">0</b></span></div>
      <button class="btn valider gros" id="btn-ok">Boss battu ! 🏆</button>
      <button class="btn ghost" id="btn-pas-encore">Pas encore</button>
      <details class="reglages"><summary>⚙️ S'entraîner plus lentement</summary>
        <div class="seg" id="seg-vit">${[1, 0.85, 0.7].map(v => `<button data-v="${v}" class="${v === 1 ? 'actif' : ''}">${v * 100} %</button>`).join('')}</div>
        <p class="astuce">Le boss ne compte qu'à 100 %, mais tu peux t'entraîner plus lentement avant.</p>
      </details>
    </div>
    <div id="place-partition" class="carte partition-carte"><div class="astuce" id="pt-etat">Chargement de la partition…</div></div>
    <button class="btn ghost" id="btn-retour">${Seance.libre ? '← Retour' : 'Plus tard, passer à la récompense →'}</button>`;
  ProfAT.placer(el.querySelector('#place-partition'));
  await ProfAT.charger(m);
  ProfAT.afficher(c.from, c.to);
  ProfAT.son('sans');
  const etat = document.getElementById('pt-etat'); if (etat) etat.remove();
  ProfAT.hooks.boucle = n => {
    const co = document.getElementById('coach');
    if (co) co.innerHTML = '✅ Tout enchaîné sans t\'arrêter ? Appuie sur « Boss battu ! ». Sinon, ça repart en boucle.';
    const ok = document.getElementById('btn-ok'); if (ok) ok.classList.add('guide');
  };
  el.querySelector('#btn-boucle').addEventListener('click', ev => {
    ev.currentTarget.classList.remove('guide');
    if (ProfAT.joue) return ProfAT.stop();
    ProfAT.boucle(c.from, c.to, vitesse, {});
    const co = document.getElementById('coach'); if (co) co.innerHTML = '🎸 À toi de jouer ! Suis le curseur.';
  });
  el.querySelectorAll('#seg-vit button').forEach(b => b.addEventListener('click', () => {
    vitesse = parseFloat(b.dataset.v); ProfAT.setVitesse(vitesse);
    el.querySelectorAll('#seg-vit button').forEach(x => x.classList.toggle('actif', x === b));
  }));
  el.querySelector('#btn-ok').addEventListener('click', () => {
    if (vitesse < 1) { toast('Le boss se bat à 100 % : remets la vitesse du disque 😉'); return; }
    const e2 = Etat.get();
    const pr = e2.prog[m.id] || { piste: m.piste, paliers: {} };
    pr.boss = [...new Set([...(pr.boss || []), c.num])];
    e2.prog[m.id] = pr;
    const auj = jourIso(); e2.paliersJour = e2.paliersJour || {}; e2.paliersJour[auj] = (e2.paliersJour[auj] || 0) + 1;
    Etat.set(e2);
    ProfAT.stop();
    gagnerXp(100);
    fete(true); applaudir(3);
    modale(`${avatar('fete')}<h3>Boss battu ! 🏆</h3><p class="but">Tu enchaînes « ${esc(c.nom)} » en entier, à tempo. Ça, c'est un vrai bout de morceau.</p>`, 'La suite !', () => {
      Seance.palierFait = true;
      if (Seance.libre) { Seance.etape = 0; Seance.libre = false; } else Seance.etape = 3;
      renderJouer(); window.scrollTo(0, 0);
    });
  });
  el.querySelector('#btn-pas-encore').addEventListener('click', () => {
    const co = document.getElementById('coach');
    if (co) co.innerHTML = "💪 Normal, un boss ça résiste. Entraîne-toi à 85 % dans les réglages, puis retente à 100 %. Il tombera, souvent le lendemain.";
  });
  el.querySelector('#btn-retour').addEventListener('click', () => {
    ProfAT.stop();
    if (Seance.libre) { Seance.etape = 0; Seance.libre = false; } else Seance.etape = 3;
    renderJouer(); window.scrollTo(0, 0);
  });
}

// ---------- Scène : concert (morceau fini) ou "juste jouer" ----------
async function renderScene(el) {
  const m = morceauCourant;
  const concert = Seance.mode === 'concert';
  const fin = planCourant.sections[planCourant.sections.length - 1].to;
  let vitesse = 1, son = concert ? 'sans' : 'groupe';
  el.innerHTML = `
    <div class="carte ${concert ? 'scene-carte' : 'hero'}">
      ${concert ? '<div class="boss-tete">🎤</div><h3>Ton concert</h3>' : '<div class="boss-tete">🎸</div><h3>Juste jouer</h3>'}
      <p class="but">${concert
        ? `Le grand moment : <b>${esc(m.titre)}</b> en entier, du début à la fin, avec le groupe. La guitare du disque est coupée, la foule t'attend. Pas d'arrêt, pas de pression : profite.`
        : `Pas d'objectif, pas de palier : le morceau en entier avec le groupe, pour le plaisir. Joue ce que tu sais, improvise le reste.`}</p>
    </div>
    <div class="carte lecteur">
      <button class="btn ${concert ? 'valider' : 'ecouter'} gros" id="btn-boucle">${concert ? '▶ Monter sur scène' : '▶ Jouer avec le groupe'}</button>
      ${concert ? '' : `<div class="seg" id="seg-son">${['groupe', 'sans'].map(k => `<button data-son="${k}" class="${k === son ? 'actif' : ''}">${SON_LABEL[k]}</button>`).join('')}</div>
      <div class="seg" id="seg-vit">${[1, 0.85, 0.7].map(v => `<button data-v="${v}" class="${v === 1 ? 'actif' : ''}">${v * 100} %</button>`).join('')}</div>`}
      <div class="lecteur-infos"><span>Vitesse <b id="vitesse-actuelle">100 %</b></span><span>Mesures 1-${fin + 1}</span></div>
      ${concert ? '<button class="btn ghost" id="btn-fini">J\'ai fini le concert 🎉</button>' : ''}
    </div>
    <div id="place-partition" class="carte partition-carte"><div class="astuce" id="pt-etat">Chargement de la partition…</div></div>
    <button class="btn ghost" id="btn-retour">← Retour</button>`;
  ProfAT.placer(el.querySelector('#place-partition'));
  await ProfAT.charger(m);
  ProfAT.afficher(0, fin);
  ProfAT.son(son);
  const etat = document.getElementById('pt-etat'); if (etat) etat.remove();
  let termine = false;
  const finConcert = () => {
    if (termine || !concert) return;
    termine = true;
    ProfAT.stop();
    terminerConcert(m);
  };
  ProfAT.hooks.fin = finConcert;
  el.querySelector('#btn-boucle').addEventListener('click', () => {
    if (ProfAT.joue) return ProfAT.stop();
    ProfAT.boucle(0, fin, vitesse, { boucle: false });
  });
  const fini = el.querySelector('#btn-fini'); if (fini) fini.addEventListener('click', finConcert);
  el.querySelectorAll('#seg-son button').forEach(b => b.addEventListener('click', () => {
    son = b.dataset.son; ProfAT.son(son);
    el.querySelectorAll('#seg-son button').forEach(x => x.classList.toggle('actif', x === b));
  }));
  el.querySelectorAll('#seg-vit button').forEach(b => b.addEventListener('click', () => {
    vitesse = parseFloat(b.dataset.v); ProfAT.setVitesse(vitesse);
    el.querySelectorAll('#seg-vit button').forEach(x => x.classList.toggle('actif', x === b));
  }));
  el.querySelector('#btn-retour').addEventListener('click', () => {
    ProfAT.stop();
    if (!concert) { const e2 = Etat.get(); marquerJour(e2); Etat.set(e2); }
    Seance.etape = 0; Seance.mode = 'lecon'; garderEcran(false); renderJouer(); window.scrollTo(0, 0);
  });
}

async function terminerConcert(m) {
  applaudir(5);
  fete(true);
  const st = await statsTournee();
  const e = Etat.get();
  const c = { morceauId: m.id, titre: m.titre, artiste: m.artiste, salle: st.salle.nom, salleEmoji: st.salle.emoji, date: Date.now(), joueur: 'Arnaud' };
  e.concerts = [...(e.concerts || []), c];
  const pr = e.prog[m.id] || { piste: m.piste, paliers: {} };
  pr.concert = true; e.prog[m.id] = pr;
  e.seancesJours = [...new Set([...(e.seancesJours || []), jourIso()])];
  Etat.set(e);
  gagnerXp(200);
  const el = document.getElementById('vue-jouer');
  ProfAT.garer();
  el.innerHTML = `
    <div class="carte fin-seance">${avatar('fete')}<h3>Quel concert !</h3><div class="xp-gros">+200 XP</div>
      <p class="but">La foule est debout. Voici ton affiche, elle est à toi.</p></div>
    <div class="affiche">${afficheImg(c)}</div>
    <button class="btn valider gros" id="btn-dl">📥 Enregistrer l'affiche</button>
    <button class="btn ghost" id="btn-accueil">Choisir mon prochain morceau →</button>`;
  el.querySelector('#btn-dl').addEventListener('click', () => telechargerAffiche(c));
  el.querySelector('#btn-accueil').addEventListener('click', () => { Seance.etape = 0; Seance.mode = 'lecon'; allerOnglet('morceaux'); });
  renderProgres();
  window.scrollTo(0, 0);
}
