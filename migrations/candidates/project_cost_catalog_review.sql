-- REVIEW ONLY: no production migration or automatic application.
-- Project/job groups are distinct from personnel organization groups.
CREATE TABLE hr_project_cost_project (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  name_translations_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(company_id,id),
  UNIQUE(company_id,code),
  CHECK(length(code) BETWEEN 1 AND 64 AND code NOT GLOB '*[^A-Z0-9_-]*'),
  CHECK(length(trim(name)) BETWEEN 1 AND 200),
  CHECK(json_valid(name_translations_json) AND json_type(name_translations_json)='object'),
  CHECK(status IN ('active','archived') AND version > 0)
);
--> statement-breakpoint
CREATE TABLE hr_project_cost_group (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  name_translations_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(company_id,id),
  UNIQUE(company_id,code),
  CHECK(length(code) BETWEEN 1 AND 64 AND code NOT GLOB '*[^A-Z0-9_-]*'),
  CHECK(length(trim(name)) BETWEEN 1 AND 200),
  CHECK(json_valid(name_translations_json) AND json_type(name_translations_json)='object'),
  CHECK(status IN ('active','archived') AND version > 0)
);
--> statement-breakpoint
CREATE TABLE hr_project_cost_project_group (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  project_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(company_id,id),
  UNIQUE(company_id,project_id,group_id),
  FOREIGN KEY(company_id,project_id) REFERENCES hr_project_cost_project(company_id,id),
  FOREIGN KEY(company_id,group_id) REFERENCES hr_project_cost_group(company_id,id),
  CHECK(status IN ('active','archived') AND version > 0)
);
--> statement-breakpoint
CREATE TABLE hr_project_cost_job (
  id TEXT PRIMARY KEY NOT NULL,
  company_id TEXT NOT NULL REFERENCES hr_company(id),
  project_group_id TEXT NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  name_translations_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active',
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(company_id,id),
  UNIQUE(company_id,project_group_id,code),
  FOREIGN KEY(company_id,project_group_id) REFERENCES hr_project_cost_project_group(company_id,id),
  CHECK(length(code) BETWEEN 1 AND 64 AND code NOT GLOB '*[^A-Z0-9_-]*'),
  CHECK(length(trim(name)) BETWEEN 1 AND 200),
  CHECK(json_valid(name_translations_json) AND json_type(name_translations_json)='object'),
  CHECK(status IN ('active','archived') AND version > 0)
);
--> statement-breakpoint
CREATE INDEX hr_project_cost_project_group_project ON hr_project_cost_project_group(company_id,project_id,status,group_id);
--> statement-breakpoint
CREATE INDEX hr_project_cost_project_group_group ON hr_project_cost_project_group(company_id,group_id,status,project_id);
--> statement-breakpoint
CREATE INDEX hr_project_cost_job_group ON hr_project_cost_job(company_id,project_group_id,status,code);
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_identity BEFORE UPDATE OF id,company_id,code ON hr_project_cost_project
WHEN NEW.id <> OLD.id OR NEW.company_id <> OLD.company_id OR NEW.code <> OLD.code
BEGIN SELECT RAISE(ABORT,'project identity is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_group_identity BEFORE UPDATE OF id,company_id,code ON hr_project_cost_group
WHEN NEW.id <> OLD.id OR NEW.company_id <> OLD.company_id OR NEW.code <> OLD.code
BEGIN SELECT RAISE(ABORT,'project group identity is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_group_identity BEFORE UPDATE OF id,company_id,project_id,group_id ON hr_project_cost_project_group
WHEN NEW.id <> OLD.id OR NEW.company_id <> OLD.company_id OR NEW.project_id <> OLD.project_id OR NEW.group_id <> OLD.group_id
BEGIN SELECT RAISE(ABORT,'project group link identity is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_job_identity BEFORE UPDATE OF id,company_id,project_group_id,code ON hr_project_cost_job
WHEN NEW.id <> OLD.id OR NEW.company_id <> OLD.company_id OR NEW.project_group_id <> OLD.project_group_id OR NEW.code <> OLD.code
BEGIN SELECT RAISE(ABORT,'project job identity is immutable'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_no_replace BEFORE INSERT ON hr_project_cost_project
WHEN EXISTS(SELECT 1 FROM hr_project_cost_project WHERE id=NEW.id OR (company_id=NEW.company_id AND code=NEW.code))
BEGIN SELECT RAISE(ABORT,'project identity already exists'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_group_no_replace BEFORE INSERT ON hr_project_cost_group
WHEN EXISTS(SELECT 1 FROM hr_project_cost_group WHERE id=NEW.id OR (company_id=NEW.company_id AND code=NEW.code))
BEGIN SELECT RAISE(ABORT,'project group identity already exists'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_group_no_replace BEFORE INSERT ON hr_project_cost_project_group
WHEN EXISTS(SELECT 1 FROM hr_project_cost_project_group WHERE id=NEW.id OR (company_id=NEW.company_id AND project_id=NEW.project_id AND group_id=NEW.group_id))
BEGIN SELECT RAISE(ABORT,'project group link already exists'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_job_no_replace BEFORE INSERT ON hr_project_cost_job
WHEN EXISTS(SELECT 1 FROM hr_project_cost_job WHERE id=NEW.id OR (company_id=NEW.company_id AND project_group_id=NEW.project_group_id AND code=NEW.code))
BEGIN SELECT RAISE(ABORT,'project job identity already exists'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_no_delete BEFORE DELETE ON hr_project_cost_project
BEGIN SELECT RAISE(ABORT,'archive projects instead of deleting'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_group_no_delete BEFORE DELETE ON hr_project_cost_group
BEGIN SELECT RAISE(ABORT,'archive project groups instead of deleting'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_group_no_delete BEFORE DELETE ON hr_project_cost_project_group
BEGIN SELECT RAISE(ABORT,'archive project group links instead of deleting'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_job_no_delete BEFORE DELETE ON hr_project_cost_job
BEGIN SELECT RAISE(ABORT,'archive project jobs instead of deleting'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_version BEFORE UPDATE ON hr_project_cost_project
WHEN NEW.version <> OLD.version + 1
BEGIN SELECT RAISE(ABORT,'project version must increment'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_group_version BEFORE UPDATE ON hr_project_cost_group
WHEN NEW.version <> OLD.version + 1
BEGIN SELECT RAISE(ABORT,'project group version must increment'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_project_group_version BEFORE UPDATE ON hr_project_cost_project_group
WHEN NEW.version <> OLD.version + 1
BEGIN SELECT RAISE(ABORT,'project group link version must increment'); END;
--> statement-breakpoint
CREATE TRIGGER hr_project_cost_job_version BEFORE UPDATE ON hr_project_cost_job
WHEN NEW.version <> OLD.version + 1
BEGIN SELECT RAISE(ABORT,'project job version must increment'); END;
