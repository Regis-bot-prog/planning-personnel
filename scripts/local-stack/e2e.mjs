// Parcours d'essai dans Chrome contre la base locale (scripts/local-stack/start.sh + vite preview).
// NODE_PATH doit pointer vers un dossier contenant playwright.
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH + '/' : import.meta.url)('playwright');
import crypto from 'node:crypto';

const SECRET = 'local-only-secret-not-for-production-0123456789';
const APP = process.env.APP ?? 'http://localhost:4173';
const OUT = process.env.OUT ?? '/tmp/e2e-shots';
const W = '2026-12-14';
const users = { G: 'a0000000-0000-0000-0000-000000000001', R1: 'a0000000-0000-0000-0000-000000000002', R2: 'a0000000-0000-0000-0000-000000000003', E1: 'a0000000-0000-0000-0000-000000000011', E2: 'a0000000-0000-0000-0000-000000000012', E3: 'a0000000-0000-0000-0000-000000000013', A: 'a0000000-0000-0000-0000-000000000015' };

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(sub) {
	const now = Math.floor(Date.now() / 1000);
	const h = b64({ alg: 'HS256', typ: 'JWT' }), p = b64({ sub, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 86400 });
	return `${h}.${p}.${crypto.createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')}`;
}
let failures = 0;
const check = (cond, label) => { console.log((cond ? 'PASS: ' : 'FAIL: ') + label); if (!cond) failures++; };

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
async function as(who, width = 1200) {
	const ctx = await browser.newContext({ viewport: { width, height: 900 }, locale: 'fr-FR', timezoneId: 'Europe/Paris' });
	const token = jwt(users[who]);
	const session = { access_token: token, refresh_token: 'x', token_type: 'bearer', expires_in: 86400,
		expires_at: Math.floor(Date.now() / 1000) + 86400, user: { id: users[who], aud: 'authenticated', role: 'authenticated', email: 'x@test' } };
	await ctx.addInitScript((s) => localStorage.setItem('sb-localhost-auth-token', s), JSON.stringify(session));
	const page = await ctx.newPage();
	page.on('pageerror', (e) => { console.log('ERREUR JS', who, e.message); failures++; });
	return page;
}
const cellText = (page, name, dayIdx) => page.locator('tbody tr', { hasText: name }).locator('td.c').nth(dayIdx).innerText();

// --- Non connecté -> connexion
{
	const ctx = await browser.newContext(); const page = await ctx.newPage();
	await page.goto(APP + '/tableau'); await page.waitForURL('**/connexion');
	check(await page.getByRole('heading', { name: 'Connexion' }).isVisible(), 'Non connecté : redirigé vers la connexion');
	await page.screenshot({ path: `${OUT}/0-connexion.png` });
}

// --- Gérant
{
	const page = await as('G');
	await page.goto(`${APP}/?semaine=${W}`);
	await page.waitForURL('**/tableau**');
	await page.goto(`${APP}/tableau?semaine=${W}`);
	await page.getByText('E1 Centre').waitFor();
	check(await page.getByRole('tab', { name: 'Centre-ville' }).getAttribute('aria-selected') === 'true', 'Gérant : onglet du premier établissement ouvert par défaut');
	check((await page.locator('.chip').count()) === 1 && (await page.locator('.chip').innerText()).includes('Centre-ville'), 'Onglet Centre-ville : seul son statut et son bouton de publication');
	await page.screenshot({ path: `${OUT}/1a-gerant-onglet-centre.png`, fullPage: true });
	await page.getByRole('tab', { name: "Toute l'équipe" }).click();
	check((await page.locator('tbody tr').count()) === 7, 'Gérant : 7 lignes (2 resp + 4 employés + assistant)');
	check((await cellText(page, 'E1 Centre', 1)).includes('Gare'), 'Gérant : voit le service de E1 à la Gare');
	await page.screenshot({ path: `${OUT}/1-gerant-tableau.png`, fullPage: true });
	await page.getByRole('tab', { name: 'Gare' }).click();
	check((await page.locator('tbody tr').count()) === 3, 'Filtre Gare : E1 (service à la Gare), E3 et Resp Gare (rattachés)');
	await page.screenshot({ path: `${OUT}/2-gerant-filtre-gare.png`, fullPage: true });
	await page.getByRole('tab', { name: "Toute l'équipe" }).click();
	// Créer une coupure pour E2 vendredi (jour 4)
	await page.getByRole('button', { name: 'E2 Centre, Ven' }).click();
	await page.locator('#ty0').selectOption('midi');
	await page.locator('#ty1').selectOption('soir');
	await page.locator('#pl1').selectOption({ label: 'Université' });
	await page.screenshot({ path: `${OUT}/3-gerant-edition.png` });
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	await page.waitForTimeout(800);
	const ven = await cellText(page, 'E2 Centre', 4);
	check(ven.includes('11:30–15:00') && ven.includes('Université'), 'Gérant : coupure enregistrée (Centre + Université)');
	// Chevauchement refusé
	await page.getByRole('button', { name: 'E2 Centre, Sam' }).click();
	await page.locator('#ty0').selectOption('midi');
	await page.locator('#ty1').selectOption('continu');
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	check(await page.getByText('se chevauchent').isVisible(), 'Gérant : chevauchement signalé');
	await page.getByRole('button', { name: 'Annuler', exact: true }).click();
	// Suppression avec confirmation
	await page.getByRole('button', { name: 'E2 Centre, Ven' }).click();
	await page.getByRole('button', { name: 'Supprimer' }).click();
	check(await page.getByText('Oui, supprimer').isVisible(), 'Suppression : confirmation demandée');
	await page.getByRole('button', { name: 'Oui, supprimer' }).click();
	await page.waitForTimeout(800);
	check((await cellText(page, 'E2 Centre', 4)).trim() === '+', 'Suppression effectuée');
	// Copie vers d'autres jours
	await page.getByRole('button', { name: 'E2 Centre, Jeu' }).click();
	await page.locator('#ty0').selectOption('soir');
	await page.getByLabel('Ven 18').check();
	await page.getByLabel('Sam 19').check();
	await page.screenshot({ path: `${OUT}/3b-gerant-copie.png` });
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	await page.waitForTimeout(1000);
	const copies = await Promise.all([3, 4, 5].map((i) => cellText(page, 'E2 Centre', i)));
	check(copies.every((t) => t.includes('18:30–23:00')), 'Copie : service du jeudi recopié vendredi et samedi');
	// Publier la Gare
	await page.locator('.chip', { hasText: 'Gare' }).getByRole('button', { name: 'Valider et publier' }).click();
	await page.getByRole('button', { name: 'Publier', exact: true }).click();
	await page.waitForTimeout(800);
	check(await page.locator('.chip', { hasText: 'Gare' }).getByText('Publiée').isVisible(), 'Gérant : semaine de la Gare publiée');
	// Ses modifications du Centre-ville (semaine déjà publiée) attendent sa validation.
	check(await page.locator('.chip', { hasText: 'Centre-ville' }).getByText('Modifiée, à valider').isVisible(), 'Gérant : ses modifications d’une semaine publiée attendent sa validation');
	await page.locator('.chip', { hasText: 'Centre-ville' }).getByRole('button', { name: 'Valider les modifications' }).click();
	await page.getByRole('button', { name: 'Publier', exact: true }).click();
	await page.waitForTimeout(800);
	await page.screenshot({ path: `${OUT}/4-gerant-publie.png`, fullPage: true });
	await page.context().close();
}

