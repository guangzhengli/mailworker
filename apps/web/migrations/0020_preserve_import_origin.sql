DROP TRIGGER IF EXISTS `trg_messages_identity_origin_compat`;
--> statement-breakpoint
CREATE TRIGGER `trg_messages_identity_origin_compat`
AFTER INSERT ON `messages`
BEGIN
  UPDATE `messages`
  SET
    `identity_id` = COALESCE(
      NEW.`identity_id`,
      (SELECT `identity_id` FROM `inboxes`
       WHERE `account_id` = NEW.`account_id` AND `id` = NEW.`inbox_id`)
    ),
    `origin` = CASE WHEN NEW.`direction` = 'outbound' AND NEW.`origin` <> 'imported' THEN 'outbound' ELSE NEW.`origin` END
  WHERE `account_id` = NEW.`account_id` AND `id` = NEW.`id`;
END;
