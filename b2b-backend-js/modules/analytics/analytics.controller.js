import prisma from '../../utils/db.js';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LOW_STOCK_THRESHOLD = 10;
const PIE_COLORS = ['#059669', '#0EA5E9', '#F59E0B', '#8B5CF6', '#EC4899'];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const toLocalDayKey = (d) => {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const toMonthKey = (d) => {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
};

const buildPeriodBuckets = (rawPeriod) => {
  const period = ['7d', '30d', '6m', '1y'].includes(String(rawPeriod).toLowerCase())
    ? String(rawPeriod).toLowerCase()
    : '6m';

  const now = new Date();
  const buckets = new Map();
  let startDate = new Date(now);
  let periodLabel = 'Last 6 Months';

  if (period === '7d') {
    periodLabel = 'Last 7 Days';
    startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = toLocalDayKey(d);
      const label = d.toLocaleDateString('en-IN', { weekday: 'short' });
      buckets.set(key, { label, revenue: 0, profit: 0 });
    }
    return { period, periodLabel, startDate, buckets, keyFn: toLocalDayKey };
  }

  if (period === '30d') {
    periodLabel = 'Last 30 Days';
    startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    // 6 five-day buckets so mobile labels stay readable
    const stepDays = 5;
    for (let i = 0; i < 6; i++) {
      const bStart = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i * stepDays);
      const label = `${bStart.getDate()} ${MONTH_NAMES[bStart.getMonth()]}`;
      buckets.set(`B${i}`, { label, revenue: 0, profit: 0 });
    }
    const keyFn = (d) => {
      const diffMs = d.getTime() - startDate.getTime();
      const idx = Math.max(0, Math.min(5, Math.floor(diffMs / (1000 * 60 * 60 * 24 * stepDays))));
      return `B${idx}`;
    };
    return { period, periodLabel, startDate, buckets, keyFn };
  }

  const monthCount = period === '1y' ? 12 : 6;
  periodLabel = period === '1y' ? 'Last 12 Months' : 'Last 6 Months';
  startDate = new Date(now.getFullYear(), now.getMonth() - (monthCount - 1), 1);

  for (let i = monthCount - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = toMonthKey(d);
    const label =
      period === '1y'
        ? `${MONTH_NAMES[d.getMonth()]}'${String(d.getFullYear()).slice(-2)}`
        : MONTH_NAMES[d.getMonth()];
    buckets.set(key, { label, revenue: 0, profit: 0 });
  }

  return { period, periodLabel, startDate, buckets, keyFn: toMonthKey };
};