// --- Responsable Centre (modification)
{
	const page = await as('R1');
	await page.goto(`${APP}/tableau?semaine=${W}`);
	await page.getByText('E1 Centre').waitFor();
	const names = await page.locator('tbody td.who b').allInnerTexts();
	check(names.includes('E3 Gare') && !names.includes('E4 Univ'), 'Resp : voit E3 (vient chez lui), pas E4');
	check(await page.getByRole('button', { name: 'E3 Gare, Lun' }).isDisabled(), 'Resp : case de E3 le lundi (jour à la Gare) non modifiable');
	check(!(await page.getByRole('button', { name: 'E3 Gare, Ven' }).isDisabled()), 'Resp : peut placer E3 un jour libre');
	check(await page.getByRole('tab').count() === 0, 'Resp : pas de choix de point de vente (filtre verrouillé)');
	await page.getByRole('button', { name: 'E3 Gare, Ven' }).click();
	check(await page.locator('#ty0 option[value="conge"]').count() === 0, 'Resp : pas de congé pour un employé d’un autre point');
	check(await page.locator('#ty0').isVisible(), 'Resp : fenêtre d’édition ouverte');
	await page.locator('#ty0').selectOption('soir');
	check(await page.locator('#pl0').isDisabled(), 'Resp : point de vente verrouillé sur le sien');
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	await page.waitForTimeout(800);
	check((await cellText(page, 'E3 Gare', 4)).includes('Centre-ville'), 'Resp : E3 placé au Centre-ville vendredi');
	{
		const g = await as('G');
		await g.goto(`${APP}/tableau?semaine=${W}`);
		await g.getByRole('tab', { name: 'Centre-ville' }).click();
		const note = g.locator('p.working');
		await note.first().waitFor();
		check((await note.first().innerText()).includes("Resp Centre (responsable d'équipe) travaille sur cette semaine"), 'Gérant : note « le responsable travaille sur la semaine »');
		await g.screenshot({ path: `${OUT}/qui-travaille.png` });
		await g.context().close();
	}
	// Employé du Centre avec un service à la Gare : service Gare en lecture seule
	await page.getByRole('button', { name: 'E1 Centre, Mar' }).click();
	check(await page.getByText('non modifiable').isVisible(), 'Resp : service Gare de son employé affiché en lecture');
	await page.getByRole('button', { name: 'Annuler', exact: true }).click();
	await page.screenshot({ path: `${OUT}/5-resp-tableau.png`, fullPage: true });
	check((await page.locator('tfoot').count()) === 0, 'Resp : pas de total cumulé de l’équipe');
	check(await page.getByRole('button', { name: 'Imprimer / PDF' }).isDisabled(), 'Resp : pas d’impression tant que le gérant n’a pas validé');
	check(await page.getByText('Impression possible une fois ce planning validé').isVisible(), 'Resp : explication affichée');
	await page.screenshot({ path: `${OUT}/impression-non-validee.png` });
	check((await page.locator('.chip').innerText()).includes('Modifiée, à valider'), 'Resp : semaine publiée modifiée, en attente de validation du gérant');
	await page.getByRole('button', { name: 'Semaine suivante' }).click();
	await page.locator('.chip').getByRole('button', { name: 'Soumettre au gérant' }).click();
	await page.getByRole('button', { name: 'Soumettre', exact: true }).click();
	await page.getByText('Semaine soumise').waitFor({ timeout: 5000 });
	check(await page.locator('.chip').getByText('Soumise au gérant').waitFor({ timeout: 5000 }).then(() => true, () => false), 'Resp : semaine suivante soumise au gérant');
	check(await page.getByRole('button', { name: /publier/i }).count() === 0, 'Resp : aucun bouton de publication');
	check(await page.getByRole('link', { name: 'Équipe et droits' }).count() === 0, 'Resp : pas d’accès à Équipe et droits');
	await page.goto(`${APP}/equipe`); await page.waitForURL('**/tableau');
	check(true, 'Resp : /equipe redirige vers le tableau');
	await page.context().close();
}

// --- Responsable Gare (lecture seule)
{
	const page = await as('R2');
	await page.goto(`${APP}/tableau?semaine=${W}`);
	await page.getByText('E3 Gare').waitFor();
	check(await page.locator('button.cell:not([disabled])').count() === 0, 'Resp lecture : aucune case modifiable');
	check(await page.getByRole('button', { name: /Soumettre/ }).count() === 0, 'Resp lecture : pas de soumission');
	await page.context().close();
}

// --- Employé (téléphone)
{
	const page = await as('E1', 390);
	await page.goto(`${APP}/?semaine=${W}`);
	await page.waitForURL('**/semaine**');
	await page.goto(`${APP}/semaine?semaine=${W}`);
	await page.getByText('Total de la semaine').waitFor();
	const txt = await page.locator('main').innerText();
	check(txt.includes('Midi') && txt.includes('Centre-ville'), 'Employé : voit son service publié du lundi');
	check(txt.includes('Gare'), 'Employé : voit son service de la Gare (semaine Gare publiée par le gérant)');
	check(!txt.includes('E2') && !txt.includes('E3'), 'Employé : aucun collègue affiché');
	await page.screenshot({ path: `${OUT}/6-employe-semaine.png`, fullPage: true });
	await page.goto(`${APP}/semaine?semaine=2026-12-28`);
	await page.getByText('pas encore publié').waitFor({ timeout: 5000 }).catch(() => {});
	check(await page.getByText('pas encore publié').isVisible(), 'Employé : semaine non publiée annoncée comme telle');
	await page.goto(`${APP}/tableau?semaine=${W}`);
	await page.waitForTimeout(800);
	check(!(await page.locator('main').innerText()).includes('E2 Centre'), 'Employé : le tableau ne montre aucun collègue même par l’adresse');
	await page.context().close();
}

