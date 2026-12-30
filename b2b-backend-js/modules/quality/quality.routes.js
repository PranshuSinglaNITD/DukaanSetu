import express from 'express';
import { analyze } from './quality.controller.js';
import { protect } from '../../middlewares/auth.middleware.js'; 
const router = express.Router();
router.use(protect);
router.post('/analyze', analyze);
export default router;