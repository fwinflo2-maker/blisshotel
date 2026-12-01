INSERT IGNORE INTO `Permission` (`code`, `group`) VALUES
  ('dashboard.view', 'FOUNDATION'),
  ('users.view', 'FOUNDATION'),
  ('users.manage', 'FOUNDATION'),
  ('roles.view', 'FOUNDATION'),
  ('roles.assign', 'FOUNDATION'),
  ('permissions.manage', 'FOUNDATION'),
  ('audit.view', 'FOUNDATION'),
  ('reservations.view', 'RESERVATIONS'),
  ('reservations.create', 'RESERVATIONS'),
  ('reservations.update', 'RESERVATIONS'),
  ('reservations.cancel', 'RESERVATIONS'),
  ('reservations.confirm', 'RESERVATIONS'),
  ('clients.view', 'RESERVATIONS'),
  ('clients.create', 'RESERVATIONS'),
  ('clients.update', 'RESERVATIONS'),
  ('stays.view', 'FRONT_DESK'),
  ('stays.checkin', 'FRONT_DESK'),
  ('stays.checkout', 'FRONT_DESK'),
  ('stays.extend', 'FRONT_DESK'),
  ('folios.view', 'FRONT_DESK'),
  ('folios.manage', 'FRONT_DESK'),
  ('invoices.view', 'FRONT_DESK'),
  ('invoices.create', 'FRONT_DESK'),
  ('payments.view', 'CASHIER_OPERATIONS'),
  ('payments.collect', 'CASHIER_OPERATIONS'),
  ('cash_sessions.open_own', 'CASHIER_OPERATIONS'),
  ('cash_sessions.view_own', 'CASHIER_OPERATIONS'),
  ('cash_sessions.close_own', 'CASHIER_OPERATIONS'),
  ('shift_reports.view', 'SHIFT_REPORTS'),
  ('accounting.view', 'ACCOUNTING'),
  ('expenses.manage', 'ACCOUNTING'),
  ('reconciliation.manage', 'ACCOUNTING'),
  ('cash_sessions.view_all', 'ACCOUNTING'),
  ('reports.financial.view', 'ACCOUNTING'),
  ('reports.export', 'ACCOUNTING'),
  ('payments.refund', 'SENSITIVE'),
  ('payments.reverse', 'SENSITIVE'),
  ('invoices.correct', 'SENSITIVE'),
  ('cash_sessions.reopen', 'SENSITIVE'),
  ('approvals.view', 'SENSITIVE'),
  ('approvals.decide', 'SENSITIVE'),
  ('stays.checkin.correct', 'SENSITIVE'),
  ('rooms.view', 'ROOMS'),
  ('rooms.manage', 'ROOMS'),
  ('rooms.block', 'ROOMS'),
  ('rooms.release', 'ROOMS'),
  ('rooms.rates.view', 'ROOMS'),
  ('housekeeping.tasks.view', 'HOUSEKEEPING'),
  ('housekeeping.tasks.assign', 'HOUSEKEEPING'),
  ('housekeeping.tasks.execute', 'HOUSEKEEPING'),
  ('housekeeping.rooms.inspect', 'HOUSEKEEPING'),
  ('housekeeping.agents.manage', 'HOUSEKEEPING'),
  ('restaurant.menu.manage', 'RESTAURANT'),
  ('restaurant.orders.manage', 'RESTAURANT'),
  ('restaurant.folio.transfer', 'RESTAURANT'),
  ('restaurant.stock.view', 'RESTAURANT'),
  ('restaurant.stock.count', 'RESTAURANT'),
  ('restaurant.stock.manage', 'RESTAURANT'),
  ('restaurant.reports.view', 'RESTAURANT'),
  ('restaurant.tables.manage', 'RESTAURANT'),
  ('maintenance.view', 'MAINTENANCE'),
  ('maintenance.incidents.report', 'MAINTENANCE'),
  ('maintenance.tickets.manage', 'MAINTENANCE'),
  ('maintenance.rooms.block', 'MAINTENANCE'),
  ('maintenance.rooms.release', 'MAINTENANCE'),
  ('platform.manage', 'PLATFORM');

