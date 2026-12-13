// Export PDF du tableau de la semaine, pour les téléphones où l'impression du
// navigateur ne marche pas (iPhone surtout, en particulier l'application installée).
import type { Kind } from './rules.js';

export interface PdfRow {
	name: string;
	sub: string;
	cells: { text: string; kind: Kind | null }[];
	total: string;
}

const FILL: Record<Kind, [number, number, number]> = {
	midi: [253, 233, 184],
	soir: [220, 216, 250],
	continu: [227, 232, 238],
	conge: [249, 214, 220]
};

// Les polices de base du PDF ne connaissent pas certains signes typographiques.
const clean = (s: string) => s.replace(/[–—]/g, '-').replace(/[’‘]/g, "'").replace(/ | /g, ' ');

export async function weekPdf(title: string, subtitle: string, head: string[], rows: PdfRow[]): Promise<Blob> {
	const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
	const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
	doc.setFontSize(14);
	doc.text(clean(title), 10, 12);
	doc.setFontSize(9);
	doc.setTextColor(93, 107, 122);
	doc.text(clean(subtitle), 10, 18);
	autoTable(doc, {
		startY: 22,
		margin: { left: 10, right: 10 },
		head: [head.map(clean)],
		body: rows.map((r) => [clean(`${r.name}\n${r.sub}`), ...r.cells.map((c) => clean(c.text)), clean(r.total)]),
		styles: { fontSize: 8, cellPadding: 1.5, valign: 'top', lineColor: [221, 226, 232], lineWidth: 0.1 },
		headStyles: { fillColor: [47, 75, 208], textColor: 255 },
		columnStyles: { 0: { cellWidth: 38, fontStyle: 'bold' } },
		didParseCell: (d) => {
			if (d.section !== 'body' || d.column.index < 1 || d.column.index > 7) return;
			const kind = rows[d.row.index].cells[d.column.index - 1].kind;
			if (kind) d.cell.styles.fillColor = FILL[kind];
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

/** PDF d'un tableau simple (première colonne en gras, dernière ligne = total). */
export async function tablePdf(title: string, subtitle: string, head: string[], body: string[][], foot?: string[]): Promise<Blob> {
	const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
	const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
	doc.setFontSize(14);
	doc.text(clean(title), 10, 12);
	doc.setFontSize(9);
	doc.setTextColor(93, 107, 122);
	doc.text(clean(subtitle), 10, 18);
	autoTable(doc, {
		startY: 22,
		margin: { left: 10, right: 10 },
		head: [head.map(clean)],
		body: body.map((r) => r.map(clean)),
		foot: foot ? [foot.map(clean)] : undefined,
		styles: { fontSize: 9, cellPadding: 1.8, lineColor: [221, 226, 232], lineWidth: 0.1 },
		headStyles: { fillColor: [47, 75, 208], textColor: 255 },
		footStyles: { fillColor: [238, 241, 252], textColor: [20, 30, 40], fontStyle: 'bold' },
		columnStyles: { 0: { fontStyle: 'bold' } }
	});
	return doc.output('blob');
}
