import prisma from '../../utils/db.js';
import { z } from 'zod';
import { Expo } from 'expo-server-sdk';

// Treats empty/whitespace-only strings as undefined so partial updates don't overwrite real data
const optionalTrimmedString = (minLen, message) =>
  z.preprocess(
    (val) => {
      if (typeof val !== 'string') return val;
      const trimmed = val.trim();
      return trimmed === '' ? undefined : trimmed;
    },
    z.string().min(minLen, message).optional()
  );

const profileSchema = z.object({
  name: optionalTrimmedString(2, 'Name must be at least 2 characters'),
  businessName: optionalTrimmedString(2, 'Business name must be at least 2 characters'),
  address: optionalTrimmedString(5, 'Address must be at least 5 characters'),
});

const businessTypeSchema = z.object({
  businessType: z.enum(['kirana', 'medical', 'bakery', 'electronics', 'wholesaler', 'other'], {
    errorMap: () => ({ message: 'Invalid business type selected' }),
  }),
});

const pushTokenSchema = z.object({
  pushToken: z
    .string({ required_error: 'Push token is required' })
    .trim()
    .refine((token) => Expo.isExpoPushToken(token), {
      message: 'Provided token is not a valid Expo push token',
    }),
});

export const getProfile = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: {
        id: true,
        name: true,
        phone: true,
        role: true,
        city: true,
        profilePic: true,
        businessName: true,
        businessType: true,
        address: true,
      },
    });

    if (!user) {
      return res.status(404).json({ error: 'User profile not found' });
    }

    return res.status(200).json({ status: 'success', data: user });
  } catch (error) {
    console.error('Get Profile Error:', error);
    return res.status(500).json({ error: 'Failed to fetch profile' });
  }
};

export const updateProfile = async (req, res) => {
  try {
    const validatedData = profileSchema.parse(req.body);

    const dataToUpdate = {};
    if (validatedData.name !== undefined) dataToUpdate.name = validatedData.name;
    if (validatedData.businessName !== undefined) dataToUpdate.businessName = validatedData.businessName;
    if (validatedData.address !== undefined) dataToUpdate.address = validatedData.address;

    if (Object.keys(dataToUpdate).length === 0) {
      return res.status(400).json({ error: 'Provide at least one valid field to update' });
    }

    const updatedUser = await prisma.user.update({
      where: { id: req.user.userId },
      data: dataToUpdate,
      select: {
        id: true,
        name: true,
        businessName: true,
        address: true,
      },
    });

    return res.status(200).json({
      status: 'success',
      message: 'Profile updated',
      data: updatedUser,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid input data', details: error.issues });
    }
    if (error?.code === 'P2025') {
      return res.status(404).json({ error: 'User not found' });
    }
    console.error('Update Profile Error:', error);
    return res.status(500).json({ error: 'Failed to update profile' });
  }
};

export const switchBusinessType = async (req, res) => {
  try {
    const { businessType } = businessTypeSchema.parse(req.body);

    const updatedUser = await prisma.user.update({
      where: { id: req.user.userId },
      data: { businessType },
      select: { id: true, businessType: true },
    });

    return res.status(200).json({
      status: 'success',
      message: `Business type switched to ${businessType}`,
      data: updatedUser,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid business type', details: error.issues });
    }
    if (error?.code === 'P2025') {
      return res.status(404).json({ error: 'User not found' });
    }
    console.error('Switch Business Type Error:', error);
    return res.status(500).json({ error: 'Failed to switch business type' });
  }
};

export const uploadProfileImage = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image file provided' });
    }

    // Ensure your Multer middleware enforces mimetype (image/jpeg, image/png, image/webp) and fileSize limit
    const imagePath = `/uploads/${req.file.filename}`;

    const updatedUser = await prisma.user.update({
      where: { id: req.user.userId },
      data: { profilePic: imagePath },
      select: { id: true, profilePic: true },
    });

    return res.status(200).json({
      status: 'success',
      message: 'Profile picture uploaded',
      data: updatedUser,
    });
  } catch (error) {
    if (error?.code === 'P2025') {
      return res.status(404).json({ error: 'User not found' });
    }
    console.error('Upload Profile Image Error:', error);
    return res.status(500).json({ error: 'Failed to upload image' });
  }
};

export const getBusinessStats = async (req, res) => {
  // Replace this with real Prisma aggregations over your khata, inventory, and shipments tables.
  // Keeping hardcoded fake numbers in production controllers is a major code-review red flag.
  return res.status(501).json({
    error: 'Business stats aggregation not yet wired to live tables. Use /api/analytics once connected.',
  });
};

export const savePushToken = async (req, res) => {
  try {
    const { pushToken } = pushTokenSchema.parse(req.body);

    await prisma.user.update({
      where: { id: req.user.userId },
      data: { pushToken },
    });

    return res.status(200).json({
      status: 'success',
      message: 'Push token successfully registered for notifications.',
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: error.issues[0]?.message || 'Invalid push token' });
    }
    if (error?.code === 'P2025') {
      return res.status(404).json({ error: 'User not found' });
    }
    console.error('Save Push Token Error:', error);
    return res.status(500).json({ error: 'Failed to store push token' });
  }
};