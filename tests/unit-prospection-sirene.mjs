// Tests unitaires isolés du client Sirene pour l'agent prospection (zéro appel réseau).
// Usage : node tests/unit-prospection-sirene.mjs
import assert from 'node:assert/strict';
import {
  resoudreCodeNaf,
  construireUrlSirene,
  normaliserResultatSirene,
  filtrerProspectsSirene,
  rechercherProspectsSirene,
  MAX_LOT,
} from '../outils/prospection-sirene.mjs';

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };

// 1. Résolution NAF par métier ou code explicite.
ok(resoudreCodeNaf({ metier: 'clim' }) === '43.22B', 'clim -> 43.22B');
ok(resoudreCodeNaf({ metier: 'Électricité' }) === '43.21A', 'électricité -> 43.21A');
ok(resoudreCodeNaf({ naf: '43.22b' }) === '43.22B', 'naf normalisé en majuscule');
ok(resoudreCodeNaf({ naf: 'invalide' }) === null, 'naf invalide refusé');

// 2. Construction d'URL bornée et fail-closed.
const url = construireUrlSirene({ metier: 'clim', departement: '69', rge: true, limite: 99 });
ok(url.includes('activite_principale=43.22B'), 'NAF dans URL');
ok(url.includes('departement=69'), 'département dans URL');
ok(url.includes('est_rge=true'), 'filtre RGE dans URL');
ok(url.includes('etat_administratif=A'), 'actifs uniquement');
ok(url.includes('per_page=25'), 'marge per_page=25 respectée pour absorber les filtres');

assert.throws(() => construireUrlSirene({ departement: '69' }), /critere_metier_ou_naf_requis/); n++;
assert.throws(() => construireUrlSirene({ metier: 'clim' }), /zone_requise/); n++;
assert.throws(() => construireUrlSirene({ metier: 'clim', departement: '999' }), /departement_invalide/); n++;
assert.throws(() => construireUrlSirene({ metier: 'clim', codePostal: '6900' }), /code_postal_invalide/); n++;

// 3. Minimisation RGPD : aucun dirigeant ni coordonnée personnelle ne passe.
const brut = {
  siren: '531757029',
  nom_complet: 'ACME CLIM LYON',
  activite_principale: '43.22B',
  etat_administratif: 'A',
  tranche_effectif_salarie: '11',
  date_creation: '2018-04-12',
  opposition_diffusion_commerciale: false,
  dirigeants: [{ nom: 'DUPONT', prenoms: 'Jean', date_de_naissance: '1980-01' }],
  siege: {
    siret: '53175702900018',
    libelle_commune: 'LYON',
    code_postal: '69003',
    departement: '69',
  },
  complements: { est_rge: true },
};
const norm = normaliserResultatSirene(brut, '2026-12-07');
ok(norm.siret === '53175702900018', 'SIRET conservé');
ok(norm.est_rge === true, 'statut RGE conservé');
ok(!('dirigeants' in norm), 'dirigeants supprimés (RGPD)');
ok(!JSON.stringify(norm).includes('DUPONT'), 'aucun nom de dirigeant dans la sortie');

// 4. Filtrage : écarte inactifs, opposition diffusion, SIRET déjà connus et doublons.
const { lot, ecartes } = filtrerProspectsSirene([
  norm,
  { ...norm }, // doublon
  { ...norm, siret: '11111111100011', etat_administratif: 'C' }, // inactif
  { ...norm, siret: '22222222200022', opposition_diffusion: true }, // opposition RGPD
  { ...norm, siret: '33333333300033' }, // déjà connu
], { exclureSirets: ['33333333300033'] });

ok(lot.length === 1 && lot[0].siret === '53175702900018', 'seul le prospect qualifié actif passe');
ok(ecartes.doublons === 1, 'doublon compté');
ok(ecartes.inactifs === 1, 'inactif compté');
ok(ecartes.opposition === 1, 'opposition comptée');
ok(ecartes.deja_connus === 1, 'déjà connu compté');

// 5. Recherche avec mock fetch : succès et repli fail-closed sur erreur.
const okRes = await rechercherProspectsSirene(
  { metier: 'clim', departement: '69' },
  { fetchImpl: async () => ({ ok: true, json: async () => ({ total_results: 42, results: [brut] }) }) }
);
ok(okRes.ok === true && okRes.lot.length === 1 && okRes.total_disponible === 42, 'recherche nominale OK');

const errHttp = await rechercherProspectsSirene(
  { metier: 'clim', departement: '69' },
  { fetchImpl: async () => ({ ok: false, status: 503 }) }
);
ok(errHttp.ok === false && errHttp.repli === 'ademe-rge', 'repli ADEME RGE sur HTTP 503');

const errNet = await rechercherProspectsSirene(
  { metier: 'clim', departement: '69' },
  { fetchImpl: async () => { throw new Error('ECONNRESET'); } }
);
ok(errNet.ok === false && errNet.erreur === 'reseau_indisponible' && errNet.repli === 'ademe-rge', 'repli ADEME RGE sur erreur réseau');

console.log(`unit-prospection-sirene : ${n} vérifications vertes`);
