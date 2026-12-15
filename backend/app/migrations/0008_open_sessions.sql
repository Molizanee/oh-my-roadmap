-- 0008 (#57): sessões do timer em andamento, para não remover um tópico enquanto há tempo sem salvar.
-- Só acrescenta uma tabela nova: não apaga nem altera nenhuma linha. A tela registra a sessão ao
-- começar, atualiza ao pausar e retomar, e apaga ao terminar ou cancelar. Um registro sem
-- atualização há mais de 12 h não bloqueia mais nada (o app confere updated_at).
-- Sem FK para items: o item pode sair por outro caminho (sync do seed) e o registro vencido some sozinho.
-- Roda dentro de uma transação aberta pelo runner (app/migrate.py).

CREATE TABLE open_sessions (
    started_at timestamptz PRIMARY KEY,
    roadmap_id text NOT NULL REFERENCES roadmaps (id),
    item_id text NOT NULL,
    paused boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL
);
CREATE INDEX open_sessions_item ON open_sessions (item_id, roadmap_id);
ALTER TABLE open_sessions ENABLE ROW LEVEL SECURITY;
