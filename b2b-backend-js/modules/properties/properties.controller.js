import prisma from '../../utils/db.js';
import { z } from 'zod';

const VALID_PROPERTY_TYPES = [
  'GODOWN',
  'COLD_STORAGE',
  'MANDI_SHOP',
  'OPEN_YARD',
  'WAREHOUSE',
  'SHOP',
  'PLOT',
];
const VALID_LISTING_TYPES = ['RENT', 'LEASE', 'SALE'];
const VALID_PROPERTY_STATUSES = ['AVAILABLE', 'OCCUPIED', 'INACTIVE'];

const propertySchema = z.object({
  title: z.string().trim().min(5, 'Title must be at least 5 characters'),
  description: z.string().trim().optional(),
  propertyType: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => VALID_PROPERTY_TYPES.includes(v), {
      message: `propertyType must be one of: ${VALID_PROPERTY_TYPES.join(', ')}`,
    }),
  listingType: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => VALID_LISTING_TYPES.includes(v), {
      message: `listingType must be one of: ${VALID_LISTING_TYPES.join(', ')}`,
    }),
  price: z.coerce.number().positive('Price must be greater than 0'),
  deposit: z.coerce.number().min(0, 'Deposit cannot be negative').optional().default(0),
  areaSqFt: z.coerce.number().min(10, 'Area must be at least 10 sq.ft'),
  address: z.string().trim().min(5, 'Address is required'),
  city: z.string().trim().min(2, 'City is required'),
  state: z.string().trim().min(2, 'State is required'),
});

const updatePropertySchema = propertySchema.partial().extend({
  status: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => VALID_PROPERTY_STATUSES.includes(v), {
      message: `status must be one of: ${VALID_PROPERTY_STATUSES.join(', ')}`,
    })
    .optional(),
});

const SAFE_OWNER_SELECT = {
  id: true,
  name: true,
  phone: true,
  businessName: true,
  profilePic: true,
  city: true,
};

// ==========================================
// 1. ADD PROPERTY / GODOWN LISTING
// ==========================================
export const addProperty = async (req, res) => {
  try {
    const validatedData = propertySchema.parse(req.body);

    const imageUrls = Array.isArray(req.files)
      ? req.files.map((file) => `/uploads/${file.filename}`)
      : [];

    if (imageUrls.length === 0) {
      return res.status(400).json({ error: 'At least one property image is required.' });
    }

    const newProperty = await prisma.property.create({
      data: {
        ownerId: req.user.userId,
        title: validatedData.title,
        description: validatedData.description || null,
        propertyType: validatedData.propertyType,
        listingType: validatedData.listingType,
        price: validatedData.price,
        deposit: validatedData.listingType === 'SALE' ? null : validatedData.deposit,
        areaSqFt: validatedData.areaSqFt,
        address: validatedData.address,
        city: validatedData.city,
        state: validatedData.state,
        images: imageUrls,
        status: 'AVAILABLE',
      },
      include: { owner: { select: SAFE_OWNER_SELECT } },
    });

    return res.status(201).json({
      status: 'success',
      message: 'Property listed successfully!',
      data: newProperty,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid input', details: error.issues });
    }
    console.error('Add Property Error:', error);
    return res.status(500).json({ error: 'Failed to list property.' });
  }
};

// ==========================================
// 2. GET ALL AVAILABLE PROPERTIES (Filters + Cursor Pagination)
// ==========================================
export const getAllProperties = async (req, res) => {
  try {
    const currUserId = req.user.userId;
    const { type, listing, city, maxPrice, minArea, cursor, limit = '20' } = req.query;

    const take = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));

    const filter = {
      status: 'AVAILABLE',
      ownerId: { not: currUserId },
    };

    if (type && String(type).toLowerCase() !== 'all') {
      filter.propertyType = String(type).trim().toUpperCase();
    }
    if (listing && String(listing).toLowerCase() !== 'all') {
      filter.listingType = String(listing).trim().toUpperCase();
    }
    if (city && String(city).trim()) {
      filter.city = { contains: String(city).trim(), mode: 'insensitive' };
    }

    const maxP = maxPrice !== undefined && maxPrice !== '' ? Number(maxPrice) : undefined;
    if (Number.isFinite(maxP) && maxP > 0) {
      filter.price = { lte: maxP };
    }

    const minA = minArea !== undefined && minArea !== '' ? Number(minArea) : undefined;
    if (Number.isFinite(minA) && minA > 0) {
      filter.areaSqFt = { gte: minA };
    }

    const [rawProperties, userFavs] = await Promise.all([
      prisma.property.findMany({
        where: filter,
        include: { owner: { select: SAFE_OWNER_SELECT } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: take + 1,
        ...(cursor ? { cursor: { id: String(cursor) }, skip: 1 } : {}),
      }),
      prisma.user.findUnique({
        where: { id: currUserId },
        select: { favoriteProperties: { select: { id: true } } },
      }),
    ]);

    const hasMore = rawProperties.length > take;
    const pageItems = hasMore ? rawProperties.slice(0, take) : rawProperties;
    const nextCursor = hasMore ? pageItems[pageItems.length - 1].id : null;
    const favSet = new Set((userFavs?.favoriteProperties || []).map((f) => f.id));

    const data = pageItems.map((prop) => ({
      ...prop,
      isFavorited: favSet.has(prop.id),
    }));

    return res.status(200).json({
      status: 'success',
      results: data.length,
      nextCursor,
      data,
    });
  } catch (error) {
    console.error('Get Properties Error:', error);
    return res.status(500).json({ error: 'Failed to fetch properties.' });
  }
};

