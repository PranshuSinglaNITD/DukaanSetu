import { Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';

const MS_PER_DAY = 1000 * 60 * 60 * 24;
const MAX_TX_RETRIES = 4;

const ALLOWED_TRANSITIONS = {
  PENDING: ['IN_TRANSIT', 'CREDIT_HOLD', 'CANCELLED'],
  CREDIT_HOLD: ['IN_TRANSIT', 'CANCELLED'],
  IN_TRANSIT: ['WEIGHBRIDGE_CHECK', 'DELIVERED'],
  WEIGHBRIDGE_CHECK: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
};

const VALID_ADJUSTMENT_REASONS = [
  'SHORT_WEIGHT',
  'MOISTURE_VARIANCE',
  'TORN_SACKS',
  'GRADE_MISMATCH',
];

async function runSerializable(fn) {
  for (let attempt = 0; attempt < MAX_TX_RETRIES; attempt++) {
    try {
      return await prisma.$transaction(fn, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5000,
        timeout: 10000,
      });
    } catch (err) {
      if (err?.code === 'P2034' && attempt < MAX_TX_RETRIES - 1) continue;
      throw err;
    }
  }
}

const canTransition = (from, to) => (ALLOWED_TRANSITIONS[from] || []).includes(to);

/**
 * Core credit-gated dispatch transaction shared by setupDispatch (Scenario A)
 * and overrideCreditHoldDispatch.
 */
