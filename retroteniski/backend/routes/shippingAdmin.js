const express = require("express");
const router = express.Router();
const authRequired = require("../middleware/authRequired");
const adminOnly = require("../middleware/adminOnly");

router.post("/create-label/:orderId", authRequired, adminOnly, async (req,res)=>{
  res.json({success:true, message:"Товарителница създадена (demo)"});
});

module.exports = router;