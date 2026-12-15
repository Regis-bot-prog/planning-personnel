// Fonction serveur « envoi-avis », appelée chaque minute par la tâche planifiée de la base.
// 1. Répartit les nouveaux événements entre leurs destinataires (dispatch_notification_events).
// 2. Pour chaque destinataire prêt, envoie UN message qui regroupe tous ses avis en attente :
//    notification sur le téléphone + e-mail ; SMS seulement en secours (ni e-mail ni
//    notification active, numéro et consentement enregistrés, plafond mensuel).
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3';

const env = (k: string, d = '') => Deno.env.get(k) ?? d;
const SITE_URL = env('SITE_URL').replace(/\/$/, '');
const DELAY_MIN = Number(env('GROUPING_DELAY_MINUTES', '10'));
const SMS_LIMIT = Number(env('SMS_MONTHLY_LIMIT', '200'));
const BREVO_KEY = env('BREVO_API_KEY');
const SENDER_EMAIL = env('SENDER_EMAIL');
const SENDER_NAME = env('SENDER_NAME', 'Planning');
const SMS_SENDER = env('SMS_SENDER', 'Planning');

if (env('VAPID_PUBLIC_KEY') && env('VAPID_PRIVATE_KEY')) {
  webpush.setVapidDetails(env('VAPID_SUBJECT', 'mailto:' + SENDER_EMAIL), env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));
}

import { compose, type Ev, type Person } from './compose.ts';

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function sendEmail(to: Person, msg: { title: string; body: string; url: string }) {
  const html = `<div style="font-family:system-ui,sans-serif;color:#18212c;max-width:480px">
    <h2>${escapeHtml(msg.title)}</h2>${msg.body.split('\n').map((l) => `<p>${escapeHtml(l)}</p>`).join('')}
    <p style="margin:24px 0"><a href="${msg.url}" style="background:#2f4bd0;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">Voir mon planning</a></p></div>`;
  const r = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': BREVO_KEY, 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ sender: { email: SENDER_EMAIL, name: SENDER_NAME }, to: [{ email: to.email, name: to.full_name }],
      subject: msg.title, htmlContent: html, textContent: `${msg.body}\n\n${msg.url}` })
  });
  if (!r.ok) throw new Error('Brevo e-mail ' + r.status + ' ' + (await r.text()));
}

async function sendSms(to: Person, msg: { title: string; body: string; url: string }) {
  const r = await fetch('https://api.brevo.com/v3/transactionalSMS/sms', {
    method: 'POST',
    headers: { 'api-key': BREVO_KEY, 'Content-Type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ sender: SMS_SENDER, recipient: to.phone!.replace('+', ''), type: 'transactional',
      content: `${msg.title}. ${msg.url}`.slice(0, 160) })
  });
  if (!r.ok) throw new Error('Brevo SMS ' + r.status + ' ' + (await r.text()));
}

Deno.serve(async (req) => {
  // Appel sans risque même s'il venait d'ailleurs : la fonction n'envoie que les avis
  // déjà en attente, une seule fois, en respectant le délai de regroupement, et ne renvoie
  // aucune donnée personnelle.
  if (req.method !== 'POST') return new Response('Méthode non autorisée', { status: 405 });
  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
  const log: string[] = [];

  const { error: dErr } = await db.rpc('dispatch_notification_events');
  if (dErr) return new Response('dispatch: ' + dErr.message, { status: 500 });

  const { data: ready, error: rErr } = await db.rpc('ready_recipients', { p_delay: `${DELAY_MIN} minutes` });
  if (rErr) return new Response('ready: ' + rErr.message, { status: 500 });
  if (!ready?.length) return new Response(JSON.stringify({ envoyes: 0 }), { headers: { 'Content-Type': 'application/json' } });

  const ids = ready.map((r: { recipient_id: string }) => r.recipient_id);
  const [{ data: rows }, { data: ppl }, { data: st }, { data: subs }] = await Promise.all([
    db.from('outbox').select('id, recipient_id, event:notification_events(id, kind, person_id, site_ids, monday, pending, title, message)').in('recipient_id', ids).is('sent_at', null),
    db.from('people').select('id, full_name, email, phone, sms_consent_at, role, home_site'),
    db.from('sites').select('id, name'),
    db.from('push_subscriptions').select('id, person_id, endpoint, p256dh, auth').in('person_id', ids)
  ]);
  const people = new Map((ppl ?? []).map((p: Person) => [p.id, p]));
  const sites = new Map((st ?? []).map((s: { id: number; name: string }) => [s.id, s.name]));

  const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
  let { count: smsCount } = await db.from('sms_log').select('id', { count: 'exact', head: true }).gte('sent_at', monthStart.toISOString());
  smsCount ??= 0;

  let sent = 0;
  for (const rid of ids) {
    const person = people.get(rid);
    type Row = { id: number; recipient_id: string; event: Ev }; // relation plusieurs-à-un : un objet
    const mine = ((rows ?? []) as unknown as Row[]).filter((r) => r.recipient_id === rid);
    if (!person || !mine.length) continue;
    const msg = compose(person, mine.map((r) => r.event), people, sites, SITE_URL);

    const mySubs = (subs ?? []).filter((s: { person_id: string }) => s.person_id === rid);
    let pushed = 0;
    for (const s of mySubs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(msg), { TTL: 86400, urgency: 'normal' });
        pushed++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('id', s.id); // abonnement expiré
        else log.push(`push ${rid}: ${(e as Error).message}`);
      }
    }
    if (person.email && BREVO_KEY) {
      try { await sendEmail(person, msg); } catch (e) { log.push(`email ${rid}: ${(e as Error).message}`); }
    } else if (!pushed && person.phone && person.sms_consent_at && BREVO_KEY) {
      if (smsCount < SMS_LIMIT) {
        try { await sendSms(person, msg); smsCount++; await db.from('sms_log').insert({ person_id: rid }); }
        catch (e) { log.push(`sms ${rid}: ${(e as Error).message}`); }
      } else log.push(`sms ${rid}: plafond mensuel atteint`);
    }
    await db.from('outbox').update({ sent_at: new Date().toISOString() }).in('id', mine.map((r) => r.id));
    sent++;
  }
  if (log.length) console.error(log.join('\n'));
  return new Response(JSON.stringify({ envoyes: sent, erreurs: log.length }), { headers: { 'Content-Type': 'application/json' } });
});
