import { z } from 'zod';

export const clientSchema = z.object({
  name: z.string().trim().min(2).max(160),
  phone: z.string().trim().max(40).optional(),
  email: z.union([z.literal(''), z.string().trim().email().max(191)]).optional(),
  nationality: z.string().trim().max(80).optional(),
  address: z.string().trim().max(255).optional(),
  idType: z.string().trim().max(40).optional(),
  idNumber: z.string().trim().max(80).optional(),
  notes: z.string().trim().max(500).optional(),
});
