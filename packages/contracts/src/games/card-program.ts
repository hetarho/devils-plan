import { z } from 'zod';

// Stub: the view payload of card-program stays unchecked until its engine port replaces this schema.
export const view = z.unknown();
export type View = z.infer<typeof view>;
