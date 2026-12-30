import prisma from '../../utils/db.js';
import { z } from 'zod';
import { ingestNewMarketData } from '../ai/marketKnowledge.js';

const VALID_UNITS = ['KG', 'QUINTAL', 'TON', 'BAG', 'CRATE', 'LITER', 'PIECE'];

const parseJsonField = (val) => {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return val; // Let Zod return a clean validation error
    }
  }
  return val;
};

const aiQualityReportSchema = z.object({
  overall_purity_score: z.coerce.number().min(0).max(100, 'Purity score must be between 0 and 100'),
  mandi_grade: z.string().trim().min(1, 'Mandi grade is required'),
  estimated_moisture: z.union([z.string(), z.number()]).transform(String).optional(),
  foreign_matter_percentage: z.coerce.number().min(0).max(100).optional(),
  damaged_broken_percentage: z.coerce.number().min(0).max(100).optional(),
  visual_observations: z.array(z.string()).optional().default([]),
  price_impact: z.string().optional(),
});

const createProductSchema = z.object({
  name: z.string().trim().min(2, 'Product name must be at least 2 characters'),
  description: z.string().trim().optional(),
  category: z.string().trim().min(2, 'Category is required'),
  mandiName: z.string().trim().optional(),
  price: z.coerce.number().positive('Price must be greater than 0'),
  unit: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => VALID_UNITS.includes(v), {
      message: `Unit must be one of: ${VALID_UNITS.join(', ')}`,
    })
    .optional()
    .default('KG'),
  stock: z.coerce.number().positive('Stock must be greater than 0'),
  estimatedShelfLifeDays: z.coerce
    .number()
    .int('Shelf life must be a whole number of days')
    .min(1, 'Shelf life must be at least 1 day')
    .max(1095, 'Shelf life cannot exceed 3 years'),
  aiQualityReport: z.preprocess(parseJsonField, aiQualityReportSchema.optional()),
});

const updateProductSchema = z.object({
  name: z.string().trim().min(2).optional(),
  description: z.string().trim().optional(),
  category: z.string().trim().min(2).optional(),
  mandiName: z.string().trim().optional(),
  price: z.coerce.number().positive('Price must be greater than 0').optional(),
  unit: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => VALID_UNITS.includes(v), {
      message: `Unit must be one of: ${VALID_UNITS.join(', ')}`,
    })
    .optional(),
  stock: z.coerce.number().min(0, 'Stock cannot be negative').optional(),
  isAvailable: z
    .preprocess((v) => (v === 'true' ? true : v === 'false' ? false : v), z.boolean())
    .optional(),
  estimatedShelfLifeDays: z.coerce.number().int().min(1).max(1095).optional(),
  aiQualityReport: z.preprocess(parseJsonField, aiQualityReportSchema.optional()),
});

const directOrderSchema = z.object({
  productId: z.string().uuid('Valid productId is required'),
  quantity: z.coerce.number().positive('Quantity must be greater than 0'),
  negotiationId: z.string().uuid().optional(),
});

const computeAvailableStock = (product) =>
  Math.max(0, Number(product.stock || 0) - Number(product.reservedStock || 0));

