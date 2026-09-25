const Order = require("../models/Order");
const User = require("../models/User");
const { validationResult } = require("express-validator");
const {
  buildCartCheckout,
  buildBuyNowCheckout,
  amountInPaise,
} = require("../utils/buildCheckoutOrder");
const {
  createRazorpayOrder,
  fetchRazorpayPayment,
  getPublicKeyId,
  verifyPaymentSignature,
  verifyWebhookSignature,
} = require("../utils/razorpayClient");
const {
  completePaidOrder,
  markPaymentFailed,
} = require("../services/completePaidOrder");

const PAYMENT_TTL_MS = 30 * 60 * 1000;

const buildCheckoutResponse = async (order, user) => {
  const amountPaise = amountInPaise(order.finalAmount || order.totalAmount);

  return {
    success: true,
    keyId: getPublicKeyId(),
    razorpayOrderId: order.razorpayOrderId,
    amount: amountPaise,
    currency: "INR",
    order: {
      id: order._id.toString(),
      orderNumber: order.orderNumber,
    },
    prefill: {
      name: user.name || "",
      email: user.email || "",
      contact: user.phone || "",
    },
  };
};

const createAwaitingPaymentOrder = async (checkoutData, userId) => {
  const paymentExpiresAt = new Date(Date.now() + PAYMENT_TTL_MS);
  const amountPaise = amountInPaise(
    checkoutData.finalAmount || checkoutData.totalAmount
  );

  const [order] = await Order.create([
    {
      user: userId,
      items: checkoutData.orderItems,
      totalAmount: checkoutData.totalAmount,
      couponCode: checkoutData.couponCodeNormalized,
      couponDiscount: checkoutData.couponDiscount,
      discountAmount: checkoutData.discountAmount,
      finalAmount: checkoutData.finalAmount,
      shippingAddress: checkoutData.shippingAddress,
      status: "awaiting_payment",
      paymentStatus: "pending",
      paymentMethod: "razorpay",
      checkoutSource: checkoutData.checkoutSource,
      paymentExpiresAt,
      statusTimeline: [
        {
          status: "awaiting_payment",
          timestamp: new Date(),
          note: "Awaiting Razorpay payment",
        },
      ],
    },
  ]);

  try {
    const razorpayOrder = await createRazorpayOrder({
      amountPaise,
      receipt: order.orderNumber,
      notes: {
        mongoOrderId: order._id.toString(),
        userId: userId.toString(),
      },
    });

    order.razorpayOrderId = razorpayOrder.id;
    await order.save();

    return order;
  } catch (error) {
    await Order.findByIdAndDelete(order._id);
    throw error;
  }
};

const handleCheckoutError = (res, error) => {
  if (error.statusCode && error.responseBody) {
    return res.status(error.statusCode).json(error.responseBody);
  }
  if (error.statusCode === 503) {
    return res.status(503).json({
      success: false,
      message: error.message,
    });
  }
  throw error;
};

exports.createCartCheckout = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { shippingAddress, couponCode } = req.body;
    const user = await User.findById(req.user.id).select("name email phone");

    let checkoutData;
    try {
      checkoutData = await buildCartCheckout(
        req.user.id,
        shippingAddress,
        couponCode
      );
    } catch (error) {
      return handleCheckoutError(res, error);
    }

    const order = await createAwaitingPaymentOrder(checkoutData, req.user.id);
    const payload = await buildCheckoutResponse(order, user);
    return res.status(201).json(payload);
  } catch (error) {
    return next(error);
  }
};

exports.createBuyNowCheckout = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const { productId, quantity, shippingAddress, couponCode } = req.body;
    const user = await User.findById(req.user.id).select("name email phone");

    let checkoutData;
    try {
      checkoutData = await buildBuyNowCheckout(
        req.user.id,
        productId,
        quantity,
        shippingAddress,
        couponCode
      );
    } catch (error) {
      return handleCheckoutError(res, error);
    }

    const order = await createAwaitingPaymentOrder(checkoutData, req.user.id);
    const payload = await buildCheckoutResponse(order, user);
    return res.status(201).json(payload);
  } catch (error) {
    return next(error);
  }
};

