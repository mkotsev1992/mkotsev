const express = require("express");
const router = express.Router();
const pool = require("../db");
const authOptional = require("../middleware/authOptional");

router.post("/", authOptional, async (req, res) => {
  try {
    const {
      customer_name,
      customer_phone,
      customer_email,
      address,
      items,
      total_price
    } = req.body;

    if (!customer_name || !customer_phone || !address || !items?.length) {
      return res.status(400).json({ error: "Липсват задължителни данни" });
    }

    const userId = req.user ? req.user.id : null;
    const isGuest = !req.user;

    const orderResult = await pool.query(
      `
      INSERT INTO orders
      (user_id, is_guest, customer_name, customer_phone, customer_email, address, total_price)
      VALUES ($1,$2,$3,$4,$5,$6,$7)
      RETURNING id
      `,
      [
        userId,
        isGuest,
        customer_name,
        customer_phone,
        customer_email || null,
        address,
        total_price
      ]
    );

    const orderId = orderResult.rows[0].id;

    for (const item of items) {
      await pool.query(
        `
        INSERT INTO order_items (order_id, product_id, quantity, price)
        VALUES ($1,$2,$3,$4)
        `,
        [orderId, item.product_id, item.quantity, item.price]
      );

      await pool.query(
        `UPDATE products SET stock = stock - $1 WHERE id = $2`,
        [item.quantity, item.product_id]
      );
    }

    res.json({ success: true, orderId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Грешка при създаване на поръчка" });
  }
});

module.exports = router;