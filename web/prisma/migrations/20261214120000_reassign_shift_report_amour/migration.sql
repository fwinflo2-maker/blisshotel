-- Correction demandée par l'administrateur : le rapport « Nuit » du 14/12/2026 (10 000 XAF) enregistré
-- sous « Mr Verges » est celui de Mr Amour Mbemba. Sans effet si le rapport ou le compte n'est pas
-- identifié de façon unique. L'ancien titulaire est conservé dans le journal d'audit.
SET @amour = (
  SELECT IF(COUNT(*) = 1, MIN(u.`id`), NULL) FROM `User` u JOIN `Role` ro ON ro.`id` = u.`roleId`
  WHERE u.`name` LIKE '%Amour%Mbemba%' AND ro.`code` = 'RECEPTIONIST'
);
SET @report = (
  SELECT IF(COUNT(*) = 1, MIN(r.`id`), NULL)
  FROM `ReceptionShiftReport` r
  JOIN `CashSession` s ON s.`id` = r.`cashSessionId`
  JOIN `User` u ON u.`id` = r.`userId`
  WHERE u.`name` LIKE '%Verges%' AND r.`shiftType` = 'NIGHT' AND r.`shiftDate` = '2026-12-14'
    AND s.`status` = 'CLOSED' AND s.`countedAmount` = 10000
);
SET @session = (SELECT `cashSessionId` FROM `ReceptionShiftReport` WHERE `id` = @report);
SET @previous = (SELECT `userId` FROM `ReceptionShiftReport` WHERE `id` = @report);

INSERT INTO `AuditLog` (`id`, `actorId`, `action`, `result`, `targetId`, `details`, `createdAt`)
SELECT CONCAT('report-owner-', @report), NULL, 'CASH_REPORT_REASSIGN', 'SUCCESS', @session,
  JSON_OBJECT('reportId', @report, 'before', @previous, 'after', @amour,
    'by', 'Administrateur (correction par migration)'),
  CURRENT_TIMESTAMP(3)
FROM DUAL WHERE @report IS NOT NULL AND @amour IS NOT NULL;

UPDATE `Payment` SET `receivedBy` = @amour
WHERE `cashSessionId` = @session AND `receivedBy` = @previous AND @amour IS NOT NULL;

UPDATE `CashSession` SET `userId` = @amour WHERE `id` = @session AND @amour IS NOT NULL;

UPDATE `ReceptionShiftReport` SET `userId` = @amour WHERE `id` = @report AND @amour IS NOT NULL;
