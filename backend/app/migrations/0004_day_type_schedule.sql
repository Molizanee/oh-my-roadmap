-- 0004 (MOL-91): horário de estudo de cada tipo de dia ("06:00 a 09:00, antes do trabalho").
-- Só texto informativo, sem lembrete. Só acrescenta uma coluna com default: não muda dado existente.
ALTER TABLE day_types
    ADD COLUMN schedule text NOT NULL DEFAULT '' CHECK (char_length(schedule) <= 60);