export const getBusinessAnalytics = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { period, periodLabel, startDate, buckets, keyFn } = buildPeriodBuckets(req.query.period);
    const nowMs = Date.now();

    const [
      inventoryRows,
      offlineSales,
      b2bSalesAllPeriod,
      b2bSalesPriorBuyers,
      b2bPurchases,
      activeListings,
      receivableAccounts,
      payableAccounts,
      pendingDispatches,
      creditHolds,
    ] = await Promise.all([
      prisma.inventory.findMany({
        where: { userId },
        select: { id: true, name: true, buyPrice: true, quantity: true, unit: true },
      }),
      prisma.sale.findMany({
        where: {
          inventory: { userId },
          soldAt: { gte: startDate },
        },
        select: {
          id: true,
          sellPrice: true,
          quantity: true,
          profit: true,
          soldAt: true,
          inventory: { select: { name: true, unit: true } },
        },
        orderBy: { soldAt: 'desc' },
      }),
      prisma.shipment.findMany({
        where: {
          sellerId: userId,
          status: { in: ['IN_TRANSIT', 'WEIGHBRIDGE_CHECK', 'DELIVERED'] },
          lastUpdated: { gte: startDate },
        },
        select: {
          id: true,
          buyerId: true,
          quantity: true,
          agreedPricePaise: true,
          transportCost: true,
          lastUpdated: true,
          product: { select: { name: true, unit: true } },
          invoice: { select: { totalPaise: true, paidPaise: true, status: true, dueDate: true } },
        },
      }),
      // Buyers seen before the current window (used to separate new vs repeat buyers accurately)
      prisma.shipment.findMany({
        where: {
          sellerId: userId,
          status: { in: ['IN_TRANSIT', 'WEIGHBRIDGE_CHECK', 'DELIVERED'] },
          lastUpdated: { lt: startDate },
        },
        select: { buyerId: true },
        distinct: ['buyerId'],
      }),
      prisma.shipment.findMany({
        where: {
          buyerId: userId,
          status: { in: ['IN_TRANSIT', 'WEIGHBRIDGE_CHECK', 'DELIVERED'] },
          lastUpdated: { gte: startDate },
        },
        select: {
          id: true,
          agreedPricePaise: true,
          transportCost: true,
          invoice: { select: { totalPaise: true, paidPaise: true, status: true, dueDate: true } },
        },
      }),
      prisma.product.count({
        where: { sellerId: userId, isAvailable: true, stock: { gt: 0 } },
      }),
      prisma.creditAccount.findMany({
        where: { wholesalerId: userId },
        select: {
          cachedBalancePaise: true,
          invoices: {
            where: { status: { in: ['PROVISIONAL', 'OPEN', 'PARTIALLY_PAID', 'DISPUTED'] } },
            select: { totalPaise: true, paidPaise: true, dueDate: true, status: true },
          },
        },
      }),
      prisma.creditAccount.findMany({
        where: { retailerId: userId },
        select: {
          cachedBalancePaise: true,
          invoices: {
            where: { status: { in: ['PROVISIONAL', 'OPEN', 'PARTIALLY_PAID', 'DISPUTED'] } },
            select: { totalPaise: true, paidPaise: true, dueDate: true, status: true },
          },
        },
      }),
      prisma.shipment.count({ where: { sellerId: userId, status: 'PENDING' } }),
      prisma.shipment.count({ where: { sellerId: userId, status: 'CREDIT_HOLD' } }),
    ]);

    // ── Live Warehouse Stock Snapshot (Asset Value, NOT historical expense) ──
    const inventoryStockValue = round2(
      inventoryRows.reduce((sum, item) => sum + (Number(item.buyPrice) || 0) * (Number(item.quantity) || 0), 0)
    );
    const lowStockCount = inventoryRows.filter((item) => Number(item.quantity) <= LOW_STOCK_THRESHOLD).length;

    // ── Period Offline Sales Metrics ──
    let offlineRevenue = 0;
    let offlineGrossProfit = 0;
    const cropStats = new Map();

    const recordCrop = (name, volume, revenue) => {
      const cleanName = (name || 'Other').trim();
      const prev = cropStats.get(cleanName) || { volume: 0, revenue: 0 };
      cropStats.set(cleanName, {
        volume: round2(prev.volume + (Number(volume) || 0)),
        revenue: round2(prev.revenue + (Number(revenue) || 0)),
      });
    };

    for (const sale of offlineSales) {
      const rev = (Number(sale.sellPrice) || 0) * (Number(sale.quantity) || 0);
      const prof = Number(sale.profit) || 0;
      offlineRevenue += rev;
      offlineGrossProfit += prof;
      recordCrop(sale.inventory?.name, sale.quantity, rev);

      if (sale.soldAt) {
        const key = keyFn(new Date(sale.soldAt));
        const bucket = buckets.get(key);
        if (bucket) {
          bucket.revenue = round2(bucket.revenue + rev);
          bucket.profit = round2(bucket.profit + prof);
        }
      }
    }
    const offlineCogs = Math.max(0, offlineRevenue - offlineGrossProfit);

    // ── Period B2B Wholesale Sales Metrics ──
    let b2bRevenue = 0;
    const buyerCounts = new Map();

    for (const ship of b2bSalesAllPeriod) {
      const rev = ship.invoice
        ? Number(ship.invoice.totalPaise || 0) / 100
        : Number(ship.agreedPricePaise || 0) / 100 + (Number(ship.transportCost) || 0);

      b2bRevenue += rev;
      recordCrop(ship.product?.name, ship.quantity, rev);

      if (ship.buyerId) {
        buyerCounts.set(ship.buyerId, (buyerCounts.get(ship.buyerId) || 0) + 1);
      }

      if (ship.lastUpdated) {
        const key = keyFn(new Date(ship.lastUpdated));
        const bucket = buckets.get(key);
        if (bucket) {
          bucket.revenue = round2(bucket.revenue + rev);
          // B2B product buy-cost isn't stored per lot yet, so B2B profit is kept distinct from offline profit
        }
      }
    }

    // ── Period B2B Procurement Outflow ──
    const b2bProcurement = b2bPurchases.reduce((sum, ship) => {
      const cost = ship.invoice
        ? Number(ship.invoice.totalPaise || 0) / 100
        : Number(ship.agreedPricePaise || 0) / 100 + (Number(ship.transportCost) || 0);
      return sum + cost;
    }, 0);

    // ── Live Working Capital (Receivables & Payables from B2B Khata) ──
    let toReceivePaise = 0;
    let overdueReceivePaise = 0;
    for (const acc of receivableAccounts) {
      toReceivePaise += Math.max(0, Number(acc.cachedBalancePaise) || 0);
      for (const inv of acc.invoices) {
        const unpaid = Math.max(0, Number(inv.totalPaise || 0) - Number(inv.paidPaise || 0));
        if (unpaid > 0 && inv.dueDate && new Date(inv.dueDate).getTime() < nowMs) {
          overdueReceivePaise += unpaid;
        }
      }
    }

    let toPayPaise = 0;
    let overduePayPaise = 0;
    for (const acc of payableAccounts) {
      toPayPaise += Math.max(0, Number(acc.cachedBalancePaise) || 0);
      for (const inv of acc.invoices) {
        const unpaid = Math.max(0, Number(inv.totalPaise || 0) - Number(inv.paidPaise || 0));
        if (unpaid > 0 && inv.dueDate && new Date(inv.dueDate).getTime() < nowMs) {
          overduePayPaise += unpaid;
        }
      }
    }

    // ── Combined Period Totals ──
    const totalRevenue = round2(offlineRevenue + b2bRevenue);
    const totalExpenses = round2(offlineCogs + b2bProcurement);
    const hasUntrackedB2BCost = b2bRevenue > 0;
    const netProfitOrLoss = hasUntrackedB2BCost
      ? round2(totalRevenue - totalExpenses)
      : round2(offlineGrossProfit);
    const profitMargin =
      totalRevenue > 0 ? round2((netProfitOrLoss / totalRevenue) * 100) : 0;

    const totalOrders = offlineSales.length + b2bSalesAllPeriod.length;
    const avgDealSize = totalOrders > 0 ? round2(totalRevenue / totalOrders) : 0;

    // ── Buyer Retention (B2B Buyers with verified IDs) ──
    const priorBuyerSet = new Set(b2bSalesPriorBuyers.map((b) => b.buyerId));
    let newBuyers = 0;
    let repeatBuyers = 0;
    for (const [bId, count] of buyerCounts.entries()) {
      if (priorBuyerSet.has(bId) || count > 1) repeatBuyers++;
      else newBuyers++;
    }
    const repeatBuyerPct =
      buyerCounts.size > 0 ? Math.round((repeatBuyers / buyerCounts.size) * 100) : 0;

    // ── Charts ──
    const orderedBuckets = Array.from(buckets.values());
    const graphLabels = orderedBuckets.map((b) => b.label);
    const graphRevenue = orderedBuckets.map((b) => round2(b.revenue));
    const graphProfit = orderedBuckets.map((b) => round2(b.profit));

    const sortedCrops = Array.from(cropStats.entries()).sort((a, b) => b[1].revenue - a[1].revenue);
    const pieChartData = sortedCrops
      .filter(([, stats]) => stats.volume > 0)
      .slice(0, 5)
      .map(([name, stats], idx) => ({
        name: name.length > 14 ? `${name.slice(0, 12)}…` : name,
        volume: round2(stats.volume),
        color: PIE_COLORS[idx % PIE_COLORS.length],
        legendFontColor: '#334155',
        legendFontSize: 11,
      }));

    const topCommodities = sortedCrops.slice(0, 5).map(([name, stats]) => ({
      name,
      volume: round2(stats.volume),
      revenue: round2(stats.revenue),
      pct: totalRevenue > 0 ? Math.round((stats.revenue / totalRevenue) * 100) : 0,
    }));

    // ── Data-Driven Actionable Insights (No Hardcoded Benchmarks) ──
    const insights = [];
    if (overdueReceivePaise > 0) {
      insights.push(
        `₹${round2(overdueReceivePaise / 100).toLocaleString('en-IN')} in B2B receivables is past due. Prioritize follow-ups in Digital Khata.`
      );
    }
    if (creditHolds > 0) {
      insights.push(
        `${creditHolds} outgoing shipment${creditHolds > 1 ? 's are' : ' is'} paused on Credit Hold. Review exposure before releasing stock.`
      );
    }
    if (overduePayPaise > 0) {
      insights.push(
        `₹${round2(overduePayPaise / 100).toLocaleString('en-IN')} in supplier payables is overdue — settling clears credit-hold risk on new orders.`
      );
    }
    if (lowStockCount > 0) {
      insights.push(
        `${lowStockCount} warehouse item${lowStockCount > 1 ? 's are' : ' is'} at or below ${LOW_STOCK_THRESHOLD} units. Restock to avoid missed sales.`
      );
    }
    if (topCommodities.length > 0 && topCommodities[0].pct >= 50) {
      insights.push(
        `${topCommodities[0].name} drives ${topCommodities[0].pct}% of ${periodLabel.toLowerCase()} revenue — high concentration means price swings hit your margin hard.`
      );
    }
    if (hasUntrackedB2BCost) {
      insights.push(
        'Net figure reflects total revenue minus offline COGS and B2B procurement; exact B2B lot margin requires recording unit purchase cost per wholesale lot.'
      );
    } else if (offlineRevenue > 0 && offlineGrossProfit < 0) {
      insights.push(
        `Offline sales ran at a loss of ₹${Math.abs(round2(offlineGrossProfit)).toLocaleString('en-IN')} this period. Check items sold below purchase cost.`
      );
    }
    if (insights.length === 0) {
      insights.push('No alerts right now. Record sales or dispatch B2B orders to build trend insights.');
    }

    return res.status(200).json({
      status: 'success',
      period,
      periodLabel,
      summary: {
        totalRevenue,
        totalExpenses,
        netProfitOrLoss,
        profitMargin,
        offlineRevenue: round2(offlineRevenue),
        offlineGrossProfit: round2(offlineGrossProfit),
        b2bRevenue: round2(b2bRevenue),
        b2bProcurement: round2(b2bProcurement),
        hasUntrackedB2BCost,
        inventoryStockValue,
        toReceive: round2(toReceivePaise / 100),
        toPay: round2(toPayPaise / 100),
        overdueReceive: round2(overdueReceivePaise / 100),
        overduePay: round2(overduePayPaise / 100),
        totalOrders,
        avgDealSize,
        activeListings,
        newBuyers,
        repeatBuyers,
        repeatBuyerPct,
        pendingDispatches,
        creditHolds,
        lowStockCount,
      },
      charts: {
        lineChart: {
          labels: graphLabels,
          revenue: graphRevenue,
          profit: graphProfit,
        },
        pieChart: pieChartData,
        topCommodities,
      },
      insights,
    });
  } catch (error) {
    console.error('Analytics Calculation Error:', error);
    return res.status(500).json({
      error: 'Failed to generate business analytics.',
    });
  }
};