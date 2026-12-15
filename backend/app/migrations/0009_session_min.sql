-- 0009 (#50): duração padrão da sessão do timer, por roadmap. Roda dentro de uma transação aberta
-- pelo runner (app/migrate.py).
--
-- Aditiva: os roadmaps que já existem ficam com 45 min, a duração de antes, e nenhum dado muda. A
-- imagem de antes sobe sobre ela e só não lê a coluna. Só minutos inteiros de 5 a 180, a mesma
-- regra da API e da tela.
ALTER TABLE roadmaps ADD COLUMN session_min integer NOT NULL DEFAULT 45
    CONSTRAINT roadmaps_session_min_range CHECK (session_min BETWEEN 5 AND 180);
