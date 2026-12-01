ALTER TABLE `job_assignment` ADD `response_deadline` datetime;
--> statement-breakpoint
CREATE INDEX `idx_job_assignment_status_deadline` ON `job_assignment` (`status`,`response_deadline`);