async function executeGatedDispatch({
  shipmentId,
  sellerId,
  transportCost,
  driverName,
  driverPhone,
  vehicleNumber,
  dispatchedWeightKg,
  overrideReason = null,
}) {
  return runSerializable(async (tx) => {
    const shipment = await tx.shipment.findUnique({
      where: { id: shipmentId },
      include: { product: true, invoice: true },
    });

    if (!shipment) return { status: 404, body: { error: 'Shipment not found.' } };
    if (shipment.sellerId !== sellerId) {
      return { status: 403, body: { error: 'Unauthorized: You do not own this shipment.' } };
    }
    if (!canTransition(shipment.status, 'IN_TRANSIT')) {
      return {
        status: 409,
        body: { error: `Cannot dispatch shipment from status '${shipment.status}'.` },
      };
    }

    const finalTransportCost =
      transportCost !== undefined ? Number(transportCost) : shipment.transportCost;
    if (!Number.isFinite(finalTransportCost) || finalTransportCost < 0) {
      return { status: 400, body: { error: 'transportCost must be a non-negative number.' } };
    }

    // Ensure an authoritative paise total exists (prefer agreedPricePaise locked at deal time)
    const goodsPaise =
      shipment.agreedPricePaise ?? Math.round(shipment.product.price * shipment.quantity * 100);
    const totalInvoicePaise = goodsPaise + Math.round(finalTransportCost * 100);

    // Ensure CreditAccount exists for this wholesaler-retailer pair
    const account = await tx.creditAccount.upsert({
      where: {
        wholesalerId_retailerId: {
          wholesalerId: shipment.sellerId,
          retailerId: shipment.buyerId,
        },
      },
      update: {},
      create: {
        wholesalerId: shipment.sellerId,
        retailerId: shipment.buyerId,
      },
    });

    // Check oldest overdue unpaid invoice
    const now = new Date();
    const oldestOverdue = await tx.invoice.findFirst({
      where: {
        creditAccountId: account.id,
        status: { in: ['OPEN', 'PARTIALLY_PAID'] },
        dueDate: { lt: now },
      },
      orderBy: { dueDate: 'asc' },
    });

    const overdueDays = oldestOverdue
      ? Math.floor((now.getTime() - oldestOverdue.dueDate.getTime()) / MS_PER_DAY)
      : 0;
    const projectedExposurePaise = account.cachedBalancePaise + totalInvoicePaise;
    const exceedsLimit =
      account.creditLimitPaise > 0 && projectedExposurePaise > account.creditLimitPaise;
    const exceedsOverdue = overdueDays > account.maxOverdueDays;

    // Automatic Credit Hold Gate
    if (account.autoHoldEnabled && (exceedsLimit || exceedsOverdue) && !overrideReason) {
      const reasons = [];
      if (exceedsLimit) {
        reasons.push(
          `Projected exposure ₹${(projectedExposurePaise / 100).toFixed(2)} exceeds limit ₹${(account.creditLimitPaise / 100).toFixed(2)}`
        );
      }
      if (exceedsOverdue) {
        reasons.push(`Oldest invoice is ${overdueDays} days overdue (max allowed: ${account.maxOverdueDays}d)`);
      }

      const holdReason = reasons.join('; ');
      await tx.shipment.update({
        where: { id: shipment.id },
        data: {
          status: 'CREDIT_HOLD',
          creditHoldReason: holdReason,
          lastUpdated: now,
        },
      });

      return {
        status: 409,
        body: {
          error: 'Dispatch blocked by automatic credit hold.',
          status: 'CREDIT_HOLD',
          gateDetails: {
            currentBalancePaise: account.cachedBalancePaise,
            projectedExposurePaise,
            creditLimitPaise: account.creditLimitPaise,
            overdueDays,
            maxOverdueDays: account.maxOverdueDays,
            oldestOverdueInvoiceId: oldestOverdue?.id ?? null,
            holdReason,
          },
        },
      };
    }

    // Lock product row and deduct actual stock (releasing reservedStock if from negotiation)
    const productRows = await tx.$queryRaw`
      SELECT id, stock, "reservedStock"
      FROM "Product"
      WHERE id = ${shipment.productId}
      FOR UPDATE
    `;
    const prod = productRows[0];
    if (!prod) return { status: 404, body: { error: 'Associated product not found.' } };

    if (shipment.negotiationId) {
      if (Number(prod.stock) < shipment.quantity) {
        return { status: 409, body: { error: 'Insufficient physical stock to dispatch.' } };
      }
      const nextReserved = Math.max(0, Number(prod.reservedStock) - shipment.quantity);
      await tx.product.update({
        where: { id: shipment.productId },
        data: {
          stock: { decrement: shipment.quantity },
          reservedStock: nextReserved,
        },
      });
    } else {
      const freeStock = Number(prod.stock) - Number(prod.reservedStock);
      if (freeStock < shipment.quantity) {
        return { status: 409, body: { error: `Insufficient available stock (${freeStock} left).` } };
      }
      await tx.product.update({
        where: { id: shipment.productId },
        data: { stock: { decrement: shipment.quantity } },
      });
    }

    if (overrideReason) {
      await tx.creditOverrideLog.create({
        data: {
          shipmentId: shipment.id,
          creditAccountId: account.id,
          approvedById: sellerId,
          reason: overrideReason,
          exposureAtOverridePaise: projectedExposurePaise,
          overdueDaysAtOverride: overdueDays,
        },
      });
    }

    const dispatchKey = `dispatch:${shipment.id}`;
    let invoice = shipment.invoice;

    if (!invoice) {
      const dueDate = new Date(now.getTime() + account.creditTermDays * MS_PER_DAY);
      invoice = await tx.invoice.create({
        data: {
          creditAccountId: account.id,
          shipmentId: shipment.id,
          totalPaise: totalInvoicePaise,
          dueDate,
          status: 'PROVISIONAL',
        },
      });

      await tx.ledgerEntry.create({
        data: {
          creditAccountId: account.id,
          invoiceId: invoice.id,
          recordedById: sellerId,
          type: 'DEBIT_INVOICE',
          amountPaise: totalInvoicePaise,
          idempotencyKey: dispatchKey,
          note: overrideReason
            ? `Provisional dispatch debit (Credit override: ${overrideReason})`
            : 'Provisional dispatch debit',
        },
      });

      await tx.creditAccount.update({
        where: { id: account.id },
        data: { cachedBalancePaise: { increment: totalInvoicePaise } },
      });
    }

    const updatedShipment = await tx.shipment.update({
      where: { id: shipment.id },
      data: {
        transportCost: finalTransportCost,
        driverName: driverName ?? shipment.driverName,
        driverPhone: driverPhone ?? shipment.driverPhone,
        vehicleNumber: vehicleNumber ?? shipment.vehicleNumber,
        agreedPricePaise: goodsPaise,
        dispatchedWeightKg:
          dispatchedWeightKg !== undefined
            ? Number(dispatchedWeightKg)
            : (shipment.dispatchedWeightKg ?? shipment.quantity),
        qualityCertSnapshot: shipment.qualityCertSnapshot ?? shipment.product.aiQualityReport,
        creditHoldReason: null,
        status: 'IN_TRANSIT',
        lastUpdated: now,
      },
      include: { invoice: true },
    });

    return {
      status: 200,
      body: {
        status: 'success',
        message: overrideReason
          ? 'Truck dispatched with logged credit override!'
          : 'Truck dispatched and provisional invoice posted to Khata!',
        data: updatedShipment,
      },
    };
  });
}