// ==========================================
// 1. CREATE PRODUCT (Farmers & Wholesalers)
// ==========================================
export const createProduct = async (req, res) => {
  try {
    if (req.user.role === 'RETAILER') {
      return res.status(403).json({
        error: 'Access Denied: Retailers cannot create wholesale listings.',
      });
    }

    const validatedData = createProductSchema.parse(req.body);
    const imageUrls = Array.isArray(req.files)
      ? req.files.map((file) => `/uploads/${file.filename}`)
      : [];

    if (imageUrls.length === 0) {
      return res.status(400).json({ error: 'At least one product image is required.' });
    }

    const expiryDate = new Date();
    expiryDate.setDate(expiryDate.getDate() + validatedData.estimatedShelfLifeDays);

    const newProduct = await prisma.product.create({
      data: {
        name: validatedData.name,
        description: validatedData.description || null,
        category: validatedData.category,
        mandiName: validatedData.mandiName || null,
        price: validatedData.price,
        unit: validatedData.unit,
        stock: validatedData.stock,
        reservedStock: 0,
        images: imageUrls,
        expiryDate,
        sellerId: req.user.userId,
        aiQualityReport: validatedData.aiQualityReport ?? undefined,
      },
      include: {
        seller: { select: { id: true, name: true, businessName: true, city: true, role: true } },
      },
    });

    const locationStr = newProduct.seller.city
      ? `in ${newProduct.seller.city}`
      : newProduct.mandiName
        ? `at ${newProduct.mandiName}`
        : 'in the local mandi';

    const intelligenceSentence = `SUPPLY ALERT: A new wholesale listing of ${newProduct.stock} ${newProduct.unit} of ${newProduct.name} was posted ${locationStr} at ₹${newProduct.price}/${newProduct.unit}.`;

    ingestNewMarketData(intelligenceSentence, {
      source: 'internal_listing',
      crop: newProduct.name,
    }).catch((err) => console.error('AI Ingestion skipped:', err.message));

    return res.status(201).json({
      status: 'success',
      data: { ...newProduct, availableStock: computeAvailableStock(newProduct) },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid product data', details: error.issues });
    }
    console.error('Create Product Error:', error);
    return res.status(500).json({ error: 'Failed to create product.' });
  }
};

// ==========================================
// 2. GET ALL PRODUCTS (Mandi Feed + Filters + Cursor Pagination + Market Consensus)
// ==========================================
export const getAllProducts = async (req, res) => {
  try {
    const currUserId = req.user.userId;
    const userRole = req.user.role;
    const { category, mandi, search, minPrice, maxPrice, cursor, limit = '20' } = req.query;

    const take = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));

    let targetSellerRoles = ['FARMER', 'WHOLESALER'];
    if (userRole === 'RETAILER') targetSellerRoles = ['WHOLESALER'];
    else if (userRole === 'WHOLESALER') targetSellerRoles = ['FARMER', 'WHOLESALER'];
    else if (userRole === 'FARMER') targetSellerRoles = ['FARMER'];

    const filter = {
      isAvailable: true,
      stock: { gt: 0 },
      expiryDate: { gt: new Date() },
      sellerId: { not: currUserId },
      seller: { role: { in: targetSellerRoles } },
    };

    if (category && category.toLowerCase() !== 'all') {
      filter.category = { equals: String(category).trim(), mode: 'insensitive' };
    }
    if (mandi && String(mandi).trim()) {
      filter.mandiName = { contains: String(mandi).trim(), mode: 'insensitive' };
    }
    if (search && String(search).trim()) {
      const q = String(search).trim();
      filter.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { category: { contains: q, mode: 'insensitive' } },
        { mandiName: { contains: q, mode: 'insensitive' } },
      ];
    }

    const minP = minPrice !== undefined && minPrice !== '' ? Number(minPrice) : undefined;
    const maxP = maxPrice !== undefined && maxPrice !== '' ? Number(maxPrice) : undefined;
    if (Number.isFinite(minP) || Number.isFinite(maxP)) {
      filter.price = {};
      if (Number.isFinite(minP)) filter.price.gte = minP;
      if (Number.isFinite(maxP)) filter.price.lte = maxP;
    }

    const rawProducts = await prisma.product.findMany({
      where: filter,
      include: {
        seller: {
          select: {
            id: true,
            name: true,
            businessName: true,
            city: true,
            phone: true,
            role: true,
            averageRating: true,
            totalReviews: true,
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
    });

    const hasMore = rawProducts.length > take;
    const pageItems = hasMore ? rawProducts.slice(0, take) : rawProducts;
    const nextCursor = hasMore ? pageItems[pageItems.length - 1].id : null;

    // Only surface lots that still have unreserved stock available
    const activeItems = pageItems.filter((p) => computeAvailableStock(p) > 0);

    if (activeItems.length === 0) {
      return res.status(200).json({
        status: 'success',
        results: 0,
        nextCursor,
        data: [],
      });
    }

    // Group prices by commodity to compute local mandi consensus (mode)
    const priceFrequency = {};
    for (const p of activeItems) {
      const cropKey = p.name.trim().toLowerCase();
      const price = Number(p.price);
      if (!priceFrequency[cropKey]) priceFrequency[cropKey] = {};
      priceFrequency[cropKey][price] = (priceFrequency[cropKey][price] || 0) + 1;
    }

    const majorityPrices = {};
    for (const cropKey of Object.keys(priceFrequency)) {
      let maxCount = 0;
      let majorityPrice = 0;
      for (const [priceStr, count] of Object.entries(priceFrequency[cropKey])) {
        if (count > maxCount) {
          maxCount = count;
          majorityPrice = Number(priceStr);
        }
      }
      majorityPrices[cropKey] = majorityPrice;
    }

    const enrichedProducts = activeItems.map((p) => {
      const cropKey = p.name.trim().toLowerCase();
      const majorityPrice = majorityPrices[cropKey] ?? Number(p.price);
      const difference = Number((Number(p.price) - majorityPrice).toFixed(2));
      const availableStock = computeAvailableStock(p);

      return {
        ...p,
        availableStock,
        marketAnalysis: {
          majorityPrice,
          priceDifference: difference,
          isExpensive: difference > 0,
          displayMessage:
            difference > 0
              ? `₹${difference} Above Avg`
              : difference < 0
                ? `₹${Math.abs(difference)} Below Avg`
                : 'Matches Average',
        },
      };
    });

    return res.status(200).json({
      status: 'success',
      results: enrichedProducts.length,
      nextCursor,
      data: enrichedProducts,
    });
  } catch (error) {
    console.error('Get Products Error:', error);
    return res.status(500).json({ error: 'Failed to fetch products.' });
  }
};

// ==========================================
// 2B. GET MY LISTED PRODUCTS (Sellers Only)
// ==========================================
export const getMyProducts = async (req, res) => {
  try {
    if (req.user.role === 'RETAILER') {
      return res.status(403).json({ error: 'Retailers do not have wholesale listings.' });
    }

    const products = await prisma.product.findMany({
      where: { sellerId: req.user.userId },
      orderBy: { updatedAt: 'desc' },
    });

    const data = products.map((p) => ({
      ...p,
      availableStock: computeAvailableStock(p),
    }));

    return res.status(200).json({ status: 'success', results: data.length, data });
  } catch (error) {
    console.error('Get My Products Error:', error);
    return res.status(500).json({ error: 'Failed to fetch your listings.' });
  }
};

// ==========================================
// 3. UPDATE PRODUCT (Owner Only + Reserved Stock Guard)
// ==========================================
export const updateProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const product = await prisma.product.findUnique({ where: { id } });

    if (!product) return res.status(404).json({ error: 'Product not found.' });
    if (product.sellerId !== req.user.userId) {
      return res.status(403).json({ error: 'Unauthorized to edit this listing.' });
    }

    const parsed = updateProductSchema.parse(req.body);

    if (parsed.stock !== undefined && parsed.stock < product.reservedStock) {
      return res.status(409).json({
        error: `Cannot reduce stock below currently reserved quantity (${product.reservedStock} ${product.unit}).`,
      });
    }

    const { estimatedShelfLifeDays, ...updateData } = parsed;
    if (estimatedShelfLifeDays !== undefined) {
      const nextExpiry = new Date();
      nextExpiry.setDate(nextExpiry.getDate() + estimatedShelfLifeDays);
      updateData.expiryDate = nextExpiry;
    }

    if (Array.isArray(req.files) && req.files.length > 0) {
      updateData.images = req.files.map((file) => `/uploads/${file.filename}`);
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({ error: 'No valid fields provided for update.' });
    }

    const updatedProduct = await prisma.product.update({
      where: { id },
      data: updateData,
    });

    return res.status(200).json({
      status: 'success',
      data: { ...updatedProduct, availableStock: computeAvailableStock(updatedProduct) },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid input data', details: error.issues });
    }
    console.error('Update Product Error:', error);
    return res.status(500).json({ error: 'Failed to update product.' });
  }
};