// --- Gérant : écran Équipe et droits
{
	const page = await as('G');
	await page.goto(`${APP}/equipe`);
	await page.getByText('E4 Univ').waitFor();
	check(await page.getByText('e1@example.com').isVisible(), 'Équipe : le gérant voit les coordonnées');
	const e1row = page.locator('tr', { hasText: 'e1@example.com' });
	await e1row.getByText('Connecté', { exact: true }).waitFor();
	check(/dernière activité (aujourd'hui à \d\d:\d\d|le 13 déc\.)/.test(await e1row.innerText()), 'Équipe : dernière activité affichée');
	check(await e1row.getByText('Alertes activées').isVisible(), 'Équipe : alertes activées affichées');
	check(await page.locator('tr', { hasText: 'E4 Univ' }).getByText('pas encore connecté').isVisible(), 'Équipe : invité pas encore connecté');
	await page.screenshot({ path: `${OUT}/equipe-suivi.png`, fullPage: true });
	await page.getByRole('button', { name: 'Ajouter une personne' }).click();
	await page.locator('#fn').fill('Zoé L’Hôte & Fils');
	await page.locator('#fe').fill('zoe@example.com');
	await page.locator('#fr').selectOption('responsable');
	await page.locator('#fs').selectOption({ label: 'Université' });
	await page.screenshot({ path: `${OUT}/7-equipe-ajout.png` });
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	await page.locator('tr', { hasText: 'Zoé' }).getByText('Lecture seule').waitFor({ timeout: 10000 }).catch(() => {});
	check(await page.locator('tr', { hasText: 'Zoé' }).getByText('Lecture seule').isVisible(), 'Équipe : nouveau responsable en lecture seule par défaut, nom avec « & » affiché correctement');
	await page.screenshot({ path: `${OUT}/8-equipe.png`, fullPage: true });
	await page.context().close();
}

// --- Gérant : copier la semaine précédente
{
	const page = await as('G');
	await page.goto(`${APP}/tableau?semaine=2026-12-28`);
	await page.getByRole('button', { name: 'Copier une semaine…' }).waitFor();
	await page.getByRole('button', { name: 'Copier une semaine…' }).click();
	check(await page.locator('#copysrc').inputValue() === '2026-12-21', 'Copie : semaine précédente choisie par défaut');
	await page.screenshot({ path: `${OUT}/9-copie-semaine.png` });
	await page.getByRole('button', { name: 'Copier', exact: true }).click();
	await page.getByRole('status').waitFor();
	await page.waitForTimeout(800);
	const msg = await page.getByRole('status').innerText();
	check(/recopiée|Rien à changer/.test(msg), `Copie de semaine : message affiché (${msg})`);
	await page.goto(`${APP}/tableau?semaine=2026-12-21`);
	await page.getByRole('button', { name: 'Copier une semaine…' }).click();
	await page.getByRole('button', { name: 'Copier', exact: true }).click();
	await page.getByRole('status').waitFor();
	await page.waitForTimeout(800);
	const jeu = await cellText(page, 'E2 Centre', 3);
	check(jeu.includes('18:30–23:00'), 'Copie de semaine : soir du jeudi de E2 repris la semaine suivante');
	await page.screenshot({ path: `${OUT}/10-copie-semaine-faite.png`, fullPage: true });
	// Copier une semaine plus ancienne : la semaine du 14/12 recopiée dans celle du 4/01.
	await page.goto(`${APP}/tableau?semaine=2027-01-04`);
	await page.getByRole('tab', { name: "Toute l'équipe" }).click();
	await page.getByRole('button', { name: 'Copier une semaine…' }).click();
	await page.locator('#copysrc').selectOption('2026-12-14');
	await page.screenshot({ path: `${OUT}/copie-semaine-choix.png` });
	await page.getByRole('button', { name: 'Copier', exact: true }).click();
	await page.getByRole('status').waitFor();
	await page.waitForTimeout(800);
	check((await cellText(page, 'E1 Centre', 0)).includes('11:30–15:00'), 'Copie d’une semaine au choix : lundi midi de E1 (semaine du 14/12) repris le 4/01');
	// La copie remplace la semaine : un service déjà prévu est écrasé par la source (ici vide).
	await page.goto(`${APP}/tableau?semaine=2027-02-15`);
	await page.getByRole('tab', { name: "Toute l'équipe" }).click();
	await page.getByRole('button', { name: 'E1 Centre, Mar' }).click();
	await page.locator('#ty0').selectOption('midi');
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	await page.waitForTimeout(800);
	check((await cellText(page, 'E1 Centre', 1)).includes('11:30–15:00'), 'Copie qui écrase : service posé avant');
	await page.getByRole('button', { name: 'Copier une semaine…' }).click();
	await page.locator('#copysrc').selectOption('2027-03-08');
	check(await page.getByText('La semaine affichée sera remplacée').isVisible(), 'Copie : avertissement « remplacée »');
	await page.screenshot({ path: `${OUT}/copie-semaine-remplace.png` });
	await page.getByRole('button', { name: 'Copier', exact: true }).click();
	await page.getByRole('status').waitFor();
	await page.waitForTimeout(800);
	check((await page.getByRole('status').innerText()).includes('1 journée vidée'), 'Copie qui écrase : message');
	check(!(await cellText(page, 'E1 Centre', 1)).includes('11:30'), 'Copie qui écrase : le service a été remplacé');
	// Copier la semaine d'une seule personne : les autres ne bougent pas.
	await page.goto(`${APP}/tableau?semaine=2027-02-22`);
	await page.getByRole('tab', { name: "Toute l'équipe" }).click();
	await page.getByText('E2 Centre').waitFor();
	const e1Before = await cellText(page, 'E1 Centre', 0);
	await page.getByRole('button', { name: 'Copier une semaine…' }).click();
	await page.locator('#copysrc').selectOption('2026-12-21');
	await page.locator('#copywho').selectOption({ label: 'E2 Centre' });
	await page.screenshot({ path: `${OUT}/copie-une-personne.png` });
	await page.getByRole('button', { name: 'Copier', exact: true }).click();
	await page.getByRole('status').waitFor();
	await page.waitForTimeout(800);
	check((await cellText(page, 'E2 Centre', 3)).includes('18:30–23:00'), 'Copie d’une personne : la semaine de E2 est recopiée');
	check((await cellText(page, 'E1 Centre', 0)) === e1Before, 'Copie d’une personne : E1 ne change pas');
	// Vider une semaine en une fois (semaine du 4/01, remplie par la copie ci-dessus).
	await page.goto(`${APP}/tableau?semaine=2027-01-04`);
	await page.getByRole('tab', { name: "Toute l'équipe" }).click();
	await page.getByText('E1 Centre').waitFor();
	check((await cellText(page, 'E1 Centre', 0)).includes('11:30'), 'Vider : semaine remplie avant');
	await page.getByRole('button', { name: 'Vider la semaine…' }).click();
	await page.screenshot({ path: `${OUT}/vider-semaine.png` });
	await page.locator('dialog[open]').getByRole('button', { name: 'Vider la semaine', exact: true }).click();
	await page.getByRole('status').waitFor();
	await page.waitForTimeout(800);
	check((await page.getByRole('status').innerText()).includes('Semaine vidée'), 'Vider : message');
	check((await page.locator('table td.c .s').count()) === 0 || !(await cellText(page, 'E1 Centre', 0)).includes('11:30'), 'Vider : services effacés');
	await page.screenshot({ path: `${OUT}/vider-semaine-fait.png`, fullPage: true });
	await page.context().close();
}

// --- Assistant de direction
{
	const page = await as('A');
	await page.goto(`${APP}/tableau?semaine=${W}`);
	await page.getByRole('tab', { name: 'Université' }).waitFor();
	check((await page.getByRole('tab').allInnerTexts()).join('|') === 'Centre-ville|Université', 'Assistant : onglets de ses deux établissements seulement');
	await page.getByRole('tab', { name: 'Université' }).click();
	await page.getByText('E4 Univ').waitFor();
	check(await page.locator('.chip').getByRole('button', { name: 'Soumettre au gérant' }).isVisible(), 'Assistant : soumet au gérant');
	check(await page.getByRole('button', { name: 'Valider et publier' }).count() === 0, 'Assistant : ne publie pas');
	await page.getByRole('button', { name: 'E4 Univ, Mer' }).click();
	await page.locator('#ty0').selectOption('continu');
	check((await page.locator('#pl0 option').allInnerTexts()).join('|') === 'Centre-ville|Université', 'Assistant : établissements proposés = les siens');
	check(await page.locator('#pl0').inputValue() === '3', "Assistant : établissement de l'onglet proposé");
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	await page.waitForTimeout(800);
	check((await cellText(page, 'E4 Univ', 2)).includes('09:00'), 'Assistant : service enregistré à Université');
	await page.screenshot({ path: `${OUT}/13-assistant-planning.png`, fullPage: true });
	// Équipe et droits
	await page.goto(`${APP}/equipe`);
	await page.getByText('E4 Univ').waitFor();
	check(await page.getByText('E3 Gare').count() === 0, 'Assistant : ne voit pas les employés de la Gare');
	check(await page.locator('tr', { hasText: 'Resp Centre' }).getByRole('button').count() === 0, 'Assistant : aucune action sur un responsable');
	check(await page.getByText('Points de vente').count() === 0, 'Assistant : ne renomme pas les établissements');
	await page.getByRole('button', { name: 'Ajouter une personne' }).click();
	check(await page.locator('#fr').isDisabled(), 'Assistant : rôle verrouillé sur Employé');
	check((await page.locator('#fs option').allInnerTexts()).join('|') === 'Centre-ville|Université', 'Assistant : rattachement limité à ses établissements');
	await page.locator('#fn').fill('Nouvel Univ');
	await page.locator('#fe').fill('nu@example.com');
	await page.locator('#fs').selectOption({ label: 'Université' });
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	await page.locator('tr', { hasText: 'Nouvel Univ' }).getByRole('button', { name: 'Inviter' }).waitFor({ timeout: 10000 }).catch(() => {});
	check(await page.locator('tr', { hasText: 'Nouvel Univ' }).getByRole('button', { name: 'Inviter' }).isVisible(), 'Assistant : ajoute un employé et peut l\'inviter');
	await page.screenshot({ path: `${OUT}/14-assistant-equipe.png`, fullPage: true });
	// Journal de bord
	await page.goto(`${APP}/journal`);
	const box = page.getByRole('textbox').first();
	await box.waitFor();
	await box.fill('Visite Université 9h, inventaire boissons.\nRéunion fournisseur 14h.');
	await page.getByRole('button', { name: 'Enregistrer' }).first().click();
	await page.getByText('Enregistré').waitFor();
	check(true, 'Journal : note du jour enregistrée');
	// Agenda : activité programmée aujourd'hui, avec horaire
	const todaySec = page.locator('section.aday.today');
	await todaySec.getByRole('button', { name: '+ Ajouter une activité' }).click();
	await page.locator('#as').fill('09:00');
	await page.locator('#ae').fill('10:30');
	await page.locator('#at').fill('Visite HOUDAIN');
	await page.locator('dialog[open]').getByRole('button', { name: 'Enregistrer' }).click();
	await todaySec.getByText('Visite HOUDAIN').waitFor();
	check((await todaySec.innerText()).includes('09:00–10:30'), 'Agenda : activité programmée avec horaire');
	await todaySec.getByRole('checkbox', { name: 'Fait : Visite HOUDAIN' }).check();
	await page.waitForTimeout(500);
	await page.screenshot({ path: `${OUT}/15-journal-assistant.png`, fullPage: true });
	await page.context().close();
	const g = await as('G');
	await g.goto(`${APP}/journal`);
	await g.getByText('Réunion fournisseur 14h.').waitFor({ timeout: 10000 });
	check(await g.getByRole('textbox').count() === 0, 'Journal : le gérant lit la note, sans pouvoir la modifier');
	check(await g.getByText('Visite HOUDAIN').isVisible(), 'Agenda : le gérant voit l\'activité de l\'assistant');
	const gToday = g.locator('section.aday.today');
	await gToday.getByRole('button', { name: '+ Ajouter une activité' }).click();
	await g.locator('#as').fill('14:00');
	await g.locator('#at').fill('Rendez-vous banque');
	await g.locator('dialog[open]').getByRole('button', { name: 'Enregistrer' }).click();
	await gToday.getByText('Rendez-vous banque').waitFor();
	check((await gToday.innerText()).includes('Ajoutée par vous'), 'Agenda : le gérant ajoute une activité à l\'assistant');
	await g.screenshot({ path: `${OUT}/16b-agenda-gerant.png`, fullPage: true });
	await g.screenshot({ path: `${OUT}/16-journal-gerant.png`, fullPage: true });
	await g.goto(`${APP}/equipe`);
	await g.getByText('Assistant Dir').waitFor();
	check((await g.locator('tr', { hasText: 'Assistant Dir' }).innerText()).includes('Gère : Centre-ville, Université'), 'Équipe : le gérant voit les établissements de l\'assistant');
	await g.context().close();
	const r = await as('R1');
	await r.goto(`${APP}/journal`);
	await r.waitForURL('**/tableau**');
	check(true, 'Journal : un responsable est renvoyé au planning');
	await r.context().close();
}

// --- Gérant : « Voir comme »
{
	const page = await as('G');
	await page.goto(`${APP}/equipe`);
	await page.getByText('E1 Centre').waitFor();
	await page.locator('tr', { hasText: 'E1 Centre' }).getByRole('button', { name: 'Voir comme' }).click();
	await page.waitForURL('**/semaine**');
	await page.getByText('Aperçu : vous voyez').waitFor();
	check(await page.getByRole('link', { name: 'Équipe et droits' }).count() === 0, 'Voir comme E1 : menu de l\'employé');
	await page.screenshot({ path: `${OUT}/17-voir-comme-employe.png`, fullPage: true });
	await page.getByRole('button', { name: 'Revenir à mon compte' }).click();
	await page.waitForURL('**/equipe');
	await page.locator('tr', { hasText: 'Resp Centre' }).getByRole('button', { name: 'Voir comme' }).click();
	await page.waitForURL('**/tableau**');
	await page.getByText('E1 Centre').waitFor();
	check(await page.locator('button.cell:not([disabled])').count() === 0, 'Voir comme responsable : aucune case modifiable');
	check(await page.getByRole('button', { name: /Soumettre/ }).count() === 0, 'Voir comme responsable : pas de soumission');
	check(await page.getByText('E4 Univ').count() === 0, 'Voir comme responsable : ne montre que son établissement');
	await page.screenshot({ path: `${OUT}/18-voir-comme-responsable.png`, fullPage: true });
	await page.getByRole('button', { name: 'Revenir à mon compte' }).click();
	await page.waitForURL('**/equipe');
	check(await page.getByText('Points de vente').isVisible(), 'Retour au compte du gérant');
	await page.context().close();
}

// --- Cycle S1 à S4
{
	const page = await as('G');
	await page.goto(`${APP}/equipe`);
	await page.getByText('Points de vente').waitFor();
	await page.getByLabel('Cycle S1 à S4').first().check();
	await page.getByText('Cycle S1 à S4 affiché').waitFor();
	await page.goto(`${APP}/tableau?semaine=${W}`);
	await page.getByRole('tab', { name: 'Centre-ville' }).click();
	await page.locator('.bar h2 .cycle').waitFor();
	check((await page.locator('.bar h2').innerText()).includes('S4'), 'Cycle : semaine du 14 déc. = S4 sur Centre-ville');
	await page.screenshot({ path: `${OUT}/19-cycle.png` });
	await page.getByRole('tab', { name: 'Gare' }).click();
	check(await page.locator('.bar h2 .cycle').count() === 0, 'Cycle : absent sur un point de vente non coché');
	await page.context().close();
}

// --- Gérant sur téléphone : PDF au lieu de l'impression
{
	const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fr-FR', timezoneId: 'Europe/Paris', acceptDownloads: true });
	const token = jwt(users.G);
	const session = { access_token: token, refresh_token: 'x', token_type: 'bearer', expires_in: 86400,
		expires_at: Math.floor(Date.now() / 1000) + 86400, user: { id: users.G, aud: 'authenticated', role: 'authenticated', email: 'x@test' } };
	await ctx.addInitScript((s) => localStorage.setItem('sb-localhost-auth-token', s), JSON.stringify(session));
	const page = await ctx.newPage();
	page.on('pageerror', (e) => { console.log('ERREUR JS mobile', e.message); failures++; });
	await page.goto(`${APP}/tableau?semaine=${W}`);
	await page.getByText('E1 Centre').waitFor();
	const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.getByRole('button', { name: 'Imprimer / PDF' }).click()]);
	const path = `${OUT}/planning-telephone.pdf`;
	await dl.saveAs(path);
	const { readFileSync } = await import('node:fs');
	const buf = readFileSync(path);
	check(dl.suggestedFilename() === `planning-${W}-centre-ville.pdf` && buf.subarray(0, 5).toString() === '%PDF-' && buf.length > 2000, `Téléphone : PDF téléchargé (${dl.suggestedFilename()}, ${buf.length} octets)`);
	await ctx.close();
}

