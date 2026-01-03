const express = require("express");
const router = express.Router();
const pool = require("../db");

// Prices are stored in EUR.

router.get("/feed.xml", async (req,res)=>{
  const p=await pool.query("SELECT * FROM products WHERE active=true");
  res.set("Content-Type","application/xml");
  let xml='<?xml version="1.0"?><rss><channel>';
  p.rows.forEach(pr=>{
    const priceEur = (Number(pr.price||0)).toFixed(2);
    xml+=`<item><title>${pr.name}</title><price>${priceEur} EUR</price></item>`;
  });
  xml+='</channel></rss>';
  res.send(xml);
});

module.exports = router;