// ==========================================
// 1. SETUP DISPATCH (Sellers Only)
// ==========================================
export const setupDispatch = async (req, res) => {
  try {
    const {
      negotiationId,
      shipmentId,
      quantity,
      transportCost,
      driverName,
      driverPhone,
      vehicleNumber,
      dispatchedWeightKg,
    } = req.body;
    const sellerId = req.user.userId;

    if (req.user.role === 'RETAILER') {
      return res.status(403).json({ error: 'Access Denied: Retailers cannot dispatch shipments.' });
    }

    // SCENARIO A: Dispatch an existing PENDING shipment (credit-gated)
    if (shipmentId) {
      const result = await executeGatedDispatch({
        shipmentId,
        sellerId,
        transportCost,
        driverName,
        driverPhone,
        vehicleNumber,
        dispatchedWeightKg,
      });
      return res.status(result.status).json(result.body);
    }

    // SCENARIO B: Create PENDING shipment from an ACCEPTED negotiation
    if (!negotiationId) {
      return res.status(400).json({ error: 'Missing negotiationId or shipmentId.' });
    }

    const negotiation = await prisma.negotiation.findUnique({
      where: { id: negotiationId },
      include: {
        product: true,
        offers: { where: { status: 'ACCEPTED' }, orderBy: { createdAt: 'desc' }, take: 1 },
        shipments: true,
      },
    });

    if (!negotiation) return res.status(404).json({ error: 'Deal not found.' });
    if (negotiation.sellerId !== sellerId) return res.status(403).json({ error: 'Unauthorized.' });
    if (negotiation.status !== 'ACCEPTED') {
      return res.status(409).json({ error: 'Cannot create shipment until negotiation is ACCEPTED.' });
    }
    if (negotiation.shipments) {
      return res.status(409).json({
        error: 'Shipment already created for this negotiation.',
        shipmentId: negotiation.shipments.id,
      });
    }

    const acceptedOffer = negotiation.offers[0];
    const finalQty = quantity !== undefined ? Number(quantity) : (acceptedOffer?.quantity ?? 1);
    const finalTransportCost = transportCost ? Number(transportCost) : 0;

    if (!Number.isFinite(finalQty) || finalQty <= 0) {
      return res.status(400).json({ error: 'quantity must be a positive number.' });
    }

    const unitPrice = acceptedOffer?.price ?? negotiation.product?.price ?? 0;
    const agreedPricePaise = Math.round(unitPrice * finalQty * 100);

    const shipment = await prisma.shipment.create({
      data: {
        productId: negotiation.productId,
        negotiationId: negotiation.id,
        buyerId: negotiation.buyerId,
        sellerId: negotiation.sellerId,
        quantity: finalQty,
        transportCost: finalTransportCost,
        agreedPricePaise,
        dispatchedWeightKg: dispatchedWeightKg !== undefined ? Number(dispatchedWeightKg) : finalQty,
        qualityCertSnapshot: negotiation.product?.aiQualityReport ?? null,
        driverName,
        driverPhone,
        vehicleNumber,
        status: 'PENDING',
      },
    });

    return res.status(201).json({
      status: 'success',
      message: 'Shipment prepared with locked deal price and AI quality snapshot. Ready to dispatch.',
      data: shipment,
    });
  } catch (error) {
    console.error('Dispatch Setup Error:', error);
    return res.status(500).json({ error: 'Failed to setup dispatch details.' });
  }
};

