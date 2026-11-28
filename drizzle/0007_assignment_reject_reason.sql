-- Reviewed: reject_reason becomes a dropdown code (ASSIGNMENT_REJECT_REASONS) and
-- free text moves to reject_reason_note. Existing free-text values are kept as
-- OTHER + note so the column shrink and CHECK cannot fail on old rows.
ALTER TABLE `job_assignment` ADD `reject_reason_note` varchar(255) AFTER `reject_reason`;--> statement-breakpoint
UPDATE `job_assignment` SET `reject_reason_note` = `reject_reason`, `reject_reason` = 'OTHER' WHERE `reject_reason` IS NOT NULL AND `reject_reason` NOT IN ('WORK_CONTENT','COMMUTE','SCHEDULE','PERFORMANCE','NO_LONGER_WILLING','OTHER');--> statement-breakpoint
ALTER TABLE `job_assignment` MODIFY COLUMN `reject_reason` varchar(30);--> statement-breakpoint
ALTER TABLE `job_assignment` ADD CONSTRAINT `ck_job_assignment_reject_reason` CHECK (reject_reason IN ('WORK_CONTENT','COMMUTE','SCHEDULE','PERFORMANCE','NO_LONGER_WILLING','OTHER'));
