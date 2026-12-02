// Logiciel TVA : chiffrement de bout en bout des données envoyées en base. Tout est chiffré dans
// le navigateur avec une clé tirée d'un mot de passe que seule la personne connaît (PBKDF2-SHA-256,
// 600 000 tours, sel aléatoire ; AES-GCM 256 bits, vecteur aléatoire à chaque envoi) : la base ne
// reçoit qu'un contenu illisible, ni Supabase ni l'hébergeur ni l'administrateur de la base ne
// peuvent le lire. Mot de passe perdu = données illisibles, sans recours.
//
// Web Crypto seulement (navigateur, et Node 20+ pour le banc). Le contenu est compressé (gzip)
// avant chiffrement quand CompressionStream existe.

const TOURS = 600000;
const TEMOIN = "nvm-tva:cle-ok";
const sub = () => globalThis.crypto.subtle;

function versBase64(octets) {
  let s = "";
  for (let i = 0; i < octets.length; i += 0x8000) s += String.fromCharCode(...octets.subarray(i, i + 0x8000));
  return btoa(s);
}
function depuisBase64(texte) {
  const s = atob(texte);
  const o = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) o[i] = s.charCodeAt(i);
  return o;
}
async function transformer(octets, flux) {
  return new Uint8Array(await new Response(new Blob([octets]).stream().pipeThrough(flux)).arrayBuffer());
}

export const nouveauSel = () => versBase64(globalThis.crypto.getRandomValues(new Uint8Array(16)));

// Clé AES non exportable tirée du mot de passe et du sel du dossier.
export async function deriverCle(motDePasse, sel) {
  const base = await sub().importKey("raw", new TextEncoder().encode(String(motDePasse).normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return sub().deriveKey({ name: "PBKDF2", salt: depuisBase64(sel), iterations: TOURS, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

// Objet → « g.<vecteur>.<chiffré> » (g : compressé, j : JSON brut).
export async function chiffrer(cle, objet) {
  let octets = new TextEncoder().encode(JSON.stringify(objet ?? null));
  const gzip = typeof CompressionStream !== "undefined";
  if (gzip) octets = await transformer(octets, new CompressionStream("gzip"));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const chiffre = new Uint8Array(await sub().encrypt({ name: "AES-GCM", iv }, cle, octets));
  return `${gzip ? "g" : "j"}.${versBase64(iv)}.${versBase64(chiffre)}`;
}

// Lève une erreur si la clé n'est pas la bonne ou si le contenu a été altéré (AES-GCM authentifie).
export async function dechiffrer(cle, texte) {
  const [mode, iv, donnees] = String(texte).split(".");
  let octets = new Uint8Array(await sub().decrypt({ name: "AES-GCM", iv: depuisBase64(iv) }, cle, depuisBase64(donnees)));
  if (mode === "g") octets = await transformer(octets, new DecompressionStream("gzip"));
  return JSON.parse(new TextDecoder().decode(octets));
}

// Témoin chiffré gardé avec le dossier : permet de dire « mot de passe incorrect » sans rien lire d'autre.
export const temoin = (cle) => chiffrer(cle, TEMOIN);
export async function cleValide(cle, texteTemoin) {
  try { return (await dechiffrer(cle, texteTemoin)) === TEMOIN; } catch { return false; }
}

// Mot de passe assez long pour résister à une attaque sur le contenu chiffré.
export function motDePasseSolide(mdp) {
  const t = String(mdp || "");
  if (t.length < 12) return "12 caractères au moins.";
  const sortes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(t)).length;
  if (sortes < 3 && t.length < 20) return "Mélangez minuscules, majuscules, chiffres et signes (ou une phrase de 20 caractères et plus).";
  return null;
}
