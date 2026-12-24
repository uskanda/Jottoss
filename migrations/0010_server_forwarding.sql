-- メモの転送をサーバーが行う。memo_delivery は端末の送信の写しに加えて、サーバーの転送の状態も持つ。
-- origin は行を書いたもの。DEVICE は端末の写しで、端末の同期が書き換える。SERVER はサーバーの転送で、端末は触らない。
ALTER TABLE memo_delivery ADD COLUMN origin TEXT NOT NULL DEFAULT 'DEVICE' CHECK (origin IN ('DEVICE', 'SERVER'));
-- 送った回数と、次に送ってよい時刻（Unix 時刻のミリ秒）。サーバーの転送だけが使う。
ALTER TABLE memo_delivery ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE memo_delivery ADD COLUMN next_at INTEGER;
CREATE INDEX memo_delivery_pending ON memo_delivery (status, origin);
-- サーバーはメモと転送先の組を一度だけ送る。
CREATE UNIQUE INDEX memo_delivery_server_once ON memo_delivery (memo_id, destination_name) WHERE origin = 'SERVER';
