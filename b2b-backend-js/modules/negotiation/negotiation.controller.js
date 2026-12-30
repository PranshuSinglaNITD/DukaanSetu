import crypto from 'crypto';
import prisma from '../../utils/db.js';
import redisClient from '../../utils/redis.js';

const RELEASE_LOCK_LUA = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
  else
    return 0
  end
`;

const acquireRedisLock = async (key, ttlMs = 5000) => {
  const token = crypto.randomUUID();
  try {
    const acquired = await redisClient.set(key, token, { NX: true, PX: ttlMs });
    return acquired === 'OK' ? token : null;
  } catch (err) {
    console.warn('Redis lock unavailable, falling back to DB lock:', err.message);
    return 'DB_ONLY_FALLBACK';
  }
};

const releaseRedisLock = async (key, token) => {
  if (!token || token === 'DB_ONLY_FALLBACK') return;
  try {
    await redisClient.eval(RELEASE_LOCK_LUA, {
      keys: [key],
      arguments: [token],
    });
  } catch (err) {
    console.warn('Redis lock release failed:', err.message);
  }
};

const invalidateNegotiationCaches = async (negotiationId, buyerId, sellerId) => {
  const keysToDelete = [
    `negotiation:inbox:${buyerId}`,
    `negotiation:inbox:${sellerId}`,
  ];
  if (negotiationId) keysToDelete.push(`negotiation:room:${negotiationId}`);

  try {
    await redisClient.del(keysToDelete);
  } catch (err) {
    console.warn('Redis cache invalidation skipped:', err.message);
  }
};

// ==========================================
// 1. Start a New Negotiation
// ==========================================
export const startNegotiation = async (req, res) => {
  try {
    const { sellerId, productId, offerPrice, quantity = 1, message } = req.body;
    const buyerId = req.user.userId;

    const priceNum = Number(offerPrice);
    const qtyNum = Number(quantity);

    if (!sellerId || !productId) {
      return res.status(400).json({ error: 'sellerId and productId are required.' });
    }
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      return res.status(400).json({ error: 'offerPrice must be a positive number.' });
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      return res.status(400).json({ error: 'quantity must be a positive number.' });
    }
    if (sellerId === buyerId) {
      return res.status(400).json({ error: 'You cannot negotiate with yourself.' });
    }

    const product = await prisma.product.findUnique({
      where: { id: productId },
      select: { id: true, sellerId: true, stock: true, reservedStock: true, isAvailable: true },
    });

    if (!product || !product.isAvailable) {
      return res.status(404).json({ error: 'Product not found or unavailable.' });
    }
    if (product.sellerId !== sellerId) {
      return res.status(400).json({ error: 'Product does not belong to the specified seller.' });
    }
    if (product.stock - product.reservedStock < qtyNum) {
      return res.status(409).json({
        error: `Insufficient available stock. Only ${product.stock - product.reservedStock} left.`,
      });
    }

    const existingNegotiation = await prisma.negotiation.findFirst({
      where: { buyerId, sellerId, productId, status: 'ACTIVE' },
      select: { id: true },
    });

    if (existingNegotiation) {
      return res.status(409).json({
        error: 'An active negotiation already exists.',
        negotiationId: existingNegotiation.id,
      });
    }

    const negotiation = await prisma.negotiation.create({
      data: {
        buyerId,
        sellerId,
        productId,
        offers: {
          create: {
            senderId: buyerId,
            price: priceNum,
            quantity: qtyNum,
            message: message?.trim() || null,
          },
        },
      },
      include: { offers: true },
    });

    await invalidateNegotiationCaches(null, buyerId, sellerId);

    return res.status(201).json({ status: 'success', data: negotiation });
  } catch (error) {
    console.error('Start Negotiation Error:', error);
    return res.status(500).json({ error: 'Failed to start negotiation.' });
  }
};

// ==========================================
// 2. Send a Counter-Offer
// ==========================================
export const sendOffer = async (req, res) => {
  try {
    const { negotiationId, price, quantity, message } = req.body;
    const senderId = req.user.userId;

    const priceNum = Number(price);
    if (!negotiationId || !Number.isFinite(priceNum) || priceNum <= 0) {
      return res.status(400).json({ error: 'Valid negotiationId and positive price are required.' });
    }

    const negotiation = await prisma.negotiation.findUnique({
      where: { id: negotiationId },
      include: { offers: { orderBy: { createdAt: 'desc' }, take: 1 } },
    });

    if (!negotiation) return res.status(404).json({ error: 'Negotiation not found.' });
    if (negotiation.status !== 'ACTIVE') return res.status(400).json({ error: 'This negotiation is closed.' });
    if (negotiation.buyerId !== senderId && negotiation.sellerId !== senderId) {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const resolvedQty =
      quantity !== undefined ? Number(quantity) : (negotiation.offers[0]?.quantity ?? 1);
    if (!Number.isFinite(resolvedQty) || resolvedQty <= 0) {
      return res.status(400).json({ error: 'quantity must be a positive number.' });
    }

    const [newOffer] = await prisma.$transaction([
      prisma.offer.create({
        data: {
          negotiationId,
          senderId,
          price: priceNum,
          quantity: resolvedQty,
          message: message?.trim() || null,
        },
      }),
      prisma.negotiation.update({
        where: { id: negotiationId },
        data: { updatedAt: new Date() },
      }),
    ]);

    await invalidateNegotiationCaches(negotiationId, negotiation.buyerId, negotiation.sellerId);

    return res.status(201).json({ status: 'success', data: newOffer });
  } catch (error) {
    console.error('Send Offer Error:', error);
    return res.status(500).json({ error: 'Failed to send offer.' });
  }
};

// ==========================================
// 3. Get User's Negotiations (Cache Aside)
// ==========================================
export const getMyNegotiations = async (req, res) => {
  try {
    const userId = req.user.userId;
    const INBOX_CACHE_KEY = `negotiation:inbox:${userId}`;

    try {
      const cachedInbox = await redisClient.get(INBOX_CACHE_KEY);
      if (cachedInbox) return res.status(200).json(JSON.parse(cachedInbox));
    } catch (err) {
      console.warn('Redis read fallback (inbox):', err.message);
    }

    const negotiations = await prisma.negotiation.findMany({
      where: { OR: [{ buyerId: userId }, { sellerId: userId }] },
      include: {
        buyer: { select: { id: true, name: true, businessName: true } },
        seller: { select: { id: true, name: true, businessName: true } },
        product: { select: { id: true, name: true, price: true, unit: true, stock: true, reservedStock: true } },
        offers: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const responsePayload = { status: 'success', data: negotiations };

    try {
      await redisClient.setEx(INBOX_CACHE_KEY, 300, JSON.stringify(responsePayload));
    } catch (err) {
      console.warn('Redis write skipped (inbox):', err.message);
    }

    return res.status(200).json(responsePayload);
  } catch (error) {
    console.error('Get Negotiations Error:', error);
    return res.status(500).json({ error: 'Failed to fetch negotiations.' });
  }
};

// ==========================================
// 4. Resolve Negotiation (Redis Lock + Atomic Stock Reservation)
// ==========================================
export const resolveNegotiation = async (req, res) => {
  const { negotiationId, action } = req.body;
  const userId = req.user.userId;

  if (!negotiationId || !['ACCEPTED', 'REJECTED'].includes(action)) {
    return res.status(400).json({ error: 'Valid negotiationId and action (ACCEPTED or REJECTED) are required.' });
  }

  const lockKey = `lock:negotiation:${negotiationId}`;
  const lockToken = await acquireRedisLock(lockKey, 5000);
  if (!lockToken) {
    return res.status(409).json({ error: 'Negotiation update already in progress. Please retry.' });
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const negotiation = await tx.negotiation.findUnique({
        where: { id: negotiationId },
        include: { offers: { orderBy: { createdAt: 'desc' }, take: 1 } },
      });

      if (!negotiation) return { status: 404, body: { error: 'Negotiation not found.' } };
      if (negotiation.buyerId !== userId && negotiation.sellerId !== userId) {
        return { status: 403, body: { error: 'Unauthorized.' } };
      }
      if (negotiation.status !== 'ACTIVE') {
        return { status: 409, body: { error: `Negotiation already ${negotiation.status}.` } };
      }

      if (action === 'REJECTED') {
        const updated = await tx.negotiation.update({
          where: { id: negotiationId },
          data: { status: 'REJECTED' },
        });
        return {
          status: 200,
          negotiation,
          body: { status: 'success', message: 'Negotiation rejected.', data: updated },
        };
      }

      const winningOffer = negotiation.offers[0];
      if (!winningOffer) {
        return { status: 400, body: { error: 'No offer exists to accept.' } };
      }
      // Prevent self-acceptance exploit
      if (winningOffer.senderId === userId) {
        return { status: 403, body: { error: 'You cannot accept your own offer. Wait for the counterparty.' } };
      }

      const dealQty = winningOffer.quantity ?? 1;

      if (negotiation.productId) {
        // Row-level lock prevents two different buyers from overselling the same product simultaneously
        const rows = await tx.$queryRaw`
          SELECT id, stock, "reservedStock", "isAvailable"
          FROM "Product"
          WHERE id = ${negotiation.productId}
          FOR UPDATE
        `;
        const product = rows[0];
        if (!product || !product.isAvailable) {
          return { status: 404, body: { error: 'Product is no longer available.' } };
        }

        const available = Number(product.stock) - Number(product.reservedStock);
        if (available < dealQty) {
          return {
            status: 409,
            body: { error: `Insufficient stock to lock deal. Available: ${available}, requested: ${dealQty}.` },
          };
        }

        await tx.product.update({
          where: { id: negotiation.productId },
          data: { reservedStock: { increment: dealQty } },
        });
      }

      const updatedNegotiation = await tx.negotiation.update({
        where: { id: negotiationId },
        data: { status: 'ACCEPTED' },
      });

      await tx.offer.update({
        where: { id: winningOffer.id },
        data: { status: 'ACCEPTED' },
      });

      return {
        status: 200,
        negotiation,
        body: {
          status: 'success',
          message: 'Deal locked and stock reserved! Ready for dispatch setup.',
          data: { negotiation: updatedNegotiation, winningOffer },
        },
      };
    });

    if (result.status === 200 && result.negotiation) {
      await invalidateNegotiationCaches(
        negotiationId,
        result.negotiation.buyerId,
        result.negotiation.sellerId
      );
    }

    return res.status(result.status).json(result.body);
  } catch (error) {
    console.error('Resolve Negotiation Error:', error);
    return res.status(500).json({ error: 'Failed to resolve negotiation.' });
  } finally {
    await releaseRedisLock(lockKey, lockToken);
  }
};

// ==========================================
// 5. Get Negotiation By ID (Fixes Password Leak)
// ==========================================
export const getNegotiationById = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.userId;
    const ROOM_CACHE_KEY = `negotiation:room:${id}`;

    try {
      const cachedRoom = await redisClient.get(ROOM_CACHE_KEY);
      if (cachedRoom) {
        const roomData = JSON.parse(cachedRoom);
        if (roomData.data.buyerId !== userId && roomData.data.sellerId !== userId) {
          return res.status(403).json({ error: 'Unauthorized.' });
        }
        return res.status(200).json(roomData);
      }
    } catch (err) {
      console.warn('Redis read fallback (room):', err.message);
    }

    const negotiation = await prisma.negotiation.findUnique({
      where: { id },
      include: {
        buyer: { select: { id: true, name: true, businessName: true, city: true } },
        seller: { select: { id: true, name: true, businessName: true, city: true } },
        product: {
          select: {
            id: true,
            name: true,
            price: true,
            unit: true,
            stock: true,
            reservedStock: true,
            mandiName: true,
            aiQualityReport: true,
            seller: { select: { id: true, name: true, businessName: true, city: true } },
          },
        },
        offers: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!negotiation) return res.status(404).json({ error: 'Negotiation not found.' });
    if (negotiation.buyerId !== userId && negotiation.sellerId !== userId) {
      return res.status(403).json({ error: 'Unauthorized.' });
    }

    const responsePayload = { status: 'success', data: negotiation };

    try {
      await redisClient.setEx(ROOM_CACHE_KEY, 3600, JSON.stringify(responsePayload));
    } catch (err) {
      console.warn('Redis write skipped (room):', err.message);
    }

    return res.status(200).json(responsePayload);
  } catch (error) {
    console.error('Get Negotiation By ID Error:', error);
    return res.status(500).json({ error: 'Failed to fetch thread.' });
  }
};