exports.verifyRazorpayPayment = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const {
      razorpay_order_id: razorpayOrderId,
      razorpay_payment_id: razorpayPaymentId,
      razorpay_signature: razorpaySignature,
    } = req.body;

    const order = await Order.findOne({
      razorpayOrderId: razorpayOrderId,
      user: req.user.id,
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found for this payment",
      });
    }

    if (order.paymentStatus === "paid") {
      return res.json({
        success: true,
        message: "Payment already verified",
        order: {
          id: order._id.toString(),
          orderNumber: order.orderNumber,
          paymentStatus: order.paymentStatus,
          status: order.status,
        },
      });
    }

    if (
      order.paymentExpiresAt &&
      new Date() > new Date(order.paymentExpiresAt)
    ) {
      return res.status(400).json({
        success: false,
        message: "Payment session expired",
      });
    }

    if (
      !verifyPaymentSignature(
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment signature",
      });
    }

    let payment;
    try {
      payment = await fetchRazorpayPayment(razorpayPaymentId);
    } catch (fetchError) {
      return res.status(400).json({
        success: false,
        message: "Unable to verify payment with Razorpay",
      });
    }

    const allowedStatuses = ["captured", "authorized"];
    if (!allowedStatuses.includes(payment.status)) {
      return res.status(400).json({
        success: false,
        message: "Payment is not completed",
      });
    }

    if (payment.order_id !== razorpayOrderId) {
      return res.status(400).json({
        success: false,
        message: "Payment order mismatch",
      });
    }

    const expectedPaise = amountInPaise(order.finalAmount || order.totalAmount);
    if (Number(payment.amount) !== expectedPaise) {
      return res.status(400).json({
        success: false,
        message: "Payment amount mismatch",
      });
    }

    const { order: paidOrder } = await completePaidOrder({
      orderId: order._id,
      razorpayPaymentId,
      expectedAmountPaise: expectedPaise,
    });

    return res.json({
      success: true,
      message: "Payment verified successfully",
      order: {
        id: paidOrder._id.toString(),
        orderNumber: paidOrder.orderNumber,
        paymentStatus: paidOrder.paymentStatus,
        status: paidOrder.status,
      },
    });
  } catch (error) {
    if (error.statusCode === 400) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }
    return next(error);
  }
};

exports.razorpayWebhook = async (req, res, next) => {
  try {
    const signature = req.headers["x-razorpay-signature"];
    const rawBody = req.body;

    if (!Buffer.isBuffer(rawBody)) {
      return res.status(400).json({ success: false, message: "Invalid body" });
    }

    if (!verifyWebhookSignature(rawBody, signature)) {
      return res.status(400).json({ success: false, message: "Invalid signature" });
    }

    let event;
    try {
      event = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return res.status(400).json({ success: false, message: "Invalid JSON" });
    }

    const eventType = event.event;

    if (eventType === "payment.captured" || eventType === "payment.authorized") {
      const paymentEntity = event.payload?.payment?.entity;
      if (!paymentEntity) {
        return res.status(200).json({ success: true });
      }

      const razorpayOrderId = paymentEntity.order_id;
      const razorpayPaymentId = paymentEntity.id;

      const order = await Order.findOne({ razorpayOrderId });
      if (!order) {
        return res.status(200).json({ success: true });
      }

      const expectedPaise = amountInPaise(order.finalAmount || order.totalAmount);
      if (Number(paymentEntity.amount) !== expectedPaise) {
        console.error("[Razorpay Webhook] Amount mismatch for order", order._id);
        return res.status(200).json({ success: true });
      }

      await completePaidOrder({
        orderId: order._id,
        razorpayPaymentId,
        expectedAmountPaise: expectedPaise,
      });
    }

    if (eventType === "payment.failed") {
      const paymentEntity = event.payload?.payment?.entity;
      if (paymentEntity?.order_id) {
        const order = await Order.findOne({
          razorpayOrderId: paymentEntity.order_id,
        });
        if (order) {
          await markPaymentFailed(order._id, "Payment failed (webhook)");
        }
      }
    }

    return res.status(200).json({ success: true });
  } catch (error) {
    return next(error);
  }
};
