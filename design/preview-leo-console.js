// Maquette « Léo en ligne » — un seul comportement : montrer qu'un connecteur muet
// se dit « non lu » et jamais « rien ». Aucun appel réseau, aucune donnée réelle.
(function () {
  'use strict';
  var bouton = document.getElementById('simuler-muet');
  var liste = document.getElementById('etats-lecture');
  if (!bouton || !liste) return;

  var agenda = liste.querySelectorAll('li')[1];
  var mot = agenda.querySelector('.etat-mot');
  var muet = false;

  bouton.addEventListener('click', function () {
    muet = !muet;
    agenda.setAttribute('data-etat', muet ? 'muet' : 'ok');
    mot.textContent = muet ? 'non lu' : 'lu';
    bouton.textContent = muet
      ? 'Rétablir l’Agenda'
      : 'Simuler : l’Agenda ne répond plus';
  });
}());
