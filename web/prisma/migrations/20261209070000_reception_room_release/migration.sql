INSERT IGNORE INTO `Permission` (`code`, `group`)
VALUES ('rooms.release', 'ROOMS');

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT `Role`.`id`, `Permission`.`code`
FROM `Role`
JOIN `Permission` ON `Permission`.`code` = 'rooms.release'
WHERE `Role`.`code` IN ('RECEPTIONIST', 'OWNER');
