import { Prisma } from '@prisma/client';
import prisma from '../../utils/db.js';

const MS_PER_DAY = 1000 * 60 * 60 * 24;
const MAX_TX_RETRIES = 4;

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

// ==========================================
// 1. GET KHATA SUMMARY DASHBOARD (Legacy + B2B Ledger + DSO Aging)
// ==========================================
export const getKhataSummary = async (req, res) => {
  try {
    const userId = req.user.userId;

    const [
      offlineSales,
      onlineSales,
      pendingPurchases,
      rawOfflineDebtors,
      rawOnlineDebtors,
      rawCreditors,
      b2bReceivableAccounts,
      b2bPayableAccounts,
      openB2BInvoices,
    ] = await Promise.all([
      prisma.sale.aggregate({
        where: { inventory: { userId }, amountDue: { gt: 0 } },
        _sum: { amountDue: true },
      }),
      prisma.purchase.aggregate({
        where: { sellerId: userId, amountDue: { gt: 0 } },
        _sum: { amountDue: true },
      }),
      prisma.purchase.aggregate({
        where: { userId, amountDue: { gt: 0 } },
        _sum: { amountDue: true },
      }),
      prisma.sale.findMany({
        where: { inventory: { userId }, amountDue: { gt: 0 } },
        select: { id: true, buyerName: true, amountDue: true, soldAt: true },
        orderBy: { soldAt: 'desc' },
      }),
      prisma.purchase.findMany({
        where: { sellerId: userId, amountDue: { gt: 0 } },
        select: {
          id: true,
          amountDue: true,
          createdAt: true,
          user: { select: { name: true, phone: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.purchase.findMany({
        where: { userId, amountDue: { gt: 0 } },
        select: {
          id: true,
          amountDue: true,
          createdAt: true,
          sellerId: true,
          seller: { select: { name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.creditAccount.findMany({
        where: { wholesalerId: userId, cachedBalancePaise: { gt: 0 } },
        include: { retailer: { select: { id: true, name: true, phone: true, businessName: true } } },
        orderBy: { cachedBalancePaise: 'desc' },
      }),
      prisma.creditAccount.findMany({
        where: { retailerId: userId, cachedBalancePaise: { gt: 0 } },
        include: { wholesaler: { select: { id: true, name: true, phone: true, businessName: true } } },
        orderBy: { cachedBalancePaise: 'desc' },
      }),
      prisma.invoice.findMany({
        where: {
          creditAccount: { wholesalerId: userId },
          status: { in: ['OPEN', 'PARTIALLY_PAID'] },
        },
        select: { totalPaise: true, paidPaise: true, dueDate: true },
      }),
    ]);

    const b2bToReceivePaise = b2bReceivableAccounts.reduce((acc, a) => acc + a.cachedBalancePaise, 0);
    const b2bToPayPaise = b2bPayableAccounts.reduce((acc, a) => acc + a.cachedBalancePaise, 0);

    const now = Date.now();
    const agingBucketsPaise = {
      current: 0,
      days1to15: 0,
      days16to30: 0,
      days31to45: 0,
      days45Plus: 0,
    };

    for (const inv of openB2BInvoices) {
      const unpaid = Math.max(0, inv.totalPaise - inv.paidPaise);
      const daysPastDue = Math.floor((now - inv.dueDate.getTime()) / MS_PER_DAY);
      if (daysPastDue <= 0) agingBucketsPaise.current += unpaid;
      else if (daysPastDue <= 15) agingBucketsPaise.days1to15 += unpaid;
      else if (daysPastDue <= 30) agingBucketsPaise.days16to30 += unpaid;
      else if (daysPastDue <= 45) agingBucketsPaise.days31to45 += unpaid;
      else agingBucketsPaise.days45Plus += unpaid;
    }

    const totalToReceive =
      (offlineSales._sum.amountDue || 0) +
      (onlineSales._sum.amountDue || 0) +
      b2bToReceivePaise / 100;

    const totalToPay = (pendingPurchases._sum.amountDue || 0) + b2bToPayPaise / 100;

    const debtors = [
      ...rawOfflineDebtors.map((d) => ({
        id: d.id,
        name: d.buyerName || 'Walk-in',
        amountDue: d.amountDue,
        date: d.soldAt,
        type: 'OFFLINE_SALE',
      })),
      ...rawOnlineDebtors.map((d) => ({
        id: d.id,
        name: d.user?.name || 'Platform Buyer',
        amountDue: d.amountDue,
        date: d.createdAt,
        type: 'B2B_TRANSACTION',
      })),
      ...b2bReceivableAccounts.map((acc) => ({
        id: acc.id,
        retailerId: acc.retailerId,
        name: acc.retailer.businessName || acc.retailer.name,
        phone: acc.retailer.phone,
        amountDue: acc.cachedBalancePaise / 100,
        creditLimit: acc.creditLimitPaise / 100,
        date: acc.updatedAt,
        type: 'B2B_CREDIT_ACCOUNT',
      })),
    ].sort((a, b) => new Date(b.date) - new Date(a.date));

    const creditors = [
      ...rawCreditors.map((c) => ({
        id: c.id,
        name: c.seller?.name || 'Platform Supplier',
        amountDue: c.amountDue,
        date: c.createdAt,
        targetSellerId: c.sellerId,
        type: 'B2B_TRANSACTION',
      })),
      ...b2bPayableAccounts.map((acc) => ({
        id: acc.id,
        wholesalerId: acc.wholesalerId,
        name: acc.wholesaler.businessName || acc.wholesaler.name,
        amountDue: acc.cachedBalancePaise / 100,
        date: acc.updatedAt,
        type: 'B2B_CREDIT_ACCOUNT',
      })),
    ];

    return res.status(200).json({
      status: 'success',
      data: {
        toReceive: Number(totalToReceive.toFixed(2)),
        toPay: Number(totalToPay.toFixed(2)),
        agingBucketsPaise,
        debtors,
        creditors,
      },
    });
  } catch (error) {
    console.error('Khata Summary Error:', error);
    return res.status(500).json({ error: 'Failed to load Khata summary.' });
  }
};

// ==========================================
// 2. CONFIGURE RETAILER CREDIT LIMIT & TERMS (Wholesaler)
// ==========================================
export const configureCreditAccount = async (req, res) => {
  try {
    if (req.user.role === 'RETAILER') {
      return res.status(403).json({ error: 'Only wholesalers/farmers can configure buyer credit limits.' });
    }

    const wholesalerId = req.user.userId;
    const { retailerId } = req.params;
    const { creditLimitPaise, creditTermDays, maxOverdueDays, autoHoldEnabled } = req.body;

    if (!retailerId || retailerId === wholesalerId) {
      return res.status(400).json({ error: 'Valid retailerId is required.' });
    }

    const data = {};
    if (creditLimitPaise !== undefined) {
      const limit = Math.round(Number(creditLimitPaise));
      if (!Number.isFinite(limit) || limit < 0) {
        return res.status(400).json({ error: 'creditLimitPaise must be >= 0.' });
      }
      data.creditLimitPaise = limit;
    }
    if (creditTermDays !== undefined) {
      const term = Math.round(Number(creditTermDays));
      if (!Number.isFinite(term) || term < 0 || term > 365) {
        return res.status(400).json({ error: 'creditTermDays must be between 0 and 365.' });
      }
      data.creditTermDays = term;
    }
    if (maxOverdueDays !== undefined) {
      const maxOverdue = Math.round(Number(maxOverdueDays));
      if (!Number.isFinite(maxOverdue) || maxOverdue < 0 || maxOverdue > 365) {
        return res.status(400).json({ error: 'maxOverdueDays must be between 0 and 365.' });
      }
      data.maxOverdueDays = maxOverdue;
    }
    if (autoHoldEnabled !== undefined) {
      data.autoHoldEnabled = Boolean(autoHoldEnabled);
    }

    const account = await prisma.creditAccount.upsert({
      where: { wholesalerId_retailerId: { wholesalerId, retailerId } },
      update: data,
      create: { wholesalerId, retailerId, ...data },
    });

    return res.status(200).json({
      status: 'success',
      message: 'Credit terms saved.',
      data: account,
    });
  } catch (error) {
    console.error('Configure Credit Account Error:', error);
    return res.status(500).json({ error: 'Failed to update credit account.' });
  }
};

// ==========================================
// 3. RECORD B2B MANUAL PAYMENT WITH IDEMPOTENT FIFO ALLOCATION
// ==========================================
export const recordB2BPayment = async (req, res) => {
  try {
    const wholesalerId = req.user.userId;
    if (req.user.role === 'RETAILER') {
      return res.status(403).json({ error: 'Only the seller/wholesaler can confirm manual receipt.' });
    }

    const { retailerId, amountPaise, paymentMode = 'CASH', referenceNo, idempotencyKey, note } = req.body;
    const amount = Math.round(Number(amountPaise));

    if (!retailerId || !Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'retailerId and positive integer amountPaise are required.' });
    }
    if (!idempotencyKey || typeof idempotencyKey !== 'string' || idempotencyKey.trim().length < 6) {
      return res.status(400).json({
        error: 'A unique idempotencyKey (or bank UTR reference, min 6 chars) is required.',
      });
    }

    const baseKey = idempotencyKey.trim();

    const result = await runSerializable(async (tx) => {
      // Idempotency guard: if first split key already exists, return cleanly without double-crediting
      const existing = await tx.ledgerEntry.findUnique({
        where: { idempotencyKey: `${baseKey}:0` },
      });
      if (existing) {
        return {
          status: 200,
          body: {
            status: 'success',
            deduplicated: true,
            message: 'Payment already recorded (idempotent replay).',
          },
        };
      }

      const account = await tx.creditAccount.findUnique({
        where: { wholesalerId_retailerId: { wholesalerId, retailerId } },
      });
      if (!account) {
        return { status: 404, body: { error: 'Credit account not found for this retailer.' } };
      }

      const openInvoices = await tx.invoice.findMany({
        where: {
          creditAccountId: account.id,
          status: { in: ['OPEN', 'PARTIALLY_PAID'] },
        },
        orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
      });

      const totalUnpaidOpenPaise = openInvoices.reduce(
        (sum, inv) => sum + (inv.totalPaise - inv.paidPaise),
        0
      );

      if (totalUnpaidOpenPaise === 0) {
        return {
          status: 400,
          body: { error: 'No finalized OPEN invoices to settle (provisional deliveries must be confirmed first).' },
        };
      }
      if (amount > totalUnpaidOpenPaise) {
        return {
          status: 400,
          body: {
            error: `Payment ₹${(amount / 100).toFixed(2)} exceeds total open dues ₹${(totalUnpaidOpenPaise / 100).toFixed(2)}.`,
          },
        };
      }

      // FIFO allocation across oldest unpaid invoices
      let remaining = amount;
      const allocations = [];

      for (let i = 0; i < openInvoices.length && remaining > 0; i++) {
        const inv = openInvoices[i];
        const due = inv.totalPaise - inv.paidPaise;
        if (due <= 0) continue;

        const applied = Math.min(remaining, due);
        const newPaid = inv.paidPaise + applied;
        const newStatus = newPaid >= inv.totalPaise ? 'PAID' : 'PARTIALLY_PAID';

        await tx.invoice.update({
          where: { id: inv.id },
          data: { paidPaise: newPaid, status: newStatus },
        });

        await tx.ledgerEntry.create({
          data: {
            creditAccountId: account.id,
            invoiceId: inv.id,
            recordedById: wholesalerId,
            type: 'CREDIT_MANUAL_PAYMENT',
            amountPaise: applied,
            paymentMode,
            referenceNo: referenceNo?.trim() || null,
            idempotencyKey: `${baseKey}:${allocations.length}`,
            note: note?.trim() || `Manual ${paymentMode} collection (FIFO allocation)`,
          },
        });

        allocations.push({ invoiceId: inv.id, appliedPaise: applied, newStatus });
        remaining -= applied;
      }

      const updatedAccount = await tx.creditAccount.update({
        where: { id: account.id },
        data: { cachedBalancePaise: { decrement: amount } },
      });

      return {
        status: 200,
        body: {
          status: 'success',
          deduplicated: false,
          message: `Recorded ₹${(amount / 100).toFixed(2)} across ${allocations.length} invoice(s).`,
          data: {
            remainingBalancePaise: updatedAccount.cachedBalancePaise,
            allocations,
          },
        },
      };
    });

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('Record B2B Payment Error:', error);
    return res.status(500).json({ error: 'Failed to record B2B payment.' });
  }
};

// ==========================================
// 4. GET APPEND-ONLY PARTY LEDGER STATEMENT
// ==========================================
export const getPartyLedger = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { accountId } = req.params;

    const account = await prisma.creditAccount.findUnique({
      where: { id: accountId },
      include: {
        wholesaler: { select: { id: true, name: true, businessName: true, phone: true } },
        retailer: { select: { id: true, name: true, businessName: true, phone: true } },
        invoices: { orderBy: { dueDate: 'asc' } },
        ledgerEntries: {
          orderBy: { createdAt: 'desc' },
          take: 100,
        },
      },
    });

    if (!account) return res.status(404).json({ error: 'Credit account not found.' });
    if (account.wholesalerId !== userId && account.retailerId !== userId) {
      return res.status(403).json({ error: 'Unauthorized access to party ledger.' });
    }

    return res.status(200).json({ status: 'success', data: account });
  } catch (error) {
    console.error('Get Party Ledger Error:', error);
    return res.status(500).json({ error: 'Failed to fetch party ledger.' });
  }
};

// ==========================================
// 5. RECORD LEGACY INSTALLMENT (Transactional + Fixed targetSellerId Bug)
// ==========================================
export const recordInstallment = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { transactionId, type, paymentAmount, method } = req.body;
    const amount = Number(parseFloat(paymentAmount).toFixed(2));

    if (!transactionId || !Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ error: 'Valid transactionId and positive paymentAmount are required.' });
    }

    if (type === 'OFFLINE_SALE') {
      const result = await runSerializable(async (tx) => {
        const sale = await tx.sale.findUnique({
          where: { id: transactionId },
          include: { inventory: true },
        });
        if (!sale) return { status: 404, body: { error: 'Sale record not found.' } };
        if (sale.inventory.userId !== userId) {
          return { status: 403, body: { error: 'Unauthorized access to ledger.' } };
        }
        if (amount > Number(sale.amountDue.toFixed(2))) {
          return { status: 400, body: { error: 'Payment exceeds the due amount!' } };
        }

        const newDue = Math.max(0, Number((sale.amountDue - amount).toFixed(2)));
        const newPaid = Number((sale.amountPaid + amount).toFixed(2));
        const newStatus = newDue === 0 ? 'PAID' : 'PARTIAL';

        await tx.sale.update({
          where: { id: transactionId },
          data: { amountPaid: newPaid, amountDue: newDue, paymentStatus: newStatus },
        });

        return { status: 200, body: { status: 'success', message: 'Offline collection recorded.' } };
      });
      return res.status(result.status).json(result.body);
    }

    if (type === 'B2B_TRANSACTION') {
      const result = await runSerializable(async (tx) => {
        const purchase = await tx.purchase.findUnique({ where: { id: transactionId } });
        if (!purchase) return { status: 404, body: { error: 'B2B Transaction record not found.' } };

        const isBuyer = purchase.userId === userId;
        const isSeller = purchase.sellerId === userId;
        if (!isBuyer && !isSeller) {
          return { status: 403, body: { error: 'Unauthorized access to ledger.' } };
        }
        if (amount > Number(purchase.amountDue.toFixed(2))) {
          return { status: 400, body: { error: 'Payment exceeds the due amount!' } };
        }

        const newDue = Math.max(0, Number((purchase.amountDue - amount).toFixed(2)));
        const newPaid = Number((purchase.amountPaid + amount).toFixed(2));
        const newStatus = newDue === 0 ? 'PAID' : 'PARTIAL';

        await tx.purchase.update({
          where: { id: transactionId },
          data: { amountPaid: newPaid, amountDue: newDue, paymentStatus: newStatus },
        });

        // Use authoritative purchase.sellerId from DB instead of trusting req.body.targetSellerId
        if (purchase.sellerId) {
          await tx.payment.create({
            data: {
              amount,
              method: method || 'UPI',
              buyerId: purchase.userId,
              sellerId: purchase.sellerId,
              purchaseId: transactionId,
            },
          });
        }

        return { status: 200, body: { status: 'success', message: 'B2B payment recorded successfully.' } };
      });
      return res.status(result.status).json(result.body);
    }

    return res.status(400).json({ error: 'Invalid transaction type specified.' });
  } catch (error) {
    console.error('Installment Error:', error);
    return res.status(500).json({ error: 'Failed to process installment payment.' });
  }
};