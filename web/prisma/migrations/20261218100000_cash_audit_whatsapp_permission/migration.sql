INSERT IGNORE INTO `Permission` (`code`, `group`)
VALUES ('cash_audit.whatsapp', 'AUDIT');

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT `Role`.`id`, `Permission`.`code`
FROM `Role`
JOIN `Permission` ON `Permission`.`code` = 'cash_audit.whatsapp'
WHERE `Role`.`code` = 'OWNER';
