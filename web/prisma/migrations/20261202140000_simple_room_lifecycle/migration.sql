-- Suppression des profils Gouvernante, Agent d'entretien et Responsable Maintenance
-- ainsi que des permissions housekeeping / maintenance / blocage de chambres.

UPDATE User SET roleId = NULL
WHERE roleId IN (SELECT id FROM Role WHERE code IN ('GOUVERNANTE', 'HOUSEKEEPER', 'MAINTENANCE_MANAGER'));

DELETE rp FROM RolePermission rp
INNER JOIN Role r ON r.id = rp.roleId
WHERE r.code IN ('GOUVERNANTE', 'HOUSEKEEPER', 'MAINTENANCE_MANAGER');

DELETE FROM RolePermission
WHERE permissionCode IN (
  'housekeeping.tasks.view', 'housekeeping.tasks.assign', 'housekeeping.tasks.execute',
  'housekeeping.rooms.inspect', 'housekeeping.agents.manage',
  'maintenance.view', 'maintenance.incidents.report', 'maintenance.tickets.manage',
  'maintenance.rooms.block', 'maintenance.rooms.release',
  'rooms.block', 'rooms.release'
);

DELETE FROM UserPermission
WHERE permissionCode IN (
  'housekeeping.tasks.view', 'housekeeping.tasks.assign', 'housekeeping.tasks.execute',
  'housekeeping.rooms.inspect', 'housekeeping.agents.manage',
  'maintenance.view', 'maintenance.incidents.report', 'maintenance.tickets.manage',
  'maintenance.rooms.block', 'maintenance.rooms.release',
  'rooms.block', 'rooms.release'
);

DELETE FROM Permission
WHERE code IN (
  'housekeeping.tasks.view', 'housekeeping.tasks.assign', 'housekeeping.tasks.execute',
  'housekeeping.rooms.inspect', 'housekeeping.agents.manage',
  'maintenance.view', 'maintenance.incidents.report', 'maintenance.tickets.manage',
  'maintenance.rooms.block', 'maintenance.rooms.release',
  'rooms.block', 'rooms.release'
);

DELETE FROM Role WHERE code IN ('GOUVERNANTE', 'HOUSEKEEPER', 'MAINTENANCE_MANAGER');

-- Nettoyage des données opérationnelles des modules supprimés
DELETE FROM HousekeepingTaskAssignment;
DELETE FROM HousekeepingTask;
DELETE FROM RoomIncident;

-- Cycle de vie simple : une chambre est occupée ou disponible.
UPDATE Room r
SET r.status = IF(EXISTS(
  SELECT 1 FROM Stay s WHERE s.roomId = r.id AND s.checkedOutAt IS NULL
), 'OCCUPIED', 'AVAILABLE'),
  r.housekeepingStatus = 'CLEAN',
  r.technicalStatus = 'OPERATIONAL';
