-- Correction demandée par l'administrateur : le petit-déjeuner de 5 000 XAF porté sur le folio de la chambre 302
-- (réservation BH-MXMABVTE-3FD673) concerne un client de la veille. Il est retiré du folio et inscrit en dépense
-- de la caisse de Mr Amour Mbemba du 13/12/2026. La ligne retirée est conservée dans le journal d'audit.
-- Chaque instruction est sans effet si les données ne sont plus dans l'état attendu.
INSERT INTO `ReceptionShiftExpense` (`id`, `reportId`, `description`, `amount`, `paymentMethodId`, `createdAt`)
SELECT 'fix-breakfast-302', r.`id`, 'Petit-déjeuner d’un client de la veille (chambre 302)', 5000, 'payment-method-cash', CURRENT_TIMESTAMP(3)
FROM `ReceptionShiftReport` AS r
JOIN `CashSession` AS s ON s.`id` = r.`cashSessionId`
JOIN `FolioLine` AS l ON l.`id` = 'cmxmabvtq000cqq7y180rfc9l' AND l.`amount` = 5000
WHERE r.`id` = 'cmxmavhmd001mqq7y3kcgollt' AND s.`expectedCash` = 48500;

INSERT INTO `AuditLog` (`id`, `actorId`, `action`, `result`, `targetId`, `details`, `createdAt`)
SELECT 'breakfast-fix-302', NULL, 'CASH_EXPENSE_CORRECTION', 'SUCCESS', 'cmxm8lofa0005pb7y9bmxv21j',
  JSON_OBJECT(
    'removedFolioLineId', l.`id`,
    'folioId', l.`folioId`,
    'description', l.`description`,
    'amount', l.`amount`,
    'createdBy', l.`createdBy`,
    'createdAt', l.`createdAt`,
    'expectedCashBefore', '48500.00',
    'expectedCashAfter', '43500.00',
    'reason', 'Petit-déjeuner d’un client de la veille, passé en dépense de caisse',
    'by', 'Administrateur (correction par migration)'
  ),
  CURRENT_TIMESTAMP(3)
FROM `FolioLine` AS l
WHERE l.`id` = 'cmxmabvtq000cqq7y180rfc9l'
  AND EXISTS (SELECT 1 FROM `ReceptionShiftExpense` WHERE `id` = 'fix-breakfast-302');

UPDATE `ReceptionShiftReport`
SET `summary` = JSON_SET(`summary`,
  '$.cash.cashExpenses', '36500.00',
  '$.cash.totalExpenses', '36500.00',
  '$.cash.expectedCash', '43500.00',
  '$.cash.variance', '5000.00',
  '$.openFolios.balance', '25000.00')
WHERE `id` = 'cmxmavhmd001mqq7y3kcgollt'
  AND EXISTS (SELECT 1 FROM `ReceptionShiftExpense` WHERE `id` = 'fix-breakfast-302');

UPDATE `CashSession`
SET `expectedCash` = 43500, `variance` = `countedAmount` - 43500
WHERE `id` = 'cmxm8lofa0005pb7y9bmxv21j' AND `expectedCash` = 48500
  AND EXISTS (SELECT 1 FROM `ReceptionShiftExpense` WHERE `id` = 'fix-breakfast-302');

DELETE FROM `FolioLine`
WHERE `id` = 'cmxmabvtq000cqq7y180rfc9l'
  AND EXISTS (SELECT 1 FROM `ReceptionShiftExpense` WHERE `id` = 'fix-breakfast-302');
