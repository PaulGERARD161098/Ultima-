// Parcours sur données fictives. Les objets métier et les réponses du modèle
// ne sont jamais simulés comme preuve d'une écriture ou d'une décision réelle.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { construireSysteme, joindreEtatConversation, validerEtatQuadrant } from '../api/_lib/leo.js';
import { selectionnerCompetences } from '../api/_lib/leo-competences-selection.mjs';
import { ouvrirSuivi, confirmerJalon, hydraterSuiviCheckpoint, bilanSuivi } from '../js/leo-interaction.mjs';
import { rechercher, valider } from '../outils/journal-apprentissages/consulter.mjs';

const scope = 'renoboost-ia';
const user = content => ({ role: 'user', content });
const selection = (...messages) => selectionnerCompetences(scope, messages.map(user));
assert.ok(selection('On démarre, j’ai 30 minutes').noms.includes('rythme-direction'));
const achat = 'Qui fournit les goulottes ?';
assert.ok(selection(achat, 'Reprends le deuxième').noms.includes('achats-chantier'));
assert.ok(!selection(achat, 'Changeons de sujet, prépare mon RDV').noms.includes('achats-chantier'));

const question = 'Ai-je déjà répondu au dossier fictif Orion ?';
const messages = [user(question)];
const contexte = libelle => validerEtatQuadrant({ listes: { Documents: [{ libelle }] } }).etat;
for (const titre of ['Orion', 'Orion — brouillon', 'Orion — réponse envoyée']) {
  const [tour] = joindreEtatConversation(messages, contexte(titre));
  const source = JSON.parse(tour.content[0].text);
  assert.equal(source.provenance, 'navigateur_client');
  assert.equal(source.date_mesure, null);
  assert.deepEqual(source.donnees.listes.Documents, [{ libelle: titre }]);
  assert.equal(tour.content[1].text, question);
}
assert.equal(joindreEtatConversation(messages, null), messages);
const instructions = construireSysteme(scope, true, messages);
assert.ok(instructions.includes('Ta version produit est Léo LV2.'));
assert.ok(instructions.includes('tu n’as ni Gmail, ni Drive, ni agenda'));

const plan = { titre: 'Traiter un appel fictif', etapes: ['Consigner la note', 'Préparer le brouillon', 'Créer le rappel'] };
const suivi = { ...ouvrirSuivi(plan), task_id: '00000000-0000-4000-8000-000000000001' };
const apresNote = confirmerJalon(suivi, 0, suivi.revision);
const reprise = hydraterSuiviCheckpoint(JSON.parse(JSON.stringify(apresNote)));
assert.equal(bilanSuivi(reprise).prochain, plan.etapes[1]);
assert.deepEqual(confirmerJalon(reprise, 0, reprise.revision).confirmes, [0]);
assert.equal(bilanSuivi(confirmerJalon(reprise, 1, reprise.revision)).prochain, plan.etapes[2]);

const compose = selection('Compare la facture aux achats de fournitures et prépare le mail au poseur');
for (const nom of ['achats-chantier', 'suivi-sous-traitants', 'email-naturel']) assert.ok(compose.noms.includes(nom));
assert.ok(compose.texte.length <= 10000);

const journal = JSON.parse(readFileSync(new URL('./fixtures/journal-apprentissages.json', import.meta.url), 'utf8'));
const regle = 'Vérifier qui fournit chaque élément dans les pièces du chantier concerné.';
const titreRegle = 'Vérifier les responsabilités';
const lecons = '**' + titreRegle + '**\n' + regle;
const observation = {
  ...journal.entrees[0], cas: 'Chantier fictif Aurore', constat: 'Le poseur fournit les goulottes sur Aurore.',
  statut: 'relie_a_une_lecon', lecon_canonique: { chemin: 'memoire/LECONS.md', titre: titreRegle },
  mots_cles: ['goulottes', 'attribution'], piste: regle, limites: 'Attribution confirmée uniquement pour Aurore.'
};
journal.entrees = [observation];
const memoire = { journal: valider(journal, lecons), lecons };
for (const chantier of ['Aurore', 'Boréal']) {
  const resultat = rechercher(memoire, 'attribution goulottes ' + chantier);
  assert.equal(resultat.observations.length, 1);
  assert.equal(resultat.observations[0].entree.limites, observation.limites);
  assert.deepEqual(resultat.regles.map(r => r.texte), [lecons]);
}
assert.ok(instructions.includes('un brouillon établit seulement sa préparation'));
assert.ok(instructions.includes('dossier, projet ou règle générale'));
const consulter = (entree, texte) => rechercher({ journal: { ...journal, entrees: [entree] }, lecons: texte }, 'goulottes');
assert.deepEqual(consulter({ ...observation, statut: 'observation', lecon_canonique: null }, lecons).regles, []);
assert.deepEqual(consulter(observation, lecons + '\n' + lecons).regles, []);
assert.deepEqual(consulter(observation, '**Autre titre**\nOn cite : ' + titreRegle).regles, []);
assert.deepEqual(consulter({ ...observation, statut: 'retire' }, lecons).regles, []);
console.log('Cinq parcours de composants réussis sur données fictives.');