// ==========================================
// 2B. GET MY PROPERTIES (Owner View)
// ==========================================
export const getMyProperties = async (req, res) => {
  try {
    const properties = await prisma.property.findMany({
      where: { ownerId: req.user.userId },
      orderBy: { updatedAt: 'desc' },
    });

    return res.status(200).json({
      status: 'success',
      results: properties.length,
      data: properties,
    });
  } catch (error) {
    console.error('Get My Properties Error:', error);
    return res.status(500).json({ error: 'Failed to fetch your properties.' });
  }
};

// ==========================================
// 3. GET PROPERTY BY ID (Fixes Duplicate `where` Crash & `req.user.userId`)
// ==========================================
export const getPropertyById = async (req, res) => {
  try {
    const { id } = req.params;
    const currUserId = req.user.userId;

    const property = await prisma.property.findUnique({
      where: { id },
      include: {
        owner: { select: SAFE_OWNER_SELECT },
        favoritedBy: { where: { id: currUserId }, select: { id: true } },
      },
    });

    if (!property) {
      return res.status(404).json({ error: 'Property not found.' });
    }

    const { favoritedBy, ...cleanProperty } = property;

    return res.status(200).json({
      status: 'success',
      data: {
        ...cleanProperty,
        isOwner: property.ownerId === currUserId,
        isFavorited: favoritedBy.length > 0,
      },
    });
  } catch (error) {
    console.error('Get Property Error:', error);
    return res.status(500).json({ error: 'Failed to fetch property details.' });
  }
};

// ==========================================
// 4. UPDATE PROPERTY (Owner Only)
// ==========================================
export const updateProperty = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.property.findUnique({ where: { id } });

    if (!existing) return res.status(404).json({ error: 'Property not found.' });
    if (existing.ownerId !== req.user.userId) {
      return res.status(403).json({ error: 'Unauthorized to edit this property.' });
    }

    const updateData = updatePropertySchema.parse(req.body);
    if (Array.isArray(req.files) && req.files.length > 0) {
      updateData.images = req.files.map((file) => `/uploads/${file.filename}`);
    }

    if (updateData.listingType === 'SALE') {
      updateData.deposit = null;
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({ error: 'No valid fields provided for update.' });
    }

    const updated = await prisma.property.update({
      where: { id },
      data: updateData,
    });

    return res.status(200).json({ status: 'success', data: updated });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid input', details: error.issues });
    }
    console.error('Update Property Error:', error);
    return res.status(500).json({ error: 'Failed to update property.' });
  }
};

// ==========================================
// 5. DELETE PROPERTY (Owner Only)
// ==========================================
export const deleteProperty = async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.property.findUnique({ where: { id } });

    if (!existing) return res.status(404).json({ error: 'Property not found.' });
    if (existing.ownerId !== req.user.userId) {
      return res.status(403).json({ error: 'Unauthorized to delete this property.' });
    }

    await prisma.property.delete({ where: { id } });
    return res.status(200).json({ status: 'success', message: 'Property deleted.' });
  } catch (error) {
    console.error('Delete Property Error:', error);
    return res.status(500).json({ error: 'Failed to delete property.' });
  }
};

// ==========================================
// 6. TOGGLE FAVORITE PROPERTY (Null-Safe + Returns Next State)
// ==========================================
export const toggleFavoriteProperty = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.userId;

    const [property, user] = await Promise.all([
      prisma.property.findUnique({ where: { id }, select: { id: true } }),
      prisma.user.findUnique({
        where: { id: userId },
        select: { favoriteProperties: { where: { id }, select: { id: true } } },
      }),
    ]);

    if (!property) return res.status(404).json({ error: 'Property not found.' });
    if (!user) return res.status(404).json({ error: 'User not found.' });

    const isAlreadyFavorited = user.favoriteProperties.length > 0;

    await prisma.user.update({
      where: { id: userId },
      data: {
        favoriteProperties: isAlreadyFavorited
          ? { disconnect: { id } }
          : { connect: { id } },
      },
    });

    return res.status(200).json({
      status: 'success',
      isFavorited: !isAlreadyFavorited,
      message: isAlreadyFavorited ? 'Removed from favorites.' : 'Added to favorites.',
    });
  } catch (error) {
    console.error('Toggle Favorite Error:', error);
    return res.status(500).json({ error: 'Failed to update favorites.' });
  }
};