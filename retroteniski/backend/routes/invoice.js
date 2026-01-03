const express = require("express");
const router = express.Router();
const pool = require("../db");
const PDFDocument = require("pdfkit");
const authRequired = require("../middleware/authRequired");
const adminOnly = require("../middleware/adminOnly");

// Prices are stored in EUR.

router.post("/:orderId", authRequired, adminOnly, async (req,res)=>{
  const orderId=req.params.orderId;
  const settings=(await pool.query("SELECT * FROM store_settings LIMIT 1")).rows[0];
  const o=(await pool.query("SELECT * FROM orders WHERE id=$1",[orderId])).rows[0];

  const num="INV-"+new Date().getFullYear()+"-"+orderId;
  await pool.query(
    "INSERT INTO invoices(order_id,invoice_number,company_name,company_bulstat,company_address,vat_percent) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(order_id) DO NOTHING",
    [orderId,num,settings.store_name,settings.bulstat,settings.address,settings.vat_percent]
  );

  const doc=new PDFDocument();
  res.setHeader("Content-Type","application/pdf");
  doc.text("ФАКТУРА "+num);
  doc.moveDown();
  doc.text("Фирма: "+settings.store_name);
  doc.text("Булстат: "+settings.bulstat);
  doc.text("Адрес: "+settings.address);
  doc.moveDown();
  doc.text("Клиент: "+o.customer_name);
  const totalEur = (Number(o.total_price||0)).toFixed(2);
  doc.text("Общо: "+totalEur+" €");
  doc.text("ДДС: "+settings.vat_percent+"%");
  doc.end();
  doc.pipe(res);
});

module.exports = router;