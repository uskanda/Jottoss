-- 編集の出来事に、変えた項目と前後の値を残す。決まりは plans/stats-log/decisions.md にある。
-- changes は JSON で、項目の名前から { "from": 前の値, "to": 後の値 } を引く。edited のときだけ入る。
-- この列を足す前の出来事と、何も変わらなかった編集は NULL。
ALTER TABLE task_event ADD COLUMN changes TEXT;
-- 期間と行為者で絞って読む（/api/stats と /api/events）。
CREATE INDEX task_event_at ON task_event (at);