// ==========================================
// 1B. MANUAL CREDIT HOLD OVERRIDE (Sellers Only)
// ==========================================
export const overrideCreditHoldDispatch = async (req, res) => {
  try {
    if (req.user.role === 'RETAILER') {
      return res.status(403).json({ error: 'Access Denied: Retailers cannot override credit holds.' });
    }

    const { shipmentId, reason, transportCost, driverName, driverPhone, vehicleNumber, dispatchedWeightKg } =
      req.body;

    if (!shipmentId || !reason || reason.trim().length < 5) {
      return res.status(400).json({
        error: 'shipmentId and a clear override reason (min 5 chars) are required.',
      });
    }

    const result = await executeGatedDispatch({
      shipmentId,
      sellerId: req.user.userId,
      transportCost,
      driverName,
      driverPhone,
      vehicleNumber,
      dispatchedWeightKg,
      overrideReason: reason.trim(),
    });

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('Credit Override Dispatch Error:', error);
    return res.status(500).json({ error: 'Failed to override credit hold.' });
  }
};

// ==========================================
// 2. GET MY SALES (Sellers Only)
// ==========================================
export const getMySales = async (req, res) => {
  try {
    if (req.user.role === 'RETAILER') {
      return res.status(403).json({ error: 'Access Denied: Retailers do not have outgoing sales.' });
    }

    const shipments = await prisma.shipment.findMany({
      where: { sellerId: req.user.userId },
      include: {
        product: { select: { id: true, name: true, unit: true, category: true } },
        buyer: { select: { id: true, name: true, phone: true, businessName: true } },
        invoice: true,
        adjustments: { orderBy: { createdAt: 'desc' } },
      },
      orderBy: { lastUpdated: 'desc' },
    });

    return res.status(200).json({ status: 'success', data: shipments });
  } catch (error) {
    console.error('Get Sales Error:', error);
    return res.status(500).json({ error: 'Failed to fetch sales.' });
  }
};

// ==========================================
// 3. GET MY ORDERS (Buyers Only)
// ==========================================
export const getMyOrders = async (req, res) => {
  try {
    if (req.user.role === 'FARMER') {
      return res.status(403).json({ error: 'Access Denied: Farmers do not track incoming purchases.' });
    }

    const shipments = await prisma.shipment.findMany({
      where: { buyerId: req.user.userId },
      include: {
        product: { select: { id: true, name: true, unit: true, category: true } },
        seller: { select: { id: true, name: true, businessName: true, phone: true } },
        invoice: true,
        adjustments: { orderBy: { createdAt: 'desc' } },
      },
      orderBy: { lastUpdated: 'desc' },
    });

    return res.status(200).json({ status: 'success', data: shipments });
  } catch (error) {
    console.error('Get Orders Error:', error);
    return res.status(500).json({ error: 'Failed to fetch orders.' });
  }
};

