import express from 'express'
import { protect } from '../../middlewares/auth.middleware.js'
import { restrictTo } from '../../middlewares/role.middleware.js'
import {
    configureCreditAccount,
    getKhataSummary,
    getPartyLedger,
    recordB2BPayment,
    recordInstallment,
} from './khata.controller.js'
const router=express.Router()
router.use(protect)
router.get('/summary', protect, getKhataSummary);
router.post('/installment', protect, recordInstallment);
router.put('/credit-accounts/:retailerId', restrictTo('FARMER', 'WHOLESALER'), configureCreditAccount);
router.post('/b2b-payment', restrictTo('FARMER', 'WHOLESALER'), recordB2BPayment);
router.get('/ledger/:accountId', getPartyLedger);

export default router