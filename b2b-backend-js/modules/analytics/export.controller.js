import PDFDocument from 'pdfkit';
import prisma from '../../utils/db.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const formatPdfMoney = (val) =>
  `Rs. ${round2(val).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const formatPdfDate = (raw) => {
  if (!raw) return '-';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

const truncate = (str, maxLen) => {
  const s = String(str ?? '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(0, maxLen - 3))}...`;
};

const parseDateBounds = (startDateStr, endDateStr) => {
  const range = {};
  if (startDateStr) {
    const start = new Date(`${String(startDateStr).trim()}T00:00:00.000Z`);
    if (!Number.isNaN(start.getTime())) range.gte = start;
  }
  if (endDateStr) {
    const end = new Date(`${String(endDateStr).trim()}T23:59:59.999Z`);
    if (!Number.isNaN(end.getTime())) range.lte = end;
  }
  return Object.keys(range).length > 0 ? range : null;
};

// ==========================================
// SHARED UNIFIED LEDGER AGGREGATOR
// ==========================================
export const fetchUnifiedLedger = async (
  userId,
  { startDate, endDate, filter = 'ALL' } = {}
) => {
  const dateFilter = parseDateBounds(startDate, endDate);
  const nowMs = Date.now();
  const normalizedFilter = ['ALL', 'TO_PAY', 'TO_RECEIVE', 'SETTLED'].includes(
    String(filter || 'ALL').toUpperCase()
  )
    ? String(filter || 'ALL').toUpperCase()
    : 'ALL';

  const [offlineSales, legacyPurchases, b2bShipments, khataEntries] = await Promise.all([
    prisma.sale.findMany({
      where: {
        inventory: { userId },
        ...(dateFilter ? { soldAt: dateFilter } : {}),
      },
      include: {
        inventory: { select: { name: true, unit: true } },
      },
      orderBy: { soldAt: 'desc' },
    }),
    prisma.purchase.findMany({
      where: {
        userId,
        ...(dateFilter ? { createdAt: dateFilter } : {}),
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.shipment.findMany({
      where: {
        OR: [{ sellerId: userId }, { buyerId: userId }],
        status: { not: 'CANCELLED' },
        ...(dateFilter ? { lastUpdated: dateFilter } : {}),
      },
      include: {
        product: { select: { name: true, unit: true } },
        buyer: { select: { name: true, businessName: true } },
        seller: { select: { name: true, businessName: true } },
        invoice: {
          select: {
            id: true,
            totalPaise: true,
            paidPaise: true,
            status: true,
            dueDate: true,
          },
        },
      },
      orderBy: { lastUpdated: 'desc' },
    }),
    // No enum filter in Prisma `where` to avoid LedgerEntryType enum mismatch; filtered in JS below
    prisma.ledgerEntry.findMany({
      where: {
        creditAccount: {
          OR: [{ wholesalerId: userId }, { retailerId: userId }],
        },
        ...(dateFilter ? { createdAt: dateFilter } : {}),
      },
      include: {
        creditAccount: {
          select: {
            wholesalerId: true,
            retailerId: true,
            wholesaler: { select: { name: true, businessName: true } },
            retailer: { select: { name: true, businessName: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  // Batch-resolve supplier names for legacy Purchase rows via scalar sellerId
  const sellerIds = [...new Set(legacyPurchases.map((p) => p.sellerId).filter(Boolean))];
  const sellerRows = sellerIds.length
    ? await prisma.user.findMany({
        where: { id: { in: sellerIds } },
        select: { id: true, name: true, businessName: true },
      })
    : [];
  const sellerMap = new Map(sellerRows.map((u) => [u.id, u]));

  const rows = [];
  let totalInflow = 0;       // Actual cash received
  let totalOutflow = 0;      // Actual cash paid
  let totalToReceive = 0;    // Unpaid billed receivables
  let totalToPay = 0;        // Unpaid billed payables
  let overdueToReceive = 0;
  let overdueToPay = 0;
  let pendingOrdersValue = 0; // Undispatched / credit-held orders not yet invoiced

  // 1. Offline Walk-in Sales
  for (const s of offlineSales) {
    const total = round2((Number(s.sellPrice) || 0) * (Number(s.quantity) || 0));
    const due = Math.max(0, round2(s.amountDue ?? s.dueAmount ?? 0));
    const rawPaid = s.amountPaid ?? s.paidAmount;
    const paid =
      rawPaid !== undefined && rawPaid !== null
        ? Math.max(0, round2(rawPaid))
        : Math.max(0, round2(total - due));

    totalInflow += paid;
    totalToReceive += due;

    const status = String(
      s.paymentStatus || (due > 0 ? (paid > 0 ? 'PARTIAL' : 'UNPAID') : 'PAID')
    ).toUpperCase();

    rows.push({
      id: `sale-${s.id}`,
      source: 'OFFLINE_SALE',
      type: 'SALE',
      direction: 'INFLOW',
      bucket: due > 0 ? 'TO_RECEIVE' : 'SETTLED',
      name: s.inventory?.name || 'Walk-in Sale',
      partyName: s.buyerName || s.customerName || 'Walk-in Customer',
      qty: s.quantity,
      unit: s.inventory?.unit || 'KG',
      total,
      paidAmount: paid,
      pendingAmount: due,
      paymentStatus: status,
      isOverdue: false,
      date: s.soldAt,
      dueDate: null,
      referenceNo: null,
      note: null,
    });
  }

  // 2. Legacy Direct Purchases
  for (const p of legacyPurchases) {
    const total = round2(p.total || 0);
    const due = Math.max(0, round2(p.amountDue ?? 0));
    const paid =
      p.amountPaid !== undefined && p.amountPaid !== null
        ? Math.max(0, round2(p.amountPaid))
        : Math.max(0, round2(total - due));

    totalOutflow += paid;
    totalToPay += due;

    const seller = p.sellerId ? sellerMap.get(p.sellerId) : null;
    const status = String(
      p.paymentStatus || (due > 0 ? (paid > 0 ? 'PARTIAL' : 'UNPAID') : 'PAID')
    ).toUpperCase();

    rows.push({
      id: `purchase-${p.id}`,
      source: 'LEGACY_PURCHASE',
      type: 'PURCHASE',
      direction: 'OUTFLOW',
      bucket: due > 0 ? 'TO_PAY' : 'SETTLED',
      name: p.name || 'Stock Purchase',
      partyName: seller?.businessName || seller?.name || 'Supplier',
      qty: p.quantity,
      unit: p.unit || 'KG',
      total,
      paidAmount: paid,
      pendingAmount: due,
      paymentStatus: status,
      isOverdue: false,
      date: p.createdAt,
      dueDate: null,
      referenceNo: null,
      note: null,
    });
  }

  // 3. B2B Shipments & Khata Invoices
  for (const sh of b2bShipments) {
    const isSeller = sh.sellerId === userId;
    const counterparty = isSeller ? sh.buyer : sh.seller;
    const partyName =
      counterparty?.businessName || counterparty?.name || (isSeller ? 'Buyer' : 'Seller');
    const inv = sh.invoice;

    const total = inv
      ? round2(Number(inv.totalPaise || 0) / 100)
      : round2(Number(sh.agreedPricePaise || 0) / 100 + (Number(sh.transportCost) || 0));
    const paid = inv ? round2(Number(inv.paidPaise || 0) / 100) : 0;
    const pending = inv ? Math.max(0, round2(total - paid)) : 0;

    const isOverdue = Boolean(
      inv &&
        pending > 0 &&
        ['OPEN', 'PARTIALLY_PAID'].includes(inv.status) &&
        inv.dueDate &&
        new Date(inv.dueDate).getTime() < nowMs
    );

    const status = inv ? String(inv.status).toUpperCase() : String(sh.status).toUpperCase();
    const isUnsettled = inv
      ? pending > 0 && status !== 'VOID'
      : ['PENDING', 'CREDIT_HOLD'].includes(sh.status);

    if (inv && pending > 0 && status !== 'VOID') {
      if (isSeller) {
        totalToReceive += pending;
        if (isOverdue) overdueToReceive += pending;
      } else {
        totalToPay += pending;
        if (isOverdue) overdueToPay += pending;
      }
    } else if (!inv && ['PENDING', 'CREDIT_HOLD'].includes(sh.status)) {
      pendingOrdersValue += total;
    }

    rows.push({
      id: `shipment-${sh.id}`,
      source: 'B2B_INVOICE',
      type: isSeller ? 'B2B_SALE' : 'B2B_PURCHASE',
      direction: isSeller ? 'INFLOW' : 'OUTFLOW',
      bucket: isUnsettled ? (isSeller ? 'TO_RECEIVE' : 'TO_PAY') : 'SETTLED',
      name: sh.product?.name || 'B2B Lot',
      partyName,
      qty: sh.quantity,
      unit: sh.product?.unit || 'KG',
      total,
      paidAmount: paid,
      pendingAmount: inv ? pending : total,
      paymentStatus: status,
      isOverdue,
      date: sh.lastUpdated,
      dueDate: inv?.dueDate || null,
      referenceNo: null,
      note: sh.creditHoldReason || null,
    });
  }

  // 4. B2B Khata Settlements & Approved Weighbridge Adjustments
  for (const entry of khataEntries) {
    const entryType = String(entry.type || '').toUpperCase();

    // Skip invoice debit entries because the corresponding B2B shipment/invoice is listed above
    if (entryType.includes('INVOICE') || entryType === 'DEBIT') continue;

    const isWholesaler = entry.creditAccount.wholesalerId === userId;
    const counterparty = isWholesaler
      ? entry.creditAccount.retailer
      : entry.creditAccount.wholesaler;
    const partyName = counterparty?.businessName || counterparty?.name || 'Counterparty';
    const amount = round2(Number(entry.amountPaise || 0) / 100);
    const isPayment = entryType.includes('PAYMENT') || entryType === 'CREDIT';

    if (isPayment) {
      if (isWholesaler) totalInflow += amount;
      else totalOutflow += amount;
    }

    rows.push({
      id: `ledger-${entry.id}`,
      source: 'KHATA_LEDGER',
      type: isPayment ? 'CREDIT_PAYMENT' : 'CREDIT_ADJUSTMENT',
      direction: isWholesaler ? 'INFLOW' : 'OUTFLOW',
      bucket: 'SETTLED',
      name: isPayment
        ? `Khata Settlement${entry.paymentMode ? ` (${String(entry.paymentMode).replace(/_/g, ' ')})` : ''}`
        : `Weighbridge Cut / ${entryType.replace(/_/g, ' ')}`,
      partyName,
      qty: null,
      unit: null,
      total: amount,
      paidAmount: isPayment ? amount : 0,
      pendingAmount: 0,
      paymentStatus: isPayment ? 'PAID' : 'ADJUSTED',
      isOverdue: false,
      date: entry.createdAt,
      dueDate: null,
      referenceNo: entry.referenceNo || null,
      note: entry.note || null,
    });
  }

  rows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const counts = {
    ALL: rows.length,
    TO_PAY: rows.filter((r) => r.bucket === 'TO_PAY').length,
    TO_RECEIVE: rows.filter((r) => r.bucket === 'TO_RECEIVE').length,
    SETTLED: rows.filter((r) => r.bucket === 'SETTLED').length,
  };

  const filteredRows =
    normalizedFilter === 'ALL' ? rows : rows.filter((r) => r.bucket === normalizedFilter);

  return {
    filter: normalizedFilter,
    counts,
    totalInflow: round2(totalInflow),
    totalOutflow: round2(totalOutflow),
    balance: round2(totalInflow - totalOutflow),
    totalToReceive: round2(totalToReceive),
    totalToPay: round2(totalToPay),
    overdueToReceive: round2(overdueToReceive),
    overdueToPay: round2(overdueToPay),
    pendingOrdersValue: round2(pendingOrdersValue),
    data: filteredRows,
  };
};

// ==========================================
// 1. GET UNIFIED LEDGER JSON (Preview Screen)
// GET /api/analytics/export/ledger-data
// ==========================================
export const getLedgerData = async (req, res) => {
  try {
    const payload = await fetchUnifiedLedger(req.user.userId, {
      startDate: req.query.startDate,
      endDate: req.query.endDate,
      filter: req.query.filter,
    });

    return res.status(200).json({ status: 'success', ...payload });
  } catch (error) {
    console.error('Ledger Data Error:', error);
    const detail = String(error?.message || '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .pop();

    return res.status(500).json({
      error:
        process.env.NODE_ENV !== 'production' && detail
          ? `Failed to load unified ledger: ${detail}`
          : 'Failed to load unified ledger.',
    });
  }
};

// ==========================================
// 2. EXPORT UNIFIED LEDGER PDF
// GET /api/analytics/export/ledger-pdf
// ==========================================
export const exportFullLedgerPDF = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { startDate, endDate, filter = 'ALL' } = req.query;

    const [user, ledger] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { name: true, businessName: true, phone: true, city: true, role: true },
      }),
      fetchUnifiedLedger(userId, { startDate, endDate, filter }),
    ]);

    const rangeTag =
      startDate && endDate ? `${startDate}_to_${endDate}` : 'AllTime';
    const filename = `DukaanSetu_Ledger_${ledger.filter}_${rangeTag}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    const doc = new PDFDocument({ margin: 40, size: 'A4', bufferPages: true });

    doc.on('error', (err) => {
      console.error('PDF Stream Error:', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to generate ledger PDF.' });
      } else {
        res.end();
      }
    });

    doc.pipe(res);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const leftX = doc.page.margins.left;

    // ── Header Banner ──
    doc.rect(leftX, 36, pageWidth, 64).fill('#0F172A');
    doc
      .fillColor('#FFFFFF')
      .font('Helvetica-Bold')
      .fontSize(18)
      .text('DUKAANSETU MASTER LEDGER', leftX + 16, 48);

    const accountTitle = [
      user?.businessName || user?.name || 'Account Holder',
      user?.phone || null,
      user?.city || null,
    ]
      .filter(Boolean)
      .join('  |  ');

    doc
      .fillColor('#CBD5E1')
      .font('Helvetica')
      .fontSize(9.5)
      .text(accountTitle, leftX + 16, 72);

    const filterLabelMap = {
      ALL: 'All Transactions',
      TO_PAY: 'Pending Payables (To Pay)',
      TO_RECEIVE: 'Pending Receivables (To Receive)',
      SETTLED: 'Settled Cash & Adjustments',
    };

    const metaY = 110;
    doc
      .fillColor('#475569')
      .font('Helvetica')
      .fontSize(9)
      .text(
        `Scope: ${filterLabelMap[ledger.filter] || ledger.filter}    |    Period: ${
          startDate && endDate ? `${startDate} to ${endDate}` : 'All Time'
        }    |    Generated: ${formatPdfDate(new Date())}`,
        leftX,
        metaY
      );

    // ── Summary Boxes (2 Rows: Working Capital + Settled Cash Flow) ──
    const drawSummaryBox = (x, y, w, h, title, value, sub, bg, border, valColor) => {
      doc.save();
      doc.roundedRect(x, y, w, h, 6).fillAndStroke(bg, border);
      doc.fillColor('#475569').font('Helvetica-Bold').fontSize(8).text(title, x + 10, y + 8);
      doc.fillColor(valColor).font('Helvetica-Bold').fontSize(13).text(value, x + 10, y + 21);
      if (sub) {
        doc.fillColor('#64748B').font('Helvetica').fontSize(7.5).text(sub, x + 10, y + 39);
      }
      doc.restore();
    };

    const halfW = (pageWidth - 10) / 2;
    const row1Y = 128;
    drawSummaryBox(
      leftX,
      row1Y,
      halfW,
      54,
      'TO RECEIVE (PENDING RECEIVABLES)',
      formatPdfMoney(ledger.totalToReceive),
      ledger.overdueToReceive > 0
        ? `Overdue: ${formatPdfMoney(ledger.overdueToReceive)}`
        : 'No overdue receivables',
      '#F0FDF4',
      '#BBF7D0',
      '#15803D'
    );
    drawSummaryBox(
      leftX + halfW + 10,
      row1Y,
      halfW,
      54,
      'TO PAY (PENDING PAYABLES)',
      formatPdfMoney(ledger.totalToPay),
      ledger.overdueToPay > 0
        ? `Overdue: ${formatPdfMoney(ledger.overdueToPay)}`
        : 'No overdue payables',
      '#FEF2F2',
      '#FECACA',
      '#DC2626'
    );

    const thirdW = (pageWidth - 16) / 3;
    const row2Y = 190;
    drawSummaryBox(
      leftX,
      row2Y,
      thirdW,
      46,
      'CASH INFLOW',
      formatPdfMoney(ledger.totalInflow),
      null,
      '#F8FAFC',
      '#E2E8F0',
      '#15803D'
    );
    drawSummaryBox(
      leftX + thirdW + 8,
      row2Y,
      thirdW,
      46,
      'CASH OUTFLOW',
      formatPdfMoney(ledger.totalOutflow),
      null,
      '#F8FAFC',
      '#E2E8F0',
      '#DC2626'
    );
    drawSummaryBox(
      leftX + (thirdW + 8) * 2,
      row2Y,
      thirdW,
      46,
      'NET CASH FLOW',
      `${ledger.balance < 0 ? '-' : ''}${formatPdfMoney(Math.abs(ledger.balance))}`,
      null,
      '#F8FAFC',
      '#E2E8F0',
      ledger.balance >= 0 ? '#15803D' : '#DC2626'
    );

    let y = 248;
    if (ledger.pendingOrdersValue > 0) {
      doc
        .fillColor('#64748B')
        .font('Helvetica-Oblique')
        .fontSize(8)
        .text(
          `Note: Undispatched / credit-held orders worth ${formatPdfMoney(
            ledger.pendingOrdersValue
          )} are listed below and excluded from billed totals until dispatch.`,
          leftX,
          y
        );
      y += 16;
    }

    // ── Transactions Table ──
    const cols = [
      { label: 'Date', x: leftX, w: 62, align: 'left' },
      { label: 'Item / Entry', x: leftX + 64, w: 126, align: 'left' },
      { label: 'Party', x: leftX + 192, w: 94, align: 'left' },
      { label: 'Status', x: leftX + 288, w: 74, align: 'left' },
      { label: 'Total', x: leftX + 364, w: 74, align: 'right' },
      { label: 'Pending', x: leftX + 440, w: 75, align: 'right' },
    ];

    const drawTableHeader = (startY) => {
      doc.rect(leftX, startY, pageWidth, 22).fill('#1E293B');
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8.5);
      for (const c of cols) {
        doc.text(c.label, c.x + 4, startY + 7, { width: c.w - 8, align: c.align });
      }
      return startY + 24;
    };

    y = drawTableHeader(y);

    if (ledger.data.length === 0) {
      doc
        .fillColor('#64748B')
        .font('Helvetica')
        .fontSize(10)
        .text('No ledger transactions found for the selected filter and date range.', leftX, y + 18, {
          align: 'center',
          width: pageWidth,
        });
    } else {
      const rowHeight = 24;
      ledger.data.forEach((row, idx) => {
        if (y + rowHeight > doc.page.height - 55) {
          doc.addPage();
          y = drawTableHeader(doc.page.margins.top);
        }

        if (idx % 2 === 1) {
          doc.rect(leftX, y, pageWidth, rowHeight).fill('#F8FAFC');
        }

        const statusText = row.isOverdue
          ? 'OVERDUE'
          : String(row.paymentStatus || '').replace(/_/g, ' ');
        const qtySuffix =
          row.qty !== null && row.qty !== undefined
            ? ` (${row.qty} ${row.unit || ''})`.trimEnd()
            : '';

        doc.fillColor('#0F172A').font('Helvetica').fontSize(8);
        doc.text(formatPdfDate(row.date), cols[0].x + 4, y + 7, {
          width: cols[0].w - 6,
          lineBreak: false,
        });
        doc.text(truncate(`${row.name}${qtySuffix}`, 28), cols[1].x + 4, y + 7, {
          width: cols[1].w - 6,
          lineBreak: false,
        });
        doc.text(truncate(row.partyName || '-', 20), cols[2].x + 4, y + 7, {
          width: cols[2].w - 6,
          lineBreak: false,
        });

        doc
          .fillColor(row.isOverdue || row.bucket === 'TO_PAY' ? '#DC2626' : '#334155')
          .font('Helvetica-Bold')
          .text(truncate(statusText, 14), cols[3].x + 4, y + 7, {
            width: cols[3].w - 6,
            lineBreak: false,
          });

        doc
          .fillColor(row.direction === 'INFLOW' ? '#15803D' : '#0F172A')
          .font('Helvetica-Bold')
          .text(formatPdfMoney(row.total), cols[4].x + 2, y + 7, {
            width: cols[4].w - 6,
            align: 'right',
            lineBreak: false,
          });

        const pendingVal = Number(row.pendingAmount || 0);
        doc
          .fillColor(pendingVal > 0 ? '#DC2626' : '#64748B')
          .font(pendingVal > 0 ? 'Helvetica-Bold' : 'Helvetica')
          .text(pendingVal > 0 ? formatPdfMoney(pendingVal) : '-', cols[5].x + 2, y + 7, {
            width: cols[5].w - 6,
            align: 'right',
            lineBreak: false,
          });

        doc
          .moveTo(leftX, y + rowHeight)
          .lineTo(leftX + pageWidth, y + rowHeight)
          .lineWidth(0.5)
          .strokeColor('#E2E8F0')
          .stroke();

        y += rowHeight;
      });
    }

    // ── Page Numbers Footer ──
    const pageRange = doc.bufferedPageRange();
    for (let i = 0; i < pageRange.count; i++) {
      doc.switchToPage(i);
      doc
        .fillColor('#94A3B8')
        .font('Helvetica')
        .fontSize(8)
        .text(
          `DukaanSetu B2B Ledger  •  Page ${i + 1} of ${pageRange.count}`,
          leftX,
          doc.page.height - 32,
          { width: pageWidth, align: 'center' }
        );
    }

    doc.end();
  } catch (error) {
    console.error('Export Ledger PDF Error:', error);
    if (!res.headersSent) {
      return res.status(500).json({ error: 'Failed to generate ledger PDF.' });
    }
  }
};