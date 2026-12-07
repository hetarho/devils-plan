import { z } from 'zod';

// Stub: the view payload of auction-mosaic stays unchecked until its engine port replaces this schema.
export const view = z.unknown();
export type View = z.infer<typeof view>;
