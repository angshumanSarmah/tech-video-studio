ALTER TABLE `sources` ADD `title_derived` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `sources` SET `title_derived` = true WHERE `kind` = 'url' AND `title` NOT LIKE '% %' AND instr(`title`, '/') > 0;
