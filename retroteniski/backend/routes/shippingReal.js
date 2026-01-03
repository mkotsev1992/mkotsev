const express = require("express");
const router = express.Router();
const authRequired = require("../middleware/authRequired");
const adminOnly = require("../middleware/adminOnly");

router.post("/econt/:orderId", authRequired, adminOnly, async (req,res)=>{
  // TODO: Call Econt API
  res.json({success:true, carrier:"econt"});
});

router.post("/speedy/:orderId", authRequired, adminOnly, async (req,res)=>{
  // TODO: Call Speedy API
  res.json({success:true, carrier:"speedy"});
});

module.exports = router;