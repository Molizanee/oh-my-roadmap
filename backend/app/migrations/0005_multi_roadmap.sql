-- 0005 (MOL-92, PR A): vários roadmaps, um ativo por vez. Só acrescenta: nenhuma linha é apagada
-- e nenhum valor antigo muda; as linhas que existem só ganham o roadmap_id do único roadmap.
-- Roda dentro de uma transação aberta pelo runner (app/migrate.py): se uma conferência falhar,
-- nada desta migração fica gravado.
--
-- Rollback só de imagem: a versão anterior do app continua subindo sobre este schema enquanto
-- houver um roadmap só. O init_db antigo apaga e regrava `sections` e grava progresso e sessões
-- sem roadmap_id; o trigger fill_roadmap_id preenche a coluna nesses casos. O código novo sempre
-- manda o roadmap_id; o trigger é só a rede de segurança e sai numa migração seguinte.

-- 1. Roadmap ativo (`active`; os outros ficam pausados, sem apagar nada). `seed_sync`: o roadmap que o seed.py sincroniza no start (só um).
ALTER TABLE roadmaps
    ADD COLUMN active boolean NOT NULL DEFAULT false,
    ADD COLUMN seed_sync boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX roadmaps_one_active ON roadmaps ((true)) WHERE active;
CREATE UNIQUE INDEX roadmaps_one_seed_sync ON roadmaps ((true)) WHERE seed_sync;