// ==========================================
// 4. PROPOSE WEIGHBRIDGE / QUALITY ADJUSTMENT (Buyer)
// ==========================================
export const proposeDeliveryAdjustment = async (req, res) => {
  try {
    const buyerId = req.user.userId;
    const { shipmentId, receivedWeightKg, deductionPaise, reason, evidenceUrl, note } = req.body;

    if (!shipmentId || !VALID_ADJUSTMENT_REASONS.includes(reason)) {
      return res.status(400).json({
        error: `Valid shipmentId and reason (${VALID_ADJUSTMENT_REASONS.join(', ')}) are required.`,
      });
    }

    const recvWeight = Number(receivedWeightKg);
    const deduction = Math.round(Number(deductionPaise));
    if (!Number.isFinite(recvWeight) || recvWeight < 0 || !Number.isFinite(deduction) || deduction <= 0) {
      return res.status(400).json({ error: 'receivedWeightKg (>=0) and deductionPaise (>0) are required.' });
    }

    const result = await prisma.$transaction(async (tx) => {
      const shipment = await tx.shipment.findUnique({
        where: { id: shipmentId },
        include: { invoice: true },
      });

      if (!shipment) return { status: 404, body: { error: 'Shipment not found.' } };
      if (shipment.buyerId !== buyerId) {
        return { status: 403, body: { error: 'Only the buyer can propose a delivery adjustment.' } };
      }
      if (!['IN_TRANSIT', 'WEIGHBRIDGE_CHECK'].includes(shipment.status)) {
        return { status: 409, body: { error: `Cannot log weight cut in status '${shipment.status}'.` } };
      }
      if (shipment.invoice && deduction > shipment.invoice.totalPaise - shipment.invoice.paidPaise) {
        return { status: 400, body: { error: 'Deduction exceeds remaining invoice balance.' } };
      }

      const adjustment = await tx.deliveryAdjustment.create({
        data: {
          shipmentId: shipment.id,
          createdById: buyerId,
          dispatchedWeightKg: shipment.dispatchedWeightKg ?? shipment.quantity,
          receivedWeightKg: recvWeight,
          deductionPaise: deduction,
          reason,
          evidenceUrl: evidenceUrl || null,
          note: note?.trim() || null,
          status: 'PROPOSED',
        },
      });

      await tx.shipment.update({
        where: { id: shipment.id },
        data: {
          receivedWeightKg: recvWeight,
          weighbridgeSlipUrl: evidenceUrl || shipment.weighbridgeSlipUrl,
          status: 'WEIGHBRIDGE_CHECK',
          lastUpdated: new Date(),
        },
      });

      if (shipment.invoice) {
        await tx.invoice.update({
          where: { id: shipment.invoice.id },
          data: { status: 'DISPUTED' },
        });
      }

      return {
        status: 201,
        body: {
          status: 'success',
          message: 'Weighbridge/quality cut logged. Waiting for seller review.',
          data: adjustment,
        },
      };
    });

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('Propose Adjustment Error:', error);
    return res.status(500).json({ error: 'Failed to log delivery adjustment.' });
  }
};

