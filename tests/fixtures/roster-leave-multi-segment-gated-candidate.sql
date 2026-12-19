-- TEST CANDIDATE ONLY. NOT A RELEASE MIGRATION. 0050 still disables roster.
-- Before a real release, finish API capability gates, old-client behaviour,
-- all consumers, provenance and historical audit; do not deploy this file.
DROP INDEX hr_leave_segment_request_date;
--> statement-breakpoint
CREATE UNIQUE INDEX hr_leave_segment_request_date_start ON hr_leave_segment(request_id,date,start_minute);
--> statement-breakpoint
CREATE TRIGGER qa_segment_multi_insert BEFORE INSERT ON hr_leave_segment BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM hr_leave_segment s WHERE s.request_id=NEW.request_id AND s.date=NEW.date AND s.start_minute<NEW.end_minute AND s.end_minute>NEW.start_minute) THEN RAISE(ABORT,'overlapping leave segment') END;
 SELECT CASE WHEN (NEW.business_date IS NOT NULL OR EXISTS(SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=NEW.request_id) OR EXISTS(SELECT 1 FROM hr_leave_segment s WHERE s.request_id=NEW.request_id AND s.date=NEW.date)) AND NOT EXISTS (
  SELECT 1 FROM hr_leave_managed_request m JOIN hr_leave_roster_source_proof p ON p.request_id=m.request_id AND p.company_id=m.company_id AND p.snapshot_json=m.snapshot_json,
  json_each(p.snapshot_json,'$.segmentSnapshot.intervals') j
  WHERE m.request_id=NEW.request_id AND m.company_id=NEW.company_id AND m.calculation_mode='roster'
    AND json_extract(p.snapshot_json,'$.segmentSnapshot.version')=2 AND json_extract(p.snapshot_json,'$.segmentSnapshot.source')='roster'
    AND NEW.business_date IS NOT NULL AND json_extract(j.value,'$.date')=NEW.date AND json_extract(j.value,'$.businessDate')=NEW.business_date
    AND json_extract(j.value,'$.startMinute')=NEW.start_minute AND json_extract(j.value,'$.endMinute')=NEW.end_minute AND json_extract(j.value,'$.chargeMinutes')=NEW.charge_minutes
 ) THEN RAISE(ABORT,'multi-segment requires matching roster proof') END;
END;
--> statement-breakpoint
CREATE TRIGGER qa_segment_multi_update BEFORE UPDATE ON hr_leave_segment BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=OLD.request_id) THEN RAISE(ABORT,'roster segment cannot be changed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM hr_leave_segment s WHERE s.id<>OLD.id AND s.request_id=NEW.request_id AND s.date=NEW.date AND s.start_minute<NEW.end_minute AND s.end_minute>NEW.start_minute) THEN RAISE(ABORT,'overlapping leave segment') END;
 SELECT CASE WHEN (NEW.business_date IS NOT NULL OR EXISTS(SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=NEW.request_id) OR EXISTS(SELECT 1 FROM hr_leave_segment s WHERE s.id<>OLD.id AND s.request_id=NEW.request_id AND s.date=NEW.date)) AND NOT EXISTS (
  SELECT 1 FROM hr_leave_managed_request m JOIN hr_leave_roster_source_proof p ON p.request_id=m.request_id AND p.company_id=m.company_id AND p.snapshot_json=m.snapshot_json,
  json_each(p.snapshot_json,'$.segmentSnapshot.intervals') j
  WHERE m.request_id=NEW.request_id AND m.company_id=NEW.company_id AND m.calculation_mode='roster'
    AND json_extract(p.snapshot_json,'$.segmentSnapshot.version')=2 AND json_extract(p.snapshot_json,'$.segmentSnapshot.source')='roster'
    AND NEW.business_date IS NOT NULL AND json_extract(j.value,'$.date')=NEW.date AND json_extract(j.value,'$.businessDate')=NEW.business_date
    AND json_extract(j.value,'$.startMinute')=NEW.start_minute AND json_extract(j.value,'$.endMinute')=NEW.end_minute AND json_extract(j.value,'$.chargeMinutes')=NEW.charge_minutes
 ) THEN RAISE(ABORT,'multi-segment requires matching roster proof') END;
END;
--> statement-breakpoint
CREATE TRIGGER qa_segment_multi_delete BEFORE DELETE ON hr_leave_segment
WHEN EXISTS (SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=OLD.request_id)
BEGIN SELECT RAISE(ABORT,'roster segment cannot be deleted'); END;