// --- Employé sur deux points de vente
{
	const page = await as('G');
	await page.goto(`${APP}/equipe`);
	await page.getByText('E4 Univ').waitFor();
	await page.locator('tr', { hasText: 'E4 Univ' }).getByRole('button', { name: 'Modifier' }).click();
	await page.locator('#fe').fill('e4@example.com');
	await page.locator('#fs2').selectOption({ label: 'Centre-ville' });
	await page.screenshot({ path: `${OUT}/11-second-point.png` });
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	await page.waitForTimeout(800);
	check((await page.locator('tr', { hasText: 'E4 Univ' }).innerText()).includes('+ Centre-ville'), 'Équipe : E4 rattaché à Université + Centre-ville');
	await page.context().close();
	const r = await as('R1');
	await r.goto(`${APP}/tableau?semaine=2026-12-28`);
	await r.getByText('E1 Centre').waitFor();
	check(await r.getByText('E4 Univ').isVisible(), 'Resp Centre : voit E4 (second point) même une semaine sans service chez lui');
	check((await r.locator('tbody tr', { hasText: 'E4 Univ' }).innerText()).includes('Université + Centre-ville'), 'Tableau : les deux points de vente sont indiqués');
	await r.screenshot({ path: `${OUT}/12-resp-second-point.png`, fullPage: true });
	await r.context().close();
}

// --- Ordinateur : « Imprimer / PDF » donne le même PDF paysage que sur téléphone
{
	const page = await as('G');
	await page.goto(`${APP}/tableau?semaine=${W}`);
	await page.getByText('E1 Centre').waitFor();
	const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.getByRole('button', { name: 'Imprimer / PDF' }).click()]);
	check(dl.suggestedFilename().endsWith('.pdf'), `Ordinateur : PDF téléchargé (${dl.suggestedFilename()})`);
	check((await page.getByRole('status').innerText()).includes('PDF téléchargé'), 'Ordinateur : message après le téléchargement');
	await page.goto(`${APP}/heures?mois=2027-02`);
	await page.locator('tbody tr').first().waitFor();
	const [dl2] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.getByRole('button', { name: 'Imprimer / PDF' }).click()]);
	check(dl2.suggestedFilename() === 'recap-2027-02.pdf', 'Heures sup. : PDF téléchargé sur ordinateur');
	await page.context().close();
}

