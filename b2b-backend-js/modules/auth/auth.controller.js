import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import prisma from '../../utils/db.js';

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('FATAL: JWT_SECRET environment variable is not defined.');
}

// Match these exact values to your Prisma Role enum (NEVER include ADMIN here)
const ALLOWED_SIGNUP_ROLES = ['RETAILER', 'WHOLESALER', 'FARMER'];
const BCRYPT_ROUNDS = 10;

const normalizePhone = (val) =>
  typeof val === 'string' ? val.trim().replace(/[\s-]/g, '') : val;

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  phone: z.preprocess(
    normalizePhone,
    z.string().regex(/^\+?\d{10,15}$/, 'Enter a valid phone number (10-15 digits)')
  ),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  city: z.string().trim().min(2, 'City is required'),
  role: z.enum(ALLOWED_SIGNUP_ROLES, {
    errorMap: () => ({
      message: `Role must be one of: ${ALLOWED_SIGNUP_ROLES.join(', ')}`,
    }),
  }),
});

const loginSchema = z.object({
  phone: z.preprocess(
    normalizePhone,
    z.string().min(10, 'Phone number is required')
  ),
  password: z.string().min(1, 'Password is required'),
});

const signAccessToken = (user) =>
  jwt.sign({ userId: user.id, role: user.role }, JWT_SECRET, {
    expiresIn: '7d',
  });

export const register = async (req, res) => {
  try {
    const { name, phone, password, city, role } = registerSchema.parse(req.body);

    const existingUser = await prisma.user.findUnique({
      where: { phone },
      select: { id: true },
    });

    if (existingUser) {
      return res.status(409).json({ error: 'User with this phone number already exists.' });
    }

    const hashedPassword = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const newUser = await prisma.user.create({
      data: {
        name,
        phone,
        password: hashedPassword,
        role,
        city,
      },
      select: {
        id: true,
        name: true,
        phone: true,
        role: true,
        city: true,
        businessType: true,
      },
    });

    const token = signAccessToken(newUser);

    return res.status(201).json({
      status: 'success',
      message: 'Account created successfully!',
      token,
      user: newUser,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid registration data', details: error.issues });
    }
    // Handles race condition if two concurrent requests register the same phone simultaneously
    if (error?.code === 'P2002') {
      return res.status(409).json({ error: 'User with this phone number already exists.' });
    }
    console.error('Registration Error:', error);
    return res.status(500).json({ error: 'Server error during registration.' });
  }
};

export const login = async (req, res) => {
  try {
    const { phone, password } = loginSchema.parse(req.body);

    const user = await prisma.user.findUnique({
      where: { phone },
      select: {
        id: true,
        name: true,
        phone: true,
        role: true,
        city: true,
        businessType: true,
        password: true,
      },
    });

    if (!user) {
      return res.status(401).json({ error: 'Invalid phone number or password.' });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid phone number or password.' });
    }

    const token = signAccessToken(user);
    const { password: _, ...safeUser } = user;

    return res.status(200).json({
      status: 'success',
      message: 'Logged in successfully!',
      token,
      user: safeUser,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: 'Invalid login credentials format', details: error.issues });
    }
    console.error('Login Error:', error);
    return res.status(500).json({ error: 'Server error during login.' });
  }
};