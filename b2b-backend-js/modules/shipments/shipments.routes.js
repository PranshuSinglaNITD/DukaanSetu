import express from 'express';
import { protect } from '../../middlewares/auth.middleware.js';
import { restrictTo } from '../../middlewares/role.middleware.js';
import { 
  setupDispatch, 
  getMySales, 
  getMyOrders, 
  markDelivered,
  overrideCreditHoldDispatch,
  proposeDeliveryAdjustment,
  reviewDeliveryAdjustment
} from './shipments.controller.js';
const router = express.Router();
router.use(protect); 
router.post('/setup', restrictTo('FARMER', 'WHOLESALER'), setupDispatch);
router.post('/override-dispatch', restrictTo('FARMER', 'WHOLESALER'), overrideCreditHoldDispatch);
router.get('/my-sales', restrictTo('FARMER', 'WHOLESALER'), getMySales);
router.get('/my-orders', restrictTo('WHOLESALER', 'RETAILER'), getMyOrders);
router.post('/adjustments', restrictTo('WHOLESALER', 'RETAILER'), proposeDeliveryAdjustment);
router.patch('/adjustments/review', restrictTo('FARMER', 'WHOLESALER'), reviewDeliveryAdjustment);
router.post('/delivered', restrictTo('WHOLESALER', 'RETAILER'), markDelivered);
export default router;