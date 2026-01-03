const express = require("express");
const router = express.Router();

router.get("/methods",(req,res)=>{
  res.json([
    {id:"econt", label:"Еконт"},
    {id:"speedy", label:"Спиди"}
  ]);
});

module.exports = router;