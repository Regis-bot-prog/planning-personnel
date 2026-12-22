// Export PDF du tableau de la semaine, pour les téléphones où l'impression du
// navigateur ne marche pas (iPhone surtout, en particulier l'application installée).
import type { Kind } from './rules.js';

export interface PdfRow {
	name: string;
	sub: string;
	/** Un morceau par service de la journée (coupure = 2 morceaux, chacun sa couleur). */
	cells: { text: string; kind: Kind; other?: boolean }[][];
	total: string;
}

const FILL: Record<Kind, [number, number, number]> = {
	midi: [253, 233, 184],
	soir: [220, 216, 250],
	continu: [227, 232, 238],
	conge: [249, 214, 220],
	absence: [255, 224, 178],
	maladie: [207, 232, 252]
};

// Service dans un autre établissement que celui du planning imprimé.
const OTHER: [number, number, number] = [212, 237, 218];
const fillOf = (p: { kind: Kind; other?: boolean }) => (p.other ? OTHER : FILL[p.kind]);

// Les polices de base du PDF ne connaissent pas certains signes typographiques.
const clean = (s: string) => s.replace(/[–—−]/g, '-').replace(/[’‘]/g, "'").replace(/ | /g, ' ');

export async function weekPdf(title: string, subtitle: string, head: string[], rows: PdfRow[], foot?: { label: string; total: string }): Promise<Blob> {
	const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
	const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
	doc.setFontSize(14);
	doc.text(clean(title), 10, 12);
	doc.setFontSize(9);
	doc.setTextColor(93, 107, 122);
	doc.text(clean(subtitle), 10, 18);
	if (rows.some((r) => r.cells.some((c) => c.some((x) => x.other)))) {
		const x = 10 + doc.getTextWidth(clean(subtitle)) + 6;
		doc.setFillColor(...OTHER);
		doc.rect(x, 15.3, 4, 3.4, 'F');
		doc.text('Service dans un autre établissement', x + 5.5, 18);
	}
	// Largeurs fixes : 277 mm utiles en A4 paysage.
	const NAME_W = 36, TOTAL_W = 26, PAD = 1.5;
	const DAY_W = (277 - NAME_W - TOTAL_W) / 7;
	const isDay = (i: number) => i >= 1 && i <= 7;
	const lineHeight = (fs: number) => (fs / doc.internal.scaleFactor) * doc.getLineHeightFactor();
	// Taille de police d'une case jour : 8 pt, réduite si un nom (CAMBLAIN-CHATELAIN…) ne tient pas sur une ligne.
	const fitSize = (texts: string[]) => {
		const widest = Math.max(0, ...texts.flatMap((t) => clean(t).split('\n')).map((l) => doc.getStringUnitWidth(l)));
		if (!widest) return 8;
		const fs = ((DAY_W - 2 * PAD - 0.4) * doc.internal.scaleFactor) / widest;
		return Math.max(5, Math.min(8, Math.floor(fs * 10) / 10));
	};
	// Même taille pour toutes les cases jour, calée sur le nom le plus long.
	const dayFs = fitSize(rows.flatMap((r) => r.cells.flatMap((c) => c.map((x) => x.text))));
	const RED: [number, number, number] = [178, 34, 52];
	autoTable(doc, {
		startY: 22,
		margin: { left: 10, right: 10 },
		head: [head.map(clean)],
		// Une ligne vide entre deux services réserve la place de la séparation de couleur.
		body: rows.map((r) => [clean(`${r.name}\n${r.sub}`), ...r.cells.map((c) => clean(c.map((x) => x.text).join('\n\n'))), clean(r.total)]),
		foot: foot ? [[{ content: clean(foot.label), colSpan: 8, styles: { halign: 'right' } }, clean(foot.total)]] : undefined,
		showFoot: 'lastPage',
		footStyles: { fillColor: [238, 241, 252], textColor: [20, 30, 40], fontStyle: 'bold' },
		styles: { fontSize: 8, cellPadding: PAD, valign: 'top', lineColor: [221, 226, 232], lineWidth: 0.1, overflow: 'linebreak' },
		headStyles: { fillColor: [47, 75, 208], textColor: 255 },
		columnStyles: {
			0: { cellWidth: NAME_W, fontStyle: 'bold' },
			...Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((i) => [i, { cellWidth: DAY_W }])),
			8: { cellWidth: TOTAL_W }
		},
		didParseCell: (d) => {
			if (d.section !== 'body' || !isDay(d.column.index)) return;
			const parts = rows[d.row.index].cells[d.column.index - 1];
			d.cell.styles.fontSize = dayFs;
			if (parts.length === 1) d.cell.styles.fillColor = fillOf(parts[0]);
		},
		willDrawCell: (d) => {
			if (d.section !== 'body' && !(d.section === 'foot' && d.column.index === 8)) return;
			const c = d.cell;
			// Total : les heures sup. en rouge.
			if (d.column.index === 8) {
				const lines = c.text as string[];
				if (!lines.some((l) => l.includes('sup.'))) return;
				const bg = c.styles.fillColor;
				if (bg !== false && bg != null) {
					if (Array.isArray(bg)) doc.setFillColor(bg[0], bg[1], bg[2]);
					else if (typeof bg === 'number') doc.setFillColor(bg, bg, bg);
					else doc.setFillColor(bg);
					doc.rect(c.x, c.y, c.width, c.height, 'F');
				}
				const lh = lineHeight(c.styles.fontSize);
				lines.forEach((l, i) => {
					if (l.includes('sup.')) {
						doc.setTextColor(...RED);
						doc.setFont('helvetica', 'bold');
					} else {
						if (d.section === 'foot') doc.setTextColor(20, 30, 40);
						else doc.setTextColor(80, 80, 80);
						doc.setFont('helvetica', d.section === 'foot' ? 'bold' : 'normal');
					}
					doc.text(l, c.x + PAD, c.y + PAD + i * lh, { baseline: 'top' });
				});
				doc.setFont('helvetica', 'normal');
				c.text = [];
				c.styles.fillColor = false;
				return;
			}
			// Plusieurs services : une bande de couleur par service, dessinée à la main.
			if (!isDay(d.column.index)) return;
			const parts = rows[d.row.index].cells[d.column.index - 1];
			if (parts.length < 2) return;
			const lineH = lineHeight(c.styles.fontSize);
			const width = c.width - 2 * PAD;
			let top = c.y;
			parts.forEach((part, i) => {
				const lines = doc.splitTextToSize(clean(part.text), width) as string[];
				const last = i === parts.length - 1;
				const textTop = top + (i === 0 ? PAD : lineH / 2);
				const bottom = last ? c.y + c.height : textTop + lines.length * lineH + lineH / 2;
				doc.setFillColor(...fillOf(part));
				doc.rect(c.x, top, c.width, bottom - top, 'F');
				doc.text(lines, c.x + PAD, textTop, { baseline: 'top' });
				top = bottom;
			});
			c.text = [];
			c.styles.fillColor = false;
		}
	});
	return doc.output('blob');
}

