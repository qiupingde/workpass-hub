-- Company-owned department, position and group identities. No personnel backfill.
CREATE TABLE hr_organization_unit (
  id text PRIMARY KEY NOT NULL,
  company_id text NOT NULL REFERENCES hr_company(id),
  kind text NOT NULL CONSTRAINT hr_org_unit_kind CHECK (kind IN ('department', 'position', 'group')),
  name text NOT NULL,
  name_key text NOT NULL,
  active integer NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CONSTRAINT hr_org_unit_version CHECK (version > 0),
  created_at integer NOT NULL,
  updated_at integer NOT NULL
);
CREATE UNIQUE INDEX hr_org_unit_company_kind_name ON hr_organization_unit(company_id, kind, name_key);
CREATE INDEX hr_org_unit_company_active ON hr_organization_unit(company_id, active);

CREATE TABLE hr_person_organization (
  id text PRIMARY KEY NOT NULL,
  company_id text NOT NULL REFERENCES hr_company(id),
  person_id text NOT NULL REFERENCES hr_person(id),
  department_id text,
  position_id text,
  group_ids_json text NOT NULL DEFAULT '[]' CONSTRAINT hr_person_org_groups_json CHECK (json_valid(group_ids_json) AND json_type(group_ids_json) = 'array'),
  version integer NOT NULL DEFAULT 1 CONSTRAINT hr_person_org_version CHECK (version > 0),
  created_at integer NOT NULL,
  updated_at integer NOT NULL
);
CREATE UNIQUE INDEX hr_person_org_company_person ON hr_person_organization(company_id, person_id);