// --- Copier la journée d'un employé et la coller sur un autre employé
{
	const page = await as('G');
	await page.goto(`${APP}/tableau?semaine=${W}`);
	await page.getByRole('tab', { name: "Toute l'équipe" }).click();
	await page.getByRole('button', { name: 'E1 Centre, Lun' }).click();
	await page.getByRole('button', { name: 'Copier', exact: true }).click();
	check(await page.getByRole('button', { name: 'Copié ✓' }).isVisible(), 'Copier une journée : confirmé');
	await page.getByRole('button', { name: 'Annuler', exact: true }).click();
	await page.getByRole('button', { name: 'E3 Gare, Sam' }).click();
	await page.getByRole('button', { name: 'Coller' }).click();
	check(await page.locator('#ty0').inputValue() === 'midi' && await page.locator('#st0').inputValue() === '11:30', 'Coller : le service est repris dans la fenêtre');
	await page.screenshot({ path: `${OUT}/coller-journee.png` });
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	await page.waitForTimeout(800);
	const sam = await cellText(page, 'E3 Gare', 5);
	check(sam.includes('11:30–15:00') && sam.includes('Centre-ville'), 'Coller : lundi de E1 copié sur le samedi de E3');
	// Journée sans service recopiée : vide le samedi.
	await page.getByRole('button', { name: 'E3 Gare, Dim' }).click();
	await page.getByLabel('Sam 19').check();
	check(await page.getByText('les jours cochés seront vidés').isVisible(), 'Copie d’une journée vide : avertissement');
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	await page.waitForTimeout(800);
	check(!(await cellText(page, 'E3 Gare', 5)).includes('11:30'), 'Copie d’une journée vide : le samedi est vidé');
	await page.context().close();
}

// --- Congé visible dans l'onglet d'un établissement
{
	const page = await as('G');
	await page.goto(`${APP}/tableau?semaine=${W}`);
	await page.getByRole('tab', { name: 'Centre-ville' }).click();
	await page.getByText('E1 Centre').waitFor();
	const mar = await cellText(page, 'E1 Centre', 1);
	check(mar.includes('Gare') && (await page.locator('tbody tr', { hasText: 'E1 Centre' }).locator('td.c').nth(1).locator('.sv.other').count()) === 1, 'Onglet Centre-ville : le service de E1 à la Gare est visible (grisé)');
	await page.getByRole('tab', { name: 'Gare' }).click();
	check((await cellText(page, 'E1 Centre', 0)).includes('Centre-ville') && (await cellText(page, 'E1 Centre', 1)).includes('Gare'), 'Onglet Gare : E1 apparaît avec tous ses services de la semaine');
	await page.screenshot({ path: `${OUT}/deux-points-onglet.png`, fullPage: true });
	await page.goto(`${APP}/tableau?semaine=2027-01-11`);
	await page.getByRole('tab', { name: 'Centre-ville' }).click();
	await page.getByRole('button', { name: 'E2 Centre, Lun' }).click();
	await page.locator('#ty0').selectOption('conge');
	await page.getByRole('button', { name: 'Enregistrer' }).click();
	await page.waitForTimeout(800);
	check((await cellText(page, 'E2 Centre', 0)).includes('Congé'), 'Onglet Centre-ville : le congé de E2 s’affiche');
	await page.screenshot({ path: `${OUT}/conge-onglet.png`, fullPage: true });
	await page.goto(`${APP}/tableau?semaine=2027-02-08`);
	await page.getByRole('tab', { name: 'Centre-ville' }).click();
	await page.getByText('E1 Centre').waitFor();
	await page.waitForTimeout(500);
	const tot = (await page.locator('tbody tr', { hasText: 'E1 Centre' }).locator('td').last().innerText()).replace(/\u00a0/g, ' ');
	check(tot.includes('40 h') && tot.includes('+5 h sup.'), 'Onglet Centre-ville : heures sup. affichées à droite (' + tot.replace(/\n/g, ' / ') + ')');
	await page.screenshot({ path: `${OUT}/heures-sup-onglet.png`, fullPage: true });
	const foot = (await page.locator('tfoot tr.team-total').innerText()).replace(/\u00a0/g, ' ');
	check(foot.includes("Total cumulé de l'équipe") && foot.includes('dont +5 h sup.'), 'Gérant : total cumulé de l’équipe en bas (' + foot.replace(/\n/g, ' / ') + ')');
	await page.screenshot({ path: `${OUT}/total-equipe.png`, fullPage: true });
	await page.context().close();
}

// --- Heures supplémentaires du mois (gérant seul)
{
	const page = await as('G');
	await page.goto(`${APP}/heures?mois=2027-02`);
	await page.getByRole('heading', { name: 'Février 2027' }).waitFor();
	await page.locator('tbody tr', { hasText: 'E1 Centre' }).waitFor();
	const row = (await page.locator('tbody tr', { hasText: 'E1 Centre' }).innerText()).replace(/\u00a0/g, ' ');
	check(row.includes('+5 h') && row.includes('40 h prévues'), 'Heures sup. : E1 +5 h la semaine du 8 février');
	check((await page.locator('tfoot').innerText()).replace(/\u00a0/g, ' ').includes('5 h'), 'Heures sup. : total du mois');
	check(!(await page.locator('tbody').innerText()).includes('Gérant'), 'Heures sup. : le gérant n\'apparaît pas');
	check((await page.locator('thead th').count()) === 9, 'Février 2027 : 4 semaines (+ employé, heures sup., congés, absences, maladie)');
	await page.getByRole('tab', { name: 'Gare' }).click();
	check(!(await page.getByText('E1 Centre').isVisible()), 'Heures sup. : onglet Gare sans E1');
	await page.getByRole('tab', { name: "Toute l'équipe" }).click();
	await page.screenshot({ path: `${OUT}/heures-sup.png`, fullPage: true });
	await page.goto(`${APP}/heures?mois=2026-12`);
	await page.getByRole('heading', { name: 'Décembre 2026' }).waitFor();
	await page.locator('thead th', { hasText: 'Sem. 30/11 au 6/12' }).waitFor({ timeout: 20000 });
	await page.locator('thead th', { hasText: 'Sem. 28/12 au 3/1' }).waitFor();
	check((await page.locator('thead th').count()) === 10, 'Décembre 2026 : 5 semaines, du 30/11 au 28/12');
	check(await page.getByRole('link', { name: 'Heures sup.' }).isVisible(), 'Menu : lien Heures sup. pour le gérant');
	await page.context().close();
	for (const who of ['R1', 'A', 'E1']) {
		const p = await as(who);
		await p.goto(`${APP}/heures`);
		await p.waitForURL((u) => !u.pathname.startsWith('/heures'), { timeout: 10000 }).catch(() => {});
		check(!new URL(p.url()).pathname.startsWith('/heures'), `Heures sup. : ${who} renvoyé ailleurs`);
		await p.context().close();
	}
}

