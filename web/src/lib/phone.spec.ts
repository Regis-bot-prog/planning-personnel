import { expect, it } from 'vitest';
import { normalizePhone } from './phone';

it('normalise les numéros français', () => {
	expect(normalizePhone('06 12 34 56 78')).toBe('+33612345678');
	expect(normalizePhone('+33 6 12 34 56 78')).toBe('+33612345678');
	expect(normalizePhone('0033612345678')).toBe('+33612345678');
	expect(normalizePhone('06.12.34.56.78')).toBe('+33612345678');
	expect(normalizePhone('12345')).toBeNull();
});