-- 2. Qual roadmap era o ativo a partir de cada dia. O streak é da pessoa e usa a meta do roadmap
-- que estava ativo em cada dia: trocar o ativo não muda os dias passados.
-- Uma linha por dia: duas trocas no mesmo dia, vale a última.
CREATE TABLE roadmap_activations (
    active_from date PRIMARY KEY,
    roadmap_id text NOT NULL REFERENCES roadmaps (id),
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE roadmap_activations ENABLE ROW LEVEL SECURITY;

-- 3. roadmap_id nas 5 tabelas: nula primeiro, preenchida no bloco abaixo, NOT NULL no fim.
-- progress e sessions continuam sem FK para items, de propósito: o histórico fica mesmo quando
-- o item sai do roadmap.
ALTER TABLE sections ADD COLUMN roadmap_id text REFERENCES roadmaps (id);
ALTER TABLE nodes ADD COLUMN roadmap_id text REFERENCES roadmaps (id);
ALTER TABLE items ADD COLUMN roadmap_id text REFERENCES roadmaps (id);
ALTER TABLE progress ADD COLUMN roadmap_id text REFERENCES roadmaps (id);
ALTER TABLE sessions ADD COLUMN roadmap_id text REFERENCES roadmaps (id);

-- Impressão digital dos dados que existem (só colunas antigas). Usada antes e depois do
-- preenchimento; sai no fim desta migração.
CREATE FUNCTION omr_0005_fingerprint() RETURNS text
LANGUAGE sql
SET search_path FROM CURRENT
AS $fn$
SELECT concat_ws(';',
    (SELECT count(*) || ':' || coalesce(md5(string_agg(concat_ws('|', item_id, status, updated_at, completed_at),
        ',' ORDER BY item_id)), '') FROM progress),
    (SELECT count(*) || ':' || coalesce(sum(minutes), 0) || ':' || coalesce(md5(string_agg(concat_ws('|', id, day,
        minutes, node_id, item_id, note, created_at, started_at), ',' ORDER BY id)), '') FROM sessions),
    (SELECT count(*) || ':' || coalesce(md5(string_agg(concat_ws('|', day_type_id, day_class, valid_from, minutes),
        ',' ORDER BY day_type_id, day_class, valid_from)), '') FROM day_type_goals),
    (SELECT count(*) || ':' || coalesce(md5(string_agg(concat_ws('|', id, roadmap_id, day_type_id, start_date,
        end_date, label), ',' ORDER BY id)), '') FROM plan_periods),
    (SELECT count(*) FROM sections),
    (SELECT count(*) FROM nodes),
    (SELECT count(*) FROM items),
    (SELECT count(*) FROM roadmaps),
    (SELECT count(*) FROM day_types)
)
$fn$;

DO $$
DECLARE
    rid text;
    before_fp text;
BEGIN
    IF (SELECT count(*) FROM roadmaps) > 1 THEN
        RAISE EXCEPTION '0005: esperava no máximo um roadmap antes desta migração';
    END IF;
    rid := (SELECT id FROM roadmaps ORDER BY created_at, id LIMIT 1);  -- a mesma regra do app anterior
    IF rid IS NULL THEN
        IF EXISTS (SELECT 1 FROM sections) OR EXISTS (SELECT 1 FROM nodes) OR EXISTS (SELECT 1 FROM items)
           OR EXISTS (SELECT 1 FROM progress) OR EXISTS (SELECT 1 FROM sessions) THEN
            RAISE EXCEPTION '0005: há conteúdo ou progresso sem nenhum roadmap';
        END IF;
        RETURN;  -- clone novo: o init_db cria o roadmap de exemplo depois
    END IF;

    before_fp := omr_0005_fingerprint();

    UPDATE roadmaps SET active = true, seed_sync = true WHERE id = rid;
    -- Primeira ativação: o menor entre o início do plano e a primeira sessão, para nenhum dia já
    -- estudado ficar sem roadmap.
    INSERT INTO roadmap_activations (active_from, roadmap_id)
    SELECT LEAST(r.start_date, coalesce((SELECT min(day) FROM sessions), r.start_date)), r.id
    FROM roadmaps r WHERE r.id = rid;

    -- Todas as linhas são do único roadmap, inclusive progresso e sessões de itens que saíram do seed.
    UPDATE sections SET roadmap_id = rid WHERE roadmap_id IS NULL;
    UPDATE nodes SET roadmap_id = rid WHERE roadmap_id IS NULL;
    UPDATE items SET roadmap_id = rid WHERE roadmap_id IS NULL;
    UPDATE progress SET roadmap_id = rid WHERE roadmap_id IS NULL;
    UPDATE sessions SET roadmap_id = rid WHERE roadmap_id IS NULL;

    -- Conferências: se alguma falhar, a transação inteira volta.
    IF omr_0005_fingerprint() IS DISTINCT FROM before_fp THEN
        RAISE EXCEPTION '0005: contagens ou dados mudaram durante o preenchimento';
    END IF;
    IF EXISTS (SELECT 1 FROM sections WHERE roadmap_id IS NULL) OR EXISTS (SELECT 1 FROM nodes WHERE roadmap_id IS NULL)
       OR EXISTS (SELECT 1 FROM items WHERE roadmap_id IS NULL) OR EXISTS (SELECT 1 FROM progress WHERE roadmap_id IS NULL)
       OR EXISTS (SELECT 1 FROM sessions WHERE roadmap_id IS NULL) THEN
        RAISE EXCEPTION '0005: linha sem roadmap_id';
    END IF;
    IF (SELECT count(*) FROM roadmaps WHERE active) <> 1
       OR (SELECT count(*) FROM roadmap_activations) <> 1 THEN
        RAISE EXCEPTION '0005: esperava 1 roadmap ativo e 1 ativação';
    END IF;
END
$$;

DROP FUNCTION omr_0005_fingerprint();

ALTER TABLE sections ALTER COLUMN roadmap_id SET NOT NULL;
ALTER TABLE nodes ALTER COLUMN roadmap_id SET NOT NULL;
ALTER TABLE items ALTER COLUMN roadmap_id SET NOT NULL;
ALTER TABLE progress ALTER COLUMN roadmap_id SET NOT NULL;
ALTER TABLE sessions ALTER COLUMN roadmap_id SET NOT NULL;

CREATE INDEX sections_roadmap ON sections (roadmap_id, position);
CREATE INDEX nodes_roadmap ON nodes (roadmap_id, position);
CREATE INDEX items_roadmap ON items (roadmap_id);
CREATE INDEX progress_roadmap ON progress (roadmap_id);
CREATE INDEX sessions_roadmap_day ON sessions (roadmap_id, day);

-- 4. Compatibilidade com a versão anterior do app (rollback só de imagem): INSERT sem roadmap_id
-- pega o do pai (seção, tópico ou item) ou, sem pai, o do roadmap ativo.
CREATE FUNCTION fill_roadmap_id() RETURNS trigger
LANGUAGE plpgsql
SET search_path FROM CURRENT
AS $fn$
BEGIN
    IF NEW.roadmap_id IS NULL THEN
        IF TG_TABLE_NAME = 'nodes' THEN
            NEW.roadmap_id := (SELECT roadmap_id FROM sections WHERE id = NEW.section_id);
        ELSIF TG_TABLE_NAME = 'items' THEN
            NEW.roadmap_id := (SELECT roadmap_id FROM nodes WHERE id = NEW.node_id);
        ELSIF TG_TABLE_NAME = 'progress' THEN
            NEW.roadmap_id := (SELECT roadmap_id FROM items WHERE id = NEW.item_id);
        ELSIF TG_TABLE_NAME = 'sessions' THEN
            NEW.roadmap_id := coalesce((SELECT roadmap_id FROM items WHERE id = NEW.item_id),
                                       (SELECT roadmap_id FROM nodes WHERE id = NEW.node_id));
        END IF;
        IF NEW.roadmap_id IS NULL THEN
            NEW.roadmap_id := (SELECT id FROM roadmaps WHERE active);
        END IF;
    END IF;
    RETURN NEW;
END
$fn$;

REVOKE ALL ON FUNCTION fill_roadmap_id() FROM PUBLIC;

CREATE TRIGGER sections_fill_roadmap_id BEFORE INSERT ON sections FOR EACH ROW EXECUTE FUNCTION fill_roadmap_id();
CREATE TRIGGER nodes_fill_roadmap_id BEFORE INSERT ON nodes FOR EACH ROW EXECUTE FUNCTION fill_roadmap_id();
CREATE TRIGGER items_fill_roadmap_id BEFORE INSERT ON items FOR EACH ROW EXECUTE FUNCTION fill_roadmap_id();
CREATE TRIGGER progress_fill_roadmap_id BEFORE INSERT ON progress FOR EACH ROW EXECUTE FUNCTION fill_roadmap_id();
CREATE TRIGGER sessions_fill_roadmap_id BEFORE INSERT ON sessions FOR EACH ROW EXECUTE FUNCTION fill_roadmap_id();

-- 5. create_plan (clone novo e primeira cópia do SQLite): igual à da 0002 e, sem outro roadmap
-- ativo, o novo já nasce ativo, com a primeira ativação no início do plano. Sem outro roadmap
-- sincronizado pelo seed, é ele que o seed sincroniza.
CREATE OR REPLACE FUNCTION create_plan(p_start date, p_end date, p_college_break_end date, p_objective text)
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
    SELECT rid || '-' || g.suffix, c.day_class, p_start, g.minutes[c.pos]
    FROM (VALUES
        ('work-only', ARRAY[180, 360, 180]),
        ('work-college', ARRAY[60, 60, 60]),
        ('work-vacation', ARRAY[360, 360, 180])
    ) AS g (suffix, minutes)
    CROSS JOIN unnest(ARRAY['weekday', 'saturday', 'sunday']) WITH ORDINALITY AS c (day_class, pos);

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

    IF NOT EXISTS (SELECT 1 FROM roadmaps WHERE active) THEN
        UPDATE roadmaps SET active = true WHERE id = rid;
        INSERT INTO roadmap_activations (active_from, roadmap_id) VALUES (p_start, rid)
        ON CONFLICT (active_from) DO UPDATE SET roadmap_id = excluded.roadmap_id;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM roadmaps WHERE seed_sync) THEN
        UPDATE roadmaps SET seed_sync = true WHERE id = rid;
    END IF;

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