// --- Revalidation : modification par l'assistant d'une semaine publiée
{
	// Le gérant valide d'abord ses propres modifications en attente (tests précédents).
	{
		const g0 = await as('G');
		await g0.goto(`${APP}/tableau?semaine=${W}`);
		await g0.getByRole('tab', { name: 'Centre-ville' }).click();
		await g0.getByText('E1 Centre').waitFor();
		const btn = g0.locator('.chip').getByRole('button', { name: 'Valider les modifications' });
		if (await btn.count()) {
			await btn.click();
			await g0.locator('dialog[open]').getByRole('button', { name: 'Publier', exact: true }).click();
			await g0.getByRole('status').waitFor();
		}
		await g0.context().close();
	}
	const a = await as('A');
	await a.goto(`${APP}/tableau?semaine=${W}`);
	await a.getByRole('tab', { name: 'Centre-ville' }).click();
	await a.getByRole('button', { name: 'E1 Centre, Mer' }).click();
	check((await a.locator('dialog[open]').innerText()).includes('le gérant doit valider'), 'Assistant : prévenu que le gérant doit valider');
	await a.locator('#ty0').selectOption('midi');
	await a.getByRole('button', { name: 'Enregistrer' }).click();
	await a.waitForTimeout(800);
	check((await a.locator('.chip').innerText()).includes('Modifiée, à valider'), 'Semaine publiée modifiée : « Modifiée, à valider »');
	await a.context().close();
	const e = await as('E1');
	await e.goto(`${APP}/semaine?semaine=${W}`);
	await e.getByText('Repos').first().waitFor();
	const wed = await e.locator('.day').nth(2).innerText();
	check(!wed.includes('11:30'), 'Employé : ne voit pas le changement avant validation');
	await e.context().close();
	const g = await as('G');
	await g.goto(`${APP}/tableau?semaine=${W}`);
	await g.getByRole('tab', { name: 'Centre-ville' }).click();
	await g.locator('td.c.changed').first().waitFor();
	check((await g.locator('tbody tr', { hasText: 'E1 Centre' }).locator('td.c').nth(2).getAttribute('class')).includes('changed') && (await g.locator('td.c.changed').first().innerText()).includes('Avant :'), 'Gérant : la journée modifiée est encadrée avec l’ancienne version');
	await g.screenshot({ path: `${OUT}/a-valider.png`, fullPage: true });
	await g.locator('.chip').getByRole('button', { name: 'Valider les modifications' }).click();
	await g.locator('dialog[open]').getByRole('button', { name: 'Publier', exact: true }).click();
	await g.getByRole('status').waitFor();
	await g.context().close();
	const e2 = await as('E1');
	await e2.goto(`${APP}/semaine?semaine=${W}`);
	await e2.getByText('Repos').first().waitFor();
	check((await e2.locator('.day').nth(2).innerText()).includes('11:30'), 'Employé : voit le changement après validation du gérant');
	await e2.context().close();
}

// --- Refus des modifications par le gérant
{
	const a = await as('A');
	await a.goto(`${APP}/tableau?semaine=${W}`);
	await a.getByRole('tab', { name: 'Centre-ville' }).click();
	const before = await cellText(a, 'E1 Centre', 2);
	await a.getByRole('button', { name: 'E1 Centre, Mer' }).click();
	await a.locator('#ty0').selectOption('soir');
	await a.getByRole('button', { name: 'Enregistrer' }).click();
	await a.waitForTimeout(800);
	await a.context().close();
	const g = await as('G');
	await g.goto(`${APP}/tableau?semaine=${W}`);
	await g.getByRole('tab', { name: 'Centre-ville' }).click();
	await g.locator('td.c.changed').first().waitFor();
	await g.screenshot({ path: `${OUT}/refuser-modifs.png`, fullPage: true });
	await g.locator('.chip').getByRole('button', { name: 'Refuser les modifications' }).click();
	await g.locator('dialog[open]').getByRole('button', { name: 'Refuser les modifications' }).click();
	await g.getByRole('status').waitFor();
	await g.waitForTimeout(500);
	check((await g.locator('td.c.changed').count()) === 0, 'Refus : plus de journée modifiée');
	check((await cellText(g, 'E1 Centre', 2)) === before, 'Refus : la journée revient à la version publiée');
	check((await g.locator('.chip').innerText()).includes('Publiée'), 'Refus : la semaine est de nouveau publiée');
	await g.context().close();
}

// --- Modifications du gérant : cachées à l'assistant jusqu'à la validation
{
	const g = await as('G');
	await g.goto(`${APP}/tableau?semaine=${W}`);
	await g.getByRole('tab', { name: 'Centre-ville' }).click();
	await g.getByText('E1 Centre').waitFor();
	const before = await cellText(g, 'E1 Centre', 3);
	await g.getByRole('button', { name: 'E1 Centre, Jeu' }).click();
	await g.locator('#ty0').selectOption('continu');
	await g.getByRole('button', { name: 'Enregistrer' }).click();
	await g.waitForTimeout(800);
	const a = await as('A');
	await a.goto(`${APP}/tableau?semaine=${W}`);
	await a.getByRole('tab', { name: 'Centre-ville' }).click();
	await a.getByText('Le gérant est en train de modifier').waitFor();
	check((await cellText(a, 'E1 Centre', 3)).replace('+', '').trim() === before.replace('+', '').trim(), 'Assistant : ne voit pas les modifications du gérant avant validation');
	check(await a.getByRole('button', { name: 'E1 Centre, Jeu' }).isDisabled(), 'Assistant : ne peut pas modifier pendant ce temps');
	await a.screenshot({ path: `${OUT}/gerant-modifie.png`, fullPage: true });
	await g.locator('.chip').getByRole('button', { name: 'Valider les modifications' }).click();
	await g.locator('dialog[open]').getByRole('button', { name: 'Publier', exact: true }).click();
	await g.getByRole('status').waitFor();
	await g.context().close();
	await a.reload();
	await a.getByRole('tab', { name: 'Centre-ville' }).click();
	await a.getByText('E1 Centre').waitFor();
	await a.waitForTimeout(500);
	check((await cellText(a, 'E1 Centre', 3)).includes('09:00'), 'Assistant : voit les modifications après validation');
	await a.context().close();
}

// --- Annuler une publication faite par erreur
{
	const page = await as('G');
	await page.goto(`${APP}/tableau?semaine=${W}`);
	await page.getByRole('tab', { name: 'Gare' }).click();
	await page.locator('.chip').getByRole('button', { name: 'Annuler la publication' }).click();
	await page.screenshot({ path: `${OUT}/annuler-publication.png` });
	await page.locator('dialog').getByRole('button', { name: 'Annuler la publication' }).click();
	await page.getByRole('status').waitFor();
	await page.waitForTimeout(600);
	check((await page.locator('.chip').innerText()).includes('Brouillon') && await page.locator('.chip').getByRole('button', { name: 'Valider et publier' }).isVisible(), 'Annuler la publication : la semaine repasse en brouillon');
	await page.context().close();
}

// --- Cycle S1 à S4 masqué au personnel une semaine donnée
{
	const g = await as('G');
	await g.goto(`${APP}/tableau?semaine=${W}`);
	await g.getByRole('tab', { name: 'Centre-ville' }).click();
	await g.getByText('E1 Centre').waitFor();
	const box = g.getByLabel(/au personnel cette semaine/);
	check(await box.isChecked(), 'Cycle : montré au personnel par défaut');
	await box.uncheck();
	await g.waitForTimeout(800);
	check(await g.locator('.cycle.hidden-cycle').isVisible(), 'Cycle : le gérant le voit barré quand il est masqué');
	await g.screenshot({ path: `${OUT}/cycle-masque.png` });
	await g.context().close();
	const e = await as('E1');
	await e.goto(`${APP}/semaine?semaine=${W}`);
	await e.getByText('Repos').first().waitFor();
	check((await e.locator('.cycle').count()) === 0, 'Cycle masqué : l’employé ne le voit pas');
	await e.goto(`${APP}/semaine?semaine=2026-12-21`);
	await e.waitForTimeout(800);
	check((await e.locator('.cycle').count()) === 1, 'Cycle : toujours visible les autres semaines');
	await e.context().close();
	const a = await as('A');
	await a.goto(`${APP}/tableau?semaine=${W}`);
	await a.getByRole('tab', { name: 'Centre-ville' }).click();
	await a.getByText('E1 Centre').waitFor();
	check(await a.locator('.cycle.hidden-cycle').isVisible(), 'Cycle masqué : l’assistant le voit barré (il gère ce point de vente)');
	await a.getByLabel(/au personnel cette semaine/).check();
	await a.waitForTimeout(800);
	check(!(await a.locator('.cycle.hidden-cycle').count()), 'Cycle : l’assistant peut le montrer de nouveau');
	await a.context().close();
}

