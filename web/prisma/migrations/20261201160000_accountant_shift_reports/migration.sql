-- Autorise le comptable à consulter les rapports de fin de service.
INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, 'shift_reports.view'
FROM `Role` role
WHERE role.`code` = 'ACCOUNTANT';
