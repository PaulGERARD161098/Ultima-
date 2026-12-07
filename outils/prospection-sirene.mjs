// Client Sirene (API Recherche d'entreprises, data.gouv.fr, sans clé) pour l'agent `prospection`.
// - Qualifie un lot court (10 à 20 pros actifs max) par zone + métier (code NAF).
// - Minimisation RGPD : JAMAIS de dirigeants, ni coordonnées personnelles ; écarte les
//   entreprises en opposition à la diffusion commerciale ou non actives.
// - Lecture seule : n'écrit rien en base, ne dépose aucun brouillon, n'envoie rien.
// Usage CLI :
//   node outils/prospection-sirene.mjs --metier clim --departement 69 [--rge] [--limite 15]
//   node outils/prospection-sirene.mjs --naf 43.22B --code-postal 69003 [--exclure 12345678900012]
import { fileURLToPath } from 'node:url';

export const SIRENE_ENDPOINT = 'https://recherche-entreprises.api.gouv.fr/search';
export const MAX_LOT = 20;
export const DEFAUT_LOT = 15;
export const TIMEOUT_MS = 8000;

export const NAF_PAR_METIER = Object.freeze({
  clim: '43.22B',
  climatisation: '43.22B',
  pac: '43.22B',
  chauffage: '43.22B',
  plomberie: '43.22A',
  electricite: '43.21A',
  isolation: '43.29A',
  menuiserie: '43.32A',
  maconnerie: '43.99C',
  couverture: '43.91B',
  peinture: '43.34Z',
  platrerie: '43.31Z',
});

const NAF_RE = /^\d{2}\.\d{2}[A-Z]$/;
const DEPT_RE = /^(?:0[1-9]|[1-8]\d|9[0-5]|2[AB]|97[1-6])$/i;
const CP_RE = /^\d{5}$/;
const SIRET_RE = /^\d{14}$/;

function normaliserCle(valeur) {
  if (typeof valeur !== 'string') return '';
  return valeur.toLocaleLowerCase('fr').normalize('NFD').replace(/\p{M}/gu, '').trim();
}

export function resoudreCodeNaf({ metier, naf } = {}) {
  if (typeof naf === 'string' && naf.trim()) {
    const propre = naf.trim().toUpperCase();
    return NAF_RE.test(propre) ? propre : null;
  }
  if (typeof metier === 'string' && metier.trim()) {
    return NAF_PAR_METIER[normaliserCle(metier)] || null;
  }
  return null;
}

export function construireUrlSirene(criteres = {}) {
  const naf = resoudreCodeNaf(criteres);
  const dept = typeof criteres.departement === 'string' ? criteres.departement.trim().toUpperCase() : '';
  const cp = typeof criteres.codePostal === 'string' ? criteres.codePostal.trim() : '';
  const q = typeof criteres.q === 'string' ? criteres.q.trim() : '';

  if (!naf && !q) {
    throw new Error('critere_metier_ou_naf_requis');
  }
  if (dept && !DEPT_RE.test(dept)) {
    throw new Error('departement_invalide');
  }
  if (cp && !CP_RE.test(cp)) {
    throw new Error('code_postal_invalide');
  }
  if (!dept && !cp && !q) {
    throw new Error('zone_requise');
  }

  const brutLimite = Number.parseInt(criteres.limite ?? DEFAUT_LOT, 10);
  const limite = Number.isFinite(brutLimite) ? Math.min(Math.max(brutLimite, 1), MAX_LOT) : DEFAUT_LOT;
  const perPage = Math.min(25, Math.max(limite, 25));

  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (naf) params.set('activite_principale', naf);
  if (dept) params.set('departement', dept);
  if (cp) params.set('code_postal', cp);
  if (criteres.rge === true) params.set('est_rge', 'true');
  params.set('etat_administratif', 'A');
  params.set('per_page', String(perPage));
  params.set('page', '1');

  return `${SIRENE_ENDPOINT}?${params.toString()}`;
}