// ==========================================
// 5. REVIEW WEIGHBRIDGE ADJUSTMENT (Seller)
// ==========================================
export const reviewDeliveryAdjustment = async (req, res) => {
  try {
    const sellerId = req.user.userId;
    const { adjustmentId, decision } = req.body; // 'APPROVED' | 'REJECTED'

    if (!adjustmentId || !['APPROVED', 'REJECTED'].includes(decision)) {
      return res.status(400).json({ error: 'adjustmentId and decision (APPROVED or REJECTED) are required.' });
    }

    const result = await runSerializable(async (tx) => {
      const adj = await tx.deliveryAdjustment.findUnique({
        where: { id: adjustmentId },
        include: { shipment: { include: { invoice: true } } },
      });

      if (!adj) return { status: 404, body: { error: 'Adjustment not found.' } };
      if (adj.shipment.sellerId !== sellerId) {
        return { status: 403, body: { error: 'Only the seller can review this adjustment.' } };
      }
      if (adj.status !== 'PROPOSED') {
        return { status: 409, body: { error: `Adjustment already ${adj.status}.` } };
      }

      const updatedAdj = await tx.deliveryAdjustment.update({
        where: { id: adj.id },
        data: { status: decision },
      });

      const invoice = adj.shipment.invoice;

      if (decision === 'APPROVED' && invoice) {
        const nextTotal = Math.max(invoice.paidPaise, invoice.totalPaise - adj.deductionPaise);
        const appliedDeduction = invoice.totalPaise - nextTotal;

        if (appliedDeduction > 0) {
          await tx.ledgerEntry.create({
            data: {
              creditAccountId: invoice.creditAccountId,
              invoiceId: invoice.id,
              recordedById: sellerId,
              type: 'CREDIT_ADJUSTMENT',
              amountPaise: appliedDeduction,
              idempotencyKey: `adj:${adj.id}`,
              note: `Approved ${adj.reason} cut (${adj.dispatchedWeightKg}kg -> ${adj.receivedWeightKg}kg)`,
            },
          });

          await tx.creditAccount.update({
            where: { id: invoice.creditAccountId },
            data: { cachedBalancePaise: { decrement: appliedDeduction } },
          });
        }

        const nextInvoiceStatus =
          nextTotal <= invoice.paidPaise
            ? 'PAID'
            : invoice.paidPaise > 0
              ? 'PARTIALLY_PAID'
              : 'OPEN';

        await tx.invoice.update({
          where: { id: invoice.id },
          data: { totalPaise: nextTotal, status: nextInvoiceStatus },
        });
      } else if (decision === 'REJECTED' && invoice && invoice.status === 'DISPUTED') {
        const nextInvoiceStatus = invoice.paidPaise > 0 ? 'PARTIALLY_PAID' : 'OPEN';
        await tx.invoice.update({
          where: { id: invoice.id },
          data: { status: nextInvoiceStatus },
        });
      }

      return {
        status: 200,
        body: {
          status: 'success',
          message: `Adjustment ${decision.toLowerCase()} and ledger updated.`,
          data: updatedAdj,
        },
      };
    });

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('Review Adjustment Error:', error);
    return res.status(500).json({ error: 'Failed to review adjustment.' });
  }
};

// ==========================================
// 6. MARK DELIVERED & FINALIZE INVOICE (Buyer)
// ==========================================
export const markDelivered = async (req, res) => {
  try {
    if (req.user.role === 'FARMER') {
      return res.status(403).json({ error: 'Access Denied: Farmers do not receive deliveries.' });
    }

    const { shipmentId, receivedWeightKg } = req.body;
    const buyerId = req.user.userId;

    if (!shipmentId) return res.status(400).json({ error: 'shipmentId is required.' });

    const result = await prisma.$transaction(async (tx) => {
      const shipment = await tx.shipment.findUnique({
        where: { id: shipmentId },
        include: {
          invoice: true,
          adjustments: { where: { status: 'PROPOSED' }, select: { id: true } },
        },
      });

      if (!shipment) return { status: 404, body: { error: 'Shipment not found.' } };
      if (shipment.buyerId !== buyerId) {
        return { status: 403, body: { error: 'Only the buyer can confirm delivery.' } };
      }
      if (!canTransition(shipment.status, 'DELIVERED')) {
        return {
          status: 409,
          body: { error: `Cannot mark delivered from status '${shipment.status}'.` },
        };
      }
      if (shipment.adjustments.length > 0) {
        return {
          status: 409,
          body: { error: 'Resolve pending weighbridge adjustment before finalizing delivery.' },
        };
      }

      const updatedShipment = await tx.shipment.update({
        where: { id: shipment.id },
        data: {
          status: 'DELIVERED',
          receivedWeightKg:
            receivedWeightKg !== undefined
              ? Number(receivedWeightKg)
              : (shipment.receivedWeightKg ?? shipment.dispatchedWeightKg ?? shipment.quantity),
          lastUpdated: new Date(),
        },
      });

      if (shipment.invoice && shipment.invoice.status === 'PROVISIONAL') {
        await tx.invoice.update({
          where: { id: shipment.invoice.id },
          data: { status: 'OPEN' },
        });
      }

      return {
        status: 200,
        body: {
          status: 'success',
          message: 'Delivery confirmed and invoice finalized in Khata!',
          data: updatedShipment,
        },
      };
    });

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('Delivery Error:', error);
    return res.status(500).json({ error: 'Failed to update delivery status.' });
  }
};