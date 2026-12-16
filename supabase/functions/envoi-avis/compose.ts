// Composition du message regroupé (sans dépendance, testée dans compose_test.ts).
export type Ev = { id: number; kind: 'publication' | 'modification' | 'soumission' | 'conge' | 'agenda'; person_id: string | null; site_ids: number[]; monday: string; pending?: boolean; title?: string | null; message?: string | null };
export type Person = { id: string; full_name: string; email: string | null; phone: string | null; sms_consent_at: string | null; role: string; home_site: number | null };

const frDate = (iso: string) =>
  new Date(iso + 'T00:00:00Z').toLocaleDateString('fr-FR', { timeZone: 'UTC', day: 'numeric', month: 'long' });

/** Compose le message regroupé pour un destinataire. */
export function compose(recipient: Person, events: Ev[], people: Map<string, Person>, sites: Map<number, string>, siteUrl: string) {
  const lines = new Set<string>();
  let firstWeek = events[0].monday;
  let own = false;
  // Congés et agenda : message déjà rédigé par la base.
  const ready = events.filter((e) => e.kind === 'conge' || e.kind === 'agenda');
  if (ready.length) {
    const onlyAgenda = ready.every((e) => e.kind === 'agenda');
    const title = ready.length === 1 ? (ready[0].title ?? 'Congés') : onlyAgenda ? 'Agenda' : 'Demandes de congés';
    const rest = events.filter((e) => e.kind !== 'conge' && e.kind !== 'agenda');
    const other = rest.length ? compose(recipient, rest, people, sites, siteUrl) : null;
    const body = [...ready.map((e) => e.message ?? ''), ...(other ? [other.body] : [])].filter(Boolean).join('\n');
    return { title: other ? 'Planning et avis' : title, body, url: `${siteUrl}${onlyAgenda && !other ? '/journal' : '/conges'}` };
  }
  for (const e of [...events].sort((a, b) => a.monday.localeCompare(b.monday))) {
    const week = `semaine du ${frDate(e.monday)}`;
    if (e.person_id === recipient.id) {
      own = true;
      lines.add(e.kind === 'publication' ? `Votre planning de la ${week} est disponible.` : `Votre planning de la ${week} a été modifié.`);
    } else if (e.kind === 'modification') {
      const who = people.get(e.person_id ?? '')?.full_name ?? 'un employé';
      lines.add(e.pending && recipient.role === 'gerant'
        ? `Planning de ${who} modifié (${week}) : à valider.`
        : `Planning de ${who} modifié (${week}).`);
    } else if (e.kind === 'soumission') {
      lines.add(`${e.site_ids.map((s) => sites.get(s)).join(', ')} : ${week} soumise pour validation.`);
    }
    if (e.monday < firstWeek) firstWeek = e.monday;
  }
  const onlyPublication = events.every((e) => e.kind === 'publication');
  const title = onlyPublication ? 'Votre planning est disponible'
    : events.every((e) => e.kind === 'soumission') ? 'Semaine à valider'
    : recipient.role === 'gerant' && events.some((e) => e.pending) ? 'Modifications à valider'
    : own && recipient.role === 'employe' ? 'Votre planning a changé' : 'Planning modifié';
  const path = recipient.role === 'employe' ? '/semaine' : '/tableau';
  return { title, body: [...lines].join('\n'), url: `${siteUrl}${path}?semaine=${firstWeek}` };
}

