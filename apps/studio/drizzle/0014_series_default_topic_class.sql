ALTER TABLE `series` ADD `default_topic_class` text;--> statement-breakpoint
UPDATE `series` SET `default_topic_class` = 'ai-ml' WHERE `tag` = 'ai';
