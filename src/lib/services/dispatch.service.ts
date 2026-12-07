import {
  confirmDispatchSchema,
  scanSerialSchema,
  type ConfirmDispatchInput,
  type ScanSerialInput,
} from "../validators/dispatch";
import type { OrderRecord } from "./orders.service";

export interface DispatchSession {
  orderId: string;
  scannedSerialsByProduct: Record<string, string[]>;
  dispatchedByUserId?: string;
  carrierName?: string;
  trackingNumber?: string;
  dispatchedAt?: Date;
  warrantyEndDatesByProduct?: Record<string, Date>;
}

export function calculateWarrantyEndDate(startDate: Date, monthsWarranty: number): Date {
  const result = new Date(startDate.getTime());
  result.setMonth(result.getMonth() + monthsWarranty);
  return result;
}

export class DispatchService {
  private readonly sessions = new Map<string, DispatchSession>();

  private getOrCreateSession(orderId: string): DispatchSession {
    const current = this.sessions.get(orderId);
    if (current) return current;
    const created: DispatchSession = {
      orderId,
      scannedSerialsByProduct: {},
    };
    this.sessions.set(orderId, created);
    return created;
  }

  scanSerialForOrder(order: OrderRecord, rawInput: ScanSerialInput): DispatchSession {
    const input = scanSerialSchema.parse(rawInput);

    if (order.id !== input.orderId) {
      throw new Error("El serial no corresponde al pedido indicado");
    }
    if (order.warehouseId !== input.warehouseId) {
      throw new Error("El serial no pertenece a la bodega del pedido");
    }
    if (order.status === "CANCELADO" || order.status === "DESPACHADO") {
      throw new Error(`No se puede escanear en un pedido en estado ${order.status}`);
    }

    const orderItem = order.items.find((i) => i.productId === input.productId);
    if (!orderItem) {
      throw new Error("El producto escaneado no forma parte del pedido");
    }
    if (!orderItem.requiresSerial) {
      throw new Error(
        "El producto no requiere serial/IMEI; verifica su cantidad en preparación"
      );
    }

    const session = this.getOrCreateSession(order.id);
    const currentSerials = session.scannedSerialsByProduct[input.productId] ?? [];

    if (currentSerials.includes(input.serialOrImei)) {
      throw new Error(`El serial/IMEI ${input.serialOrImei} ya fue escaneado en este pedido`);
    }
    if (currentSerials.length >= orderItem.quantity) {
      throw new Error("Ya se completó la cantidad requerida para este producto");
    }

    session.scannedSerialsByProduct[input.productId] = [
      ...currentSerials,
      input.serialOrImei,
    ];
    this.sessions.set(order.id, session);
    return session;
  }

  confirmDispatch(order: OrderRecord, rawInput: ConfirmDispatchInput): {
    order: OrderRecord;
    dispatch: DispatchSession;
  } {
    const input = confirmDispatchSchema.parse(rawInput);

    if (order.id !== input.orderId) {
      throw new Error("El pedido no coincide con la confirmación de despacho");
    }
    if (order.status === "CANCELADO" || order.status === "DESPACHADO") {
      throw new Error(`No se puede despachar un pedido en estado ${order.status}`);
    }

    const session = this.getOrCreateSession(order.id);
    const warrantyEndDatesByProduct: Record<string, Date> = {};

    for (const item of order.items) {
      if (item.requiresSerial) {
        const scannedCount = (session.scannedSerialsByProduct[item.productId] ?? []).length;
        if (scannedCount !== item.quantity) {
          throw new Error(
            `Pedido incompleto para producto ${item.productId}: escaneados ${scannedCount}/${item.quantity}`
          );
        }
      } else {
        const verifiedCount = order.verifiedAccessoriesByProduct?.[item.productId] ?? 0;
        if (verifiedCount !== item.quantity) {
          throw new Error(
            `Pedido incompleto para producto ${item.productId}: verificados ${verifiedCount}/${item.quantity}`
          );
        }
      }
      warrantyEndDatesByProduct[item.productId] = calculateWarrantyEndDate(
        input.dispatchedAt,
        item.monthsWarranty
      );
    }

    session.dispatchedByUserId = input.dispatchedByUserId;
    session.carrierName = input.carrierName;
    session.trackingNumber = input.trackingNumber;
    session.dispatchedAt = input.dispatchedAt;
    session.warrantyEndDatesByProduct = warrantyEndDatesByProduct;
    this.sessions.set(order.id, session);

    const updatedOrder: OrderRecord = {
      ...order,
      status: "DESPACHADO",
    };

    return { order: updatedOrder, dispatch: session };
  }
}