// Logiciel TVA : enregistrement en base, CHIFFRÉ (tables tva_dossiers et tva_mois, migration 048)
// pour retrouver ses données sur n'importe quel ordinateur sans qu'elles soient lisibles sur le
// serveur. Chaque contenu est chiffré dans le navigateur (tva-chiffrement.js) avant l'envoi et
// déchiffré après la lecture ; la base ne voit que du texte illisible. Le navigateur garde aussi
// une copie locale (localStorage) qui sert sans connexion.
//
// Le client Supabase est passé en paramètre (session de la personne connectée, droits RLS).
import { chiffrer, dechiffrer } from "./tva-chiffrement.js";

export async function listerDossiers(sb) {
  const { data, error } = await sb.from("tva_dossiers").select("id, client_id, sel, temoin, maj_le").order("maj_le", { ascending: false });
  if (error) throw error;
  return data || [];
}

// `entete` : { nom, config, regles }.
export async function creerDossier(sb, { cle, sel, temoin, entete }) {
  const { data, error } = await sb.from("tva_dossiers").insert({ sel, temoin, contenu: await chiffrer(cle, entete) }).select("id, client_id, sel, temoin, maj_le").single();
  if (error) throw error;
  return data;
}

// Dossier et tous ses mois, déchiffrés : { entete, mois: { "AAAA-MM": donnees } }.
export async function chargerDossier(sb, id, cle) {
  const [{ data: dossier, error: e1 }, { data: lignes, error: e2 }] = await Promise.all([
    sb.from("tva_dossiers").select("contenu").eq("id", id).single(),
    sb.from("tva_mois").select("mois, contenu").eq("dossier_id", id),
  ]);
  if (e1) throw e1;
  if (e2) throw e2;
  const mois = {};
  for (const l of lignes || []) mois[l.mois] = await dechiffrer(cle, l.contenu);
  return { entete: await dechiffrer(cle, dossier.contenu), mois };
}

export async function enregistrerDossier(sb, id, cle, entete) {
  const { error } = await sb.from("tva_dossiers").update({ contenu: await chiffrer(cle, entete), maj_le: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
}

export async function enregistrerMois(sb, id, cle, mois, donnees) {
  const { error } = await sb.from("tva_mois").upsert({ dossier_id: id, mois, contenu: await chiffrer(cle, donnees), maj_le: new Date().toISOString() }, { onConflict: "dossier_id,mois" });
  if (error) throw error;
}

export async function supprimerMois(sb, id, mois) {
  const { error } = await sb.from("tva_mois").delete().eq("dossier_id", id).eq("mois", mois);
  if (error) throw error;
}

// Ce que le navigateur avait gardé et que la base n'a pas (ou en plus ancien) : mois à envoyer.
export function moisAEnvoyer(local, serveur) {
  const date = (m) => (m?.majLe ? Date.parse(m.majLe) || 0 : 0);
  return Object.keys(local || {}).filter((k) => {
    const l = local[k];
    if (!l || !Object.keys(l).length) return false;
    const s = serveur?.[k];
    return !s || date(l) > date(s);
  });
}

// ─── Clé gardée sur cet ordinateur (option « se souvenir ») ───────────────────────────────────
// La clé AES (non exportable : le navigateur peut s'en servir mais personne ne peut la lire) est
// rangée dans IndexedDB, jamais le mot de passe. « Verrouiller » l'efface.
const BASE_CLES = "nvm-tva-cles";
function ouvrirBaseCles() {
  return new Promise((ok, ko) => {
    const r = indexedDB.open(BASE_CLES, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("cles");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
}
async function transaction(mode, action) {
  const db = await ouvrirBaseCles();
  return new Promise((ok, ko) => {
    const t = db.transaction("cles", mode);
    const r = action(t.objectStore("cles"));
    t.oncomplete = () => { db.close(); ok(r?.result); };
    t.onerror = () => { db.close(); ko(t.error); };
  });
}
export const garderCle = (id, cle) => transaction("readwrite", (s) => s.put(cle, id)).catch(() => null);
export const lireCleGardee = (id) => transaction("readonly", (s) => s.get(id)).catch(() => null);
export const oublierCle = (id) => transaction("readwrite", (s) => s.delete(id)).catch(() => null);
