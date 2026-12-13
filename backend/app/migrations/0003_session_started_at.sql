-- 0003: chave de idempotência da sessão do timer (MOL-87). Só acrescenta: não apaga nem altera
-- nenhuma linha. As sessões que já existem ficam com started_at nulo, e o registro manual também
-- grava nulo; no índice único, nulos não colidem entre si. Com duas abas abertas, o mesmo início
-- de sessão só entra uma vez.
-- Roda dentro de uma transação aberta pelo runner (app/migrate.py).

ALTER TABLE sessions ADD COLUMN started_at timestamptz;
CREATE UNIQUE INDEX sessions_started_at_key ON sessions (started_at);
