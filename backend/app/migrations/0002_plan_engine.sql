-- 0002: modelo do plano (MOL-77). Só acrescenta: não apaga, não move e não altera progress,
-- sessions, settings nem periods. As tabelas antigas (periods, settings) ficam até uma 0003.
-- Com isso a versão anterior do app continua rodando sobre um banco com a 0002.
-- Roda dentro de uma transação aberta pelo runner (app/migrate.py): se uma conferência falhar,
-- nada desta migração fica gravado.

CREATE TABLE roadmaps (
    id text PRIMARY KEY,
    title text NOT NULL,
    objective text NOT NULL DEFAULT '',
    start_date date NOT NULL,
    end_date date NOT NULL,
    timezone text NOT NULL DEFAULT 'America/Sao_Paulo',
    default_day_type_id text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (end_date >= start_date)
);

-- kind fixo: a prioridade "mais específico vence" fica no motor (app/engine.py):
-- off > work_vacation > work_only > work_college.
CREATE TABLE day_types (
    id text PRIMARY KEY,
    roadmap_id text NOT NULL REFERENCES roadmaps (id) ON DELETE CASCADE,
    kind text NOT NULL CHECK (kind IN ('work_college', 'work_only', 'work_vacation', 'off')),
    name text NOT NULL,
    topics_per_day integer CHECK (topics_per_day > 0),
    UNIQUE (roadmap_id, kind)
);

ALTER TABLE roadmaps
    ADD CONSTRAINT roadmaps_default_day_type_fk
    FOREIGN KEY (default_day_type_id) REFERENCES day_types (id) DEFERRABLE INITIALLY DEFERRED;

-- Meta por tipo e classe de dia (seg a sex, sábado, domingo), com histórico: a linha vale a
-- partir de valid_from. Trocar a meta não reescreve os dias que já passaram.
-- "Off sem meta" é regra da API (o banco não checa isso entre tabelas sem trigger).
CREATE TABLE day_type_goals (
    day_type_id text NOT NULL REFERENCES day_types (id) ON DELETE CASCADE,
    day_class text NOT NULL CHECK (day_class IN ('weekday', 'saturday', 'sunday')),
    valid_from date NOT NULL,
    minutes integer NOT NULL CHECK (minutes IN (60, 120, 180, 240, 360, 480)),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (day_type_id, day_class, valid_from)
);

CREATE TABLE plan_periods (
    id text PRIMARY KEY,
    roadmap_id text NOT NULL REFERENCES roadmaps (id) ON DELETE CASCADE,
    day_type_id text NOT NULL REFERENCES day_types (id),
    start_date date NOT NULL,
    end_date date NOT NULL,
    label text NOT NULL DEFAULT '',
    CHECK (end_date >= start_date)
);
CREATE INDEX plan_periods_range ON plan_periods (roadmap_id, start_date, end_date);

-- Sem FK, como progress.item_id: o sync do seed pode apagar um item e a sessão precisa ficar.
ALTER TABLE sessions ADD COLUMN item_id text;

ALTER TABLE roadmaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE day_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE day_type_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE plan_periods ENABLE ROW LEVEL SECURITY;

-- Cria o roadmap AI Engineer: 4 tipos de dia, as 9 metas iniciais e os períodos.
-- - p_college_break_end: fim das férias da faculdade (período "Trabalho sem faculdade" desde o
--   início). NULL = sem esse período (roadmap de exemplo de um clone novo).
-- - Os períodos da tabela antiga `periods` são copiados inteiros (mesmo id, datas e rótulo).
--   As datas vêm do banco, nunca deste arquivo. kind desconhecido = day_type_id nulo = erro.
-- Usada por esta migração, pelo init_db (clone novo) e pelo migrate_sqlite (primeira cópia).
CREATE FUNCTION create_plan(p_start date, p_end date, p_college_break_end date, p_objective text)
RETURNS text
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $fn$
DECLARE
    rid constant text := 'ai-engineer';
    expected_periods integer;
