const express = require("express");
const router = express.Router();
const pool = require("../db");
const nodemailer = require("nodemailer");
const authRequired = require("../middleware/authRequired");
const adminOnly = require("../middleware/adminOnly");

const transporter = nodemailer.createTransport({
  host: "mailhog",
  port: 1025
});

router.post("/send-invoice/:orderId", authRequired, adminOnly, async (req,res)=>{
  const o=(await pool.query("SELECT * FROM orders WHERE id=$1",[req.params.orderId])).rows[0];
  await transporter.sendMail({
    from: "shop@test.bg",
    to: o.customer_email || "test@test.bg",
    subject: "Вашата фактура",
    text: "Благодарим за поръчката. Фактурата е приложена."
  });
  res.json({success:true});
});

module.exports = router;