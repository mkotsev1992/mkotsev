const express = require("express");
const router = express.Router();
const pool = require("../db");
const authRequired = require("../middleware/authRequired");
const adminOnly = require("../middleware/adminOnly");

router.get("/", authRequired, adminOnly, async (req,res)=>{
  const r = await pool.query("SELECT * FROM orders ORDER BY created_at DESC");
  res.json(r.rows);
});

router.patch("/:id", authRequired, adminOnly, async (req,res)=>{
  const { status, admin_note } = req.body;
  await pool.query(
    "UPDATE orders SET status=$1, admin_note=$2 WHERE id=$3",
    [status, admin_note || null, req.params.id]
  );
  res.json({success:true});
});

module.exports = router;