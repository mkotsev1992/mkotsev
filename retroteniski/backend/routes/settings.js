const express = require("express");
const router = express.Router();
const pool = require("../db");
const authRequired = require("../middleware/authRequired");
const adminOnly = require("../middleware/adminOnly");

router.get("/", authRequired, adminOnly, async (req,res)=>{
  const r = await pool.query("SELECT * FROM store_settings LIMIT 1");
  res.json(r.rows[0]||{});
});

router.post("/", authRequired, adminOnly, async (req,res)=>{
  const s=req.body;
  await pool.query("DELETE FROM store_settings");
  await pool.query(
    `INSERT INTO store_settings(store_name,owner_name,bulstat,address,email,phone,vat_percent)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [s.store_name,s.owner_name,s.bulstat,s.address,s.email,s.phone,s.vat_percent]
  );
  res.json({success:true});
});

module.exports = router;