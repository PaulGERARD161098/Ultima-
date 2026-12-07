// Socle serveur lecture seule Gmail + Agenda pour « Léo en ligne ».
// Réutilise le cœur cryptographique validé de `api/_lib/drive.js` (PKCE S256,
// chiffrement AES-256-GCM clé hors base, cookie d'état signé HMAC-SHA256).
//
// Invariants de sécurité :
//  - Scopes STRICTEMENT lecture seule : gmail.readonly + calendar.readonly.
//    Aucun scope d'envoi, de modification ni de suppression.
//  - include_granted_scopes=false : n'hérite jamais d'un scope d'écriture antérieur.
//  - Minimisation des données : métadonnées Gmail (From, Subject, Date, extrait borné
//    à 180 car., jamais le corps complet ni les pièces jointes) ; Agenda sans emails
//    bruts des invités (compteur seul).
//  - Fail-closed : si une variable env manque → ok: false (aucun appel sortant).
import {
  GOOGLE_AUTH_ENDPOINT,
  generatePkce,
  encryptToken,
  decryptToken,
  signState,
  verifyState,
  parseCookies,
} from './drive.js';

export { generatePkce, encryptToken, decryptToken, signState, verifyState, parseCookies };

export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const CALENDAR_READONLY_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
export const LEO_GOOGLE_SCOPES = Object.freeze([GMAIL_READONLY_SCOPE, CALENDAR_READONLY_SCOPE]);

export const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';
export const CALENDAR_API_BASE = 'https://www.googleapis.com/calendar/v3/calendars/primary';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

export const MAX_MESSAGES_GMAIL = 15;
export const MAX_EVENEMENTS_AGENDA = 20;
export const MAX_EXTRAIT_CARACTERES = 180;
export const TIMEOUT_GOOGLE_MS = 8000;

export const COOKIE_LEO_GOOGLE_OAUTH = 'leo_google_oauth';
export const COOKIE_LEO_GOOGLE_EXCHANGE = 'leo_google_exchange';

export function leoGoogleConfig(env = process.env) {
  const clientId = env.LEO_GOOGLE_CLIENT_ID || '';
  const clientSecret = env.LEO_GOOGLE_CLIENT_SECRET || '';
  const redirectUri = env.LEO_GOOGLE_REDIRECT_URI || '';
  const encKey = env.LEO_GOOGLE_TOKEN_ENC_KEY || '';
  const stateSecret = env.LEO_GOOGLE_STATE_SECRET || (encKey ? `leo-google-state:${encKey}` : '');
  const ok = Boolean(clientId && clientSecret && redirectUri && encKey);
  return { ok, clientId, clientSecret, redirectUri, encKey, stateSecret };
}

export function construireUrlAuthLeoGoogle(cfg, { state, challenge }) {
  if (!cfg?.ok) throw new Error('config_leo_google_incomplete');
  if (!state || !challenge) throw new Error('pkce_ou_state_manquant');
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: 'code',
    scope: LEO_GOOGLE_SCOPES.join(' '),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt: 'consent',
    state,
    include_granted_scopes: 'false',
  });
  return `${GOOGLE_AUTH_ENDPOINT}?${params.toString()}`;
}

export function serialiserCookieLeoGoogle(nom, valeur, { maxAge = 600 } = {}) {
  return `${nom}=${encodeURIComponent(valeur)}; Max-Age=${maxAge}; Path=/api/leo-google; HttpOnly; Secure; SameSite=Lax`;
}

export function effacerCookieLeoGoogle(nom) {
  return `${nom}=; Max-Age=0; Path=/api/leo-google; HttpOnly; Secure; SameSite=Lax`;
}

function bornerTexte(valeur, max = MAX_EXTRAIT_CARACTERES) {
  if (typeof valeur !== 'string') return '';
  const propre = valeur.replace(/\s+/g, ' ').trim();
  return propre.length > max ? `${propre.slice(0, max - 1)}…` : propre;
}

function lireEntete(headers, nom) {
  if (!Array.isArray(headers)) return '';
  const cible = nom.toLowerCase();
  const h = headers.find((x) => typeof x?.name === 'string' && x.name.toLowerCase() === cible);
  return typeof h?.value === 'string' ? h.value.trim() : '';
}