BEGIN
    INSERT INTO roadmaps (id, title, objective, start_date, end_date, default_day_type_id)
    VALUES (rid, 'AI Engineer', p_objective, p_start, p_end, rid || '-work-college');

    INSERT INTO day_types (id, roadmap_id, kind, name) VALUES
        (rid || '-work-college', rid, 'work_college', 'Trabalho e faculdade'),
        (rid || '-work-only', rid, 'work_only', 'Trabalho sem faculdade'),
        (rid || '-work-vacation', rid, 'work_vacation', 'Férias do trabalho'),
        (rid || '-off', rid, 'off', 'Off');

    -- Metas iniciais (decisão do Molizane, 12/12): seg a sex / sábado / domingo, em minutos.
    INSERT INTO day_type_goals (day_type_id, day_class, valid_from, minutes)
    SELECT rid || '-' || g.suffix, g.day_class, p_start, g.minutes
    FROM (VALUES
        ('work-only', 'weekday', 180), ('work-only', 'saturday', 360), ('work-only', 'sunday', 180),
        ('work-college', 'weekday', 60), ('work-college', 'saturday', 60), ('work-college', 'sunday', 60),
        ('work-vacation', 'weekday', 360), ('work-vacation', 'saturday', 360), ('work-vacation', 'sunday', 180)
    ) AS g (suffix, day_class, minutes);

    expected_periods := (SELECT count(*) FROM periods);
    IF p_college_break_end IS NOT NULL AND p_college_break_end >= p_start THEN
        INSERT INTO plan_periods (id, roadmap_id, day_type_id, start_date, end_date, label)
        VALUES ('ferias-faculdade', rid, rid || '-work-only', p_start, p_college_break_end, 'Férias da faculdade');
        expected_periods := expected_periods + 1;
    END IF;

    INSERT INTO plan_periods (id, roadmap_id, day_type_id, start_date, end_date, label)
    SELECT p.id, rid,
           CASE p.kind WHEN 'study' THEN rid || '-work-vacation' WHEN 'off' THEN rid || '-off' END,
           p.start, p."end", p.label
    FROM periods p;

    -- Conferências: se alguma falhar, a transação inteira volta.
    IF (SELECT count(*) FROM day_types WHERE roadmap_id = rid) <> 4 THEN
        RAISE EXCEPTION 'create_plan: esperava 4 tipos de dia';
    END IF;
    IF (SELECT count(*) FROM day_type_goals g JOIN day_types t ON t.id = g.day_type_id
        WHERE t.roadmap_id = rid) <> 9 THEN
        RAISE EXCEPTION 'create_plan: esperava 9 metas';
    END IF;
    IF EXISTS (SELECT 1 FROM day_types t WHERE t.roadmap_id = rid AND t.kind <> 'off'
               AND NOT EXISTS (SELECT 1 FROM day_type_goals g WHERE g.day_type_id = t.id)) THEN
        RAISE EXCEPTION 'create_plan: tipo de dia sem meta';
    END IF;
    IF (SELECT count(*) FROM plan_periods WHERE roadmap_id = rid) <> expected_periods THEN
        RAISE EXCEPTION 'create_plan: contagem de períodos diferente da origem';
    END IF;
    RETURN rid;
END
$fn$;

REVOKE ALL ON FUNCTION create_plan(date, date, date, text) FROM PUBLIC;

-- Banco com conteúdo (o app real e a 3334): o plano real, de 13/12/2026 a 28/02/2027, com
-- férias da faculdade até 14/02/2027. Banco vazio (clone novo): nada aqui; o init_db cria o
-- roadmap de exemplo depois do seed.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM sections) THEN
        PERFORM create_plan(DATE '2026-12-13', DATE '2027-02-28', DATE '2027-02-14',
                            'Elevar meus conhecimentos e skills como AI Engineer');
    END IF;
    IF EXISTS (SELECT 1 FROM sessions WHERE item_id IS NOT NULL) THEN
        RAISE EXCEPTION '0002: sessions.item_id deveria nascer nulo em todas as linhas';
    END IF;
END
$$;