// ==========================================
// 4. DELETE OR ARCHIVE PRODUCT (Owner Only + Safe FK Handling)
// ==========================================
export const deleteProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const product = await prisma.product.findUnique({
      where: { id },
      include: {
        _count: { select: { shipment: true, negotiations: true } },
      },
    });

    if (!product) return res.status(404).json({ error: 'Product not found.' });
    if (product.sellerId !== req.user.userId) {
      return res.status(403).json({ error: 'Unauthorized to delete this listing.' });
    }

    if (product.reservedStock > 0) {
      return res.status(409).json({
        error: `Cannot delete listing while ${product.reservedStock} ${product.unit} is reserved for locked deals.`,
      });
    }

    // Preserve referential integrity if shipments or negotiation history already reference this product
    if (product._count.shipment > 0 || product._count.negotiations > 0) {
      await prisma.product.update({
        where: { id },
        data: { isAvailable: false, stock: 0 },
      });
      return res.status(200).json({
        status: 'success',
        archived: true,
        message: 'Listing has trade history, so it was delisted/archived instead of permanently deleted.',
      });
    }

    await prisma.product.delete({ where: { id } });
    return res.status(200).json({ status: 'success', archived: false, message: 'Product deleted.' });
  } catch (error) {
    console.error('Delete Product Error:', error);
    return res.status(500).json({ error: 'Failed to delete product.' });
  }
};

