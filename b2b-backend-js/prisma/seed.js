import 'dotenv/config';
import bcrypt from 'bcryptjs';
// Adjust to '../utils/db.js' if your utils folder is at project root instead of inside src/
import prisma from '../utils/db.js';

const MS_PER_DAY = 1000 * 60 * 60 * 24;
const daysFromNow = (days) => new Date(Date.now() + days * MS_PER_DAY);

const SAMPLE_WHEAT_CERT = {
  commodity: 'Sharbati Wheat',
  grade: 'FAQ Grade A',
  purityPercent: 98.4,
  moistureEstimatePercent: 11.2,
  damagedKernelsPercent: 1.1,
  foreignMatterPercent: 0.5,
  observations: 'Uniform golden kernels, low moisture, minimal broken grain.',
  suggestedPriceImpactPercent: 0,
  inspectedAt: new Date().toISOString(),
};

const SAMPLE_BASMATI_CERT = {
  commodity: '1121 Basmati Paddy',
  grade: 'FAQ Grade A+',
  purityPercent: 99.0,
  moistureEstimatePercent: 12.0,
  damagedKernelsPercent: 0.7,
  foreignMatterPercent: 0.3,
  observations: 'Long slender grain, clean lot suitable for milling.',
  suggestedPriceImpactPercent: 2,
  inspectedAt: new Date().toISOString(),
};

const SAMPLE_MUSTARD_CERT = {
  commodity: 'Yellow Mustard Seed',
  grade: 'FAQ Standard',
  purityPercent: 97.5,
  moistureEstimatePercent: 8.4,
  damagedKernelsPercent: 1.5,
  foreignMatterPercent: 1.0,
  observations: 'Dry seed batch, slight dust content within APMC limits.',
  suggestedPriceImpactPercent: -1,
  inspectedAt: new Date().toISOString(),
};

