import { z } from "zod";

// --- Reservation Creation Schema ---
export const createReservationSchema = z.object({
  productId: z.string().uuid("Product ID must be a valid UUID"),
  warehouseId: z.string().uuid("Warehouse ID must be a valid UUID"),
  quantity: z
    .number()
    .int("Quantity must be a whole number")
    .positive("Quantity must be at least 1"),
  expiresInMinutes: z
    .number()
    .int()
    .positive()
    .default(10),
});

export type CreateReservationInput = z.infer<typeof createReservationSchema>;

// --- Reservation ID Param Schema ---
export const reservationIdSchema = z.object({
  id: z.string().uuid("Reservation ID must be a valid UUID"),
});

export type ReservationIdInput = z.infer<typeof reservationIdSchema>;
