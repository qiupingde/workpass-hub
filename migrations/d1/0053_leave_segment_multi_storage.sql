-- Phase 2 storage preparation. 0050 still disallows roster mode and non-NULL
-- business dates. No public roster write/read is enabled by this migration.
-- All statements must execute as one SQLite transaction / D1 atomic batch.
CREATE TABLE _hr_leave_segment_0053_audit (valid INTEGER NOT NULL CHECK(valid=1));
--> statement-breakpoint
INSERT INTO _hr_leave_segment_0053_audit(valid)
SELECT CASE WHEN
 (SELECT count(*) FROM sqlite_master WHERE type='trigger' AND name IN (
 'hr_leave_segment_integrity_insert','hr_leave_segment_integrity_update',
 'hr_leave_segment_parent_update','hr_leave_segment_parent_delete','hr_leave_segment_parent_replace',
 'hr_leave_segment_person_update','hr_leave_segment_person_delete','hr_leave_segment_person_replace',
 'hr_leave_segment_company_update','hr_leave_segment_company_delete','hr_leave_segment_company_replace'))<>11
 OR EXISTS (SELECT 1 FROM hr_leave_managed_request WHERE calculation_mode<>'fixed')
 OR EXISTS (SELECT 1 FROM hr_leave_roster_source_proof)
 OR EXISTS (SELECT 1 FROM hr_leave_segment s
   LEFT JOIN hr_leave_request r ON r.id=s.request_id AND r.company_id=s.company_id
   LEFT JOIN hr_company c ON c.id=r.company_id
   LEFT JOIN hr_person p ON p.id=r.person_id AND p.company_id=r.company_id
   WHERE r.id IS NULL OR c.id IS NULL OR p.id IS NULL OR s.business_date IS NOT NULL
     OR typeof(s.date)<>'text' OR length(s.date)<>10 OR date(s.date,'+0 days') IS NOT s.date
     OR s.date<r.start_on OR s.date>r.end_on
     OR typeof(s.start_minute)<>'integer' OR typeof(s.end_minute)<>'integer' OR typeof(s.charge_minutes)<>'integer'
     OR s.start_minute<0 OR s.end_minute>1440 OR s.end_minute<=s.start_minute
     OR s.charge_minutes<>s.end_minute-s.start_minute)
 THEN 0 ELSE 1 END;
--> statement-breakpoint
DROP TABLE _hr_leave_segment_0053_audit;
--> statement-breakpoint
DROP INDEX hr_leave_segment_request_date;
--> statement-breakpoint
CREATE UNIQUE INDEX hr_leave_segment_request_date ON hr_leave_segment(request_id,date) WHERE business_date IS NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX hr_leave_segment_request_date_start ON hr_leave_segment(request_id,date,start_minute);
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_multi_insert BEFORE INSERT ON hr_leave_segment BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM hr_leave_segment s WHERE s.request_id=NEW.request_id AND s.date=NEW.date AND s.start_minute<NEW.end_minute AND s.end_minute>NEW.start_minute) THEN RAISE(ABORT,'overlapping leave segment') END;
 SELECT CASE WHEN (NEW.business_date IS NOT NULL OR EXISTS(SELECT 1 FROM hr_leave_managed_request m0 WHERE m0.request_id=NEW.request_id AND m0.calculation_mode='roster') OR EXISTS(SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=NEW.request_id) OR EXISTS(SELECT 1 FROM hr_leave_segment s WHERE s.request_id=NEW.request_id AND s.date=NEW.date)) AND NOT EXISTS (
  SELECT 1 FROM hr_leave_managed_request m JOIN hr_leave_roster_source_proof p ON p.request_id=m.request_id AND p.company_id=m.company_id AND p.snapshot_json=m.snapshot_json,
  json_each(p.snapshot_json,'$.segmentSnapshot.intervals') j
  WHERE m.request_id=NEW.request_id AND m.company_id=NEW.company_id AND m.calculation_mode='roster'
    AND json_valid(p.snapshot_json)=1 AND json_extract(p.snapshot_json,'$.segmentSnapshot.version')=2 AND json_extract(p.snapshot_json,'$.segmentSnapshot.source')='roster'
    AND json_type(p.snapshot_json,'$.segmentSnapshot.intervals')='array' AND json_array_length(p.snapshot_json,'$.segmentSnapshot.intervals') BETWEEN 1 AND 256
    AND length(json_extract(p.snapshot_json,'$.segmentSnapshot.sourceFingerprint'))=64 AND json_extract(p.snapshot_json,'$.segmentSnapshot.sourceFingerprint') NOT GLOB '*[^0-9a-f]*'
    AND length(NEW.business_date)=10 AND date(NEW.business_date,'+0 days') IS NEW.business_date
    AND substr(NEW.date,1,4)=substr(NEW.business_date,1,4) AND (NEW.date=NEW.business_date OR NEW.date=date(NEW.business_date,'+1 day'))
    AND NEW.business_date IS NOT NULL AND json_extract(j.value,'$.date')=NEW.date AND json_extract(j.value,'$.businessDate')=NEW.business_date
    AND json_extract(j.value,'$.startMinute')=NEW.start_minute AND json_extract(j.value,'$.endMinute')=NEW.end_minute AND json_extract(j.value,'$.chargeMinutes')=NEW.charge_minutes
 ) THEN RAISE(ABORT,'multi-segment requires matching roster proof') END;
