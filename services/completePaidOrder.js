const mongoose = require("mongoose");
const Order = require("../models/Order");
const Cart = require("../models/Cart");
const Coupon = require("../models/Coupon");
const { applyStockChanges } = require("../utils/stockChanges");
const { emitNewOrder } = require("../utils/socketService");
const { sendOrderConfirmationEmail } = require("../utils/emailService");
const { amountInPaise } = require("../utils/buildCheckoutOrder");

const orderHadStockCommitted = (order) =>
  order.paymentStatus === "paid" ||
  (order.status !== "awaiting_payment" && order.status !== "cancelled");

exports.completePaidOrder = async ({
  orderId,
  razorpayPaymentId,
  expectedAmountPaise,
}) => {
  const existing = await Order.findById(orderId);
  if (!existing) {
    const error = new Error("Order not found");
    error.statusCode = 404;
    throw error;
  }

  if (existing.paymentStatus === "paid") {
    return { order: existing, alreadyPaid: true };
  }

  if (existing.status !== "awaiting_payment") {
    const error = new Error("Order is not awaiting payment");
    error.statusCode = 400;
    throw error;
  }

  if (
    existing.paymentExpiresAt &&
    new Date() > new Date(existing.paymentExpiresAt)
  ) {
    const error = new Error("Payment session expired");
    error.statusCode = 400;
    throw error;
  }

  const storedPaise = amountInPaise(existing.finalAmount || existing.totalAmount);
  if (expectedAmountPaise !== storedPaise) {
    const error = new Error("Payment amount does not match order");
    error.statusCode = 400;
    throw error;
  }

  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    await applyStockChanges(
      existing.items.map((item) => ({
        productId: item.product,
        quantityDelta: -item.quantity,
      })),
      session
    );

    if (existing.checkoutSource === "cart") {
      const cart = await Cart.findOne({ user: existing.user }).session(session);
      if (cart) {
        cart.items = [];
        await cart.save({ session });
      }
    }

    if (existing.couponCode) {
      const coupon = await Coupon.findOne({ code: existing.couponCode }).session(
        session
      );
      if (coupon) {
        coupon.usedCount += 1;
        await coupon.save({ session });
      }
    }

    const order = await Order.findById(orderId).session(session);
    order.status = "placed";
    order.paymentStatus = "paid";
    order.razorpayPaymentId = razorpayPaymentId;
    order.paidAt = new Date();
    order.statusTimeline.push({
      status: "placed",
      timestamp: new Date(),
      note: "Payment verified via Razorpay",
    });
    await order.save({ session });

    await session.commitTransaction();

    await order.populate([
      { path: "items.product" },
      { path: "user", select: "name email phone" },
    ]);

    emitNewOrder(order);
    sendOrderConfirmationEmail({ user: order.user, order }).catch((err) =>
      console.error("[Payment] Confirmation email failed:", err.message)
    );

    return { order, alreadyPaid: false };
  } catch (error) {
    await session.abortTransaction();
    if (error.statusCode === 400) {
      throw error;
    }
    throw error;
  } finally {
    session.endSession();
  }
};

exports.markPaymentFailed = async (orderId, note = "Payment failed") => {
  const order = await Order.findById(orderId);
  if (!order || order.paymentStatus === "paid") {
    return order;
  }

  if (order.status !== "awaiting_payment") {
    return order;
  }

  order.paymentStatus = "failed";
  order.status = "cancelled";
  order.statusTimeline.push({
    status: "cancelled",
    timestamp: new Date(),
    note,
  });
  await order.save();
  return order;
};

exports.orderHadStockCommitted = orderHadStockCommitted;
