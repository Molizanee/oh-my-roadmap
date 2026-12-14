-- 0007 (#47, PR D): link de origem do item importado. Roda dentro de uma transação aberta pelo
-- runner (app/migrate.py).
--
-- Aditiva e aceita nulo: a imagem de antes sobe sobre ela e só não lê a coluna. Só https e no
-- máximo 2.000 caracteres, as mesmas regras dos links dos materiais.
ALTER TABLE items ADD COLUMN source_url text
    CONSTRAINT items_source_url_https CHECK (
        source_url IS NULL OR (left(source_url, 8) = 'https://' AND length(source_url) <= 2000)
    );
