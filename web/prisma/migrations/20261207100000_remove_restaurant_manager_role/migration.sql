-- Le comptable gère désormais seul le bar-restaurant : suppression du rôle
-- « Responsable Restaurant et Bar » et de ses comptes.
DELETE FROM `Session` WHERE `userId` IN (SELECT u.`id` FROM `User` u JOIN `Role` r ON r.`id` = u.`roleId` WHERE r.`code` = 'RESTAURANT_MANAGER');
DELETE FROM `ResetToken` WHERE `userId` IN (SELECT u.`id` FROM `User` u JOIN `Role` r ON r.`id` = u.`roleId` WHERE r.`code` = 'RESTAURANT_MANAGER');
DELETE FROM `Notification` WHERE `userId` IN (SELECT u.`id` FROM `User` u JOIN `Role` r ON r.`id` = u.`roleId` WHERE r.`code` = 'RESTAURANT_MANAGER');
-- Les comptes déjà référencés par l'historique (sessions de caisse, rapports…) ne peuvent pas être supprimés : ils sont désactivés.
DELETE IGNORE FROM `User` WHERE `roleId` IN (SELECT `id` FROM `Role` WHERE `code` = 'RESTAURANT_MANAGER');
UPDATE `User` SET `active` = 0 WHERE `roleId` IN (SELECT `id` FROM `Role` WHERE `code` = 'RESTAURANT_MANAGER');
-- Le comptable reçoit la gestion des tables.
INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT r.`id`, 'restaurant.tables.manage' FROM `Role` r WHERE r.`code` = 'ACCOUNTANT' AND EXISTS (SELECT 1 FROM `Permission` WHERE `code` = 'restaurant.tables.manage');
-- Le rôle est retiré s'il n'a plus aucun compte.
DELETE FROM `RolePermission` WHERE `roleId` IN (SELECT r.`id` FROM `Role` r WHERE r.`code` = 'RESTAURANT_MANAGER' AND NOT EXISTS (SELECT 1 FROM `User` u WHERE u.`roleId` = r.`id`));
DELETE FROM `Role` WHERE `code` = 'RESTAURANT_MANAGER' AND NOT EXISTS (SELECT 1 FROM `User` u WHERE u.`roleId` = `Role`.`id`);
