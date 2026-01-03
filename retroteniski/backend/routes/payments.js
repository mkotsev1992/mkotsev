const express = require("express");
const router = express.Router();

router.get("/methods",(req,res)=>{
  res.json([
    {id:"cod", label:"Наложен платеж"},
    {id:"card", label:"Карта (Stripe)"}
  ]);
});

module.exports = router;