// --- Absence / maladie : heures manquantes (gérant seul)
{
	const g = await as('G');
	await g.goto(`${APP}/tableau?semaine=2027-02-08`);
	await g.getByRole('tab', { name: 'Centre-ville' }).click();
	await g.getByText('E2 Centre').waitFor();
	await g.getByRole('button', { name: 'E2 Centre, Lun' }).click();
	check((await g.locator('#ty0 option').allInnerTexts()).includes('Maladie') && (await g.locator('#ty0 option').allInnerTexts()).includes('Absence'), 'Choix : Absence et Maladie proposés');
	await g.locator('#ty0').selectOption('maladie');
	await g.getByRole('button', { name: 'Enregistrer' }).click();
	await g.waitForTimeout(800);
	check((await cellText(g, 'E2 Centre', 0)).includes('Maladie'), 'Maladie affichée dans la case');
	const tot = (await g.locator('tbody tr', { hasText: 'E2 Centre' }).locator('td').last().innerText()).replace(/\u00a0/g, ' ');
	check(tot.includes('30 h manquantes'), 'Gérant : heures manquantes affichées (' + tot.replace(/\n/g, ' / ') + ')');
	await g.getByRole('button', { name: 'E2 Centre, Mar' }).click();
	await g.locator('#ty0').selectOption('conge');
	await g.getByRole('button', { name: 'Enregistrer' }).click();
	await g.waitForTimeout(800);
	const tot2 = (await g.locator('tbody tr', { hasText: 'E2 Centre' }).locator('td').last().innerText()).replace(/\u00a0/g, ' ');
	check(tot2.includes('24 h manquantes'), 'Congé payé : déduit des heures manquantes (base 30 h ÷ 5 = 6 h) (' + tot2.replace(/\n/g, ' / ') + ')');
	await g.screenshot({ path: `${OUT}/heures-manquantes.png`, fullPage: true });
	await g.context().close();
	const r = await as('R1');
	await r.goto(`${APP}/tableau?semaine=2027-02-08`);
	await r.getByText('E2 Centre').waitFor();
	await r.waitForTimeout(500);
	check(!(await r.locator('tbody tr', { hasText: 'E2 Centre' }).innerText()).includes('manquantes'), 'Resp : ne voit pas les heures manquantes');
	await r.context().close();
}

// --- Demandes de congés
{
	const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
	const e = await as('E2');
	await e.goto(`${APP}/conges`);
	await e.getByRole('heading', { name: 'Demander un congé' }).waitFor();
	await e.locator('#ls').fill(iso(3));
	check(await e.getByText('Demande hors délai').isVisible(), 'Congés : avertissement hors délai');
	check(await e.locator('#lk').isVisible() && (await e.locator('#lk option').allInnerTexts()).includes('E1 Centre'), 'Congés : hors délai, choix du collègue proposé');
	await e.locator('#le').fill(iso(3));
	await e.locator('#lk').selectOption({ label: 'E1 Centre' });
	await e.screenshot({ path: `${OUT}/conges-hors-delai.png`, fullPage: true });
	await e.getByRole('button', { name: 'Envoyer la demande' }).click();
	await e.getByText('Demande envoyée').waitFor();
	check(await e.getByText('arrangement avec E1 Centre').isVisible(), 'Congés : collègue affiché sur la demande hors délai');
	await e.locator('.leave', { hasText: 'Hors délai' }).getByRole('button', { name: 'Annuler' }).click();
	await e.getByText('Demande annulée').waitFor();
	await e.locator('#ls').fill(iso(30));
	await e.locator('#le').fill(iso(31));
	await e.locator('#lc').fill('Mariage de ma sœur');
	await e.screenshot({ path: `${OUT}/conges-demande.png`, fullPage: true });
	await e.getByRole('button', { name: 'Envoyer la demande' }).click();
	await e.getByText('Demande envoyée').waitFor();
	check(await e.locator('.st-en_attente').isVisible(), 'Congés : demande en attente pour l’employé');
	await e.context().close();
	const r = await as('R1');
	await r.goto(`${APP}/conges`);
	await r.getByText('Demandes à traiter (1)').waitFor();
	await r.screenshot({ path: `${OUT}/conges-a-traiter.png`, fullPage: true });
	await r.getByRole('button', { name: 'Refuser' }).first().click();
	await r.locator('dialog[open]').getByRole('button', { name: 'Refuser' }).click();
	check(await r.locator('dialog[open]').getByText('Indiquez le motif').isVisible(), 'Congés : le responsable doit motiver un refus');
	await r.locator('dialog[open]').getByRole('button', { name: 'Annuler' }).click();
	await r.getByRole('button', { name: 'Accepter' }).first().click();
	await r.locator('dialog[open]').getByRole('button', { name: 'Accepter' }).click();
	await r.getByText('accepté').first().waitFor();
	await r.context().close();
	const e2 = await as('E2');
	await e2.goto(`${APP}/conges`);
	await e2.locator('.st-acceptee').waitFor();
	check(true, 'Congés : l’employé voit sa demande acceptée');
	await e2.context().close();
	const g = await as('G');
	await g.goto(`${APP}/conges`);
	await g.getByText('Historique').waitFor();
	await g.locator('.leave', { hasText: 'E2 Centre' }).filter({ hasText: 'Acceptée' }).first().waitFor({ timeout: 10000 }).catch(() => {});
	check(await g.locator('.leave', { hasText: 'E2 Centre' }).filter({ hasText: 'Acceptée' }).count() === 1, 'Congés : le gérant voit la décision');
	await g.screenshot({ path: `${OUT}/conges-gerant.png`, fullPage: true });
	await g.goto(`${APP}/heures?mois=${iso(30).slice(0, 7)}`);
	const recap = g.locator('tbody tr', { hasText: 'E2 Centre' });
	await recap.waitFor();
	const rtxt = (await recap.innerText()).replace(/\u00a0/g, ' ');
	const nInMonth = [30, 31, 32].filter((n) => iso(n).slice(0, 7) === iso(30).slice(0, 7)).length;
	check(rtxt.includes(`${nInMonth} jour`) && rtxt.includes('CP le '), `Récap : congés de E2 au jour près (${rtxt.replace(/\n/g, ' / ')})`);
	await g.getByLabel('Absences').uncheck();
	await g.getByLabel('Maladie').uncheck();
	await g.reload();
	await recap.waitFor();
	check(!(await g.getByLabel('Absences').isChecked()) && (await g.getByLabel('Congés').isChecked()), 'Récap : choix des colonnes retenu');
	await g.screenshot({ path: `${OUT}/recap-mois.png`, fullPage: true });
	const [dl] = await Promise.all([g.waitForEvent('download', { timeout: 15000 }), g.getByRole('button', { name: 'Imprimer / PDF' }).click()]);
	await dl.saveAs(`${OUT}/recap-mois.pdf`);
	check(dl.suggestedFilename().startsWith('recap-'), 'Récap : PDF téléchargé');
	await g.context().close();
	const e1 = await as('E1', 420);
	await e1.goto(`${APP}/conges`);
	await e1.getByRole('heading', { name: 'Demander un congé' }).waitFor();
	await e1.locator('#ls').fill(iso(31));
	await e1.locator('#le').fill(iso(32));
	await e1.getByRole('button', { name: 'Envoyer la demande' }).click();
	await e1.getByText('Dates déjà demandées par un collègue').first().waitFor();
	check(true, 'Congés : dates déjà demandées par un collègue');
	await e1.screenshot({ path: `${OUT}/conges-deja-demandees.png`, fullPage: true });
	await e1.context().close();
}

