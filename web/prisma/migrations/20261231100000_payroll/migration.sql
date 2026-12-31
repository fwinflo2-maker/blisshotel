-- Gestion des salaires : ajout seul, aucune donnée existante n'est modifiée.
CREATE TABLE `Employee` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(160) NOT NULL,
  `position` VARCHAR(100) NULL,
  `monthlySalary` DECIMAL(12, 2) NULL,
  `active` BOOLEAN NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `Employee_name_key`(`name`),
  INDEX `Employee_active_idx`(`active`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SalaryEntry` (
  `id` VARCHAR(191) NOT NULL,
  `employeeId` VARCHAR(191) NOT NULL,
  `month` CHAR(7) NOT NULL,
  `amount` DECIMAL(12, 2) NOT NULL,
  `note` VARCHAR(300) NULL,
  `validatedAt` DATETIME(3) NULL,
  `validatedById` VARCHAR(191) NULL,
  `validatedByName` VARCHAR(160) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `SalaryEntry_employeeId_month_key`(`employeeId`, `month`),
  INDEX `SalaryEntry_month_idx`(`month`),
  PRIMARY KEY (`id`),
  CONSTRAINT `SalaryEntry_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `Employee`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SalaryPayment` (
  `id` VARCHAR(191) NOT NULL,
  `entryId` VARCHAR(191) NOT NULL,
  `amount` DECIMAL(12, 2) NOT NULL,
  `paidOn` DATE NOT NULL,
  `paymentMethodId` VARCHAR(191) NULL,
  `note` VARCHAR(200) NULL,
  `idempotencyKey` VARCHAR(100) NOT NULL,
  `createdById` VARCHAR(191) NOT NULL,
  `createdByName` VARCHAR(160) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `SalaryPayment_idempotencyKey_key`(`idempotencyKey`),
  INDEX `SalaryPayment_entryId_idx`(`entryId`),
  INDEX `SalaryPayment_paidOn_idx`(`paidOn`),
  PRIMARY KEY (`id`),
  CONSTRAINT `SalaryPayment_entryId_fkey` FOREIGN KEY (`entryId`) REFERENCES `SalaryEntry`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `SalaryPayment_paymentMethodId_fkey` FOREIGN KEY (`paymentMethodId`) REFERENCES `PaymentMethod`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT IGNORE INTO `Permission` (`code`, `group`) VALUES
  ('payroll.view', 'PAYROLL'), ('payroll.manage', 'PAYROLL'), ('payroll.validate', 'PAYROLL');

INSERT IGNORE INTO `RolePermission` (`roleId`, `permissionCode`)
SELECT `Role`.`id`, `Permission`.`code` FROM `Role` JOIN `Permission` ON `Permission`.`group` = 'PAYROLL'
WHERE `Role`.`code` = 'OWNER'
   OR (`Role`.`code` = 'ACCOUNTANT' AND `Permission`.`code` IN ('payroll.view', 'payroll.manage'))
   OR (`Role`.`code` IN ('GENERAL_MANAGER', 'SUPER_ADMIN') AND `Permission`.`code` = 'payroll.view');
