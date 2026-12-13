-- 0006 (MOL-92 PR C): trilha, tópico e item sempre no mesmo roadmap, materiais por trilha e fim do
-- trigger da 0005. Roda dentro de uma transação aberta pelo runner (app/migrate.py).
--
-- Depois desta migração, a versão de antes da 0005 não sobe mais sobre o banco (o init_db dela
-- apaga trilhas com tópicos apontando e grava sem roadmap_id). O rollback de imagem vai até o PR B.

-- 1. Os dados precisam já estar coerentes; senão a migração para inteira, sem apagar nada.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM nodes n WHERE NOT EXISTS (
            SELECT 1 FROM sections s WHERE s.id = n.section_id AND s.roadmap_id = n.roadmap_id)) THEN
        RAISE EXCEPTION '0006: há tópico sem trilha no mesmo roadmap. Corrija os dados antes de migrar.';
    END IF;
    IF EXISTS (SELECT 1 FROM items i WHERE NOT EXISTS (
            SELECT 1 FROM nodes n WHERE n.id = i.node_id AND n.roadmap_id = i.roadmap_id)) THEN
        RAISE EXCEPTION '0006: há item sem tópico no mesmo roadmap. Corrija os dados antes de migrar.';
    END IF;
END $$;

-- 2. FKs compostas. Conferidas no fim da transação: o sync do seed e a cópia do SQLite apagam e
-- regravam em mais de um comando. progress e sessions continuam sem FK para items, de propósito:
-- o histórico fica quando um tópico sai.
ALTER TABLE sections ADD CONSTRAINT sections_id_roadmap UNIQUE (id, roadmap_id);
ALTER TABLE nodes ADD CONSTRAINT nodes_id_roadmap UNIQUE (id, roadmap_id);
ALTER TABLE nodes ADD CONSTRAINT nodes_section_fk FOREIGN KEY (section_id, roadmap_id)
    REFERENCES sections (id, roadmap_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE items ADD CONSTRAINT items_node_fk FOREIGN KEY (node_id, roadmap_id)
    REFERENCES nodes (id, roadmap_id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX nodes_section ON nodes (section_id, roadmap_id);
CREATE INDEX items_node ON items (node_id, roadmap_id);

-- 3. Fim do trigger: todo INSERT do app já manda roadmap_id.
DROP TRIGGER sections_fill_roadmap_id ON sections;
DROP TRIGGER nodes_fill_roadmap_id ON nodes;
DROP TRIGGER items_fill_roadmap_id ON items;
DROP TRIGGER progress_fill_roadmap_id ON progress;
DROP TRIGGER sessions_fill_roadmap_id ON sessions;
DROP FUNCTION fill_roadmap_id();

-- 4. Materiais da trilha: [{kind, title, url}], no máximo 50 (a API valida cada campo).
ALTER TABLE sections ADD COLUMN materials jsonb NOT NULL DEFAULT '[]'::jsonb
    CONSTRAINT sections_materials_list CHECK (
        CASE WHEN jsonb_typeof(materials) = 'array' THEN jsonb_array_length(materials) <= 50 ELSE false END);