export function normaliserMessageGmail(brut) {
  if (!brut || typeof brut !== 'object' || typeof brut.id !== 'string') return null;
  const headers = brut.payload?.headers;
  return {
    id: brut.id,
    fil_id: typeof brut.threadId === 'string' ? brut.threadId : '',
    expediteur: bornerTexte(lireEntete(headers, 'From'), 120),
    objet: bornerTexte(lireEntete(headers, 'Subject'), 160),
    date: bornerTexte(lireEntete(headers, 'Date'), 64),
    extrait: bornerTexte(brut.snippet || '', MAX_EXTRAIT_CARACTERES),
    non_lu: Array.isArray(brut.labelIds) && brut.labelIds.includes('UNREAD'),
    source: 'gmail-readonly',
    non_autoritatif: true,
  };
}

export function normaliserEvenementAgenda(brut) {
  if (!brut || typeof brut !== 'object' || typeof brut.id !== 'string') return null;
  if (brut.status === 'cancelled') return null;
  const debut = brut.start?.dateTime || brut.start?.date || '';
  const fin = brut.end?.dateTime || brut.end?.date || '';
  return {
    id: brut.id,
    titre: bornerTexte(brut.summary || '(Sans titre)', 140),
    debut,
    fin,
    lieu: bornerTexte(brut.location || '', 120),
    nb_participants: Array.isArray(brut.attendees) ? brut.attendees.length : 0,
    source: 'google-calendar-readonly',
    non_autoritatif: true,
  };
}

async function fetchJsonBorne(url, accessToken, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_GOOGLE_MS) {
  if (typeof accessToken !== 'string' || !accessToken.trim()) {
    return { ok: false, erreur: 'jeton_absent' };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res || !res.ok) {
      return { ok: false, erreur: `http_${res?.status ?? 'inconnu'}` };
    }
    const data = await res.json();
    return { ok: true, data };
  } catch (err) {
    return { ok: false, erreur: err?.name === 'AbortError' ? 'timeout' : 'reseau_indisponible' };
  } finally {
    clearTimeout(timer);
  }
}

export async function lireBrefsMessagesGmail(accessToken, { limite = 10, requete = 'in:inbox' } = {}, { fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_GOOGLE_MS } = {}) {
  const max = Math.min(Math.max(Number.parseInt(limite, 10) || 10, 1), MAX_MESSAGES_GMAIL);
  const q = typeof requete === 'string' && requete.trim() ? requete.trim() : 'in:inbox';
  const listUrl = `${GMAIL_API_BASE}/messages?${new URLSearchParams({ maxResults: String(max), q }).toString()}`;
  const liste = await fetchJsonBorne(listUrl, accessToken, fetchImpl, timeoutMs);
  if (!liste.ok) return liste;

  const refs = Array.isArray(liste.data?.messages) ? liste.data.messages.slice(0, max) : [];
  const messages = [];
  for (const ref of refs) {
    if (typeof ref?.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(ref.id)) continue;
    const metaParams = new URLSearchParams({ format: 'metadata' });
    for (const h of ['From', 'Subject', 'Date']) metaParams.append('metadataHeaders', h);
    const metaUrl = `${GMAIL_API_BASE}/messages/${encodeURIComponent(ref.id)}?${metaParams.toString()}`;
    const detail = await fetchJsonBorne(metaUrl, accessToken, fetchImpl, timeoutMs);
    if (!detail.ok) continue;
    const norm = normaliserMessageGmail(detail.data);
    if (norm) messages.push(norm);
  }

  return { ok: true, source: 'gmail-readonly', messages };
}

export async function lireEvenementsAgenda(accessToken, { debutIso, finIso, limite = 15 } = {}, { fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_GOOGLE_MS } = {}) {
  const max = Math.min(Math.max(Number.parseInt(limite, 10) || 15, 1), MAX_EVENEMENTS_AGENDA);
  const maintenant = new Date();
  const timeMin = typeof debutIso === 'string' && debutIso ? debutIso : maintenant.toISOString();
  const timeMax = typeof finIso === 'string' && finIso
    ? finIso
    : new Date(maintenant.getTime() + 7 * 86_400_000).toISOString();

  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(max),
    timeMin,
    timeMax,
  });
  const url = `${CALENDAR_API_BASE}/events?${params.toString()}`;
  const res = await fetchJsonBorne(url, accessToken, fetchImpl, timeoutMs);
  if (!res.ok) return res;

  const items = Array.isArray(res.data?.items) ? res.data.items : [];
  const evenements = items.map(normaliserEvenementAgenda).filter(Boolean).slice(0, max);
  return { ok: true, source: 'google-calendar-readonly', evenements };
}
