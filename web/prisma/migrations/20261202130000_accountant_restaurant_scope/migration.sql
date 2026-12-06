-- Le comptable ne gère que la carte & les stocks du bar-restaurant :
-- on retire les permissions restaurant hors de ce périmètre.
DELETE rp FROM `RolePermission` rp
JOIN `Role` role ON role.`id` = rp.`roleId`
WHERE role.`code` = 'ACCOUNTANT'
  AND rp.`permissionCode` IN (
    'restaurant.orders.manage',
    'restaurant.folio.transfer',
    'restaurant.tables.manage'
  );
