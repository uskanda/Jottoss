-- タイトルの日付の語から読んだ、期限か目安の候補。決まりは plans/dates/decisions.md にある。
-- JSON で { "field": "hard_due" か "soft_target", "date": "YYYY-MM-DD", "phrase": 読んだところ }。
-- 候補が無いとき、本人が付けたか断ったときは NULL。確定はしない。
ALTER TABLE task ADD COLUMN date_suggestion TEXT;
