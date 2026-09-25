const express = require("express");
const router = express.Router();
const {
  createCartCheckout,
  createBuyNowCheckout,
  verifyRazorpayPayment,
} = require("../controllers/paymentController");
const { protect } = require("../middleware/auth");
const {
  razorpayCartCheckoutValidator,
  razorpayBuyNowCheckoutValidator,
  razorpayVerifyValidator,
} = require("../middleware/validator");

/**
 * @swagger
 * tags:
 *   name: Payments
 *   description: Razorpay payment endpoints
 */

/**
 * @swagger
 * /api/payments/razorpay/checkout:
 *   post:
 *     summary: Start Razorpay checkout from cart
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               shippingAddress:
 *                 type: object
 *               couponCode:
 *                 type: string
 *     responses:
 *       201:
 *         description: Checkout session created
 */
router.post(
  "/razorpay/checkout",
  protect,
  razorpayCartCheckoutValidator,
  createCartCheckout
);

/**
 * @swagger
 * /api/payments/razorpay/buy-now:
 *   post:
 *     summary: Start Razorpay checkout for buy-now
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - productId
 *               - quantity
 *             properties:
 *               productId:
 *                 type: string
 *               quantity:
 *                 type: integer
 *               shippingAddress:
 *                 type: object
 *               couponCode:
 *                 type: string
 *     responses:
 *       201:
 *         description: Checkout session created
 */
router.post(
  "/razorpay/buy-now",
  protect,
  razorpayBuyNowCheckoutValidator,
  createBuyNowCheckout
);

/**
 * @swagger
 * /api/payments/razorpay/verify:
 *   post:
 *     summary: Verify Razorpay payment and finalize order
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - razorpay_order_id
 *               - razorpay_payment_id
 *               - razorpay_signature
 *             properties:
 *               razorpay_order_id:
 *                 type: string
 *               razorpay_payment_id:
 *                 type: string
 *               razorpay_signature:
 *                 type: string
 *     responses:
 *       200:
 *         description: Payment verified
 */
router.post(
  "/razorpay/verify",
  protect,
  razorpayVerifyValidator,
  verifyRazorpayPayment
);

module.exports = router;
