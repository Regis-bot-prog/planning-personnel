-- Absence et maladie : journées entières, comme un congé (Régis, 15/12/2026).
alter type public.shift_kind add value if not exists 'absence';
alter type public.shift_kind add value if not exists 'maladie';
