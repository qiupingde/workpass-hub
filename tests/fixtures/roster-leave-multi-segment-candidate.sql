-- TEST FIXTURE ONLY: not a deployable migration. Audit all historical rows and
-- verify downstream consumers before considering any production migration.
DROP INDEX hr_leave_segment_request_date;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS hr_leave_segment_request_date_start ON hr_leave_segment(request_id, date, start_minute);
--> statement-breakpoint
CREATE TRIGGER qa_leave_segment_insert BEFORE INSERT ON hr_leave_segment BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM hr_leave_request r WHERE r.id=NEW.request_id AND r.company_id=NEW.company_id) THEN RAISE(ABORT, 'qa segment tenant mismatch') END;
  SELECT CASE WHEN length(NEW.date)<>10 OR date(NEW.date,'+0 days') IS NOT NEW.date OR NEW.start_minute<0 OR NEW.end_minute>1440 OR NEW.start_minute>=NEW.end_minute OR NEW.charge_minutes<>NEW.end_minute-NEW.start_minute THEN RAISE(ABORT, 'qa invalid segment') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM hr_leave_segment s WHERE s.request_id=NEW.request_id AND s.date=NEW.date AND s.start_minute<NEW.end_minute AND s.end_minute>NEW.start_minute) THEN RAISE(ABORT, 'qa overlapping segment') END;
END;
--> statement-breakpoint
CREATE TRIGGER qa_leave_segment_update BEFORE UPDATE ON hr_leave_segment BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM hr_leave_request r WHERE r.id=NEW.request_id AND r.company_id=NEW.company_id) THEN RAISE(ABORT, 'qa segment tenant mismatch') END;
  SELECT CASE WHEN length(NEW.date)<>10 OR date(NEW.date,'+0 days') IS NOT NEW.date OR NEW.start_minute<0 OR NEW.end_minute>1440 OR NEW.start_minute>=NEW.end_minute OR NEW.charge_minutes<>NEW.end_minute-NEW.start_minute THEN RAISE(ABORT, 'qa invalid segment') END;
  SELECT CASE WHEN EXISTS (SELECT 1 FROM hr_leave_segment s WHERE s.id<>OLD.id AND s.request_id=NEW.request_id AND s.date=NEW.date AND s.start_minute<NEW.end_minute AND s.end_minute>NEW.start_minute) THEN RAISE(ABORT, 'qa overlapping segment') END;
END;