INSERT INTO `Role` (`id`, `key`, `code`, `name`, `optional`)
SELECT CONCAT('role-', LOWER(REPLACE(UUID(), '-', ''))), templates.`roleKey`, templates.`code`, templates.`name`, 0
FROM (
  SELECT 'template:SUPER_ADMIN' AS `roleKey`, 'SUPER_ADMIN' AS `code`, 'Super Administrateur' AS `name`
  UNION ALL SELECT 'template:OWNER', 'OWNER', 'Propriétaire'
  UNION ALL SELECT 'template:GENERAL_MANAGER', 'GENERAL_MANAGER', 'Directeur Général'
  UNION ALL SELECT 'template:HOTEL_ADMIN', 'HOTEL_ADMIN', 'Administrateur Hôtel'
  UNION ALL SELECT 'template:RECEPTIONIST', 'RECEPTIONIST', 'Réceptionniste'
  UNION ALL SELECT 'template:ACCOUNTANT', 'ACCOUNTANT', 'Comptable'
  UNION ALL SELECT 'template:GOUVERNANTE', 'GOUVERNANTE', 'Gouvernante'
  UNION ALL SELECT 'template:HOUSEKEEPER', 'HOUSEKEEPER', 'Agent d’entretien'
  UNION ALL SELECT 'template:RESTAURANT_MANAGER', 'RESTAURANT_MANAGER', 'Responsable Restaurant et Bar'
  UNION ALL SELECT 'template:BAR_SERVER', 'BAR_SERVER', 'Serveur(e) Bar-Restaurant'
  UNION ALL SELECT 'template:MAINTENANCE_MANAGER', 'MAINTENANCE_MANAGER', 'Responsable Maintenance'
) AS templates
WHERE NOT EXISTS (
  SELECT 1
  FROM `Role` existingRole
  WHERE existingRole.`key` = templates.`roleKey` OR existingRole.`code` = templates.`code`
);

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`code` IN ('platform.manage', 'accounting.view', 'restaurant.reports.view')
WHERE role.`code` = 'SUPER_ADMIN';

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`group` IN (
  'FOUNDATION', 'RESERVATIONS', 'FRONT_DESK', 'CASHIER_OPERATIONS', 'SHIFT_REPORTS',
  'ACCOUNTING', 'SENSITIVE', 'ROOMS', 'HOUSEKEEPING', 'RESTAURANT', 'MAINTENANCE'
)
WHERE role.`code` = 'OWNER';

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`code` IN (
  'dashboard.view', 'clients.view', 'rooms.view', 'reservations.view', 'stays.view',
  'shift_reports.view', 'reports.financial.view', 'approvals.view', 'approvals.decide', 'audit.view'
)
WHERE role.`code` = 'GENERAL_MANAGER';

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`code` IN ('dashboard.view', 'rooms.view')
WHERE role.`code` = 'HOTEL_ADMIN';

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`code` IN (
  'dashboard.view', 'reservations.view', 'reservations.create', 'reservations.update',
  'reservations.cancel', 'reservations.confirm', 'clients.view', 'clients.create', 'clients.update',
  'rooms.view', 'rooms.block', 'rooms.release', 'stays.view', 'stays.checkin', 'stays.checkout',
  'stays.extend', 'folios.view', 'folios.manage', 'invoices.view', 'invoices.create',
  'payments.view', 'payments.collect', 'cash_sessions.open_own', 'cash_sessions.view_own',
  'cash_sessions.close_own', 'shift_reports.view', 'restaurant.folio.transfer'
)
WHERE role.`code` = 'RECEPTIONIST';

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`code` IN (
  'dashboard.view', 'clients.view', 'accounting.view', 'expenses.manage', 'reconciliation.manage',
  'cash_sessions.view_all', 'reports.financial.view', 'reports.export', 'invoices.view',
  'payments.view', 'restaurant.reports.view'
)
WHERE role.`code` = 'ACCOUNTANT';

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`code` IN (
  'dashboard.view', 'rooms.view', 'housekeeping.tasks.assign',
  'housekeeping.rooms.inspect', 'housekeeping.agents.manage'
)
WHERE role.`code` = 'GOUVERNANTE';

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`code` IN ('dashboard.view', 'housekeeping.tasks.execute')
WHERE role.`code` = 'HOUSEKEEPER';

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`group` = 'RESTAURANT'
  OR permission.`code` = 'dashboard.view'
WHERE role.`code` = 'RESTAURANT_MANAGER';

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`code` IN (
  'dashboard.view', 'restaurant.orders.manage', 'restaurant.stock.view', 'restaurant.stock.count'
)
WHERE role.`code` = 'BAR_SERVER';

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT role.`id`, permission.`code`
FROM `Role` role
JOIN `Permission` permission ON permission.`group` = 'MAINTENANCE'
  OR permission.`code` = 'dashboard.view'
WHERE role.`code` = 'MAINTENANCE_MANAGER';
