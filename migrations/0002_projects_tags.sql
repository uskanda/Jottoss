CREATE TABLE project (
  id TEXT PRIMARY KEY,            -- ULID
  name TEXT NOT NULL,
  memo TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE task ADD COLUMN project_id TEXT REFERENCES project(id);
CREATE INDEX task_project ON task (project_id);

CREATE TABLE tag (
  id TEXT PRIMARY KEY,            -- ULID
  name TEXT NOT NULL UNIQUE
);

-- state と source は、フェーズ2の後半で LLM の提案（suggested / llm）を入れるためにある。
CREATE TABLE task_tag (
  task_id TEXT NOT NULL REFERENCES task(id),
  tag_id TEXT NOT NULL REFERENCES tag(id),
  state TEXT NOT NULL CHECK (state IN ('suggested','confirmed')),
  source TEXT NOT NULL CHECK (source IN ('user','llm')),
  PRIMARY KEY (task_id, tag_id)
);
CREATE INDEX task_tag_tag ON task_tag (tag_id);

CREATE TABLE project_tag (
  project_id TEXT NOT NULL REFERENCES project(id),
  tag_id TEXT NOT NULL REFERENCES tag(id),
  state TEXT NOT NULL CHECK (state IN ('suggested','confirmed')),
  source TEXT NOT NULL CHECK (source IN ('user','llm')),
  PRIMARY KEY (project_id, tag_id)
);
CREATE INDEX project_tag_tag ON project_tag (tag_id);
