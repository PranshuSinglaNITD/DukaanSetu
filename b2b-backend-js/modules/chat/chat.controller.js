import prisma from '../../utils/db.js';
import { z } from 'zod';

const initRoomSchema = z.object({
  productId: z.string().uuid('Valid productId is required'),
  sellerId: z.string().uuid('Valid sellerId is required').optional(),
});

const roomParamsSchema = z.object({
  roomId: z.string().uuid('Valid roomId is required'),
});

const ROOM_INCLUDE = {
  buyer: { select: { id: true, name: true, businessName: true, role: true } },
  seller: { select: { id: true, name: true, businessName: true, role: true } },
  product: { select: { id: true, name: true, price: true, unit: true, images: true } },
};

// ==========================================
// 1. INITIALIZE OR FETCH CHAT ROOM (Atomic & Server-Verified)
// ==========================================
export const initializeRoom = async (req, res) => {
  try {
    const { productId, sellerId: requestedSellerId } = initRoomSchema.parse(req.body);
    const buyerId = req.user.userId;

    // Derive seller from the actual Product record so clients cannot spoof sellerId
    const product = await prisma.product.findUnique({
      where: { id: productId },
      select: {
        id: true,
        sellerId: true,
        seller: { select: { role: true } },
      },
    });

    if (!product) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    if (requestedSellerId && requestedSellerId !== product.sellerId) {
      return res.status(400).json({ error: 'Provided seller does not own this product.' });
    }

    const sellerId = product.sellerId;

    if (buyerId === sellerId) {
      return res.status(400).json({ error: 'You cannot initiate a chat with yourself.' });
    }

    let room;
    try {
      room = await prisma.chatRoom.upsert({
        where: {
          buyerId_sellerId_productId: {
            buyerId,
            sellerId,
            productId,
          },
        },
        update: {},
        create: {
          buyerId,
          sellerId,
          productId,
        },
        include: ROOM_INCLUDE,
      });
    } catch (err) {
      // Safety net if two concurrent upserts collide on the composite unique index
      if (err?.code === 'P2002') {
        room = await prisma.chatRoom.findUnique({
          where: {
            buyerId_sellerId_productId: {
              buyerId,
              sellerId,
              productId,
            },
          },
          include: ROOM_INCLUDE,
        });
      } else {
        throw err;
      }
    }

    return res.status(200).json({ status: 'success', data: room });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid chat room request', details: error.issues });
    }
    console.error('Room Initialization Error:', error);
    return res.status(500).json({ error: 'Failed to initialize chat room.' });
  }
};

// ==========================================
// 2. FETCH CHAT HISTORY (Membership-Guarded + Cursor Pagination)
// ==========================================
export const getRoomMessages = async (req, res) => {
  try {
    const { roomId } = roomParamsSchema.parse(req.params);
    const userId = req.user.userId;
    const { cursor, limit = '50' } = req.query;

    const take = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));

    // Verify room exists and requester is an actual participant (blocks IDOR)
    const room = await prisma.chatRoom.findUnique({
      where: { id: roomId },
      select: { id: true, buyerId: true, sellerId: true },
    });

    if (!room) {
      return res.status(404).json({ error: 'Chat room not found.' });
    }

    if (room.buyerId !== userId && room.sellerId !== userId) {
      return res.status(403).json({ error: 'Access denied: you are not a participant in this chat.' });
    }

    // Fetch newest `take + 1` messages, then reverse so UI receives chronological (oldest -> newest) order
    const rawMessages = await prisma.chatMessage.findMany({
      where: { roomId },
      include: {
        sender: {
          select: {
            id: true,
            name: true,
            businessName: true,
            role: true,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
    });

    const hasMore = rawMessages.length > take;
    const pageDesc = hasMore ? rawMessages.slice(0, take) : rawMessages;
    const nextCursor = hasMore ? pageDesc[pageDesc.length - 1].id : null;
    const messages = pageDesc.reverse();

    return res.status(200).json({
      status: 'success',
      results: messages.length,
      nextCursor,
      data: messages,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid roomId parameter', details: error.issues });
    }
    console.error('Fetch Messages Error:', error);
    return res.status(500).json({ error: 'Failed to fetch chat history.' });
  }
};

// ==========================================
// 3. FETCH USER INBOX (Paginated + Sorted by Real Activity)
// ==========================================
export const getUserInbox = async (req, res) => {
  try {
    const userId = req.user.userId;
    const { cursor, limit = '20' } = req.query;

    const take = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));

    const rawRooms = await prisma.chatRoom.findMany({
      where: {
        OR: [{ buyerId: userId }, { sellerId: userId }],
      },
      include: {
        buyer: { select: { id: true, name: true, businessName: true, role: true } },
        seller: { select: { id: true, name: true, businessName: true, role: true } },
        product: { select: { id: true, name: true, price: true, unit: true, images: true } },
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: {
            sender: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
    });

    const hasMore = rawRooms.length > take;
    const pageRooms = hasMore ? rawRooms.slice(0, take) : rawRooms;
    const nextCursor = hasMore ? pageRooms[pageRooms.length - 1].id : null;

    const enrichedRooms = pageRooms
      .map((room) => {
        const isBuyer = room.buyerId === userId;
        const lastMessage = room.messages[0] || null;
        return {
          ...room,
          otherParty: isBuyer ? room.seller : room.buyer,
          lastMessage,
        };
      })
      .sort((a, b) => {
        const aTime = new Date(a.lastMessage?.createdAt || a.updatedAt).getTime();
        const bTime = new Date(b.lastMessage?.createdAt || b.updatedAt).getTime();
        return bTime - aTime;
      });

    return res.status(200).json({
      status: 'success',
      results: enrichedRooms.length,
      nextCursor,
      data: enrichedRooms,
    });
  } catch (error) {
    console.error('Inbox Fetch Error:', error);
    return res.status(500).json({ error: 'Failed to fetch inbox.' });
  }
};