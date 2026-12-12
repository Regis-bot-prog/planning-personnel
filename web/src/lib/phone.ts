/** Convertit un numéro français saisi librement (06 12 34 56 78, +33 6…) au format international +336…. */
export function normalizePhone(input: string): string | null {
	const digits = input.replace(/[\s.\-()]/g, '');
	if (/^\+[0-9]{8,15}$/.test(digits)) return digits;
	if (/^0[1-9][0-9]{8}$/.test(digits)) return '+33' + digits.slice(1);
	if (/^0033[1-9][0-9]{8}$/.test(digits)) return '+' + digits.slice(2);
	return null;
}
