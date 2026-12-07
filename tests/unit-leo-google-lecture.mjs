// Tests unitaires isolés du socle lecture seule Gmail + Agenda pour « Léo en ligne ».
// Zéro appel réseau ; vérifie les scopes stricts, le fail-closed, la minimisation RGPD
// et la réutilisation crypto de api/_lib/drive.js.
// Usage : node tests/unit-leo-google-lecture.mjs
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  LEO_GOOGLE_SCOPES,
  GMAIL_READONLY_SCOPE,
  CALENDAR_READONLY_SCOPE,
  leoGoogleConfig,
  construireUrlAuthLeoGoogle,
  serialiserCookieLeoGoogle,
  effacerCookieLeoGoogle,
  normaliserMessageGmail,
  normaliserEvenementAgenda,
  lireBrefsMessagesGmail,
  lireEvenementsAgenda,
  generatePkce,
  encryptToken,
  decryptToken,
  signState,
  verifyState,
  MAX_EXTRAIT_CARACTERES,
} from '../api/_lib/leo-google-lecture.mjs';

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };

// 1. Scopes strictement lecture seule (jamais d'envoi ni d'écriture).
ok(LEO_GOOGLE_SCOPES.length === 2, 'exactement 2 scopes');
ok(LEO_GOOGLE_SCOPES.includes(GMAIL_READONLY_SCOPE), 'gmail.readonly présent');
ok(LEO_GOOGLE_SCOPES.includes(CALENDAR_READONLY_SCOPE), 'calendar.readonly présent');
for (const interdit of ['gmail.send', 'gmail.modify', 'gmail.compose', 'calendar.events']) {
  ok(!LEO_GOOGLE_SCOPES.join(' ').includes(interdit), `scope d'écriture interdit : ${interdit}`);
}

// 2. Configuration fail-closed.
ok(leoGoogleConfig({}).ok === false, 'env vide -> fail-closed');
const cleHex = crypto.randomBytes(32).toString('hex');
const cfg = leoGoogleConfig({
  LEO_GOOGLE_CLIENT_ID: 'client-123',
  LEO_GOOGLE_CLIENT_SECRET: 'secret-456',
  LEO_GOOGLE_REDIRECT_URI: 'https://ultima.example/api/leo-google/callback',
  LEO_GOOGLE_TOKEN_ENC_KEY: cleHex,
});
ok(cfg.ok === true, 'env complet -> ok');
ok(cfg.stateSecret !== cleHex && cfg.stateSecret.length > 0, 'stateSecret dérivé distinct de encKey');

// 3. URL OAuth PKCE S256 + include_granted_scopes=false.
const pkce = generatePkce();
const state = signState({ nonce: 'n1', v: pkce.verifier }, cfg.stateSecret);
ok(verifyState(state, cfg.stateSecret)?.nonce === 'n1', 'state HMAC vérifié');
const authUrl = construireUrlAuthLeoGoogle(cfg, { state, challenge: pkce.challenge });
ok(authUrl.includes('code_challenge_method=S256'), 'PKCE S256');
ok(authUrl.includes('include_granted_scopes=false'), 'pas d’héritage silencieux de scopes');
ok(authUrl.includes('gmail.readonly') && authUrl.includes('calendar.readonly'), 'scopes readonly dans URL');
assert.throws(() => construireUrlAuthLeoGoogle({ ok: false }, { state, challenge: pkce.challenge }), /config_leo_google_incomplete/); n++;

// 4. Chiffrement AES-256-GCM réutilisé et cookies sécurisés.
const ch = encryptToken('refresh-token-test', cleHex);
ok(decryptToken(ch, cleHex) === 'refresh-token-test', 'roundtrip AES-256-GCM');
const cookie = serialiserCookieLeoGoogle('leo_google_oauth', 'val');
ok(cookie.includes('HttpOnly') && cookie.includes('Secure') && cookie.includes('SameSite=Lax') && cookie.includes('Path=/api/leo-google'), 'attributs cookie');
ok(effacerCookieLeoGoogle('leo_google_oauth').includes('Max-Age=0'), 'effacement cookie');