END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_multi_update BEFORE UPDATE ON hr_leave_segment BEGIN
 SELECT CASE WHEN EXISTS(SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=OLD.request_id) THEN RAISE(ABORT,'roster segment cannot be changed') END;
 SELECT CASE WHEN EXISTS(SELECT 1 FROM hr_leave_segment s WHERE s.id<>OLD.id AND s.request_id=NEW.request_id AND s.date=NEW.date AND s.start_minute<NEW.end_minute AND s.end_minute>NEW.start_minute) THEN RAISE(ABORT,'overlapping leave segment') END;
 SELECT CASE WHEN (NEW.business_date IS NOT NULL OR EXISTS(SELECT 1 FROM hr_leave_managed_request m0 WHERE m0.request_id=NEW.request_id AND m0.calculation_mode='roster') OR EXISTS(SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=NEW.request_id) OR EXISTS(SELECT 1 FROM hr_leave_segment s WHERE s.id<>OLD.id AND s.request_id=NEW.request_id AND s.date=NEW.date)) AND NOT EXISTS (
  SELECT 1 FROM hr_leave_managed_request m JOIN hr_leave_roster_source_proof p ON p.request_id=m.request_id AND p.company_id=m.company_id AND p.snapshot_json=m.snapshot_json,
  json_each(p.snapshot_json,'$.segmentSnapshot.intervals') j
  WHERE m.request_id=NEW.request_id AND m.company_id=NEW.company_id AND m.calculation_mode='roster'
    AND json_valid(p.snapshot_json)=1 AND json_extract(p.snapshot_json,'$.segmentSnapshot.version')=2 AND json_extract(p.snapshot_json,'$.segmentSnapshot.source')='roster'
    AND json_type(p.snapshot_json,'$.segmentSnapshot.intervals')='array' AND json_array_length(p.snapshot_json,'$.segmentSnapshot.intervals') BETWEEN 1 AND 256
    AND length(json_extract(p.snapshot_json,'$.segmentSnapshot.sourceFingerprint'))=64 AND json_extract(p.snapshot_json,'$.segmentSnapshot.sourceFingerprint') NOT GLOB '*[^0-9a-f]*'
    AND length(NEW.business_date)=10 AND date(NEW.business_date,'+0 days') IS NEW.business_date
    AND substr(NEW.date,1,4)=substr(NEW.business_date,1,4) AND (NEW.date=NEW.business_date OR NEW.date=date(NEW.business_date,'+1 day'))
    AND NEW.business_date IS NOT NULL AND json_extract(j.value,'$.date')=NEW.date AND json_extract(j.value,'$.businessDate')=NEW.business_date
    AND json_extract(j.value,'$.startMinute')=NEW.start_minute AND json_extract(j.value,'$.endMinute')=NEW.end_minute AND json_extract(j.value,'$.chargeMinutes')=NEW.charge_minutes
 ) THEN RAISE(ABORT,'multi-segment requires matching roster proof') END;
END;
--> statement-breakpoint
CREATE TRIGGER hr_leave_segment_multi_delete BEFORE DELETE ON hr_leave_segment
WHEN EXISTS (SELECT 1 FROM hr_leave_roster_source_proof p WHERE p.request_id=OLD.request_id)
BEGIN SELECT RAISE(ABORT,'roster segment cannot be deleted'); END;
