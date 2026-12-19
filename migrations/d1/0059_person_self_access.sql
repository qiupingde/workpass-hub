-- Copy known settings; older unbound people have unknown history and require review.
CREATE TABLE hr_person_self_access (
  company_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  payslip_enabled INTEGER NOT NULL,
  version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (company_id, person_id),
  CONSTRAINT hr_person_self_access_state CHECK (payslip_enabled IN (0, 1) AND version > 0)
);
--> statement-breakpoint
INSERT INTO hr_person_self_access (company_id, person_id, payslip_enabled, version, updated_at)
SELECT p.company_id, p.id, CASE WHEN m.id IS NULL THEN 0 ELSE m.self_payslip_enabled END, 1, p.updated_at
FROM hr_person p
LEFT JOIN hr_membership m ON m.company_id = p.company_id AND m.person_id = p.id;
