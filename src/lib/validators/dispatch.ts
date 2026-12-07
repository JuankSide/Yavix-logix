import { z } from "zod";

export const scanSerialSchema = z.object({
  orderId: z.string().min(1, "El pedido es obligatorio"),
  productId: z.string().min(1, "El producto es obligatorio"),
  warehouseId: z.string().min(1, "La bodega es obligatoria"),
  serialOrImei: z.string().trim().min(3, "Serial o IMEI inválido"),
});

export const confirmDispatchSchema = z.object({
  orderId: z.string().min(1, "El pedido es obligatorio"),
  dispatchedByUserId: z.string().min(1, "El operador de despacho es obligatorio"),
  carrierName: z.string().trim().min(2, "El transportista es obligatorio"),
  trackingNumber: z.string().trim().min(3, "El número de guía es obligatorio"),
  dispatchedAt: z.coerce.date().default(() => new Date()),
});

export type ScanSerialInput = z.infer<typeof scanSerialSchema>;
export type ConfirmDispatchInput = z.infer<typeof confirmDispatchSchema>;