import express from 'express';
import { protect } from '../../middlewares/auth.middleware.js';
import { restrictTo } from '../../middlewares/role.middleware.js';
import {
  submitReview,
  getUserReviews,
  replyToReview,
  generateReviewSentiment,
  getMyReviews,
  getGivenReviews,
} from './review.controller.js';

const router = express.Router();

// Require valid JWT across all review & sentiment routes
router.use(protect);

// Static & prefixed routes MUST stay above `/:targetUserId`
router.get('/me', getMyReviews);
router.get('/me/:userId', getMyReviews);

router.get('/given', getGivenReviews);
router.get('/given/:userId', getGivenReviews);

router.get('/sentiment', generateReviewSentiment);
router.get('/sentiment/:userId', generateReviewSentiment);

router.post(
  '/submit',
  restrictTo('FARMER', 'WHOLESALER', 'RETAILER'),
  submitReview
);

router.put('/:reviewId/reply', replyToReview);

// Catch-all user profile reviews route (keep last among GETs)
router.get('/:targetUserId', getUserReviews);

export default router;