-- 端末が知っている添付に印を付ける。端末がメモを送り直すとき、サーバーが消してよいのは、この印のある添付だけにする。
-- 端末が添付の一覧に一度でも載せた添付に、印が付く。サーバーの外のプログラム（X の取り込みなど）が置いた添付は、
-- 端末が受け取って送り返すまで印がない。そのため、端末の古い一覧で消されない。
ALTER TABLE memo_attachment ADD COLUMN device_known INTEGER NOT NULL DEFAULT 0;

-- 今ある添付のうち、X の取り込みが置いたもの（id が「メモの id-x-…」）は、端末が知らない。
-- ほかは端末か Web から来たものとして、今までどおり端末の一覧に従う。
UPDATE memo_attachment SET device_known = 1 WHERE id NOT LIKE memo_id || '-x-%';
