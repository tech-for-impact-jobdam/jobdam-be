ALTER TABLE `business_inquiry` ADD `request_key_hash` varchar(64);--> statement-breakpoint
ALTER TABLE `business_inquiry` ADD `body_hash` varchar(64);--> statement-breakpoint
ALTER TABLE `business_inquiry` ADD `requested_public_id` varchar(34);--> statement-breakpoint
ALTER TABLE `senior_profile` ADD `public_id` varchar(34);--> statement-breakpoint
ALTER TABLE `senior_profile` ALTER COLUMN `public_id` SET DEFAULT (concat('p_', lower(hex(random_bytes(16)))));--> statement-breakpoint
UPDATE `senior_profile` SET `public_id` = concat('p_', lower(hex(random_bytes(16)))) WHERE `public_id` IS NULL;--> statement-breakpoint
ALTER TABLE `senior_profile` MODIFY `public_id` varchar(34) NOT NULL DEFAULT (concat('p_', lower(hex(random_bytes(16)))));--> statement-breakpoint
ALTER TABLE `business_inquiry` ADD CONSTRAINT `uk_business_inquiry_request` UNIQUE(`business_profile_id`,`request_key_hash`);--> statement-breakpoint
ALTER TABLE `senior_profile` ADD CONSTRAINT `uk_senior_profile_public_id` UNIQUE(`public_id`);
