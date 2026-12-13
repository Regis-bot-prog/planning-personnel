// Presse-papiers des services : copier la journée d'un employé, la coller sur un autre
// jour ou un autre employé. Gardé en mémoire tant que la page est ouverte.
import type { Kind } from './rules.js';

export interface ClipShift {
	kind: Kind;
	start: string;
	end: string;
	site: number | null;
}

class ShiftClipboard {
	value = $state<{ from: string; shifts: ClipShift[] } | null>(null);
}

export const clipboard = new ShiftClipboard();