/**
 * Téléphone : ouvre la feuille de partage (Enregistrer, Imprimer, Mail…).
 * Ordinateur : télécharge le fichier, à ouvrir (Aperçu) pour l'imprimer.
 * Renvoie true si le fichier a été téléchargé.
 */
export async function shareOrDownload(blob: Blob, filename: string): Promise<boolean> {
	const file = new File([blob], filename, { type: 'application/pdf' });
	const phone = matchMedia('(pointer: coarse)').matches;
	if (phone && navigator.canShare?.({ files: [file] })) {
		try {
			await navigator.share({ files: [file], title: filename });
			return false;
		} catch (e) {
			if ((e as Error).name === 'AbortError') return false;
		}
	}
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
	return true;
}

/**
 * PDF d'un tableau simple (première colonne en gras, dernière ligne = total).
 * Le texte est réduit pas à pas pour que tout tienne sur une seule page A4 paysage
 * (jusqu'à 5,5 pt ; au-delà, le tableau continue sur une page suivante).
 */
/** Cellule à mettre en rouge (heures sup.) : toute la cellule, ou seulement sa première ligne. */
const RED: [number, number, number] = [138, 31, 53];

export type RedCell = (row: number, col: number) => 'all' | 'first' | null;

export async function tablePdf(
	title: string,
	subtitle: string,
	head: string[],
	body: string[][],
	foot?: string[],
	boldCols: number[] = [],
	red?: RedCell
): Promise<Blob> {
	const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
	const firstLine = new Map<object, string>();
	const build = (size: number) => {
		const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
		doc.setFontSize(14);
		doc.text(clean(title), 10, 12);
		doc.setFontSize(9);
		doc.setTextColor(93, 107, 122);
		doc.text(clean(subtitle), 10, 18);
		autoTable(doc, {
			startY: 22,
			margin: { left: 10, right: 10, bottom: 8 },
			head: [head.map(clean)],
			body: body.map((r) => r.map(clean)),
			foot: foot ? [foot.map(clean)] : undefined,
			showFoot: 'lastPage', // le total seulement à la fin
			rowPageBreak: 'avoid', // une ligne d'employé jamais coupée entre deux pages
			styles: { fontSize: size, cellPadding: size >= 8 ? 1.8 : size >= 7 ? 1.2 : 0.8, lineColor: [221, 226, 232], lineWidth: 0.1 },
			headStyles: { fillColor: [47, 75, 208], textColor: 255 },
			footStyles: { fillColor: [238, 241, 252], textColor: [20, 30, 40], fontStyle: 'bold' },
			columnStyles: Object.fromEntries([0, ...boldCols].map((i) => [i, { fontStyle: 'bold' as const }])),
			// Heures sup. en rouge, comme à l'écran.
			didParseCell: (d) => {
				if (d.section === 'body' && red?.(d.row.index, d.column.index) === 'all') d.cell.styles.textColor = RED;
			},
			// Première ligne de la case : effacée avant le dessin, puis réécrite en rouge.
			willDrawCell: (d) => {
				if (d.section !== 'body' || red?.(d.row.index, d.column.index) !== 'first' || !d.cell.text.length) return;
				firstLine.set(d.cell, d.cell.text[0]);
				d.cell.text = ['', ...d.cell.text.slice(1)];
			},
			didDrawCell: (d) => {
				const line = firstLine.get(d.cell);
				if (line == null) return;
				const c = d.cell;
				d.doc.setFont('helvetica', c.styles.fontStyle);
				d.doc.setFontSize(c.styles.fontSize);
				d.doc.setTextColor(RED[0], RED[1], RED[2]);
				d.doc.text(line, c.x + c.padding('left'), c.y + c.padding('top'), { baseline: 'top' });
			}
		});
		return doc;
	};
	let doc = build(9);
	for (const size of [8, 7.5, 7, 6.5, 6, 5.5]) {
		if (doc.getNumberOfPages() <= 1) break;
		doc = build(size);
	}
	return doc.output('blob');
}