// ==========================================
// 5. PLACE DIRECT B2B ORDER (Creates PENDING Shipment -> Seller Runs Credit-Gated Dispatch)
// ==========================================
export const purchaseProduct = async (req, res) => {
  try {
    const buyerId = req.user.userId;
    const buyerRole = req.user.role;

    if (buyerRole === 'FARMER') {
      return res.status(403).json({ error: 'Farmers operate strictly on the supply side.' });
    }

    const { productId, quantity, negotiationId } = directOrderSchema.parse(req.body);

    const result = await prisma.$transaction(async (tx) => {
      // Lock product row to prevent concurrent overselling against reservedStock
      const lockedRows = await tx.$queryRaw`
        SELECT id, "sellerId", name, price, stock, "reservedStock", "isAvailable", "expiryDate", "aiQualityReport"
        FROM "Product"
        WHERE id = ${productId}
        FOR UPDATE
      `;
      const product = lockedRows[0];

      if (!product || !product.isAvailable) {
        return { status: 404, body: { error: 'Product not found or unavailable.' } };
      }
      if (new Date(product.expiryDate) <= new Date()) {
        return { status: 409, body: { error: 'This lot has expired and cannot be ordered.' } };
      }
      if (product.sellerId === buyerId) {
        return { status: 400, body: { error: 'You cannot order your own product.' } };
      }

      const seller = await tx.user.findUnique({
        where: { id: product.sellerId },
        select: { role: true },
      });

      if (buyerRole === 'RETAILER' && seller?.role === 'FARMER') {
        return { status: 403, body: { error: 'Retailers must procure through Wholesalers.' } };
      }

      let finalUnitPrice = Number(product.price);
      let finalQuantity = quantity;

      if (negotiationId) {
        const negotiation = await tx.negotiation.findUnique({
          where: { id: negotiationId },
          include: {
            offers: { where: { status: 'ACCEPTED' }, orderBy: { createdAt: 'desc' }, take: 1 },
            shipments: true,
          },
        });

        if (!negotiation) {
          return { status: 404, body: { error: 'Negotiation not found.' } };
        }
        if (negotiation.buyerId !== buyerId || negotiation.productId !== productId) {
          return { status: 403, body: { error: 'Unauthorized negotiation reference.' } };
        }
        if (negotiation.status !== 'ACCEPTED') {
          return { status: 409, body: { error: 'Deal must be ACCEPTED before creating an order.' } };
        }
        if (negotiation.shipments) {
          return {
            status: 409,
            body: {
              error: 'Shipment already exists for this negotiated deal.',
              shipmentId: negotiation.shipments.id,
            },
          };
        }

        const acceptedOffer = negotiation.offers[0];
        if (!acceptedOffer) {
          return { status: 400, body: { error: 'No accepted offer found on this negotiation.' } };
        }

        finalUnitPrice = Number(acceptedOffer.price);
        finalQuantity = acceptedOffer.quantity ?? quantity;
      } else {
        // Direct Buy: check free (unreserved) stock; physical stock is deducted on seller dispatch
        const freeStock = Number(product.stock) - Number(product.reservedStock);
        if (freeStock < finalQuantity) {
          return {
            status: 409,
            body: { error: `Insufficient available stock. Only ${freeStock} left.` },
          };
        }
      }

      const agreedPricePaise = Math.round(finalUnitPrice * finalQuantity * 100);

      // Create PENDING shipment bridged to B2B Khata (seller runs credit check on dispatch)
      const shipment = await tx.shipment.create({
        data: {
          productId,
          negotiationId: negotiationId || null,
          buyerId,
          sellerId: product.sellerId,
          quantity: finalQuantity,
          transportCost: 0,
          agreedPricePaise,
          dispatchedWeightKg: finalQuantity,
          qualityCertSnapshot: product.aiQualityReport ?? null,
          status: 'PENDING',
        },
        include: {
          product: { select: { id: true, name: true, unit: true } },
          seller: { select: { id: true, name: true, businessName: true } },
        },
      });

      return {
        status: 201,
        body: {
          status: 'success',
          message: 'Order placed! Waiting for seller to run Khata credit check and dispatch.',
          data: shipment,
        },
      };
    });

    return res.status(result.status).json(result.body);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid order payload', details: error.issues });
    }
    console.error('Purchase Order Error:', error);
    return res.status(500).json({ error: 'Failed to place order.' });
  }
};