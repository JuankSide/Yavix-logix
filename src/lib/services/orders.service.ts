import {
  cancelOrderSchema,
  createOrderSchema,
  type CancelOrderInput,
  type CreateOrderInput,
} from "../validators/orders";

export interface InventoryGateway {
  checkAndReserveStock(params: {
    warehouseId: string;
    orderCode: string;
    items: Array<{
      productId: string;
      supplierId: string;
      quantity: number;
      requiresSerial: boolean;
    }>;
  }): Promise<{ ok: boolean; message?: string }>;

  releaseReservation(params: {
    orderCode: string;
    warehouseId: string;
    reason: string;
  }): Promise<void>;
}

export interface OrderRecord {
  id: string;
  orderCode: string;
  warehouseId: string;
  customerName: string;
  status:
    | "BORRADOR"
    | "RESERVADO"
    | "EN_PREPARACION"
    | "LISTO_PARA_DESPACHO"
    | "DESPACHADO"
    | "CANCELADO";
  createdByUserId: string;
  items: CreateOrderInput["items"];
  verifiedAccessoriesByProduct?: Record<string, number>;
  createdAt: Date;
}

export interface PreparationQueueFilters {
  warehouseId?: string;
  statuses?: Array<
    "RESERVADO" | "EN_PREPARACION" | "LISTO_PARA_DESPACHO"
  >;
}

const defaultInventoryGatewayMock: InventoryGateway = {
  async checkAndReserveStock() {
    return { ok: true };
  },
  async releaseReservation() {
    return;
  },
};

export class OrdersService {
  private readonly orders = new Map<string, OrderRecord>();

  constructor(
    private readonly inventoryGateway: InventoryGateway = defaultInventoryGatewayMock
  ) {}

  async createOrder(
    rawInput: CreateOrderInput,
    createdByUserId: string
  ): Promise<OrderRecord> {
    const input = createOrderSchema.parse(rawInput);

    for (const item of input.items) {
      if (!item.supplierId) {
        throw new Error(`Falta proveedor asociado para el producto ${item.productId}`);
      }
    }

    const reservation = await this.inventoryGateway.checkAndReserveStock({
      warehouseId: input.warehouseId,
      orderCode: input.orderCode,
      items: input.items.map((i) => ({
        productId: i.productId,
        supplierId: i.supplierId,
        quantity: i.quantity,
        requiresSerial: i.requiresSerial,
      })),
    });

    if (!reservation.ok) {
      throw new Error(reservation.message ?? "Stock insuficiente para reservar el pedido");
    }

    const id = `ord_${crypto.randomUUID()}`;
    const record: OrderRecord = {
      id,
      orderCode: input.orderCode,
      warehouseId: input.warehouseId,
      customerName: input.customerName,
      status: "RESERVADO",
      createdByUserId,
      items: input.items,
      verifiedAccessoriesByProduct: {},
      createdAt: new Date(),
    };

    this.orders.set(id, record);
    return record;
  }

  getPreparationQueue(filters: PreparationQueueFilters = {}): OrderRecord[] {
    const allowedStatuses =
      filters.statuses ?? ["RESERVADO", "EN_PREPARACION", "LISTO_PARA_DESPACHO"];

    return Array.from(this.orders.values())
      .filter((order) => allowedStatuses.includes(order.status as never))
      .filter((order) =>
        filters.warehouseId ? order.warehouseId === filters.warehouseId : true
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  startPreparation(orderId: string): OrderRecord {
    const existing = this.orders.get(orderId);
    if (!existing) {
      throw new Error("Pedido no encontrado");
    }
    if (existing.status !== "RESERVADO") {
      throw new Error(
        `Solo se puede iniciar preparación desde RESERVADO (actual: ${existing.status})`
      );
    }

    const updated: OrderRecord = { ...existing, status: "EN_PREPARACION" };
    this.orders.set(orderId, updated);
    return updated;
  }

  verifyAccessoryQuantity(
    orderId: string,
    productId: string,
    verifiedQuantity: number
  ): OrderRecord {
    const existing = this.orders.get(orderId);
    if (!existing) {
      throw new Error("Pedido no encontrado");
    }
    if (existing.status !== "EN_PREPARACION" && existing.status !== "RESERVADO") {
      throw new Error(
        `No se pueden verificar cantidades en estado ${existing.status}`
      );
    }

    const item = existing.items.find((i) => i.productId === productId);
    if (!item) {
      throw new Error("El producto no pertenece al pedido");
    }
    if (item.requiresSerial) {
      throw new Error(
        "Este producto requiere escaneo de serial/IMEI, no verificación manual de accesorio"
      );
    }
    if (!Number.isInteger(verifiedQuantity) || verifiedQuantity < 0) {
      throw new Error("La cantidad verificada debe ser un entero mayor o igual a 0");
    }
    if (verifiedQuantity > item.quantity) {
      throw new Error(
        `Cantidad verificada (${verifiedQuantity}) supera lo pedido (${item.quantity})`
      );
    }

    const currentVerified = {
      ...(existing.verifiedAccessoriesByProduct ?? {}),
      [productId]: verifiedQuantity,
    };

    const nextStatus =
      existing.status === "RESERVADO" ? "EN_PREPARACION" : existing.status;

    const updated: OrderRecord = {
      ...existing,
      status: nextStatus,
      verifiedAccessoriesByProduct: currentVerified,
    };

    this.orders.set(orderId, updated);
    return updated;
  }

  markReadyForDispatch(orderId: string): OrderRecord {
    const existing = this.orders.get(orderId);
    if (!existing) {
      throw new Error("Pedido no encontrado");
    }
    if (existing.status !== "EN_PREPARACION") {
      throw new Error(
        `Solo se puede marcar listo para despacho desde EN_PREPARACION (actual: ${existing.status})`
      );
    }

    for (const item of existing.items) {
      if (!item.requiresSerial) {
        const verified = existing.verifiedAccessoriesByProduct?.[item.productId] ?? 0;
        if (verified !== item.quantity) {
          throw new Error(
            `Accesorio/producto ${item.productId} incompleto: verificado ${verified}/${item.quantity}`
          );
        }
      }
    }

    const updated: OrderRecord = { ...existing, status: "LISTO_PARA_DESPACHO" };
    this.orders.set(orderId, updated);
    return updated;
  }

  async cancelOrder(rawInput: CancelOrderInput): Promise<OrderRecord> {
    const input = cancelOrderSchema.parse(rawInput);
    const existing = this.orders.get(input.orderId);

    if (!existing) {
      throw new Error("Pedido no encontrado");
    }
    if (existing.status === "DESPACHADO") {
      throw new Error("No se puede cancelar un pedido ya despachado");
    }
    if (existing.status === "CANCELADO") {
      return existing;
    }

    await this.inventoryGateway.releaseReservation({
      orderCode: existing.orderCode,
      warehouseId: existing.warehouseId,
      reason: input.reason,
    });

    const updated: OrderRecord = { ...existing, status: "CANCELADO" };
    this.orders.set(existing.id, updated);
    return updated;
  }

  getOrderById(orderId: string): OrderRecord | undefined {
    return this.orders.get(orderId);
  }
}