async function clearDatabase() {
  // Ordered to satisfy all foreign key constraints cleanly
  await prisma.deliveryAdjustment.deleteMany();
  await prisma.creditOverrideLog.deleteMany();
  await prisma.ledgerEntry.deleteMany();
  await prisma.invoice.deleteMany();
  await prisma.creditAccount.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.sale.deleteMany();
  await prisma.purchase.deleteMany();
  await prisma.inventory.deleteMany();
  await prisma.shipment.deleteMany();
  await prisma.offer.deleteMany();
  await prisma.negotiation.deleteMany();
  await prisma.chatMessage.deleteMany();
  await prisma.chatRoom.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.review.deleteMany();
  await prisma.buyerDemand.deleteMany();
  await prisma.property.deleteMany();
  await prisma.product.deleteMany();
  await prisma.user.deleteMany();
}

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run destructive seed script in production.');
  }

  console.log('Clearing existing development data...');
  await clearDatabase();

  const passwordHash = await bcrypt.hash('Password@123', 10);

  // ─── 1. USERS (1 Wholesaler, 3 Retailers with distinct risk profiles, 1 Farmer) ───
  const wholesaler = await prisma.user.create({
    data: {
      name: 'Rajesh Aggarwal',
      phone: '+919810000001',
      password: passwordHash,
      role: 'WHOLESALER',
      city: 'Karnal',
      businessName: 'Aggarwal Grain Traders',
      businessType: 'wholesaler',
      address: 'Shop 42, New Anaj Mandi, Karnal, Haryana',
    },
  });

  const retailerClean = await prisma.user.create({
    data: {
      name: 'Ramesh Verma',
      phone: '+919810000002',
      password: passwordHash,
      role: 'RETAILER',
      city: 'Panipat',
      businessName: 'Ramesh Kirana Store',
      businessType: 'kirana',
      address: 'Main Bazaar, Model Town, Panipat',
    },
  });

  const retailerNearLimit = await prisma.user.create({
    data: {
      name: 'Suresh Sharma',
      phone: '+919810000003',
      password: passwordHash,
      role: 'RETAILER',
      city: 'Sonipat',
      businessName: 'Sharma Provision Store',
      businessType: 'kirana',
      address: 'Gohana Road, Sonipat',
    },
  });

  const retailerOverdue = await prisma.user.create({
    data: {
      name: 'Vikram Gupta',
      phone: '+919810000004',
      password: passwordHash,
      role: 'RETAILER',
      city: 'Rohtak',
      businessName: 'Gupta Supermart',
      businessType: 'kirana',
      address: 'Delhi Road, Rohtak',
    },
  });

  const farmer = await prisma.user.create({
    data: {
      name: 'Harpreet Singh',
      phone: '+919810000005',
      password: passwordHash,
      role: 'FARMER',
      city: 'Ferozepur',
      businessName: 'Singh Agro Farms',
      businessType: 'other',
      address: 'Village Khai Pheme Ke, Ferozepur, Punjab',
    },
  });

  // ─── 2. PRODUCTS (Certified grain lots + 1 scarce lot for concurrency testing) ───
  const wheatLot = await prisma.product.create({
    data: {
      sellerId: wholesaler.id,
      name: 'Sharbati Wheat (Grade A)',
      description: 'Cleaned MP Sharbati wheat, 50kg PP bags.',
      category: 'Grains',
      mandiName: 'Karnal Anaj Mandi',
      price: 26, // ₹26/kg
      unit: 'KG',
      stock: 5000,
      reservedStock: 1000, // Reserved for Sharma's pending shipment below
      images: [],
      aiQualityReport: SAMPLE_WHEAT_CERT,
      expiryDate: daysFromNow(180),
    },
  });

  const basmatiLot = await prisma.product.create({
    data: {
      sellerId: wholesaler.id,
      name: '1121 Basmati Paddy',
      description: 'Extra-long grain 1121 Basmati lot, direct from Karnal.',
      category: 'Grains',
      mandiName: 'Karnal Anaj Mandi',
      price: 42, // ₹42/kg
      unit: 'KG',
      stock: 3000,
      reservedStock: 500, // Reserved for Gupta's pending shipment below
      images: [],
      aiQualityReport: SAMPLE_BASMATI_CERT,
      expiryDate: daysFromNow(240),
    },
  });

  const mustardScarceLot = await prisma.product.create({
    data: {
      sellerId: wholesaler.id,
      name: 'Yellow Mustard Seed (Limited 100kg Lot)',
      description: 'Scarce lot sized at 100kg to test concurrent stock reservation locks.',
      category: 'Oilseeds',
      mandiName: 'Karnal Anaj Mandi',
      price: 58, // ₹58/kg
      unit: 'KG',
      stock: 100,
      reservedStock: 0,
      images: [],
      aiQualityReport: SAMPLE_MUSTARD_CERT,
      expiryDate: daysFromNow(150),
    },
  });

  // ─── 3. CREDIT ACCOUNTS + INVOICES + APPEND-ONLY LEDGER ENTRIES ───
  // Account A: Ramesh Kirana — Healthy (Limit ₹2,00,000, Balance ₹40,000, 0 overdue)
  const accClean = await prisma.creditAccount.create({
    data: {
      wholesalerId: wholesaler.id,
      retailerId: retailerClean.id,
      creditLimitPaise: 20_000_000, // ₹2,00,000
      creditTermDays: 15,
      maxOverdueDays: 30,
      autoHoldEnabled: true,
      cachedBalancePaise: 4_000_000, // ₹40,000 (₹25k OPEN + ₹15k PROVISIONAL)
    },
  });

  const invCleanCurrent = await prisma.invoice.create({
    data: {
      creditAccountId: accClean.id,
      totalPaise: 2_500_000, // ₹25,000
      paidPaise: 0,
      dueDate: daysFromNow(10), // Current bucket
      status: 'OPEN',
    },
  });

  await prisma.ledgerEntry.create({
    data: {
      creditAccountId: accClean.id,
      invoiceId: invCleanCurrent.id,
      recordedById: wholesaler.id,
      type: 'DEBIT_INVOICE',
      amountPaise: 2_500_000,
      idempotencyKey: 'seed:debit:clean:1',
      note: 'Previous wheat lot delivery (within credit term)',
    },
  });

  // Active IN_TRANSIT shipment for Ramesh Kirana -> ready for Weighbridge Cut + Mark Delivered demo
  const shipmentInTransit = await prisma.shipment.create({
    data: {
      productId: wheatLot.id,
      quantity: 600,
      buyerId: retailerClean.id,
      sellerId: wholesaler.id,
      driverName: 'Manoj Yadav',
      driverPhone: '+919811112222',
      vehicleNumber: 'HR-05-AB-4412',
      transportCost: 0,
      status: 'IN_TRANSIT',
      agreedPricePaise: 1_500_000, // ₹15,000 (600kg @ ₹25)
      dispatchedWeightKg: 600,
      qualityCertSnapshot: SAMPLE_WHEAT_CERT,
    },
  });

  const invCleanProvisional = await prisma.invoice.create({
    data: {
      creditAccountId: accClean.id,
      shipmentId: shipmentInTransit.id,
      totalPaise: 1_500_000, // ₹15,000
      paidPaise: 0,
      dueDate: daysFromNow(15),
      status: 'PROVISIONAL',
    },
  });

  await prisma.ledgerEntry.create({
    data: {
      creditAccountId: accClean.id,
      invoiceId: invCleanProvisional.id,
      recordedById: wholesaler.id,
      type: 'DEBIT_INVOICE',
      amountPaise: 1_500_000,
      idempotencyKey: `dispatch:${shipmentInTransit.id}`,
      note: 'Provisional dispatch debit (600kg Sharbati Wheat)',
    },
  });

  // Account B: Sharma Provision — Near Credit Limit (Limit ₹1,00,000, Balance ₹90,000)
  // Ideal for testing BOTH: (1) Credit-Limit Hold on ₹25k dispatch & (2) FIFO partial payment across 2 invoices
  const accNearLimit = await prisma.creditAccount.create({
    data: {
      wholesalerId: wholesaler.id,
      retailerId: retailerNearLimit.id,
      creditLimitPaise: 10_000_000, // ₹1,00,000
      creditTermDays: 15,
      maxOverdueDays: 30,
      autoHoldEnabled: true,
      cachedBalancePaise: 9_000_000, // ₹90,000 (₹50k + ₹40k unpaid)
    },
  });

  const invSharmaOldest = await prisma.invoice.create({
    data: {
      creditAccountId: accNearLimit.id,
      totalPaise: 5_000_000, // ₹50,000
      paidPaise: 0,
      dueDate: daysFromNow(-20), // 16-30d overdue bucket (still <= 30d maxOverdueDays)
      status: 'OPEN',
    },
  });

  const invSharmaPartial = await prisma.invoice.create({
    data: {
      creditAccountId: accNearLimit.id,
      totalPaise: 6_000_000, // ₹60,000
      paidPaise: 2_000_000, // ₹20,000 paid -> ₹40,000 unpaid
      dueDate: daysFromNow(-8), // 1-15d overdue bucket
      status: 'PARTIALLY_PAID',
    },
  });

  await prisma.ledgerEntry.createMany({
    data: [
      {
        creditAccountId: accNearLimit.id,
        invoiceId: invSharmaOldest.id,
        recordedById: wholesaler.id,
        type: 'DEBIT_INVOICE',
        amountPaise: 5_000_000,
        idempotencyKey: 'seed:debit:sharma:1',
        note: 'Invoice #1 - 2,000kg Wheat lot',
      },
      {
        creditAccountId: accNearLimit.id,
        invoiceId: invSharmaPartial.id,
        recordedById: wholesaler.id,
        type: 'DEBIT_INVOICE',
        amountPaise: 6_000_000,
        idempotencyKey: 'seed:debit:sharma:2',
        note: 'Invoice #2 - Basmati lot',
      },
      {
        creditAccountId: accNearLimit.id,
        invoiceId: invSharmaPartial.id,
        recordedById: wholesaler.id,
        type: 'CREDIT_MANUAL_PAYMENT',
        amountPaise: 2_000_000,
        paymentMode: 'UPI_MANUAL',
        referenceNo: 'UTR432198765001',
        idempotencyKey: 'seed:credit:sharma:1:0',
        note: 'Partial UPI received on account',
      },
    ],
  });

  // Account C: Gupta Supermart — Overdue Defaulter (Limit ₹3,00,000, Balance ₹95,000, 48d past due)
  // Ideal for testing Overdue-Days Hold even when well below credit limit
  const accOverdue = await prisma.creditAccount.create({
    data: {
      wholesalerId: wholesaler.id,
      retailerId: retailerOverdue.id,
      creditLimitPaise: 30_000_000, // ₹3,00,000
      creditTermDays: 15,
      maxOverdueDays: 30,
      autoHoldEnabled: true,
      cachedBalancePaise: 9_500_000, // ₹95,000
    },
  });

  const invGupta48d = await prisma.invoice.create({
    data: {
      creditAccountId: accOverdue.id,
      totalPaise: 6_000_000, // ₹60,000
      paidPaise: 0,
      dueDate: daysFromNow(-48), // 45+ days overdue bucket -> triggers CREDIT_HOLD!
      status: 'OPEN',
    },
  });

  const invGupta35d = await prisma.invoice.create({
    data: {
      creditAccountId: accOverdue.id,
      totalPaise: 3_500_000, // ₹35,000
      paidPaise: 0,
      dueDate: daysFromNow(-35), // 31-45 days overdue bucket
      status: 'OPEN',
    },
  });

  await prisma.ledgerEntry.createMany({
    data: [
      {
        creditAccountId: accOverdue.id,
        invoiceId: invGupta48d.id,
        recordedById: wholesaler.id,
        type: 'DEBIT_INVOICE',
        amountPaise: 6_000_000,
        idempotencyKey: 'seed:debit:gupta:1',
        note: 'Overdue Basmati delivery (48d past due)',
      },
      {
        creditAccountId: accOverdue.id,
        invoiceId: invGupta35d.id,
        recordedById: wholesaler.id,
        type: 'DEBIT_INVOICE',
        amountPaise: 3_500_000,
        idempotencyKey: 'seed:debit:gupta:2',
        note: 'Overdue Wheat delivery (35d past due)',
      },
    ],
  });

  // ─── 4. ACCEPTED NEGOTIATIONS + PENDING SHIPMENTS FOR CREDIT-HOLD DEMOS ───
  // 4A. Sharma Provision PENDING shipment (₹25,000 -> pushes ₹90k to ₹1.15L > ₹1L limit)
  const negSharmaAccepted = await prisma.negotiation.create({
    data: {
      buyerId: retailerNearLimit.id,
      sellerId: wholesaler.id,
      productId: wheatLot.id,
      status: 'ACCEPTED',
      offers: {
        create: {
          senderId: retailerNearLimit.id,
          price: 25,
          quantity: 1000,
          message: '1000kg wheat at ₹25/kg',
          status: 'ACCEPTED',
        },
      },
    },
  });

  const shipmentLimitHoldTest = await prisma.shipment.create({
    data: {
      productId: wheatLot.id,
      negotiationId: negSharmaAccepted.id,
      buyerId: retailerNearLimit.id,
      sellerId: wholesaler.id,
      quantity: 1000,
      transportCost: 0,
      agreedPricePaise: 2_500_000, // ₹25,000
      dispatchedWeightKg: 1000,
      qualityCertSnapshot: SAMPLE_WHEAT_CERT,
      driverName: 'Sandeep Kumar',
      driverPhone: '+919822223333',
      vehicleNumber: 'HR-10-CD-7789',
      status: 'PENDING',
    },
  });

  // 4B. Gupta Supermart PENDING shipment (₹20,000 -> under ₹3L limit, but 48d overdue > 30d)
  const negGuptaAccepted = await prisma.negotiation.create({
    data: {
      buyerId: retailerOverdue.id,
      sellerId: wholesaler.id,
      productId: basmatiLot.id,
      status: 'ACCEPTED',
      offers: {
        create: {
          senderId: retailerOverdue.id,
          price: 40,
          quantity: 500,
          message: '500kg Basmati at ₹40/kg',
          status: 'ACCEPTED',
        },
      },
    },
  });

  const shipmentOverdueHoldTest = await prisma.shipment.create({
    data: {
      productId: basmatiLot.id,
      negotiationId: negGuptaAccepted.id,
      buyerId: retailerOverdue.id,
      sellerId: wholesaler.id,
      quantity: 500,
      transportCost: 0,
      agreedPricePaise: 2_000_000, // ₹20,000
      dispatchedWeightKg: 500,
      qualityCertSnapshot: SAMPLE_BASMATI_CERT,
      driverName: 'Deepak Malik',
      driverPhone: '+919833334444',
      vehicleNumber: 'HR-12-EF-9012',
      status: 'PENDING',
    },
  });

  // ─── 5. COMPETING ACTIVE NEGOTIATIONS FOR CONCURRENCY / STOCK-LOCK TEST ───
  // Both request 80kg out of a 100kg Mustard lot. Only ONE can be ACCEPTED!
  const negConcurrencyA = await prisma.negotiation.create({
    data: {
      buyerId: retailerClean.id,
      sellerId: wholesaler.id,
      productId: mustardScarceLot.id,
      status: 'ACTIVE',
      offers: {
        create: {
          senderId: retailerClean.id,
          price: 57,
          quantity: 80,
          message: 'Need 80kg yellow mustard today.',
          status: 'PENDING',
        },
      },
    },
  });

  const negConcurrencyB = await prisma.negotiation.create({
    data: {
      buyerId: retailerNearLimit.id,
      sellerId: wholesaler.id,
      productId: mustardScarceLot.id,
      status: 'ACTIVE',
      offers: {
        create: {
          senderId: retailerNearLimit.id,
          price: 58,
          quantity: 80,
          message: 'Will take 80kg at full rate ₹58/kg.',
          status: 'PENDING',
        },
      },
    },
  });

  // ─── 6. LEGACY SHOP INVENTORY + WALK-IN SALE (Keeps existing Khata UI populated) ───
  const invItem = await prisma.inventory.create({
    data: {
      userId: wholesaler.id,
      name: 'Desi Chana 50kg Sack',
      category: 'Pulses',
      buyPrice: 2800,
      quantity: 40,
      unit: 'BAG',
    },
  });

  await prisma.sale.create({
    data: {
      inventoryId: invItem.id,
      sellPrice: 3100,
      quantity: 5,
      profit: 1500,
      buyerName: 'Local Walk-in Trader',
      buyerPhone: '+919899990000',
      paymentStatus: 'PARTIAL',
      amountPaid: 10000,
      amountDue: 5500,
    },
  });

  console.log('\nSeed completed successfully!\n');
  console.log('=== LOGIN CREDENTIALS (Password: Password@123) ===');
  console.table([
    { Role: 'WHOLESALER', Name: wholesaler.name, Phone: wholesaler.phone, ID: wholesaler.id },
    { Role: 'RETAILER (Clean)', Name: retailerClean.name, Phone: retailerClean.phone, ID: retailerClean.id },
    { Role: 'RETAILER (Near Limit)', Name: retailerNearLimit.name, Phone: retailerNearLimit.phone, ID: retailerNearLimit.id },
    { Role: 'RETAILER (Overdue 48d)', Name: retailerOverdue.name, Phone: retailerOverdue.phone, ID: retailerOverdue.id },
    { Role: 'FARMER', Name: farmer.name, Phone: farmer.phone, ID: farmer.id },
  ]);

  console.log('=== DEMO ENTITY IDS ===');
  console.table([
    { Scenario: '1. Dispatch -> CREDIT_HOLD (Exceeds ₹1L limit)', Key: 'shipmentId', ID: shipmentLimitHoldTest.id },
    { Scenario: '2. Dispatch -> CREDIT_HOLD (48d overdue > 30d)', Key: 'shipmentId', ID: shipmentOverdueHoldTest.id },
    { Scenario: '3. Weighbridge Cut & Mark Delivered (IN_TRANSIT)', Key: 'shipmentId', ID: shipmentInTransit.id },
    { Scenario: '4. FIFO Partial Payment (Pay ₹65k across 2 bills)', Key: 'retailerId', ID: retailerNearLimit.id },
    { Scenario: '5. Party Ledger Statement (Sharma)', Key: 'accountId', ID: accNearLimit.id },
    { Scenario: '6A. Concurrency Stock Lock (80kg of 100kg)', Key: 'negotiationId', ID: negConcurrencyA.id },
    { Scenario: '6B. Concurrency Stock Lock (80kg of 100kg)', Key: 'negotiationId', ID: negConcurrencyB.id },
  ]);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });