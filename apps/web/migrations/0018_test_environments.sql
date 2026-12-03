ALTER TABLE `accounts` ADD `test_recipients` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
UPDATE `accounts` SET `mode` = 'test' WHERE `mode` = 'sandbox';
--> statement-breakpoint
UPDATE `messages` SET `origin` = 'loopback' WHERE `origin` = 'sandbox';