// --- Congé sur toute la semaine en une fois, compté 5 jours au récap (base 35 h)
{
	const g = await as('G');
	await g.goto(`${APP}/tableau?semaine=2027-03-01`);
	await g.getByRole('tab', { name: "Toute l'équipe" }).click();
	await g.getByRole('button', { name: 'E1 Centre, Lun' }).click();
	await g.locator('dialog[open]').getByRole('button', { name: 'Congé toute la semaine' }).click();
	await g.screenshot({ path: `${OUT}/conge-semaine-confirm.png` });
	await g.locator('dialog[open]').getByRole('button', { name: 'Oui, toute la semaine' }).click();
	await g.locator('dialog[open]').waitFor({ state: 'detached' }).catch(() => {});
	const row = g.locator('tbody tr', { hasText: 'E1 Centre' });
	await row.locator('.t-conge').nth(6).waitFor();
	check((await row.locator('.t-conge').count()) === 7, 'Congé posé sur les 7 jours en une fois');
	await g.goto(`${APP}/heures?mois=2027-03`);
	const r = g.locator('tbody tr', { hasText: 'E1 Centre' });
	await r.waitFor();
	const txt = (await r.innerText()).replace(/\u00a0/g, ' ');
	check(txt.includes('CP du 1/3 au 7/3 (5 jours)') && txt.includes('5 jours\ndu 1/3 au 7/3'), 'Récap : semaine complète de congé = 5 jours pour 35 h (' + txt.replace(/\n/g, ' / ') + ')');
	await g.screenshot({ path: `${OUT}/recap-semaine-conge.png`, fullPage: true });
	// Jours de CP choisis au cas par cas sur la fiche : 4 au lieu de 5.
	await g.goto(`${APP}/equipe`);
	await g.getByText('E1 Centre').waitFor();
	await g.locator('tr', { hasText: 'E1 Centre' }).getByRole('button', { name: 'Modifier' }).click();
	check((await g.locator('#fcp').inputValue()) === '5', 'Fiche : jours de CP proposés selon la base (5)');
	await g.locator('#fcp').fill('4');
	await g.screenshot({ path: `${OUT}/fiche-jours-cp.png` });
	await g.getByRole('button', { name: 'Enregistrer' }).click();
	await g.getByText('Fiche enregistrée').waitFor();
	await g.goto(`${APP}/heures?mois=2027-03`);
	await g.locator('tbody tr', { hasText: 'E1 Centre' }).waitFor();
	await g.waitForTimeout(500);
	const t4 = (await g.locator('tbody tr', { hasText: 'E1 Centre' }).innerText()).replace(/\u00a0/g, ' ');
	check(t4.includes('(4 jours)'), 'Récap : semaine complète comptée selon la fiche (' + t4.replace(/\n/g, ' / ') + ')');
	// Maladie : heures manquantes au récap (E3, base 35 h, rien d'autre prévu → 35 h)
	await g.goto(`${APP}/tableau?semaine=2027-03-15`);
	await g.getByRole('tab', { name: "Toute l'équipe" }).click();
	await g.getByRole('button', { name: 'E3 Gare, Lun' }).click();
	await g.locator('#ty0').selectOption('maladie');
	await g.getByRole('button', { name: 'Enregistrer' }).click();
	await g.waitForTimeout(800);
	await g.goto(`${APP}/heures?mois=2027-03`);
	const r3 = g.locator('tbody tr', { hasText: 'E3 Gare' });
	await r3.waitFor();
	const t3 = (await r3.innerText()).replace(/\u00a0/g, ' ');
	check(t3.includes('1 jour −35 h'), 'Récap : heures de maladie (' + t3.replace(/\n/g, ' / ') + ')');
	await g.screenshot({ path: `${OUT}/recap-heures-maladie.png`, fullPage: true });
	await g.goto(`${APP}/heures?mois=2026-12`);
	await g.locator('tbody tr').first().waitFor();
	check(!(await g.getByLabel('Sem. 28/12 au 3/1').isChecked()) && (await g.getByLabel('Sem. 21/12 au 27/12').isChecked()), 'Récap : semaine à cheval décochée par défaut à l\'impression');
	await g.screenshot({ path: `${OUT}/recap-choix-semaines.png` });
	await g.goto(`${APP}/heures?mois=2027-01`);
	await g.locator('tbody tr').first().waitFor();
	check(await g.getByLabel('Sem. 28/12 au 3/1').isChecked(), 'Récap : la même semaine cochée en janvier');
	await g.context().close();
}

// --- Base hebdomadaire datée : changement à partir d'une semaine, les semaines d'avant gardent l'ancienne
{
	const g = await as('G');
	await g.goto(`${APP}/equipe`);
	await g.getByText('E1 Centre').waitFor();
	await g.locator('tr', { hasText: 'E1 Centre' }).getByRole('button', { name: 'Modifier' }).click();
	await g.locator('#fb').fill('32');
	await g.locator('#fbd').waitFor();
	await g.locator('#fbd').fill('2027-01-06');
	await g.screenshot({ path: `${OUT}/base-datee.png` });
	await g.getByRole('button', { name: 'Enregistrer' }).click();
	await g.getByText('Fiche enregistrée').waitFor();
	await g.goto(`${APP}/tableau?semaine=2026-12-28`);
	await g.getByRole('tab', { name: "Toute l'équipe" }).click();
	await g.getByText('E1 Centre').waitFor();
	check(/base 35\sh/.test(await g.locator('tbody tr', { hasText: 'E1 Centre' }).innerText()), 'Base datée : semaine d\'avant garde 35 h');
	await g.goto(`${APP}/tableau?semaine=2027-01-04`);
	await g.getByRole('tab', { name: "Toute l'équipe" }).click();
	await g.getByText('E1 Centre').waitFor();
	await g.waitForTimeout(500);
	check(/base 32\sh/.test(await g.locator('tbody tr', { hasText: 'E1 Centre' }).innerText()), 'Base datée : 32 h à partir de la semaine du 4/01');
	await g.context().close();
}

// --- Fin de contrat et changement de point de vente à une date
{
	const g = await as('G');
	await g.goto(`${APP}/equipe`);
	await g.getByText('E4 Univ').waitFor();
	await g.locator('tr', { hasText: 'E4 Univ' }).getByRole('button', { name: 'Modifier' }).click();
	await g.locator('#fen').fill('2027-04-04');
	await g.getByRole('button', { name: 'Enregistrer' }).click();
	await g.getByText('Fiche enregistrée').waitFor();
	check((await g.locator('tr', { hasText: 'E4 Univ' }).innerText()).includes('Fin de contrat le 4 avr.'), 'Équipe : fin de contrat affichée');
	await g.locator('tr', { hasText: 'E1 Centre' }).getByRole('button', { name: 'Modifier' }).click();
	await g.locator('#fs').selectOption({ label: 'Université' });
	await g.locator('#fs2').selectOption({ label: 'Gare' });
	await g.locator('#fsd').fill('2027-04-12');
	await g.screenshot({ path: `${OUT}/changement-point-de-vente.png` });
	await g.getByRole('button', { name: 'Enregistrer' }).click();
	await g.getByText('Fiche enregistrée').waitFor();
	const names = async (week, tab) => {
		await g.goto(`${APP}/tableau?semaine=${week}`);
		await g.getByRole('tab', { name: tab }).click();
		await g.locator('tbody td.who b').first().waitFor();
		await g.waitForTimeout(400);
		return g.locator('tbody td.who b').allInnerTexts();
	};
	check((await names('2027-03-29', "Toute l'équipe")).includes('E4 Univ'), 'Fin de contrat : présente la dernière semaine');
	check(!(await names('2027-04-05', "Toute l'équipe")).includes('E4 Univ'), 'Fin de contrat : absente la semaine suivante');
	check((await names('2027-04-05', 'Centre-ville')).includes('E1 Centre'), 'Changement de point : encore au Centre-ville la semaine d\'avant');
	check(!(await names('2027-04-12', 'Centre-ville')).includes('E1 Centre'), 'Changement de point : plus au Centre-ville à partir du 12/04');
	check((await names('2027-04-12', 'Université')).includes('E1 Centre'), 'Changement de point : à l\'Université à partir du 12/04');
	check((await names('2027-04-12', 'Gare')).includes('E1 Centre'), 'Changement de point : aussi à la Gare (second point) à partir du 12/04');
	check(!(await names('2027-04-05', 'Gare')).includes('E1 Centre'), 'Changement de point : pas à la Gare la semaine d\'avant');
	await g.screenshot({ path: `${OUT}/changement-point-de-vente-planning.png`, fullPage: true });
	await g.context().close();
}

await browser.close();
console.log(failures ? `== ${failures} échec(s)` : '== tout est passé');
process.exit(failures ? 1 : 0);
