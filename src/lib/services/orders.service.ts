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
  createdAt: Date;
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
      createdAt: new Date(),
    };

    this.orders.set(id, record);
    return record;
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