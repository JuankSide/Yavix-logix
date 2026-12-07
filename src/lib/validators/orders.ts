import { z } from "zod";

export const OrderStatusEnum = z.enum([
  "BORRADOR",
  "RESERVADO",
  "EN_PREPARACION",
  "LISTO_PARA_DESPACHO",
  "DESPACHADO",
  "CANCELADO",
]);

export const orderItemSchema = z.object({
  productId: z.string().min(1, "El producto es obligatorio"),
  supplierId: z.string().min(1, "El proveedor es obligatorio"),
  quantity: z.number().int().positive("La cantidad debe ser mayor a 0"),
  unitPrice: z.number().nonnegative("El precio unitario no puede ser negativo"),
  monthsWarranty: z.number().int().min(0).default(12),
  requiresSerial: z.boolean().default(false),
});

export const createOrderSchema = z.object({
  orderCode: z.string().trim().min(3, "El código de pedido es obligatorio"),
  warehouseId: z.string().min(1, "La bodega es obligatoria"),
  customerName: z.string().trim().min(2, "El nombre del cliente es obligatorio"),
  customerContact: z.string().trim().optional(),
  notes: z.string().trim().max(500).optional(),
  items: z
    .array(orderItemSchema)
    .min(1, "El pedido debe tener al menos un producto")
    .refine(
      (items) => new Set(items.map((i) => i.productId)).size === items.length,
      { message: "No se permiten productos duplicados en el mismo pedido" }
    ),
});

export const cancelOrderSchema = z.object({
  orderId: z.string().min(1),
  reason: z.string().trim().min(3, "Indica el motivo de cancelación"),
});

export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;