-- Transfère au comptable toutes les permissions du responsable Bar & Restaurant.
INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`code` IN (
  'restaurant.menu.manage',
  'restaurant.orders.manage',
  'restaurant.folio.transfer',
  'restaurant.stock.view',
  'restaurant.stock.count',
  'restaurant.stock.manage',
  'restaurant.reports.view',
  'restaurant.tables.manage'
)
WHERE role.`code` = 'ACCOUNTANT';
