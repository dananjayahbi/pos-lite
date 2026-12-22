import { z } from 'zod';

export const CreateHealthConcernSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Health concern name must be at least 2 characters')
    .max(80, 'Health concern name must be 80 characters or fewer'),
});

export const UpdateHealthConcernSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Health concern name must be at least 2 characters')
    .max(80, 'Health concern name must be 80 characters or fewer'),
});

export type CreateHealthConcernInput = z.infer<typeof CreateHealthConcernSchema>;
export type UpdateHealthConcernInput = z.infer<typeof UpdateHealthConcernSchema>;