// 5. Minimisation Gmail (métadonnées + extrait borné, zéro corps complet).
const msg = normaliserMessageGmail({
  id: 'm1',
  threadId: 't1',
  labelIds: ['INBOX', 'UNREAD'],
  snippet: 'A'.repeat(300),
  payload: {
    headers: [
      { name: 'From', value: 'Jeremy <jeremy@klima.example>' },
      { name: 'Subject', value: 'Devis AY42' },
      { name: 'Date', value: 'Mon, 7 Dec 2026 09:00:00 +0100' },
    ],
    body: { data: 'corps-confidentiel-a-ne-pas-exposer' },
  },
});
ok(msg.objet === 'Devis AY42' && msg.non_lu === true && msg.non_autoritatif === true, 'métadonnées Gmail normalisées');
ok(msg.extrait.length === MAX_EXTRAIT_CARACTERES, 'extrait borné');
ok(!JSON.stringify(msg).includes('corps-confidentiel'), 'corps complet jamais exposé');

// 6. Minimisation Agenda (pas d'emails d'invités, annulations ignorées).
ok(normaliserEvenementAgenda({ id: 'e0', status: 'cancelled' }) === null, 'événement annulé écarté');
const ev = normaliserEvenementAgenda({
  id: 'e1',
  status: 'confirmed',
  summary: 'Point chantier Lepercq',
  location: 'Lyon 3e',
  start: { dateTime: '2026-12-08T09:00:00+01:00' },
  end: { dateTime: '2026-12-08T10:00:00+01:00' },
  attendees: [{ email: 'client.prive@example.com' }, { email: 'poseur@example.com' }],
});
ok(ev.nb_participants === 2 && ev.non_autoritatif === true, 'compteur participants sans emails');
ok(!JSON.stringify(ev).includes('client.prive@example.com'), 'emails invités jamais exposés');

// 7. Lectures mockées Gmail + Agenda + fail-closed sans jeton.
const sansJeton = await lireBrefsMessagesGmail('');
ok(sansJeton.ok === false && sansJeton.erreur === 'jeton_absent', 'rejet sans jeton');

const gmailRes = await lireBrefsMessagesGmail('tok-1', { limite: 2 }, {
  fetchImpl: async (url) => {
    if (url.includes('/messages?')) {
      return { ok: true, json: async () => ({ messages: [{ id: 'm1' }] }) };
    }
    ok(url.includes('format=metadata'), 'appel Gmail strictement en format=metadata');
    return {
      ok: true,
      json: async () => ({
        id: 'm1',
        threadId: 't1',
        snippet: 'Bonjour Paul',
        labelIds: ['UNREAD'],
        payload: { headers: [{ name: 'Subject', value: 'Relance' }, { name: 'From', value: 'A' }] },
      }),
    };
  },
});
ok(gmailRes.ok === true && gmailRes.messages.length === 1 && gmailRes.messages[0].objet === 'Relance', 'lecture Gmail mockée OK');

const calRes = await lireEvenementsAgenda('tok-1', { debutIso: '2026-12-07T00:00:00Z', finIso: '2026-12-14T00:00:00Z' }, {
  fetchImpl: async (url) => {
    ok(url.includes('singleEvents=true') && url.includes('orderBy=startTime'), 'paramètres Agenda conformes');
    return { ok: true, json: async () => ({ items: [{ id: 'e1', summary: 'RDV', start: { dateTime: '2026-12-08T10:00:00Z' }, end: { dateTime: '2026-12-08T11:00:00Z' } }] }) };
  },
});
ok(calRes.ok === true && calRes.evenements.length === 1 && calRes.evenements[0].titre === 'RDV', 'lecture Agenda mockée OK');

console.log(`unit-leo-google-lecture : ${n} vérifications vertes`);
