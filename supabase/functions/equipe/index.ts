// Fonction serveur « équipe » : actions sur les comptes, pour le gérant (tout le monde)
// et l'assistant de direction (employés de ses établissements).
//   POST { action: "inviter", person_id }    crée le compte de connexion si besoin et envoie le lien / code
//   POST { action: "retirer", person_id }    coupe l'accès tout de suite (fiche désactivée, compte bloqué)
//   POST { action: "reactiver", person_id }  rend l'accès
// Le gérant est vérifié à partir de son jeton de connexion ; la clé de service ne quitte jamais le serveur.
import { createClient } from 'npm:@supabase/supabase-js@2';

const URL = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const SITE_URL = Deno.env.get('SITE_URL') ?? '';
const ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? SITE_URL).split(',').map((s) => s.trim()).filter(Boolean);

function cors(origin: string | null) {
  const allow = origin && ORIGINS.includes(origin) ? origin : ORIGINS[0] ?? '';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin'
  };
}

Deno.serve(async (req) => {
  const headers = { ...cors(req.headers.get('Origin')), 'Content-Type': 'application/json' };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return reply(405, { erreur: 'Méthode non autorisée' });

  // 1. Qui appelle ? Le jeton est vérifié par Supabase Auth, puis le rôle par la base.
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!jwt) return reply(401, { erreur: 'Connexion requise' });
  const caller = createClient(URL, ANON, { global: { headers: { Authorization: `Bearer ${jwt}` } }, auth: { persistSession: false } });
  const { data: me, error: meErr } = await caller.rpc('me').maybeSingle();
  const role = (me as { role: string } | null)?.role;
  if (meErr || !me || (role !== 'gerant' && role !== 'assistant')) return reply(403, { erreur: 'Réservé au gérant' });

  let body: { action?: string; person_id?: string };
  try { body = await req.json(); } catch { return reply(400, { erreur: 'Requête invalide' }); }
  const { action, person_id } = body;
  if (!person_id || !/^[0-9a-f-]{36}$/i.test(person_id)) return reply(400, { erreur: 'Personne inconnue' });

  const { data: allowed } = await caller.rpc('can_manage_person', { p_person: person_id });
  if (allowed !== true) return reply(403, { erreur: 'Vous ne gérez pas cette personne' });

  const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: person, error: pErr } = await admin.from('people')
    .select('id, full_name, email, phone, sms_consent_at, auth_user_id, active').eq('id', person_id).maybeSingle();
  if (pErr || !person) return reply(404, { erreur: 'Personne inconnue' });

  if (action === 'inviter') {
    if (!person.active) return reply(400, { erreur: 'Cette personne est désactivée' });
    if (!person.email && !person.phone) return reply(400, { erreur: 'Renseignez un e-mail ou un téléphone' });
    const viaSms = !person.email;
    if (viaSms && !person.sms_consent_at) return reply(400, { erreur: 'Consentement SMS non enregistré' });

    // Crée le compte de connexion s'il n'existe pas encore (les inscriptions libres sont fermées).
    let authId = person.auth_user_id as string | null;
    if (!authId) {
      const { data, error } = await admin.auth.admin.createUser(
        viaSms ? { phone: person.phone, phone_confirm: true } : { email: person.email, email_confirm: true }
      );
      if (error || !data.user) return reply(400, { erreur: 'Création du compte impossible : ' + (error?.message ?? '') });
      authId = data.user.id;
      // Le compte confirmé est normalement déjà relié par la base (déclencheur link_auth_user).
      const { data: linked } = await admin.from('people').select('auth_user_id').eq('id', person.id).maybeSingle();
      if (linked?.auth_user_id !== authId) {
        const { error: linkErr } = await admin.from('people').update({ auth_user_id: authId }).eq('id', person.id);
        if (linkErr) return reply(500, { erreur: 'Liaison du compte impossible : ' + linkErr.message });
      }
    }

    // Le compte doit porter l'adresse (ou le numéro) actuelle de la fiche : si elle a été
    // corrigée après une première invitation, ou si le compte a disparu, on le remet d'aplomb.
    const { data: existing } = await admin.auth.admin.getUserById(authId);
    if (!existing?.user) {
      const { data, error } = await admin.auth.admin.createUser(
        viaSms ? { phone: person.phone, phone_confirm: true } : { email: person.email, email_confirm: true }
      );
      if (error || !data.user) return reply(400, { erreur: 'Création du compte impossible : ' + (error?.message ?? '') });
      authId = data.user.id;
      const { error: linkErr } = await admin.from('people').update({ auth_user_id: authId }).eq('id', person.id);
      if (linkErr) return reply(500, { erreur: 'Liaison du compte impossible : ' + linkErr.message });
    } else {
      const u = existing.user;
      const wantPhone = person.phone ? person.phone.replace(/^\+/, '') : null;
      const patch: Record<string, unknown> = {};
      if (person.email && (u.email ?? '').toLowerCase() !== person.email.toLowerCase()) Object.assign(patch, { email: person.email, email_confirm: true });
      if (viaSms && wantPhone && (u.phone ?? '').replace(/^\+/, '') !== wantPhone) Object.assign(patch, { phone: person.phone, phone_confirm: true });
      if (Object.keys(patch).length) {
        const { error } = await admin.auth.admin.updateUserById(authId, patch);
        if (error) return reply(400, { erreur: 'Mise à jour du compte impossible : ' + error.message });
      }
    }

    // Envoie le lien de connexion (et le code à 6 chiffres) par e-mail, ou le code par SMS.
    const sender = createClient(URL, ANON, { auth: { persistSession: false } });
    const { error: otpErr } = viaSms
      ? await sender.auth.signInWithOtp({ phone: person.phone, options: { shouldCreateUser: false } })
      : await sender.auth.signInWithOtp({ email: person.email, options: { shouldCreateUser: false, emailRedirectTo: SITE_URL } });
    if (otpErr) return reply(502, { erreur: "Envoi de l'invitation impossible : " + otpErr.message });
    return reply(200, { ok: true, canal: viaSms ? 'sms' : 'email' });
  }

  if (action === 'retirer' || action === 'reactiver') {
    if (person.id === (me as { id: string }).id) return reply(400, { erreur: 'Vous ne pouvez pas modifier votre propre accès' });
    const retirer = action === 'retirer';
    // Côté base : la fonction remove_person supprime aussi les services à venir.
    const { error } = retirer
      ? await caller.rpc('remove_person', { p_person: person.id })
      : await caller.rpc('reactivate_person', { p_person: person.id });
    if (error) return reply(400, { erreur: error.message });
    if (person.auth_user_id) {
      // Bloque le compte et ferme ses sessions : plus aucun jeton ne peut être renouvelé.
      await admin.auth.admin.updateUserById(person.auth_user_id, { ban_duration: retirer ? '876000h' : 'none' });
    }
    return reply(200, { ok: true });
  }

  return reply(400, { erreur: 'Action inconnue' });
});