// Normalisation avec minimisation RGPD stricte : aucun dirigeant, aucune coordonnée personnelle.
export function normaliserResultatSirene(brut, dateVerif = new Date().toISOString().slice(0, 10)) {
  if (!brut || typeof brut !== 'object') return null;
  const siege = brut.siege && typeof brut.siege === 'object' ? brut.siege : {};
  const complements = brut.complements && typeof brut.complements === 'object' ? brut.complements : {};
  const siret = typeof siege.siret === 'string' ? siege.siret.trim() : '';
  const siren = typeof brut.siren === 'string' ? brut.siren.trim() : '';
  if (!SIRET_RE.test(siret) && !/^\d{9}$/.test(siren)) return null;

  return {
    siren,
    siret,
    denomination: typeof brut.nom_complet === 'string' && brut.nom_complet.trim()
      ? brut.nom_complet.trim()
      : (typeof brut.nom_raison_sociale === 'string' ? brut.nom_raison_sociale.trim() : ''),
    commune: typeof siege.libelle_commune === 'string' ? siege.libelle_commune.trim() : '',
    code_postal: typeof siege.code_postal === 'string' ? siege.code_postal.trim() : '',
    departement: typeof siege.departement === 'string' ? siege.departement.trim() : '',
    code_naf: typeof brut.activite_principale === 'string' ? brut.activite_principale.trim() : '',
    tranche_effectif: typeof brut.tranche_effectif_salarie === 'string' ? brut.tranche_effectif_salarie.trim() : null,
    date_creation: typeof brut.date_creation === 'string' ? brut.date_creation.trim() : null,
    etat_administratif: typeof brut.etat_administratif === 'string' ? brut.etat_administratif.trim() : '',
    est_rge: complements.est_rge === true,
    opposition_diffusion: brut.opposition_diffusion_commerciale === true,
    source: 'recherche-entreprises.api.gouv.fr',
    verifie_le: dateVerif,
  };
}

export function filtrerProspectsSirene(prospects, { exclureSirets = [], limite = DEFAUT_LOT } = {}) {
  const exclus = new Set(
    (Array.isArray(exclureSirets) ? exclureSirets : [])
      .map((s) => String(s || '').replace(/\s+/g, ''))
      .filter((s) => SIRET_RE.test(s))
  );
  const vus = new Set();
  const lot = [];
  const ecartes = { inactifs: 0, opposition: 0, deja_connus: 0, doublons: 0 };
  const max = Math.min(Math.max(Number.parseInt(limite, 10) || DEFAUT_LOT, 1), MAX_LOT);

  for (const p of Array.isArray(prospects) ? prospects : []) {
    if (!p) continue;
    if (p.etat_administratif !== 'A') {
      ecartes.inactifs++;
      continue;
    }
    if (p.opposition_diffusion === true) {
      ecartes.opposition++;
      continue;
    }
    if (p.siret && exclus.has(p.siret)) {
      ecartes.deja_connus++;
      continue;
    }
    const cle = p.siret || p.siren;
    if (vus.has(cle)) {
      ecartes.doublons++;
      continue;
    }
    vus.add(cle);
    const { opposition_diffusion: _ignore, ...propre } = p;
    lot.push(propre);
    if (lot.length >= max) break;
  }

  return { lot, ecartes, total_brut: Array.isArray(prospects) ? prospects.length : 0 };
}

export async function rechercherProspectsSirene(criteres = {}, { fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS } = {}) {
  let url;
  try {
    url = construireUrlSirene(criteres);
  } catch (err) {
    return { ok: false, erreur: err.message, repli: 'ademe-rge' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res || !res.ok) {
      return { ok: false, erreur: `http_${res?.status ?? 'inconnu'}`, repli: 'ademe-rge' };
    }
    const data = await res.json();
    if (!data || !Array.isArray(data.results)) {
      return { ok: false, erreur: 'reponse_invalide', repli: 'ademe-rge' };
    }
    const dateVerif = new Date().toISOString().slice(0, 10);
    const normalises = data.results
      .map((r) => normaliserResultatSirene(r, dateVerif))
      .filter(Boolean);
    const { lot, ecartes, total_brut } = filtrerProspectsSirene(normalises, {
      exclureSirets: criteres.exclureSirets,
      limite: criteres.limite,
    });
    return {
      ok: true,
      source: 'recherche-entreprises.api.gouv.fr',
      verifie_le: dateVerif,
      total_disponible: Number.isSafeInteger(data.total_results) ? data.total_results : total_brut,
      lot,
      ecartes,
    };
  } catch (err) {
    const code = err?.name === 'AbortError' ? 'timeout' : 'reseau_indisponible';
    return { ok: false, erreur: code, repli: 'ademe-rge' };
  } finally {
    clearTimeout(timer);
  }
}

function lireArgs(argv) {
  const opts = { exclureSirets: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--metier') opts.metier = argv[++i];
    else if (a === '--naf') opts.naf = argv[++i];
    else if (a === '--departement') opts.departement = argv[++i];
    else if (a === '--code-postal') opts.codePostal = argv[++i];
    else if (a === '--q') opts.q = argv[++i];
    else if (a === '--limite') opts.limite = argv[++i];
    else if (a === '--rge') opts.rge = true;
    else if (a === '--exclure') {
      const liste = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
      opts.exclureSirets.push(...liste);
    }
  }
  return opts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const res = await rechercherProspectsSirene(lireArgs(process.argv.slice(2)));
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(1);
}
