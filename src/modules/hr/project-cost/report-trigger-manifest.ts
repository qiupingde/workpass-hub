// Exact review-only trigger definitions, generated from project_wage_revision_review.sql.
// Keep in sync; tests compare this manifest with the reviewed candidate SQL.
export const candidateWageTriggers = [
  {
    name: 'hr_wage_rev_00_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_00_insert AFTER INSERT ON hr_payroll BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_00_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_00_delete AFTER DELETE ON hr_payroll BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_00_update',
    sql: 'CREATE TRIGGER hr_wage_rev_00_update AFTER UPDATE ON hr_payroll BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_01_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_01_insert AFTER INSERT ON hr_payroll_calculation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_01_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_01_delete AFTER DELETE ON hr_payroll_calculation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_01_update',
    sql: 'CREATE TRIGGER hr_wage_rev_01_update AFTER UPDATE ON hr_payroll_calculation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_02_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_02_insert AFTER INSERT ON hr_payroll_calculation_line BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_02_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_02_delete AFTER DELETE ON hr_payroll_calculation_line BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_02_update',
    sql: 'CREATE TRIGGER hr_wage_rev_02_update AFTER UPDATE ON hr_payroll_calculation_line BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_03_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_03_insert AFTER INSERT ON hr_payroll_source_claim BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_03_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_03_delete AFTER DELETE ON hr_payroll_source_claim BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_03_update',
    sql: 'CREATE TRIGGER hr_wage_rev_03_update AFTER UPDATE ON hr_payroll_source_claim BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_04_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_04_insert AFTER INSERT ON hr_payroll_lineage BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_04_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_04_delete AFTER DELETE ON hr_payroll_lineage BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_04_update',
    sql: 'CREATE TRIGGER hr_wage_rev_04_update AFTER UPDATE ON hr_payroll_lineage BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_05_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_05_insert AFTER INSERT ON hr_payroll_window BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_05_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_05_delete AFTER DELETE ON hr_payroll_window BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_05_update',
    sql: 'CREATE TRIGGER hr_wage_rev_05_update AFTER UPDATE ON hr_payroll_window BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_06_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_06_insert AFTER INSERT ON hr_project_salary_allocation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_06_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_06_delete AFTER DELETE ON hr_project_salary_allocation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_06_update',
    sql: 'CREATE TRIGGER hr_wage_rev_06_update AFTER UPDATE ON hr_project_salary_allocation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_07_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_07_insert AFTER INSERT ON hr_timesheet BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_07_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_07_delete AFTER DELETE ON hr_timesheet BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_07_update',
    sql: 'CREATE TRIGGER hr_wage_rev_07_update AFTER UPDATE ON hr_timesheet BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_08_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_08_insert AFTER INSERT ON hr_project_time_allocation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_08_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_08_delete AFTER DELETE ON hr_project_time_allocation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_08_update',
    sql: 'CREATE TRIGGER hr_wage_rev_08_update AFTER UPDATE ON hr_project_time_allocation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_09_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_09_insert AFTER INSERT ON hr_payroll_component_allocation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_09_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_09_delete AFTER DELETE ON hr_payroll_component_allocation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_09_update',
    sql: 'CREATE TRIGGER hr_wage_rev_09_update AFTER UPDATE ON hr_payroll_component_allocation BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_10_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_10_insert AFTER INSERT ON hr_payroll_month_component BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_10_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_10_delete AFTER DELETE ON hr_payroll_month_component BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_10_update',
    sql: 'CREATE TRIGGER hr_wage_rev_10_update AFTER UPDATE ON hr_payroll_month_component BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_11_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_11_insert AFTER INSERT ON hr_assignment BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_11_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_11_delete AFTER DELETE ON hr_assignment BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_11_update',
    sql: 'CREATE TRIGGER hr_wage_rev_11_update AFTER UPDATE ON hr_assignment BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_12_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_12_insert AFTER INSERT ON hr_person BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_12_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_12_delete AFTER DELETE ON hr_person BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_12_update',
    sql: 'CREATE TRIGGER hr_wage_rev_12_update AFTER UPDATE ON hr_person BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_13_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_13_insert AFTER INSERT ON hr_employee_login BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_13_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_13_delete AFTER DELETE ON hr_employee_login BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_13_update',
    sql: 'CREATE TRIGGER hr_wage_rev_13_update AFTER UPDATE ON hr_employee_login BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_14_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_14_insert AFTER INSERT ON hr_person_self_access BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_14_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_14_delete AFTER DELETE ON hr_person_self_access BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_14_update',
    sql: 'CREATE TRIGGER hr_wage_rev_14_update AFTER UPDATE ON hr_person_self_access BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_15_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_15_insert AFTER INSERT ON hr_membership BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_15_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_15_delete AFTER DELETE ON hr_membership BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_15_update',
    sql: 'CREATE TRIGGER hr_wage_rev_15_update AFTER UPDATE ON hr_membership BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_16_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_16_insert AFTER INSERT ON hr_tenant_role_policy BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_16_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_16_delete AFTER DELETE ON hr_tenant_role_policy BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_16_update',
    sql: 'CREATE TRIGGER hr_wage_rev_16_update AFTER UPDATE ON hr_tenant_role_policy BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_17_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_17_insert AFTER INSERT ON hr_project_cost_project BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_17_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_17_delete AFTER DELETE ON hr_project_cost_project BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_17_update',
    sql: 'CREATE TRIGGER hr_wage_rev_17_update AFTER UPDATE ON hr_project_cost_project BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_18_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_18_insert AFTER INSERT ON hr_project_cost_group BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_18_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_18_delete AFTER DELETE ON hr_project_cost_group BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_18_update',
    sql: 'CREATE TRIGGER hr_wage_rev_18_update AFTER UPDATE ON hr_project_cost_group BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_19_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_19_insert AFTER INSERT ON hr_project_cost_project_group BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_19_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_19_delete AFTER DELETE ON hr_project_cost_project_group BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_19_update',
    sql: 'CREATE TRIGGER hr_wage_rev_19_update AFTER UPDATE ON hr_project_cost_project_group BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_20_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_20_insert AFTER INSERT ON hr_project_cost_job BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_20_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_20_delete AFTER DELETE ON hr_project_cost_job BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_20_update',
    sql: 'CREATE TRIGGER hr_wage_rev_20_update AFTER UPDATE ON hr_project_cost_job BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_21_insert',
    sql: 'CREATE TRIGGER hr_wage_rev_21_insert AFTER INSERT ON hr_site BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.company_id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_21_delete',
    sql: 'CREATE TRIGGER hr_wage_rev_21_delete AFTER DELETE ON hr_site BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_21_update',
    sql: 'CREATE TRIGGER hr_wage_rev_21_update AFTER UPDATE ON hr_site BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) SELECT OLD.company_id,1 WHERE EXISTS (SELECT 1 FROM hr_company WHERE id=OLD.company_id) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; INSERT INTO hr_project_wage_revision(company_id,revision) SELECT NEW.company_id,1 WHERE NEW.company_id <> OLD.company_id ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_rev_company_update',
    sql: 'CREATE TRIGGER hr_wage_rev_company_update AFTER UPDATE ON hr_company WHEN OLD.name IS NOT NEW.name OR OLD.uen IS NOT NEW.uen OR OLD.cpf_number IS NOT NEW.cpf_number OR OLD.timezone IS NOT NEW.timezone OR OLD.currency IS NOT NEW.currency OR OLD.version IS NOT NEW.version OR OLD.updated_at IS NOT NEW.updated_at BEGIN INSERT INTO hr_project_wage_revision(company_id,revision) VALUES (NEW.id,1) ON CONFLICT(company_id) DO UPDATE SET revision=revision+1; END',
  },
  {
    name: 'hr_wage_cross_tenant_00',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_00 BEFORE INSERT ON hr_payroll WHEN EXISTS (SELECT 1 FROM hr_payroll WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_01',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_01 BEFORE INSERT ON hr_payroll_calculation WHEN EXISTS (SELECT 1 FROM hr_payroll_calculation WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_02',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_02 BEFORE INSERT ON hr_payroll_calculation_line WHEN EXISTS (SELECT 1 FROM hr_payroll_calculation_line WHERE company_id<>NEW.company_id AND (id=NEW.id OR (calculation_id=NEW.calculation_id AND (ordinal=NEW.ordinal OR component_key=NEW.component_key)))) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_03',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_03 BEFORE INSERT ON hr_payroll_source_claim WHEN EXISTS (SELECT 1 FROM hr_payroll_source_claim WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_04',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_04 BEFORE INSERT ON hr_payroll_lineage WHEN EXISTS (SELECT 1 FROM hr_payroll_lineage WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_05',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_05 BEFORE INSERT ON hr_payroll_window WHEN EXISTS (SELECT 1 FROM hr_payroll_window WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_06',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_06 BEFORE INSERT ON hr_project_salary_allocation WHEN EXISTS (SELECT 1 FROM hr_project_salary_allocation WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_07',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_07 BEFORE INSERT ON hr_timesheet WHEN EXISTS (SELECT 1 FROM hr_timesheet WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_08',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_08 BEFORE INSERT ON hr_project_time_allocation WHEN EXISTS (SELECT 1 FROM hr_project_time_allocation WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_09',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_09 BEFORE INSERT ON hr_payroll_component_allocation WHEN EXISTS (SELECT 1 FROM hr_payroll_component_allocation WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_10',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_10 BEFORE INSERT ON hr_payroll_month_component WHEN EXISTS (SELECT 1 FROM hr_payroll_month_component WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_11',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_11 BEFORE INSERT ON hr_assignment WHEN EXISTS (SELECT 1 FROM hr_assignment WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_12',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_12 BEFORE INSERT ON hr_person WHEN EXISTS (SELECT 1 FROM hr_person WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_13',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_13 BEFORE INSERT ON hr_employee_login WHEN EXISTS (SELECT 1 FROM hr_employee_login WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_15',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_15 BEFORE INSERT ON hr_membership WHEN EXISTS (SELECT 1 FROM hr_membership WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_16',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_16 BEFORE INSERT ON hr_tenant_role_policy WHEN EXISTS (SELECT 1 FROM hr_tenant_role_policy WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_17',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_17 BEFORE INSERT ON hr_project_cost_project WHEN EXISTS (SELECT 1 FROM hr_project_cost_project WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_18',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_18 BEFORE INSERT ON hr_project_cost_group WHEN EXISTS (SELECT 1 FROM hr_project_cost_group WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_19',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_19 BEFORE INSERT ON hr_project_cost_project_group WHEN EXISTS (SELECT 1 FROM hr_project_cost_project_group WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_20',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_20 BEFORE INSERT ON hr_project_cost_job WHEN EXISTS (SELECT 1 FROM hr_project_cost_job WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
  {
    name: 'hr_wage_cross_tenant_21',
    sql: "CREATE TRIGGER hr_wage_cross_tenant_21 BEFORE INSERT ON hr_site WHEN EXISTS (SELECT 1 FROM hr_site WHERE company_id<>NEW.company_id AND id=NEW.id) BEGIN SELECT RAISE(ABORT,'cross-company replacement is not allowed'); END",
  },
] as const;

export const candidateWageTable =
  'CREATE TABLE hr_project_wage_revision (\n  company_id text PRIMARY KEY NOT NULL REFERENCES hr_company(id) ON DELETE CASCADE,\n  epoch text NOT NULL DEFAULT (lower(hex(randomblob(16)))) CHECK(length(epoch) = 32),\n  revision integer NOT NULL CHECK(revision >= 0 AND revision < 9007199254740991)\n)';
